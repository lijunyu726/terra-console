#!/usr/bin/env python3
"""Terra 自动发现：从本机 Nginx 配置与 systemd 读取站点和自建服务，不依赖手写名单。

collect.py 每轮调用；只用标准库。
- 站点：从 TERRA_VHOST_DIR（默认 /etc/nginx/conf.d）读取每个 *.conf；server_name 为域名算站点，公网 IP 算直连 IP（bare），
  其余（默认站 _、127.0.0.1、片段文件）自动忽略。0.*.conf 与 .bak 备份文件不扫描。
- 站名（内部 ID）：优先沿用持久化映射表，新站点按子域名提取，冲突时退回完整域名不丢站。
- 自建服务：/etc/systemd/system/ 下的 *.service 普通文件（忽略符号链接）。
- overrides.json：仅放必须人工指定的项（展示名、顺序、隐藏、额外依赖、云防火墙开放端口、服务别名）。
"""
import ipaddress
import json
import os
import re
import sys

VHOST_DIR = os.environ.get("TERRA_VHOST_DIR") or "/etc/nginx/conf.d"
UNIT_DIR = os.environ.get("TERRA_UNIT_DIR") or "/etc/systemd/system"
OVERRIDES_FILE = os.environ.get("TERRA_OVERRIDES") or os.environ.get("TC_CONSOLE_OVERRIDES") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "overrides.json")
BARE = "bare"   # 直连 IP 的站名（访问流水和前端都认这个名字）

_NAME_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_PROXY = re.compile(r"^https?://([^/:\s]+|\[[^\]]+\])(?::(\d+))?", re.I)
_LOCAL_HOSTS = ("127.0.0.1", "localhost", "[::1]", "::1")


# ---------- nginx 配置 ----------

def statements(text):
    """nginx 配置 → [(深度, 指令的各个词, 后面是不是跟着一个块)]。认引号和 # 注释。"""
    out, words, cur, depth, quote, i, n = [], [], [], 0, None, 0, len(text)

    def word():
        if cur:
            words.append("".join(cur))
            cur.clear()

    while i < n:
        ch = text[i]
        if quote:
            if ch == "\\" and i + 1 < n:
                cur.append(text[i + 1])
                i += 2
                continue
            if ch == quote:
                quote = None
            else:
                cur.append(ch)
        elif ch in "'\"":
            quote = ch
        elif ch == "#":
            while i < n and text[i] != "\n":
                i += 1
            continue
        elif ch.isspace():
            word()
        elif ch == "$" and text[i + 1:i + 2] == "{":   # ${var}：不是块
            j = text.find("}", i)
            j = n - 1 if j < 0 else j
            cur.append(text[i:j + 1])
            i = j
        elif ch in ";{}":
            word()
            if ch == "}":
                depth = max(0, depth - 1)
            elif words:
                out.append((depth, words, ch == "{"))
            if ch == "{":
                depth += 1
            words = []
        else:
            cur.append(ch)
        i += 1
    return out


def proxy_port(target, upstreams=None):
    """proxy_pass 的目标 → 本机端口；不是反代到本机的（别的机器、unix socket、变量）返回 None。"""
    m = _PROXY.match(target)
    if not m:
        return None
    host, port = m.group(1), m.group(2)
    if host in _LOCAL_HOSTS:
        return int(port) if port else 80
    return (upstreams or {}).get(host) if not port else None


def server_blocks(text):
    """一份配置里的每个 server 块 → {names, ssl, root, ports, cert, log}。
    root / 证书 / 日志只认直接写在 server 里的（location 里的 root 多半是证书验证目录）；proxy_pass 不管写在哪层都算。"""
    sts = statements(text)
    upstreams, cur_up = {}, None
    for depth, w, opens in sts:      # upstream xxx { server 127.0.0.1:8080; }
        if w[0] == "upstream" and opens and len(w) > 1:
            cur_up = (w[1], depth)
        elif cur_up and depth == cur_up[1] + 1 and w[0] == "server" and len(w) > 1 and cur_up[0] not in upstreams:
            host, _, port = w[1].rpartition(":")
            if host in _LOCAL_HOSTS and port.isdigit():
                upstreams[cur_up[0]] = int(port)
        elif cur_up and depth <= cur_up[1]:
            cur_up = None
    blocks, cur, at = [], None, 0
    for depth, w, opens in sts:
        if cur is not None and depth <= at:
            cur = None
        if w[0] == "server" and opens and len(w) == 1:
            cur, at = {"names": [], "ssl": False, "root": None, "ports": [], "cert": None, "log": None}, depth
            blocks.append(cur)
            continue
        if cur is None:
            continue
        key, args = w[0], w[1:]
        if key == "proxy_pass" and args:
            p = proxy_port(args[0], upstreams)
            if p and p not in cur["ports"]:
                cur["ports"].append(p)
        if depth != at + 1 or not args:
            continue
        if key == "server_name":
            cur["names"] += [a for a in args if a not in cur["names"]]
        elif key == "listen" and "ssl" in args[1:]:
            cur["ssl"] = True
        elif key == "root":
            cur["root"] = args[0]
        elif key == "ssl_certificate":
            cur["cert"] = args[0]
        elif key == "access_log" and args[0] not in ("off", "/dev/null") and not cur["log"]:
            cur["log"] = args[0]
    return blocks


def name_kind(name):
    """server_name 里的一个名字：'domain' / 'ip'（公网 IP）/ None（默认站、回环、通配、正则）。"""
    try:
        ip = ipaddress.ip_address(name)
        return None if ip.is_loopback or ip.is_unspecified else "ip"
    except ValueError:
        pass
    if "." not in name or name.startswith(("~", "*", ".")) or name.endswith("*") or not _NAME_OK.match(name):
        return None
    return "domain"


def site_from_conf(text):
    """一份 vhost 配置 → {kind: site|bare, host, names, ssl, root, ports, cert, log}；不是站点返回 None。
    一个文件里常有两个 server 块（80 跳转 + 443 正式）：信息以带 HTTPS 的那个为主，另一个补缺。"""
    blocks = [b for b in server_blocks(text) if any(name_kind(x) for x in b["names"])]
    if not blocks:
        return None
    blocks.sort(key=lambda b: not b["ssl"])
    names = []
    for b in blocks:
        names += [x for x in b["names"] if name_kind(x) and x not in names]
    domains = [x for x in names if name_kind(x) == "domain"]
    ports = []
    for b in blocks:
        ports += [p for p in b["ports"] if p not in ports]
    first = lambda k: next((b[k] for b in blocks if b[k]), None)  # noqa: E731
    return {"kind": "site" if domains else BARE, "host": (domains or names)[0], "names": names,
            "ssl": blocks[0]["ssl"], "root": first("root"), "ports": ports, "cert": first("cert"), "log": first("log")}


def is_site_conf(filename):
    return filename.endswith(".conf") and not filename.startswith("0.")


def assign_ids(sites, registry=None):
    """给每个站定稳定的内部标识（原地写 site["id"]）。
    若传入持久化映射 registry（{host: id}），已有域名无条件沿用历史 id，避免新加根域名或子域造成历史断裂；
    仅新出现的域名按短名规则分配并避开已占用 id，同时回写 registry。"""
    hosts = [s["host"] for s in sites if s["kind"] == "site"]
    reg = registry if isinstance(registry, dict) else None
    used = {v for v in reg.values() if isinstance(v, str) and v} if reg is not None else set()
    pending = []
    for s in sites:
        if s["kind"] == BARE:
            s["id"] = BARE
            continue
        h = s["host"]
        if reg is not None and isinstance(reg.get(h), str) and reg[h] and reg[h] != BARE:
            s["id"] = reg[h]
            used.add(reg[h])
        else:
            pending.append(s)
    for s in pending:
        h = s["host"]
        parents = [a for a in hosts if a != h and h.endswith("." + a)]
        if parents:
            sid = h[: -len(max(parents, key=len)) - 1]
        elif any(x.endswith("." + h) for x in hosts) or "www." + h in s["names"]:
            sid = "www"
        else:
            sid = h
        if sid in used or sid == BARE:
            sid = h
        used.add(sid)
        s["id"] = sid
        if reg is not None:
            reg[h] = sid
    return sites


def apply_overrides(sites, ov):
    """按 overrides.json 调整：sites.<站名或域名> 里的 id / label / hidden / deps，order 排在前面的顺序。
    没配的站原样留着，按域名排在后面；直连 IP 永远最后。"""
    conf = (ov or {}).get("sites") or {}
    out = []
    for s in sites:
        o = conf.get(s["id"]) or conf.get(s["host"]) or {}
        if o.get("hidden"):
            continue
        s = dict(s)
        if s["kind"] == "site" and isinstance(o.get("id"), str) and _NAME_OK.match(o["id"]) and o["id"] != BARE:
            s["id"] = o["id"]
        if o.get("label"):
            s["label"] = str(o["label"])
        deps = o.get("deps") or {}
        s["dep_units"] = [str(x) for x in deps.get("units") or []]
        s["dep_containers"] = [str(x) for x in deps.get("containers") or []]
        out.append(s)
    order = {n: i for i, n in enumerate((ov or {}).get("order") or [])}
    out.sort(key=lambda s: (s["kind"] == BARE, order.get(s["id"], len(order)), s["host"]))
    seen_hosts, seen_ids, uniq = set(), set(), []
    for s in out:                    # 两份配置写了同一个域名只留第一份；不同域名 id 冲突时不静默丢站，退回完整域名
        hkey = (s["kind"], s["host"])
        if hkey in seen_hosts:
            continue
        seen_hosts.add(hkey)
        if s["id"] in seen_ids:
            if s["kind"] == "site" and s["host"] not in seen_ids:
                print("site id conflict: %s -> fallback %s" % (s["id"], s["host"]), file=sys.stderr)
                s = dict(s, id=s["host"])
            else:
                continue
        seen_ids.add(s["id"])
        uniq.append(s)
    return uniq


def log_name(path, log_dir):
    """访问日志的路径 → 日志名（不含 .log）；不在日志目录里、名字不规矩的不要。"""
    if not path or os.path.dirname(os.path.normpath(path)) != os.path.normpath(log_dir):
        return None
    base = os.path.basename(path)
    name = base[:-4] if base.endswith(".log") else None
    return name if name and _NAME_OK.match(name) else None


# ---------- 读目录 ----------

def load_overrides(path=OVERRIDES_FILE):
    try:
        with open(path, encoding="utf-8") as f:
            ov = json.load(f)
        return ov if isinstance(ov, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as e:
        print("overrides: %s" % e, file=sys.stderr)
        return {}


def find_sites_checked(ov=None, vhost_dir=VHOST_DIR, registry=None):
    """读 vhost 目录，返回 (排好序的站点列表, 读取失败的文件名列表)。目录读不了时抛异常。"""
    sites, read_errors = [], []
    for fn in sorted(os.listdir(vhost_dir)):
        path = os.path.join(vhost_dir, fn)
        if not is_site_conf(fn) or not os.path.isfile(path):
            continue
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                s = site_from_conf(f.read())
        except OSError as e:
            print("vhost %s: %s" % (fn, e), file=sys.stderr)
            read_errors.append(fn)
            continue
        if s:
            sites.append(s)
    return apply_overrides(assign_ids(sites, registry=registry), ov), read_errors


def find_sites(ov=None, vhost_dir=VHOST_DIR, registry=None):
    """读 vhost 目录，返回排好序的站点列表（含直连 IP）。目录读不了就抛异常，由调用方决定这一轮怎么办。"""
    return find_sites_checked(ov, vhost_dir, registry=registry)[0]


def own_units(unit_dir=UNIT_DIR):
    """自己装的 systemd 服务名（去掉 .service）：unit 目录里的普通文件，软链接（别名、屏蔽）不算。"""
    out = []
    try:
        names = sorted(os.listdir(unit_dir))
    except OSError:
        return out
    for fn in names:
        path = os.path.join(unit_dir, fn)
        if fn.endswith(".service") and "@" not in fn and not os.path.islink(path) and os.path.isfile(path):
            out.append(fn[: -len(".service")])
    return out
