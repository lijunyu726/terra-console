#!/usr/bin/env python3
"""Terra 访问流水：增量跟读 Nginx 访问日志，生成城市级脱敏事件供三维地球与回放使用。

常驻 systemd 服务（terra-console-traffic），只用 Python 标准库，不联网。
每秒检查各站日志新增行，解析后按当地日期追加到 /var/lib/terra-console/traffic/<YYYY-MM-DD>.jsonl。

事件字段（一行 JSON）：
  t 时间戳  v 当日访客编号  site 站名（直连 IP 记 bare）  kind page/asset/api/scan
  st 状态码  b 字节数  ua human/bot  lat lon city cc country 城市位置  org 所属网络  dc 是否机房/云网段
不存储 IP、路径与 UA 原文；当日访客编号由随机盐 HMAC 生成，跨日自动清除盐值。
"""
import datetime
import gzip
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mmdb  # noqa: E402

DATA_DIR = os.environ.get("TERRA_DATA_DIR") or os.environ.get("TC_CONSOLE_DATA") or "/var/lib/terra-console"
LOG_DIR = os.environ.get("TERRA_LOG_DIR") or os.environ.get("TC_TRAFFIC_LOGS") or "/var/log/nginx"
OUT_DIR = os.environ.get("TERRA_TRAFFIC_DIR") or os.environ.get("TC_TRAFFIC_DIR") or os.path.join(DATA_DIR, "traffic")
GEO_DIR = os.environ.get("TERRA_GEO_DIR") or os.environ.get("TC_GEO_DIR") or "/opt/terra-console/geoip"
INCIDENTS = os.environ.get("TERRA_INCIDENTS") or os.environ.get("TC_INCIDENTS") or os.path.join(DATA_DIR, "incidents.jsonl")
SITES_FILE = os.environ.get("TERRA_SITES_FILE") or os.environ.get("TC_SITES_FILE") or os.path.join(DATA_DIR, "sites.json")
TZ = datetime.timezone(datetime.timedelta(hours=float(os.environ.get("TERRA_TZ_OFFSET", "8"))))

NAME_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")   # 站名、日志名：不许带斜杠
LOCAL_IPS = ("127.0.0.1", "::1")
POLL_S = 1.0
CHUNK = 4 << 20          # 每份日志每轮最多读 4MB，回填时分批走，内存有上限
SUMMARY_EVERY_S = 5
GZIP_AFTER_DAYS = 2

LINE = re.compile(rb'^(\S+) \S+ \S+ \[([^\]]+)\] "([^"]*)" (\d{3}) (\d+|-) "[^"]*" "([^"]*)"')
SCAN = re.compile(r"(\.php|wp-|\.env|\.git|admin|cgi-bin|\.asp|phpmyadmin|actuator|/boaform|\.well-known/(?!acme))")
ASSET = re.compile(r"\.(js|css|woff2?|png|jpe?g|webp|svg|gif|ico|mp4|webm|json|xml|txt|dmg|zip|bin|gz)$")
BOT = re.compile(r"bot|spider|crawl|slurp|curl|python|go-http|wget|scan|zgrab|masscan|httpclient|java/|okhttp|"
                 r"headless|feed|monitor|uptime|let.s encrypt")
DC = re.compile(r"amazon|aws|google|microsoft|azure|tencent|alibaba|aliyun|huawei cloud|huaweicloud|digitalocean|"
                r"ovh|hetzner|linode|akamai|vultr|choopa|oracle|cloudflare|contabo|leaseweb|m247|datacamp|hosting|host|"
                r"cloud|server|data ?cent|colo|internet archive|censys|shodan|onyphe|driftnet|palo alto|"
                r"stark industries|pfcloud|hurricane|cogent|psychz|quadranet|zenlayer|ucloud|baidu|bytedance|"
                r"volcano|kingsoft|scaleway|ionos|godaddy|netcup|vpsquan|bytevirt|dmit|racknerd|buyvm|frantech|"
                r"g-core|gcore|constant|tzulo|interserver|sharktech|fdcservers|clouvider|datapacket|cdn77|ipxo|"
                r"packethub|private layer|flyservers|alsycon|ponynet|serverion|hostinger|kamatera|techties|techoff|"
                r"omegatech|dedik|1337 services|netiface|srv|vps|dedicated|datacenter|bulletproof|proxy|vpn", re.I)
# 地区名按用户规定写法
REGION = {"HK": "中国香港", "MO": "中国澳门", "TW": "中国台湾"}
MONTHS = {m: i for i, m in enumerate(
    (b"Jan", b"Feb", b"Mar", b"Apr", b"May", b"Jun", b"Jul", b"Aug", b"Sep", b"Oct", b"Nov", b"Dec"), 1)}
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


# ---------- 解析与分类 ----------

def parse_time(raw):
    """b'21/Oct/2026:22:14:23 +0800' -> 时间戳；认不出返回 None。"""
    try:
        d, mon, rest = raw.split(b"/", 2)
        y, hh, mm, ss_tz = rest.split(b":", 3)
        ss, tz = ss_tz.split(b" ")
        sign = 1 if tz[:1] == b"+" else -1
        off = sign * (int(tz[1:3]) * 3600 + int(tz[3:5]) * 60)
        dt = datetime.datetime(int(y), MONTHS[mon], int(d), int(hh), int(mm), int(ss),
                               tzinfo=datetime.timezone(datetime.timedelta(seconds=off)))
        return int(dt.timestamp())
    except (ValueError, KeyError):
        return None


def parse_line(raw):
    """一行 nginx 默认格式日志 -> (ip, t, path, status, bytes, ua)；不是访问行返回 None。"""
    m = LINE.match(raw)
    if not m:
        return None
    ip, ts, req, st, by, ua = m.groups()
    parts = req.split(b" ")
    path = parts[1] if len(parts) >= 2 else b""   # 空请求、二进制探测：没有路径，按扫描算
    t = parse_time(ts)
    if t is None:
        return None
    return (ip.decode("ascii", "replace"), t, path.decode("utf-8", "replace"), int(st),
            0 if by == b"-" else int(by), ua.decode("utf-8", "replace"))


def kind_of(path):
    p = path.split("?", 1)[0].lower()
    if not p.startswith("/") or SCAN.search(p):
        return "scan"
    if p.startswith("/api/"):
        return "api"
    if ASSET.search(p):
        return "asset"
    return "page"


def ua_of(ua):
    if ua in ("", "-"):
        return "bot"
    return "bot" if BOT.search(ua.lower()) else "human"


def day_of(t):
    return datetime.datetime.fromtimestamp(t, TZ).strftime("%Y-%m-%d")


def hour_of(t):
    return datetime.datetime.fromtimestamp(t, TZ).hour


# ---------- 位置 ----------

class Geo:
    @staticmethod
    def _optional_db(geo_dir, name):
        try:
            return mmdb.Reader(os.path.join(geo_dir, name))
        except (OSError, ValueError) as exc:
            print(f"GeoIP：{name} 不可用（{type(exc).__name__}），继续采集访问流水", file=sys.stderr, flush=True)
            return None

    def __init__(self, geo_dir):
        self.city = self._optional_db(geo_dir, "dbip-city.mmdb")
        self.asn = self._optional_db(geo_dir, "dbip-asn.mmdb")
        self._memo = {}

    def lookup(self, ip):
        hit = self._memo.get(ip)
        if hit is not None:
            return hit
        out = {"lat": None, "lon": None, "city": "", "cc": "", "country": "", "org": "", "dc": False}
        try:
            r = (self.city.get(ip) or {}) if self.city is not None else {}
            a = (self.asn.get(ip) or {}) if self.asn is not None else {}
        except ValueError:
            r, a = {}, {}
        loc = r.get("location") or {}
        if "latitude" in loc:
            out["lat"] = round(loc["latitude"], 2)
            out["lon"] = round(loc["longitude"], 2)
        names = (r.get("city") or {}).get("names") or {}
        out["city"] = names.get("zh-CN") or names.get("en") or ""
        country = r.get("country") or {}
        cc = country.get("iso_code") or ""
        cn = (country.get("names") or {})
        out["cc"] = cc
        out["country"] = REGION.get(cc) or cn.get("zh-CN") or cn.get("en") or ""
        org = a.get("autonomous_system_organization") or ""
        out["org"] = org
        out["dc"] = bool(org and DC.search(org))
        if len(self._memo) > 20000:
            self._memo.clear()
        self._memo[ip] = out
        return out


# ---------- 每天的访客编号和汇总 ----------

def empty_summary():
    return {"req": 0, "hum": 0, "people": 0, "bot": 0, "scan": 0, "dcua": 0, "s4": 0, "s5": 0,
            "h5": [0] * 24, "hh": [0] * 24, "sites": {}}


class Day:
    """一天的访客编号表（盐 + HMAC -> 编号）和汇总。"""

    def __init__(self, d, data=None):
        data = data or {}
        self.d = d
        self.salt = bytes.fromhex(data["salt"]) if data.get("salt") else secrets.token_bytes(16)
        self.ids = dict(data.get("ids") or {})
        self.people = set(data.get("people") or [])
        self.sum = data.get("sum") or empty_summary()

    def visitor(self, ip):
        key = hmac.new(self.salt, ip.encode(), hashlib.sha256).hexdigest()[:16]
        v = self.ids.get(key)
        if v is None:
            v = len(self.ids) + 1
            self.ids[key] = v
        return v

    def add(self, ev):
        s = self.sum
        s["req"] += 1
        s["sites"][ev["site"]] = s["sites"].get(ev["site"], 0) + 1
        h = hour_of(ev["t"])
        if ev["st"] >= 500:
            s["s5"] += 1
            s["h5"][h] += 1
        elif ev["st"] >= 400:
            s["s4"] += 1
        if ev["kind"] == "scan" or ev["site"] == "bare":
            s["scan"] += 1
        elif ev["ua"] == "bot":
            s["bot"] += 1
        elif ev["dc"]:
            s["dcua"] += 1
        else:
            s["hum"] += 1
            s["hh"][h] += 1
            if ev["v"] not in self.people:
                self.people.add(ev["v"])
                s["people"] = len(self.people)

    def dump(self):
        return {"salt": self.salt.hex(), "ids": self.ids, "people": sorted(self.people), "sum": self.sum}


# ---------- 存储 ----------

def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default


def write_json(path, data):
    """点开头的文件（读取进度、当天的盐）只给自己读；days.json 跟着目录的组给面板后端读。"""
    tmp = path + ".tmp"
    mode = 0o600 if os.path.basename(path).startswith(".") else 0o640
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode), "w", encoding="utf-8") as fh:   # 生出来就是这个权限，不留先宽后紧的空当
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def read_incidents(path):
    """collect.py 记的宕机：{"t","site","ev":"down"/"up"} 一行一条 -> {日期: [{"site","from","to"}]}。"""
    out, open_ = {}, {}
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            lines = [x for x in fh if x.strip()]
    except (OSError, ValueError):
        return out
    rows = []
    for x in lines:                                 # 一行写坏了只丢这一行，别把整段宕机历史都清空
        try:
            r = json.loads(x)
        except ValueError:
            continue
        if isinstance(r, dict) and isinstance(r.get("site"), str) and r["site"] \
                and isinstance(r.get("t"), (int, float)) and not isinstance(r["t"], bool) and abs(r["t"]) < 1e11:
            rows.append(r)
    for r in sorted(rows, key=lambda r: r["t"]):
        site, t = r["site"], r["t"]
        if r.get("ev") == "down":
            open_.setdefault(site, t)
        elif r.get("ev") == "up" and site in open_:
            start = open_.pop(site)
            out.setdefault(day_of(start), []).append({"site": site, "from": int(start), "to": int(t)})
    for site, start in open_.items():
        out.setdefault(day_of(start), []).append({"site": site, "from": int(start), "to": None})
    return out


class Store:
    def __init__(self, out_dir, incidents=INCIDENTS):
        self.dir = out_dir
        self.incidents = incidents
        os.makedirs(out_dir, exist_ok=True)
        self.state_path = os.path.join(out_dir, ".state.json")
        self.today_path = os.path.join(out_dir, ".today.json")
        self.days_path = os.path.join(out_dir, "days.json")
        fresh = not any(n.endswith((".jsonl", ".jsonl.gz")) for n in os.listdir(out_dir))
        state = read_json(self.state_path, None)
        self.offsets = (state or {}).get("offsets") or {}
        # 没有读取进度：目录是空的就从头回填，否则从末尾开始（不重复写）
        self.start_at_end = state is None and not fresh
        self.summary = read_json(self.days_path, {}).get("days") or {}
        self.days = {d: Day(d, v) for d, v in read_json(self.today_path, {}).items()}
        self.dirty = False
        self.last_summary = 0.0
        self.unreadable = set()
        self.saved_offsets = None

    def day(self, d):
        day = self.days.get(d)
        if day is None:
            prev = self.summary.get(d)
            day = self.days[d] = Day(d, {"sum": prev} if prev else None)
        return day

    def append(self, events_by_day):
        for d, lines in events_by_day.items():
            with open(os.path.join(self.dir, d + ".jsonl"), "ab") as fh:
                fh.write(b"".join(lines))
        self.dirty = True

    def forget_old_days(self, keep):
        """只留最近 keep 天的访客表（盐和 HMAC），更早的连盐一起扔掉。"""
        for d in sorted(self.days)[:-keep] if len(self.days) > keep else []:
            self.summary[d] = self.days.pop(d).sum

    def save(self, force=False):
        now = time.time()
        if self.offsets != self.saved_offsets:      # 没有新日志就不写盘（否则每秒一次）
            write_json(self.state_path, {"offsets": self.offsets})
            self.saved_offsets = json.loads(json.dumps(self.offsets))
        if not (self.dirty or force) or (not force and now - self.last_summary < SUMMARY_EVERY_S):
            return
        for d, day in self.days.items():
            self.summary[d] = day.sum
        write_json(self.today_path, {d: day.dump() for d, day in self.days.items()})
        inc = read_incidents(self.incidents)
        days = {d: dict(s, down=inc.get(d, [])) for d, s in self.summary.items()}
        for d, lst in inc.items():
            days.setdefault(d, dict(empty_summary(), down=lst))
        write_json(self.days_path, {"updated": int(now), "days": days})
        self.dirty = False
        self.last_summary = now

    def compress_old(self, today):
        cut = (datetime.date.fromisoformat(today) - datetime.timedelta(days=GZIP_AFTER_DAYS)).isoformat()
        for name in os.listdir(self.dir):
            if name.endswith(".jsonl") and DAY_RE.match(name[:-6]) and name[:-6] < cut:
                src = os.path.join(self.dir, name)
                # 那天已经压过、后来又补进来几行：接在原来的后面（gzip 允许多段相接），不拿新的几行盖掉整天
                if os.path.exists(src + ".gz"):
                    shutil.copyfile(src + ".gz", src + ".gz.tmp")
                with open(src, "rb") as fi, gzip.open(src + ".gz.tmp", "ab", compresslevel=6) as fo:
                    shutil.copyfileobj(fi, fo, 1 << 20)
                os.replace(src + ".gz.tmp", src + ".gz")
                os.remove(src)


# ---------- 跟读 ----------

class Logs:
    """站名 -> 日志名（不含 .log）的名单，来自 collect.py 写的 sites.json；文件变了才重读，读不了沿用上一份。"""

    def __init__(self, path=SITES_FILE):
        self.path = path
        self.stamp = None
        self.map = {}

    def current(self):
        try:
            st = os.stat(self.path)
        except OSError:
            return self.map
        stamp = (st.st_ino, st.st_mtime_ns, st.st_size)
        if stamp != self.stamp:
            logs = (read_json(self.path, None) or {}).get("logs")
            if isinstance(logs, dict):
                ok = {k: v for k, v in logs.items() if isinstance(k, str) and isinstance(v, str)
                      and NAME_OK.match(k) and NAME_OK.match(v)}
                if ok:
                    if ok != self.map:
                        print("日志名单：%s" % " ".join(sorted(ok)), flush=True)
                    self.map = ok
                    self.stamp = stamp
        return self.map


def make_event(site, parsed, geo, store):
    ip, t, path, st, by, ua = parsed
    g = geo.lookup(ip)
    d = day_of(t)
    ev = {"t": t, "v": store.day(d).visitor(ip), "site": site, "kind": kind_of(path), "st": st, "b": by,
          "ua": ua_of(ua)}
    ev.update(g)
    store.day(d).add(ev)
    return d, ev


def read_new(path, mark, start_at_end):
    """从 mark（{"ino","off"}）往后读完整的行。返回 (行列表, 新 mark, 后面是否还有没读完的)。"""
    try:
        st = os.stat(path)
    except OSError:
        return [], mark, False
    if not mark or mark.get("ino") != st.st_ino or st.st_size < mark.get("off", 0):
        mark = dict(mark or {}, ino=st.st_ino, off=st.st_size if (start_at_end and not mark) else 0)
    if st.st_size <= mark["off"]:
        return [], mark, False
    with open(path, "rb") as fh:
        fh.seek(mark["off"])
        buf = fh.read(min(CHUNK, st.st_size - mark["off"]))
    end = buf.rfind(b"\n")
    if end < 0:
        return [], mark, False
    new = dict(mark, ino=st.st_ino, off=mark["off"] + end + 1)
    return buf[:end].split(b"\n"), new, st.st_size - new["off"] > 0 and len(buf) == CHUNK


def poll_once(store, geo, log_dir=LOG_DIR, logs=None):
    """每份日志读一轮，返回 (这轮新增的事件数, 是否还有没读完的，即还在回填)。logs：{站名: 日志名}。
    已经在跟读别的日志时，名单里新出现的一份从头读，但记下 from（当时还留着访客表的最早一天），比它早的行不收。"""
    total = 0
    more = False
    by_day = {}
    running = bool(store.offsets)
    for site, name in (logs or {}).items():
        mark = store.offsets.get(name)
        if mark is None and running:
            mark = {"from": min(store.days) if store.days else day_of(int(time.time()))}
        try:
            lines, mark, left = read_new(os.path.join(log_dir, name + ".log"), mark, store.start_at_end)
        except OSError as e:   # 这一份读不了（权限之类）：不拖累别的站；同一份只说一次
            if name not in store.unreadable:
                store.unreadable.add(name)
                print("%s.log 读不了：%s" % (name, e), flush=True)
            continue
        store.unreadable.discard(name)
        more = more or left
        if mark:
            store.offsets[name] = mark
        floor = (mark or {}).get("from")
        for raw in lines:
            parsed = parse_line(raw)
            if not parsed or parsed[0] in LOCAL_IPS or (floor and day_of(parsed[1]) < floor):
                continue
            d, ev = make_event(site, parsed, geo, store)
            by_day.setdefault(d, []).append(json.dumps(ev, ensure_ascii=False, separators=(",", ":")).encode() + b"\n")
            total += 1
    if by_day:
        store.append(by_day)
    return total, more


def main():
    catchup = "--catchup" in sys.argv[1:]   # 追完现有日志就退出（本地回填、测试用）
    store = Store(OUT_DIR)
    geo = Geo(GEO_DIR)
    logs = Logs()
    print("terra-console-traffic 启动：%s，日志 %s，输出 %s" % (
        "从日志末尾开始" if store.start_at_end else "从记录的位置继续（空目录则从头回填）", LOG_DIR, OUT_DIR), flush=True)
    last_gc = 0.0
    while True:
        try:
            n, more = poll_once(store, geo, LOG_DIR, logs.current())
            if more:  # 回填中：所有日子的访客表都留在内存里（不同日志会写到同一天），不睡，接着读下一批
                store.save()
                continue
            today = day_of(int(time.time()))
            store.day(today)
            store.forget_old_days(keep=2)
            store.save(force=catchup)
            if time.time() - last_gc > 3600:
                store.compress_old(today)
                last_gc = time.time()
            if catchup:
                return
        except Exception as e:  # 单轮出错不退出，记一行接着跑
            print("这一轮出错：%s: %s" % (type(e).__name__, e), flush=True)
        time.sleep(POLL_S)


if __name__ == "__main__":
    main()
