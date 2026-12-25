#!/usr/bin/env python3
"""Terra 采集器：将站点可用性、服务器资源、网络与服务状态合成 /var/lib/terra-console/state.json。

由 systemd timer（terra-console-collect.timer）每 30 秒以 root 运行一次，只用标准库。
- state.json（0644，原子替换）：后端 app.py 原样返回给前端。
- cache.json（0600）：上一轮计数器、站点防抖状态与持久化站点 ID 映射。
- incidents.jsonl（0644，追加）：站点宕机/恢复事件，供日历标记异常日期。
- metrics/<YYYY-MM-DD>.jsonl：每轮资源指标（含 CPU、内存、网速、负载、磁盘读写、交换区与根盘使用率）。

站点与服务均通过 discover.py 从本机 Nginx 配置、ss 与 systemd 自动发现；
仅展示名、顺序、隐藏、额外依赖与云防火墙开放端口在 overrides.json 中配置。
"""
import concurrent.futures
import datetime
import http.client
import json
import os
import re
import socket
import ssl
import subprocess
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import discover  # noqa: E402

DATA_DIR = os.environ.get("TERRA_DATA_DIR") or os.environ.get("TC_CONSOLE_DATA") or "/var/lib/terra-console"
STATE_FILE = os.path.join(DATA_DIR, "state.json")
CACHE_FILE = os.path.join(DATA_DIR, "cache.json")
INCIDENTS_FILE = os.path.join(DATA_DIR, "incidents.jsonl")
SITES_FILE = os.path.join(DATA_DIR, "sites.json")
METRICS_DIR = os.path.join(DATA_DIR, "metrics")
METRICS_KEEP_DAYS = 90
LOG_DIR = os.environ.get("TERRA_LOG_DIR") or os.environ.get("TC_TRAFFIC_LOGS") or "/var/log/nginx"

TZ = datetime.timezone(datetime.timedelta(hours=float(os.environ.get("TERRA_TZ_OFFSET", "8"))))

PROBE_TIMEOUT_S = 6
SLOW_MS = 1500
DOWN_AFTER = 2
LOCAL_IPS = ("127.0.0.1", "::1")
COUNTER_MAX_AGE_S = 300

# 云防火墙放行的 (协议, 端口)，可在 overrides.json 的 firewall_open 中覆盖
FIREWALL_DEFAULT = frozenset({("tcp", 22), ("tcp", 80), ("tcp", 443)})
# 可选：自定义公网 IP / 地域或云厂商元数据前缀（默认不请求外部元数据）
HOST_IP_OVERRIDE = os.environ.get("TERRA_HOST_IP", "").strip()
HOST_REGION_OVERRIDE = os.environ.get("TERRA_HOST_REGION", "").strip()
METADATA = os.environ.get("TERRA_METADATA_URL", "").strip()
IDENTITY_EVERY_S = 3600
TOP_UNITS = 6
MEM_UNITS = 6
SYSTEMCTL_PROPS = "Id,ActiveState,SubState,ActiveEnterTimestamp,Type,Result"
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_tls = ssl.create_default_context()

_MONTHS = {m: i + 1 for i, m in enumerate(
    ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"))}
_LOG_DAY = re.compile(rb'\[(\d\d)/([A-Z][a-z]{2})/(\d{4}):\d\d:\d\d:\d\d [+-]\d{4}\] "')
_SSH_FAIL = re.compile(
    r"(?:Failed \S+ for (?:invalid user )?\S* from "
    r"|Invalid user \S* from "
    r"|(?:Connection closed by|Disconnected from) (?:authenticating|invalid) user \S* )"
    r"(\S+) port (\d+)")


# ======================= 纯函数（有单元测试） =======================

def judge(code, ms, deps_ok):
    """单轮检查的结论：'ok' / 'slow' / 'fail'。"""
    if code is None or code >= 500 or not deps_ok:
        return "fail"
    return "slow" if ms > SLOW_MS else "ok"


def debounce(verdict, prev, now):
    """把单轮结论变成对外状态。prev 是上一轮记下的 {"fails", "since"}。

    返回 (state, down_since, 这一轮要记下的 {"fails", "since"})。
    """
    if verdict != "fail":
        return verdict, None, {"fails": 0, "since": None}
    fails = (prev or {}).get("fails", 0) + 1
    since = (prev or {}).get("since") or now
    state = "down" if fails >= DOWN_AFTER else "slow"
    return state, since if state == "down" else None, {"fails": fails, "since": since}


def cert_days_left(peercert, now):
    not_after = (peercert or {}).get("notAfter")
    if not not_after:
        return None
    return int((ssl.cert_time_to_seconds(not_after) - now) // 86400)


def parse_docker_inspect(text):
    """docker inspect -f '{{.Name}} {{.State.Running}} {{.State.StartedAt}}' 的输出 -> {容器名: (在跑, 启动时间或 None)}。"""
    out = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) < 2:
            continue
        since = None
        if len(parts) > 2:
            try:
                started = datetime.datetime.strptime(parts[2][:19], "%Y-%m-%dT%H:%M:%S")
                since = int(started.replace(tzinfo=datetime.timezone.utc).timestamp())
            except ValueError:
                pass
        out[parts[0].lstrip("/")] = (parts[1] == "true", since)
    return out


def dep_entry(name, info, now, kind="unit"):
    """kind：unit（systemd 服务）/ container（docker 容器），前端照它说“服务”还是“容器”。"""
    ok, since = info if info else (False, None)
    d = {"name": name, "ok": ok, "kind": kind}
    if ok and since:
        d["up_days"] = max(0, int((now - since) // 86400))
    return d


def parse_unit_details(text):
    """systemctl show --timestamp=unix -p SYSTEMCTL_PROPS 的输出 -> {服务名: {active, sub, type, result, since}}。"""
    out = {}
    for block in text.strip().split("\n\n"):
        kv = dict(line.split("=", 1) for line in block.splitlines() if "=" in line)
        name = kv.get("Id", "")
        if not name:
            continue
        if name.endswith(".service"):
            name = name[:-len(".service")]
        ts = kv.get("ActiveEnterTimestamp", "")
        out[name] = {"active": kv.get("ActiveState", ""), "sub": kv.get("SubState", ""), "type": kv.get("Type", ""),
                     "result": kv.get("Result", ""), "since": int(ts[1:]) if ts.startswith("@") and ts[1:].isdigit() else None}
    return out


def service_state(d):
    """一个服务此刻算哪种：run 在跑 / done 一次性的（跑完就退，或由定时器触发）/ off 没在跑 / failed 失败。"""
    if not d:
        return "off"
    a = d.get("active")
    if a == "failed" or (a == "inactive" and d.get("result") not in ("", "success", None)):
        return "failed"
    if a in ("active", "activating", "reloading", "deactivating"):
        return "done" if d.get("sub") == "exited" else "run"
    return "done" if d.get("type") == "oneshot" else "off"


def service_list(names, details, unit_site, ports, now):
    """自建服务的清单：[{name, st, up_days?, site?（给哪个站当后端或依赖）, ports?（它在听的端口）}]。"""
    out = []
    for n in names:
        d = details.get(n)
        e = {"name": n, "st": service_state(d)}
        if e["st"] == "run" and d.get("since"):
            e["up_days"] = max(0, int((now - d["since"]) // 86400))
        if n in unit_site:
            e["site"] = unit_site[n]
        pp = sorted({p["p"] for p in ports or [] if p.get("svc") == n})
        if pp:
            e["ports"] = pp
        out.append(e)
    return out


def site_deps(site, listen, remembered):
    """这个站依赖什么：返回 (服务名列表, 容器名列表, 这一轮记下的 {端口: 服务名})。
    listen：{本机在听的 TCP 端口: 服务名或 None}。反代到的端口现在是哪个服务在听，就依赖哪个；
    端口这一轮没人听，就用上次记下的服务名（服务一停端口也就没人听了，这时才最需要知道它是谁）。
    overrides.json 里给这个站另配的依赖（从配置里看不出来的）排在后面。"""
    units, memo = [], {}
    for p in site.get("ports") or []:
        u = listen.get(p) if p in listen else (remembered or {}).get(str(p))
        if u:
            memo[str(p)] = u
            if u not in units:
                units.append(u)
    units += [u for u in site.get("dep_units") or [] if u not in units]
    return units, list(site.get("dep_containers") or []), memo


def cert_file_days(path, now):
    """证书文件的剩余天数；读不了返回 None。探测拿不到证书（nginx 没应答）时用它。"""
    try:
        return cert_days_left(ssl._ssl._test_decode_cert(path), now)
    except Exception:
        return None


def log_line_day(line):
    """nginx 日志行的日期，认不出返回 None。line 是 bytes。"""
    m = _LOG_DAY.search(line[:300])
    if not m or m.group(2).decode() not in _MONTHS:
        return None
    try:
        return datetime.date(int(m.group(3)), _MONTHS[m.group(2).decode()], int(m.group(1)))
    except ValueError:          # 31/Feb 这种不存在的日子
        return None


def count_day(lines, day, watch_path=None):
    """数某一天的请求：返回 (请求数, 独立 IP 数, 请求 watch_path 的次数)。本机发起的请求不算。lines 是 bytes 行。"""
    req, ips, hits = 0, set(), 0
    watch = watch_path.encode() if watch_path else None
    for line in lines:
        if log_line_day(line) != day:
            continue
        ip = line.split(b" ", 1)[0].decode("ascii", "replace")
        if ip in LOCAL_IPS:
            continue
        req += 1
        ips.add(ip)
        if watch:
            q = line.find(b'"')
            request = line[q + 1:line.find(b'"', q + 1)].split(b" ") if q >= 0 else []
            if len(request) >= 2 and request[1].split(b"?", 1)[0] == watch:
                hits += 1
    return req, len(ips), hits


def seek_day(f, size, day):
    """日志按时间追加：二分找到一个位置，从它往后读不会漏掉 day 当天的行，又不用把整份日志读一遍。

    不变式：lo == 0，或 lo 之后第一个完整行的日期早于 day（于是 lo 之前的也都早于 day）。
    """
    lo, hi = 0, size
    while hi - lo > 64 * 1024:
        mid = (lo + hi) // 2
        f.seek(mid)
        f.readline()  # 跳过半行
        d = log_line_day(f.readline())
        if d is not None and d < day:
            lo = mid
        else:
            hi = mid
    f.seek(lo)
    if lo:
        f.readline()


def scan_log(path, day, watch_path=None):
    """读一份 nginx 访问日志里 day 当天的部分，返回 count_day 的结果；文件不存在算 0。"""
    try:
        with open(path, "rb") as f:
            seek_day(f, os.fstat(f.fileno()).st_size, day)
            return count_day(f, day, watch_path)
    except FileNotFoundError:
        return 0, 0, 0


def parse_proc_stat(text):
    """/proc/stat 第一行 -> (空闲, 总计) 节拍数。空闲含 iowait；guest 已经算在 user 里，不重复加。"""
    for line in text.splitlines():
        if line.startswith("cpu "):
            v = [int(x) for x in line.split()[1:]]
            return v[3] + v[4], sum(v[:8])
    raise ValueError("/proc/stat 里没有 cpu 行")


def parse_proc_stat_full(text):
    """/proc/stat -> {"all": [user, nice, system, idle, iowait, irq, softirq, steal], "cores": [[空闲, 总计], ...]}（节拍数）。"""
    out = {"all": None, "cores": []}
    for line in text.splitlines():
        if not line.startswith("cpu"):
            continue
        f = line.split()
        if f[0] != "cpu" and not f[0][3:].isdigit():
            continue
        try:
            v = [int(x) for x in f[1:9]]
        except ValueError:
            continue
        v += [0] * (8 - len(v))
        if f[0] == "cpu":
            out["all"] = v
        else:
            out["cores"].append([v[3] + v[4], sum(v)])
    return out


def cpu_parts(prev, cur):
    """两次 /proc/stat 总行之差 -> {"user", "sys", "iowait", "steal"}（各占整机的百分比，一位小数）；算不了返回 None。
    user 含 nice，sys 含硬软中断。"""
    if not prev or not cur or len(prev) < 8 or len(cur) < 8:
        return None
    d = [c - p for p, c in zip(prev, cur)]
    total = sum(d)
    if total <= 0 or min(d) < 0:
        return None
    pc = lambda x: round(100 * x / total, 1)
    return {"user": pc(d[0] + d[1]), "sys": pc(d[2] + d[5] + d[6]), "iowait": pc(d[4]), "steal": pc(d[7])}


def core_percents(prev, cur):
    """每个核的占用百分比；核数对不上（热插拔、上一轮没有）返回 None。"""
    if not prev or not cur or len(prev) != len(cur):
        return None
    return [cpu_percent(p, c) for p, c in zip(prev, cur)]


def parse_diskstats(text):
    """/proc/diskstats 里整块盘（不算分区、loop、ram、dm）的 (读字节, 写字节) 合计；扇区一律按 512 字节。"""
    r = w = 0
    for line in text.splitlines():
        f = line.split()
        if len(f) < 10:
            continue
        name = f[2]
        if name.startswith(("loop", "ram", "dm-", "sr", "zram")):
            continue
        if re.fullmatch(r"(?:[shv]d[a-z]+|xvd[a-z]+)\d+|(?:nvme\d+n\d+|mmcblk\d+)p\d+", name):
            continue
        r += int(f[5]) * 512
        w += int(f[9]) * 512
    return r, w


def cpu_percent(prev, cur):
    d_total = cur[1] - prev[1]
    if d_total <= 0:
        return 0
    return max(0, min(100, round(100 * (1 - (cur[0] - prev[0]) / d_total))))


def parse_meminfo(text):
    """/proc/meminfo -> ({"used", "total"} 字节, swap 使用百分比)。used = 总量 - 可用（和 free 的 available 口径一致）。"""
    m = {}
    for line in text.splitlines():
        k, _, v = line.partition(":")
        if v.strip():
            m[k] = int(v.split()[0]) * 1024
    swap_used = m.get("SwapTotal", 0) - m.get("SwapFree", 0)
    swap_pct = round(100 * swap_used / m["SwapTotal"]) if m.get("SwapTotal") else 0
    # cache：页缓存 + 缓冲 + 可回收的内核缓存（要用时能让出来的）；free：完全没用的；swap：交换区用了多少 / 一共多少
    cache = m.get("Cached", 0) + m.get("Buffers", 0) + m.get("SReclaimable", 0)
    return {"used": m["MemTotal"] - m["MemAvailable"], "total": m["MemTotal"], "cache": cache, "free": m.get("MemFree", 0),
            "swap": {"used": swap_used, "total": m.get("SwapTotal", 0)}}, swap_pct


def default_iface(route_text):
    """/proc/net/route 里默认路由（目的 00000000）走的网卡，有多条取 metric 最小的；没有返回 None。"""
    best = None
    for line in route_text.splitlines()[1:]:
        f = line.split()
        if len(f) >= 7 and f[1] == "00000000":
            metric = int(f[6])
            if best is None or metric < best[0]:
                best = (metric, f[0])
    return best[1] if best else None


def parse_net_dev(text, iface):
    """/proc/net/dev 里某块网卡的 (收字节, 发字节)。"""
    for line in text.splitlines():
        name, sep, rest = line.partition(":")
        if sep and name.strip() == iface:
            v = rest.split()
            return int(v[0]), int(v[8])
    raise ValueError("/proc/net/dev 里没有 %s" % iface)


def count_established(text):
    """/proc/net/tcp 或 tcp6 里 ESTABLISHED（st=01）的连接数。"""
    n = 0
    for line in text.splitlines()[1:]:
        f = line.split()
        if len(f) > 3 and f[3] == "01":
            n += 1
    return n


def count_ssh_failures(lines):
    """今天 sshd 认证失败的连接数：同一个连接（IP + 端口）可能打好几行，只算一次。"""
    return len({m.groups() for m in map(_SSH_FAIL.search, lines) if m})


# ss -ltnuHp 的一行：tcp LISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=889,fd=6),...)
_SS_USER = re.compile(r'\("([^"]+)",pid=(\d+)')
_PORT_RANK = {"open": 0, "fw": 1, "local": 2}


def parse_ss(text):
    """ss -ltnuHp 的输出 → [(协议, 地址, 端口, 进程名, pid)]；地址去掉 %网卡 和方括号。"""
    out = []
    for line in text.splitlines():
        f = line.split()
        if len(f) < 5 or f[0] not in ("tcp", "udp"):
            continue
        addr, _, port = f[4].rpartition(":")
        if not port.isdigit():
            continue
        m = _SS_USER.search(line)
        out.append((f[0], addr.split("%")[0].strip("[]"), int(port), m.group(1) if m else "", int(m.group(2)) if m else None))
    return out


def firewall_open(spec):
    """overrides.json 的 firewall_open（["tcp/22", ...]）→ {(协议, 端口)}；没配或写错了用默认。"""
    out = set()
    for x in spec if isinstance(spec, list) else []:
        proto, _, port = str(x).lower().partition("/")
        if proto in ("tcp", "udp") and port.isdigit():
            out.add((proto, int(port)))
    return out or FIREWALL_DEFAULT


def port_list(entries, unit_of=lambda pid: None, open_set=FIREWALL_DEFAULT):
    """按 (协议, 端口) 合并 IPv4 / IPv6，分三种：
    open：听在公网网卡上、云防火墙也放行；fw：听在公网网卡上、但防火墙没放行（外面连不进来）；local：只听本机。
    链路本地地址（fe80::，DHCPv6 之类）不算。svc 优先用 systemd 单元名（去掉 .service），没有就用进程名。"""
    seen = {}
    for proto, addr, port, name, pid in entries:
        if addr.startswith("fe80:"):
            continue
        local = addr.startswith("127.") or addr == "::1"
        x = "local" if local else "open" if (proto, port) in open_set else "fw"
        k = (proto, port)
        if k in seen and _PORT_RANK[seen[k]["x"]] <= _PORT_RANK[x]:
            continue
        seen[k] = {"p": port, "proto": proto, "x": x, "svc": unit_of(pid) or name}
    return sorted(seen.values(), key=lambda e: (_PORT_RANK[e["x"]], e["p"], e["proto"]))


def unit_from_cgroup(text):
    """/proc/<pid>/cgroup（cgroup v2：0::/system.slice/nginx.service）→ nginx；不是服务（会话、用户进程）→ None"""
    for line in text.splitlines():
        path = line.rpartition(":")[2]
        last = path.rstrip("/").rpartition("/")[2]
        if last.endswith(".service"):
            return last[: -len(".service")]
    return None


# ======================= 采集 =======================

def run(cmd, timeout=15):
    return subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=timeout)


def read_text(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def brief(e):
    msg = str(e).strip().splitlines()[0] if str(e).strip() else ""
    return (type(e).__name__ + (": " + msg if msg else ""))[:120]


def probe(host, tls_on=True):
    """本机 443 + SNI 访问 https://<host>/（站点没配 HTTPS 就连 80），返回 (状态码或 None, 毫秒, 证书剩余天数或 None, 错误文字)。"""
    t0 = time.monotonic()
    code, days, err = None, None, ""
    try:
        raw = socket.create_connection(("127.0.0.1", 443 if tls_on else 80), timeout=PROBE_TIMEOUT_S)
        sock = raw
        if tls_on:
            try:
                sock = _tls.wrap_socket(raw, server_hostname=host)
            except BaseException:
                raw.close()
                raise
        with sock:
            if tls_on:
                days = cert_days_left(sock.getpeercert(), time.time())
            conn = http.client.HTTPConnection(host, timeout=PROBE_TIMEOUT_S)
            conn.sock = sock  # 用这条已经连好的连接发请求；http.client 本身不跟随跳转
            conn.request("GET", "/", headers={"User-Agent": "terra-console-probe", "Connection": "close"})
            resp = conn.getresponse()
            code = resp.status
            resp.close()
    except ssl.SSLCertVerificationError:
        err = "证书校验失败"
    except (OSError, http.client.HTTPException) as e:
        err = type(e).__name__
    return code, int((time.monotonic() - t0) * 1000), days, err


def unit_details(units):
    if not units:
        return {}
    return parse_unit_details(run(["systemctl", "show", "--timestamp=unix", "-p", SYSTEMCTL_PROPS] + list(units)).stdout)


def container_status(containers):
    if not containers:
        return {}
    try:  # 有容器不存在时 docker 退出码为 1，但仍会输出其余容器
        return parse_docker_inspect(run(
            ["docker", "inspect", "-f", "{{.Name}} {{.State.Running}} {{.State.StartedAt}}"] + list(containers)).stdout)
    except (OSError, subprocess.TimeoutExpired):
        return {}


def check_site(site, units, containers, memo, details, ctr_found, listen, prev, now, today):
    name, host = site["id"], site["host"]
    code, ms, cert_days, err = probe(host, site.get("ssl", True))
    if cert_days is None and site.get("cert"):
        cert_days = cert_file_days(site["cert"], now)
    unit_info = lambda u: (details[u]["active"] == "active", details[u]["since"]) if u in details else None  # noqa: E731
    deps = [dep_entry(u, unit_info(u), now) for u in units]
    deps += [dep_entry(c, ctr_found.get(c), now, "container") for c in containers]
    stopped = [d["name"] for d in deps if not d["ok"]]
    if not err and code is not None and code >= 500:
        err = "HTTP %d" % code
    if stopped and not err:
        err = "停了：" + "、".join(stopped)
    state, down_since, mark = debounce(judge(code, ms, not stopped), prev, now)
    req, ips, hits = scan_log(os.path.join(LOG_DIR, (discover.log_name(site.get("log"), LOG_DIR) or host) + ".log"), today, None)
    entry = {"name": name, "host": host, "state": state, "code": code, "ms": ms, "err": err, "cert_days": cert_days,
             "req": req, "ips": ips, "deps": deps, "down_since": down_since,
             # up：反代到本机的端口 [{p, on（这一轮有没有人在听）, svc（哪个服务在听；没人听时是上次记下的；认不出为 None）}]；root：静态根目录
             "up": [{"p": p, "on": p in listen, "svc": memo.get(str(p))} for p in site.get("ports") or []],
             "root": site.get("root")}
    if site.get("label"):
        entry["label"] = site["label"]
    return entry, mark, hits


def collect_sites(cache, now, today, found, listen, read_errors=None):
    """发现的站点并发检查（每个最多等 PROBE_TIMEOUT_S 秒）。found：discover.find_sites 的结果；listen：{在听的 TCP 端口: 服务名}。
    read_errors 非空（部分 vhost 配置读取异常）时，保留上一轮已知但本轮缺席的站点为 unknown，避免误报恢复。
    返回 (sites 列表, motion 技能包今日拉取次数, {服务名: 站名})。"""
    marks = cache.get("sites") or {}
    remembered = cache.get("upstream") or {}
    plans = []
    for s in found:
        if s["kind"] == "site":
            plans.append((s,) + site_deps(s, listen, remembered.get(s["id"])))
    details = unit_details(sorted({u for p in plans for u in p[1]}))
    ctr_found = container_status(sorted({c for p in plans for c in p[2]}))
    sites, new_marks, pulls, unit_site = [], {}, None, {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(16, len(plans)))) as pool:
        futures = [pool.submit(check_site, s, units, ctrs, memo, details, ctr_found, listen, marks.get(s["id"]), now, today)
                   for s, units, ctrs, memo in plans]
    seen_names = set()
    for (s, units, _, _), fut in zip(plans, futures):
        name = s["id"]
        seen_names.add(name)
        try:
            entry, mark, hits = fut.result()
        except Exception as e:  # 某个站点的检查本身出错：标 unknown 保留原停机标记，绝不误判为恢复
            print("site %s: %s" % (name, brief(e)), file=sys.stderr)
            prev_mark = marks.get(name) or {}
            entry = {"name": name, "host": s["host"], "state": "unknown", "code": None, "ms": 0, "err": brief(e),
                     "cert_days": None, "req": 0, "ips": 0, "deps": None, "down_since": prev_mark.get("down_since"), "up": [], "root": None}
            mark, hits = prev_mark or None, None
        sites.append(entry)
        new_marks[name] = mark
        for u in units:
            unit_site.setdefault(u, name)
    # 部分 vhost 读取失败时，补回上一轮已知但本轮未出现的站点为 unknown，防止故障站点被误记恢复
    prev_known = cache.get("known_sites") or {}
    if read_errors:
        for name, info in sorted(prev_known.items()):
            if name in seen_names or not isinstance(info, dict):
                continue
            prev_mark = marks.get(name) or {}
            entry = {"name": name, "host": info.get("host") or name, "state": "unknown", "code": None, "ms": 0,
                     "err": "本轮站点配置读取异常", "cert_days": None, "req": 0, "ips": 0, "deps": None,
                     "down_since": prev_mark.get("down_since"), "up": [], "root": None}
            if info.get("label"):
                entry["label"] = info["label"]
            sites.append(entry)
            if name in marks:
                new_marks[name] = marks[name]
    else:
        cache["known_sites"] = {
            s["id"]: {"host": s["host"], "label": s.get("label") or "", "log": s.get("log") or ""}
            for s in found if s.get("kind") == "site"
        }
    cache["sites"] = new_marks
    cache["upstream"] = {s["id"]: memo for s, _, _, memo in plans if memo}
    return sites, pulls, unit_site


def site_logs(found, fallback_known=None):
    """{站名: 访问日志名（不含 .log）}，含直连 IP；日志不在日志目录里的站不给（traffic.py 读不了）。"""
    out = {}
    if isinstance(fallback_known, dict):
        for sid, info in fallback_known.items():
            if not isinstance(info, dict):
                continue
            name = discover.log_name(info.get("log"), LOG_DIR)
            if name:
                out[sid] = name
    for s in found:
        name = discover.log_name(s.get("log"), LOG_DIR)
        if name:
            out[s["id"]] = name
    return out


def write_site_logs(found, fallback_known=None):
    """给 traffic.py 的站点名单；内容没变就不写。一个站都没发现时不动旧名单（多半是这一轮读配置出了岔子）。"""
    logs = site_logs(found, fallback_known)
    if not logs:
        return
    try:
        if read_json(SITES_FILE).get("logs") == logs:
            return
    except (OSError, ValueError, AttributeError):
        pass
    write_json(SITES_FILE, {"logs": logs}, 0o644)


def incident_events(sites, was_down, now):
    """对比上一轮的 down 名单，返回 (要追加的事件, 这一轮的 down 名单)。
    sites 为 None（整块采集失败）时不判断；单站 state 为 unknown 时维持既有 down 状态，绝不发出虚假恢复事件。"""
    if sites is None:
        return [], was_down
    down = {s["name"]: s["down_since"] or now for s in sites if s.get("state") == "down"}
    unknown = {s["name"] for s in sites if s.get("state") == "unknown"}
    for n in sorted(unknown):
        if n in was_down and n not in down:
            down[n] = was_down[n]
    events = [{"t": t, "site": n, "ev": "down"} for n, t in sorted(down.items()) if n not in was_down]
    events += [{"t": now, "site": n, "ev": "up"} for n in sorted(was_down) if n not in down and n not in unknown]
    return events, down


def append_incidents(events):
    if not events:
        return
    with open(INCIDENTS_FILE, "a", encoding="utf-8") as f:
        for e in events:
            f.write(json.dumps(e, separators=(",", ":")) + "\n")
    os.chmod(INCIDENTS_FILE, 0o644)


def metric_point(now, server, net=None):
    """这一轮要记进历史的一点；server 采集失败（None）或缺数时不记。网速（字节/秒）有就一起记（2026-10-25 下午起才有）。"""
    if not server or server.get("cpu") is None or not server.get("mem"):
        return None
    mem = server["mem"]
    p = {"t": now, "cpu": server["cpu"], "mem": round(100 * mem["used"] / mem["total"]) if mem["total"] else None}
    if net and net.get("rx_bps") is not None:
        p["rx"], p["tx"] = net["rx_bps"], net["tx_bps"]
    # 2026-12-08 起多记：负载（1 分钟）、磁盘读写（字节/秒）、交换区（%）
    if server.get("load1") is not None:
        p["ld"] = server["load1"]
    if server.get("io"):
        p["ior"], p["iow"] = server["io"]["r_bps"], server["io"]["w_bps"]
    if server.get("swap_pct") is not None:
        p["sw"] = server["swap_pct"]
    disk = server.get("disk") or {}
    if disk.get("total") and disk.get("used") is not None:
        p["disk_pct"] = round(100 * disk["used"] / disk["total"], 3)
    return p


def old_metric_files(names, today, keep=METRICS_KEEP_DAYS):
    """目录里超过 keep 天的日文件名（今天算第 1 天）。"""
    cut = (today - datetime.timedelta(days=keep - 1)).isoformat()
    return sorted(n for n in names if n.endswith(".jsonl") and len(n) == 16 and n[:10] < cut)


def append_metric(point, today):
    if not point:
        return
    os.makedirs(METRICS_DIR, exist_ok=True)
    os.chmod(METRICS_DIR, 0o755)
    path = os.path.join(METRICS_DIR, today.isoformat() + ".jsonl")
    new = not os.path.exists(path)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(point, separators=(",", ":")) + "\n")
    os.chmod(path, 0o644)
    if new:  # 每天第一次写的时候顺手清掉过期的
        for n in old_metric_files(os.listdir(METRICS_DIR), today):
            os.remove(os.path.join(METRICS_DIR, n))


def read_counters():
    route = read_text("/proc/net/route")
    iface = default_iface(route) or "eth0"
    rx, tx = parse_net_dev(read_text("/proc/net/dev"), iface)
    stat = read_text("/proc/stat")
    full = parse_proc_stat_full(stat)
    try:
        io = list(parse_diskstats(read_text("/proc/diskstats")))
    except (OSError, ValueError):
        io = None
    return {"t": time.time(), "cpu": list(parse_proc_stat(stat)), "cpu_all": full["all"], "cores": full["cores"], "io": io,
            "iface": iface, "rx": rx, "tx": tx}


def counters_pair(cache):
    """返回 (上一轮计数器, 这一轮计数器)。上一轮不可用（太旧、网卡变了、重启后计数归零）就现场采样 0.5 秒。"""
    cur = read_counters()
    prev = cache.get("counters")
    usable = (isinstance(prev, dict) and 0 < cur["t"] - prev.get("t", 0) <= COUNTER_MAX_AGE_S
              and prev.get("iface") == cur["iface"] and cur["cpu"][1] >= prev["cpu"][1]
              and cur["rx"] >= prev["rx"] and cur["tx"] >= prev["tx"])
    if not usable:
        prev = cur
        time.sleep(0.5)
        cur = read_counters()
    cache["counters"] = cur
    return prev, cur


def collect_server(prev, cur):
    mem, swap_pct = parse_meminfo(read_text("/proc/meminfo"))
    disk = os.statvfs("/")
    up = float(read_text("/proc/uptime").split()[0])
    dt = cur["t"] - prev["t"]
    io = None
    if prev.get("io") and cur.get("io") and dt > 0 and cur["io"][0] >= prev["io"][0] and cur["io"][1] >= prev["io"][1]:
        io = {"r_bps": int((cur["io"][0] - prev["io"][0]) / dt), "w_bps": int((cur["io"][1] - prev["io"][1]) / dt)}
    return {
        # cpu_parts：{user, sys, iowait, steal}（占整机 %）；core_pct：每个核的占用 %；io：磁盘读写（字节/秒）；inode_pct：inode 用了百分之几
        "cpu_parts": cpu_parts(prev.get("cpu_all"), cur.get("cpu_all")),
        "core_pct": core_percents(prev.get("cores"), cur.get("cores")),
        "io": io,
        "inode_pct": round(100 * (disk.f_files - disk.f_ffree) / disk.f_files) if disk.f_files else None,
        "uptime_days": int(up // 86400),
        "uptime_h": int(up // 3600),   # 开机不到两天时前端写“开机 N 小时”
        "cpu": cpu_percent(prev["cpu"], cur["cpu"]),
        "mem": mem,
        "disk": {"used": (disk.f_blocks - disk.f_bfree) * disk.f_frsize, "total": disk.f_blocks * disk.f_frsize},
        "load1": round(os.getloadavg()[0], 2),
        "load": [round(x, 2) for x in os.getloadavg()],
        "cores": os.cpu_count(),
        "swap_pct": swap_pct,
        "procs": sum(1 for d in os.listdir("/proc") if d.isdigit()),
    }


def parse_proc_pid_stat(text):
    """/proc/<pid>/stat -> (comm, utime + stime 时钟数, rss 页数)。comm 可能带空格和括号，按最后一个 ')' 切。"""
    head, _, rest = text.rpartition(")")
    f = rest.split()
    return head.partition("(")[2], int(f[11]) + int(f[12]), int(f[21])


def top_units(prev, cur, dt, hz, page, n=TOP_UNITS):
    """按服务（没有服务的按进程名）合计 CPU 和内存，取最忙的 n 个。
    prev / cur：{pid: [名字, 时钟数, rss 页数]}；dt 两次之间的秒数；CPU 是占整台机器的百分比（4 核满载 = 100）。
    上一轮没有的进程（新起的）这一轮不算 CPU。prev 为空时 cpu 全是 None，只按内存排。"""
    agg = {}
    ncpu = os.cpu_count() or 1
    for pid, (name, ticks, rss) in cur.items():
        a = agg.setdefault(name, [0.0, 0])
        a[1] += rss * page
        old = prev.get(pid) if prev else None
        if old and old[0] == name and ticks >= old[1]:
            a[0] += ticks - old[1]
    out = []
    for name, (t, rss) in agg.items():
        cpu = min(100.0, round(100 * t / hz / dt / ncpu, 1)) if prev and dt > 0 else None
        out.append({"name": name, "cpu": cpu, "rss": rss})
    out.sort(key=lambda e: (-(e["cpu"] or 0), -e["rss"]))
    return out[:n] if n else out


def mem_units(table, n=MEM_UNITS):
    """table：top_units(..., n=0) 给的全表。取常驻内存最大的 n 个（带各自的 CPU），再加一项 {"name": None}：其余的合计。
    共享的页会各算一遍，合计可能比实际用掉的略多，前端画条时按比例收。"""
    rows = sorted(table, key=lambda e: -e["rss"])
    out = rows[:n]
    rest = rows[n:]
    if rest:
        out = out + [{"name": None, "rss": sum(e["rss"] for e in rest), "n": len(rest)}]
    return out


def read_pids():
    cur = {}
    for d in os.listdir("/proc"):
        if not d.isdigit():
            continue
        try:
            comm, ticks, rss = parse_proc_pid_stat(read_text("/proc/%s/stat" % d))
            if not rss:  # 内核线程
                continue
            name = unit_from_cgroup(read_text("/proc/%s/cgroup" % d)) or comm
        except (OSError, IndexError, ValueError):
            continue
        cur[d] = [name, ticks, rss]
    return cur


def collect_top(cache, now=None):
    """最忙的几个服务：和上一轮（30 秒前）的进程快照比 CPU 时钟数；快照放 cache"""
    cur, prev = read_pids(), cache.get("pids") or {}
    now = time.time() if now is None else now       # 快照是此刻拍的：这一轮前面的探测有快有慢，用开头那个时间算，CPU 会被放大或压小
    dt = now - prev.get("t", 0)
    usable = prev.get("p") and 0 < dt <= COUNTER_MAX_AGE_S
    cache["pids"] = {"t": now, "p": cur}
    table = top_units(prev["p"] if usable else None, cur, dt, os.sysconf("SC_CLK_TCK"), os.sysconf("SC_PAGE_SIZE"), n=0)
    return table[:TOP_UNITS], mem_units(table)


def parse_failed_units(text):
    """systemctl list-units --state=failed --no-legend --plain -> [单元名（去掉 .service）]"""
    out = []
    for line in text.splitlines():
        if line.strip():
            u = line.split()[0]
            out.append(u[: -len(".service")] if u.endswith(".service") else u)
    return out


def os_name(text):
    for line in text.splitlines():
        if line.startswith("PRETTY_NAME="):
            return line.partition("=")[2].strip().strip('"')
    return None


def collect_system(expected_failed=()):
    """系统、内核、失败的服务（分预期内和意外）、docker 容器"""
    failed = parse_failed_units(run(["systemctl", "list-units", "--state=failed", "--no-legend", "--plain"]).stdout)
    ctr = []
    try:
        for line in run(["docker", "ps", "-a", "--format", "{{.Names}}\t{{.State}}"]).stdout.splitlines():
            name, _, state = line.partition("\t")
            if name:
                ctr.append({"name": name, "up": state == "running"})
    except OSError:
        ctr = None
    return {
        "os": os_name(read_text("/etc/os-release")),
        "kernel": os.uname().release,
        "failed": [u for u in failed if u not in expected_failed],
        "failed_expected": [u for u in failed if u in expected_failed],
        "containers": ctr,
    }


def collect_net(prev, cur):
    dt = cur["t"] - prev["t"]
    tcp = 0
    for path in ("/proc/net/tcp", "/proc/net/tcp6"):
        try:
            tcp += count_established(read_text(path))
        except FileNotFoundError:
            pass
    r = run(["journalctl", "-u", "sshd", "--since", "today", "-o", "cat", "--no-pager"], timeout=20)
    return {
        "rx_bps": int((cur["rx"] - prev["rx"]) / dt) if dt > 0 else 0,
        "tx_bps": int((cur["tx"] - prev["tx"]) / dt) if dt > 0 else 0,
        "rx_total": cur["rx"], "tx_total": cur["tx"],
        "tcp": tcp,
        "ssh_fail_today": count_ssh_failures(r.stdout.splitlines()),
    }


def unit_of_pid(pid):
    if pid is None:
        return None
    try:
        return unit_from_cgroup(read_text("/proc/%d/cgroup" % pid))
    except OSError:
        return None


def collect_ports(open_set=FIREWALL_DEFAULT):
    """返回 (ports 列表, {在听的 TCP 端口: 服务名或 None})。"""
    ents = parse_ss(run(["ss", "-ltnuHp"]).stdout)
    units = {}
    for e in ents:
        if e[4] not in units:
            units[e[4]] = unit_of_pid(e[4])
    listen = {}
    for proto, _, port, _, pid in ents:
        if proto == "tcp":
            listen[port] = listen.get(port) or units.get(pid)
    return port_list(ents, units.get, open_set), listen


def tag_ports(ports, sites):
    """端口是哪个站的后端，就标上那个站（site）。"""
    owner = {}
    for s in sites or []:
        for u in s.get("up") or []:
            owner.setdefault(u["p"], s["name"])
    for e in ports or []:
        if e["proto"] == "tcp" and e["p"] in owner:
            e["site"] = owner[e["p"]]
    return ports


def collect_services(unit_site, ports, now):
    names = discover.own_units()
    return service_list(names, unit_details(names), unit_site, ports, now)


def collect_identity(cache, now):
    """{ip, region}：优先读取环境变量，其次在配置了 TERRA_METADATA_URL 时每小时查询一次元数据接口。"""
    if HOST_IP_OVERRIDE or HOST_REGION_OVERRIDE:
        v = {}
        if HOST_IP_OVERRIDE:
            v["ip"] = HOST_IP_OVERRIDE
        if HOST_REGION_OVERRIDE:
            v["region"] = HOST_REGION_OVERRIDE
        return v
    if not METADATA:
        return None
    got = cache.get("identity") or {}
    if now - got.get("t", 0) < IDENTITY_EVERY_S:
        return got.get("v")
    v = {}
    base = METADATA.rstrip("/") + "/"
    for key, path in (("ip", "public-ipv4"), ("region", "placement/region")):
        try:
            with _opener.open(base + path, timeout=3) as r:
                text = r.read(64).decode().strip()
            if text:
                v[key] = text
        except (OSError, ValueError) as e:
            print("identity %s: %s" % (path, brief(e)), file=sys.stderr)
    if v:
        cache["identity"] = {"t": now, "v": v}
        return v
    return got.get("v")


def collect_biz(cache, now, today, pulls=None, names=None):
    """可选自定义业务指标扩展点：默认仅返回时间戳，可按需接入自有只读统计。"""
    return {"ts": now}


# ======================= 输出 =======================

def load_cache():
    try:
        c = read_json(CACHE_FILE)
        return c if isinstance(c, dict) else {}
    except (OSError, ValueError):
        return {}


def write_json(path, data, mode):
    tmp = path + ".tmp"
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode), "w", encoding="utf-8") as f:   # 生出来就是这个权限
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def section(name, fn):
    try:
        return fn()
    except Exception as e:  # 某一大块采集失败给 null，其余照常写出
        print("%s: %s" % (name, brief(e)), file=sys.stderr)
        return None


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.chmod(DATA_DIR, 0o755)  # 面板后端以 terra-console 用户读 state.json
    now = int(time.time())
    today = datetime.datetime.fromtimestamp(now, TZ).date()
    cache = load_cache()

    ov = discover.load_overrides()
    ports, listen = section("ports", lambda: collect_ports(firewall_open(ov.get("firewall_open")))) or (None, {})
    site_ids = cache.get("site_ids")
    if not isinstance(site_ids, dict):
        site_ids = {}
        cache["site_ids"] = site_ids
    disc = section("discover", lambda: discover.find_sites_checked(ov, registry=site_ids))
    found, read_errors = disc if disc is not None else (None, [])
    sites, pulls, unit_site = (section("sites", lambda: collect_sites(cache, now, today, found, listen, read_errors))
                               if found is not None else None) or (None, None, {})
    if found:
        section("site logs", lambda: write_site_logs(found, cache.get("known_sites") if read_errors else None))
    events, cache["down"] = incident_events(sites, cache.get("down") or {}, now)
    section("incidents", lambda: append_incidents(events))
    pair = section("counters", lambda: counters_pair(cache))
    labels = {u["svc"]: "站 " + s["name"] for s in reversed(sites or []) for u in s.get("up") or [] if u.get("svc")}
    labels.update({str(k): str(v) for k, v in (ov.get("labels") or {}).items()})
    state = {
        # sites: [{name, host, label?, state: ok|slow|down, code, ms, err, cert_days, req, ips, deps: [{name, ok, kind, up_days?}],
        #          down_since, up: [{p, on, svc}], root}]，顺序就是面板上的顺序（overrides.json 的 order 在前，其余按域名）
        "ts": now,
        "sites": sites,
        # server: {uptime_days, cpu(%), cpu_parts, core_pct, mem: {used, total, cache, free, swap: {used, total}}, disk: {used, total}（字节）,
        #          io: {r_bps, w_bps}, inode_pct, load1, swap_pct, procs}
        "server": section("server", lambda: collect_server(*pair)) if pair else None,
        # net: {rx_bps, tx_bps（字节/秒，两轮采样差）, rx_total, tx_total, tcp（ESTABLISHED 数）, ssh_fail_today}
        "net": section("net", lambda: collect_net(*pair)) if pair else None,
        # ports: [{p, proto, x: open|fw|local, svc, site?}]（x 见 port_list；site：它是哪个站的后端）
        "ports": tag_ports(ports, sites),
        # services: 自建的 systemd 服务 [{name, st: run|done|off|failed, up_days?, site?, ports?}]
        "services": section("services", lambda: collect_services(unit_site, ports, now)),
        # top: 最忙的几个服务 [{name, cpu（占整机 %，第一轮为 None）, rss（字节）}]；system: {os, kernel, failed, failed_expected, containers}
        "top": None, "mem_top": None,
        "system": section("system", lambda: collect_system(set(ov.get("expected_failed") or []))),
        # labels: 服务名 → 叫法（给站点当后端的自动叫“站 xxx”，其余来自 overrides.json 的 labels）
        "labels": labels,
        # host: {ip（公网 IPv4）, region}，来自云厂商元数据，一小时一取
        "host": section("host", lambda: collect_identity(cache, now)),
        # biz: {ts, 站名: {...}}，60 秒刷新一次；只有写了专门代码的那几个站有
        "biz": collect_biz(cache, now, today, pulls, {x["name"] for x in sites} if sites else None),
    }
    # mem_top: 内存用得最多的几个服务 [{name, cpu, rss}]，最后一项 name 为 None 是其余进程的合计
    state["top"], state["mem_top"] = section("top", lambda: collect_top(cache)) or (None, None)
    write_json(STATE_FILE, state, 0o644)
    write_json(CACHE_FILE, cache, 0o600)
    section("metrics", lambda: append_metric(metric_point(now, state["server"], state["net"]), today))


if __name__ == "__main__":
    main()
