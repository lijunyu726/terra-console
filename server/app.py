#!/usr/bin/env python3
"""Terra 面板核心后端：登录、会话校验、服务器状态与流式访问日志接口。只用 Python 标准库。

默认仅监听 127.0.0.1:8741，前置 Nginx 负责 TLS 与静态资源转发，以低权限用户 terra-console 运行。
接口：
  GET  /api/auth                     会话有效回 204，否则 401（给 Nginx auth_request 使用）
  POST /api/login                    {"user","password","remember"} -> 下发 HttpOnly 会话 Cookie
  POST /api/logout                   清除会话 Cookie
  GET  /api/state                    需登录：返回采集器生成的 state.json，并附加服务端当前时间戳 now
  GET  /api/traffic/days             需登录：返回每日汇总 days.json（供日历与趋势统计）
  GET  /api/traffic/day?d=YYYY-MM-DD 需登录：流式返回当天全部访问事件 {"day","events":[...],"cursor"}
  GET  /api/traffic/live?cursor=...  需登录：增量读取 cursor 之后的新事件 {"events","cursor","now"}
  GET  /api/metrics/day?d=YYYY-MM-DD 需登录：返回当天资源历史 {"day","points":[[t,cpu,mem,...], ...]}

会话 Cookie：terra_session=<payload>.<signature>，payload 为 base64url 编码的 JSON
{"u": 用户名, "exp": 过期时间戳, "v": 口令版本}，签名使用 /etc/terra-console/secret 的 HMAC-SHA256。
重设口令（set_password.py 更换 salt）后所有旧会话立即失效；日志不记录口令、Cookie 或请求头。
"""
import base64
import datetime
import gzip
import hashlib
import hmac
import ipaddress
import json
import math
import os
import re
import secrets
import sys
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

# 路径均可通过环境变量覆盖（本地测试或自定义部署目录）
DATA_DIR = os.environ.get("TERRA_DATA_DIR") or os.environ.get("TC_CONSOLE_DATA") or "/var/lib/terra-console"
AUTH_FILE = os.environ.get("TERRA_AUTH_FILE") or os.environ.get("TC_CONSOLE_AUTH") or "/etc/terra-console/auth.json"
SECRET_FILE = os.environ.get("TERRA_SECRET_FILE") or os.environ.get("TC_CONSOLE_SECRET") or "/etc/terra-console/secret"
STATE_FILE = os.environ.get("TERRA_STATE_FILE") or os.environ.get("TC_CONSOLE_STATE") or os.path.join(DATA_DIR, "state.json")
TRAFFIC_DIR = os.environ.get("TERRA_TRAFFIC_DIR") or os.environ.get("TC_CONSOLE_TRAFFIC") or os.path.join(DATA_DIR, "traffic")
METRICS_DIR = os.environ.get("TERRA_METRICS_DIR") or os.environ.get("TC_CONSOLE_METRICS") or os.path.join(DATA_DIR, "metrics")
HOST = os.environ.get("TERRA_HOST") or os.environ.get("TC_CONSOLE_HOST") or "127.0.0.1"
PORT = int(os.environ.get("TERRA_PORT") or os.environ.get("TC_CONSOLE_PORT") or "8741")
TZ_OFFSET_H = float(os.environ.get("TERRA_TZ_OFFSET", "8"))

COOKIE = "terra_session"
TTL_REMEMBER = 30 * 86400
TTL_DEFAULT = 12 * 3600
MIN_ITERATIONS = 310000
MAX_BODY = 4096
MAX_URL_LEN = 512
MAX_HEADER_COUNT = 64
MAX_COOKIE_HEADER_LEN = 4096
MAX_QUERY_FIELDS = 16
MAX_USER_LEN = 64
MAX_PASSWORD_LEN = 512
MAX_CURSOR_LEN = 32
MAX_REVOKED_TOKENS = 4096

# 登录限速：同一 IP 10 分钟内失败 5 次，锁定 10 分钟（第 5 次即返回 429）
FAIL_WINDOW = 600
FAIL_LIMIT = 5
LOCK_S = 600
MAX_TRACKED_IPS = 10000

STATE_KEYS = ("ts", "sites", "server", "net", "biz")

# 固定路由与参数允许列表
GET_ROUTES = frozenset({
    "/api/auth",
    "/api/state",
    "/api/traffic/days",
    "/api/traffic/day",
    "/api/traffic/live",
    "/api/metrics/day",
})
POST_ROUTES = frozenset({"/api/login", "/api/logout"})
ALLOWED_QUERY_KEYS = {
    "/api/auth": frozenset(),
    "/api/state": frozenset(),
    "/api/traffic/days": frozenset(),
    "/api/traffic/day": frozenset({"d"}),
    "/api/metrics/day": frozenset({"d"}),
    "/api/traffic/live": frozenset({"cursor"}),
}
LOGIN_ALLOWED_FIELDS = frozenset({"user", "password", "remember"})
API_SECURITY_HEADERS = (
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "DENY"),
    ("Referrer-Policy", "same-origin"),
    ("Cross-Origin-Resource-Policy", "same-origin"),
    ("Permissions-Policy", "geolocation=(), microphone=(), camera=(), payment=(), usb=()"),
    ("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"),
)

_CONTENT_LENGTH_RE = re.compile(r"^[0-9]{1,10}$")
_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{1,384}\.[A-Za-z0-9_-]{43}$")

MSG_BAD = "账号或密码不对"
MSG_LOCKED = "试错太多次了，10 分钟后再来"


def _canonical_ip(raw):
    """将 IP 文本规范为紧凑格式（IPv4 映射的 IPv6 统一归一化为 IPv4），非法则返回 None。"""
    if not raw or len(raw) > 64:
        return None
    text = raw.strip()
    if not text or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in text):
        return None
    try:
        addr = ipaddress.ip_address(text)
    except ValueError:
        return None
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return addr.compressed


def _parse_trusted_proxies(raw):
    items = set()
    for part in (raw or "").split(","):
        ip = _canonical_ip(part)
        if ip:
            items.add(ip)
    return frozenset(items or ("127.0.0.1", "::1"))


TRUSTED_PROXIES = _parse_trusted_proxies(os.environ.get("TERRA_TRUSTED_PROXIES"))


def resolve_client_ip(peer_ip, real_ip_header=None, trusted_proxies=TRUSTED_PROXIES):
    """仅当直连对端属于受信任反代时采信并规范化 X-Real-IP，防伪造与限速绕过。"""
    peer = _canonical_ip(peer_ip) or "unknown"
    if peer in trusted_proxies and real_ip_header:
        cand = _canonical_ip(real_ip_header)
        if cand:
            return cand
    return peer


def _normalize_host(raw):
    """解析 Host 请求头为 (小写主机名, 端口或 None)；包含路径/用户信息/控制字符时返回 None。"""
    if not raw or len(raw) > 255 or any(c.isspace() or ord(c) < 32 or ord(c) == 127 or c in "/\\@?#" for c in raw):
        return None
    try:
        u = urlsplit("http://" + raw)
        if not u.hostname or u.username is not None or u.password is not None or u.path or u.query or u.fragment:
            return None
        return u.hostname.lower(), u.port
    except ValueError:
        return None


def _origin_matches_host(value, host_header, allow_path=False):
    """严格校验 Origin（禁路径）或 Referer（允许路径）与当前 Host 是否同源。"""
    target = _normalize_host(host_header)
    if target is None or not value or len(value) > 2048:
        return False
    if any(ord(c) < 32 or ord(c) == 127 for c in value):
        return False
    try:
        u = urlsplit(value)
    except ValueError:
        return False
    scheme = u.scheme.lower()
    if scheme not in ("http", "https") or not u.hostname:
        return False
    if u.username is not None or u.password is not None:
        return False
    if not allow_path and (u.path or u.query or u.fragment):
        return False
    try:
        origin_port = u.port
    except ValueError:
        return False
    t_host, t_port = target
    if u.hostname.lower() != t_host:
        return False
    default_port = 443 if scheme == "https" else 80
    if origin_port == t_port:
        return True
    if t_port is None and origin_port == default_port:
        return True
    if origin_port is None and t_port == default_port:
        return True
    return False


def _is_json_content_type(header):
    if not header:
        return False
    return header.split(";", 1)[0].strip().lower() == "application/json"


def _safe_log_token(text, limit=128):
    cleaned = "".join(ch if 32 <= ord(ch) < 127 else "?" for ch in (text or ""))
    return cleaned[:limit]


def b64e(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64d(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


class _FileCache:
    """按文件元数据缓存小配置文件：set_password.py 更新 auth.json 后无需重启服务。"""

    def __init__(self, path, parse):
        self.path, self.parse = path, parse
        self.key, self.value = None, None
        self.lock = threading.Lock()

    def get(self):
        st = os.stat(self.path)
        key = (st.st_mtime_ns, st.st_size, st.st_ino)
        with self.lock:
            if key != self.key:
                with open(self.path, "rb") as f:
                    self.value = self.parse(f.read())
                self.key = key
            return self.value


def _parse_auth(raw):
    a = json.loads(raw)
    if type(a) is not dict:
        raise ValueError("auth.json 必须是 JSON 对象")
    rec = {
        "user": str(a["user"]),
        "salt": bytes.fromhex(a["salt"]),
        "iterations": int(a["iterations"]),
        "hash": bytes.fromhex(a["hash"]),
    }
    if not rec["user"] or len(rec["user"]) > MAX_USER_LEN:
        raise ValueError("auth.json 用户名无效")
    if len(rec["salt"]) < 16 or len(rec["hash"]) != 32:
        raise ValueError("auth.json 盐值或摘要长度无效")
    if rec["iterations"] < MIN_ITERATIONS:
        raise ValueError("auth.json 的迭代次数低于 %d" % MIN_ITERATIONS)
    rec["ver"] = hashlib.sha256(b"terra-console-ver:" + rec["salt"]).hexdigest()[:12]
    return rec


def _parse_secret(raw):
    s = raw.strip()
    if len(s) < 32:
        raise ValueError("secret 长度不足 32 字节")
    return s


_auth = _FileCache(AUTH_FILE, _parse_auth)
_secret = _FileCache(SECRET_FILE, _parse_secret)


# ---------- 口令与会话 ----------

def check_password(user, password):
    """常数时间比较；用户名错误也执行同样 PBKDF2 计算，防止计时侧信道泄露用户名。"""
    a = _auth.get()
    got = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), a["salt"], a["iterations"])
    ok_hash = hmac.compare_digest(got, a["hash"])
    ok_user = hmac.compare_digest(user.encode("utf-8"), a["user"].encode("utf-8"))
    return ok_hash and ok_user


class RevocationStore:
    """进程内已注销会话黑名单（仅存 SHA-256 摘要与过期时间，容量有界）。"""

    def __init__(self, max_entries=MAX_REVOKED_TOKENS):
        self._items = {}
        self._max = max_entries
        self._lock = threading.Lock()

    @staticmethod
    def _digest(token):
        return hashlib.sha256(token.encode("ascii")).hexdigest()

    def revoke(self, token, exp, now=None):
        now = time.time() if now is None else now
        if not token or not token.isascii() or type(exp) is not int or exp <= now:
            return
        key = self._digest(token)
        with self._lock:
            self._prune_locked(now)
            self._items[key] = exp

    def is_revoked(self, token, now=None):
        now = time.time() if now is None else now
        key = self._digest(token)
        with self._lock:
            exp = self._items.get(key)
            if exp is None:
                return False
            if exp <= now:
                self._items.pop(key, None)
                return False
            return True

    def _prune_locked(self, now):
        if len(self._items) < self._max:
            return
        self._items = {k: v for k, v in self._items.items() if v > now}
        over = len(self._items) - (self._max // 2)
        if over > 0:
            for k in sorted(self._items, key=self._items.__getitem__)[:over]:
                del self._items[k]


_revoked = RevocationStore()


def _sign(payload, key):
    return b64e(hmac.new(key, payload.encode("utf-8"), hashlib.sha256).digest())


def make_session(user, ttl, now=None):
    exp = int(now if now is not None else time.time()) + ttl
    body = json.dumps(
        {"u": user, "exp": exp, "v": _auth.get()["ver"], "j": secrets.token_urlsafe(9)},
        separators=(",", ":"),
    )
    payload = b64e(body.encode("utf-8"))
    return payload + "." + _sign(payload, _secret.get())


def _session_info(token):
    """校验会话并返回 (用户名, 过期时间戳)，无效返回 None；配置文件不可用时抛异常交上层 500。"""
    a, key = _auth.get(), _secret.get()
    if not isinstance(token, str) or len(token) > COOKIE_MAX_LEN or not _TOKEN_RE.fullmatch(token):
        return None
    payload, sig = token.split(".")
    if not hmac.compare_digest(sig.encode("ascii"), _sign(payload, key).encode("ascii")):
        return None
    try:
        data = json.loads(b64d(payload))
    except (ValueError, TypeError, UnicodeError, OverflowError):
        return None
    if type(data) is not dict:
        return None
    exp = data.get("exp")
    u = data.get("u")
    v = data.get("v")
    if type(exp) is not int or exp <= time.time():
        return None
    if type(u) is not str or type(v) is not str:
        return None
    ok_user = hmac.compare_digest(u.encode("utf-8"), a["user"].encode("utf-8"))
    ok_ver = hmac.compare_digest(v.encode("utf-8"), a["ver"].encode("utf-8"))
    if not (ok_user and ok_ver):
        return None
    if _revoked.is_revoked(token):
        return None
    return a["user"], exp


def session_user(token):
    """会话有效返回用户名，否则返回 None。配置文件不可用时抛出异常交由上层返回 500。"""
    info = _session_info(token)
    return info[0] if info else None


COOKIE_TRIES, COOKIE_MAX_LEN = 4, 512


def cookie_values(header, name=COOKIE):
    """从 Cookie 头提取所有同名值（最多 4 个、单项 <=512 字节），避免旁站同名 Cookie 遮蔽有效会话。"""
    out = []
    for part in (header or "").split(";"):
        k, sep, v = part.strip().partition("=")
        if sep and k == name:
            v = v.strip().strip('"')
            if len(v) <= COOKIE_MAX_LEN:
                out.append(v)
                if len(out) >= COOKIE_TRIES:
                    break
    return out


def cookie_value(header, name=COOKIE):
    return next(iter(cookie_values(header, name)), None)


# ---------- 登录限速 ----------

class Limiter:
    """在 PBKDF2 计算前先记账，防止并发请求绕过单轮失败次数上限。"""

    def __init__(self):
        self.fails = {}
        self.locked = {}
        self.lock = threading.Lock()

    def retry_after(self, ip, now=None):
        now = time.monotonic() if now is None else now
        with self.lock:
            until = self.locked.get(ip, 0)
            if until > now:
                return max(1, math.ceil(until - now))
            self.locked.pop(ip, None)
            return 0

    def begin(self, ip, now=None):
        now = time.monotonic() if now is None else now
        with self.lock:
            until = self.locked.get(ip, 0)
            if until > now:
                return max(1, math.ceil(until - now))
            self.locked.pop(ip, None)
            self._prune(now)
            recent = [t for t in self.fails.get(ip, []) if now - t < FAIL_WINDOW]
            recent.append(now)
            if len(recent) >= FAIL_LIMIT:
                self.fails.pop(ip, None)
                self.locked[ip] = now + LOCK_S
            else:
                self.fails[ip] = recent
            return 0

    def success(self, ip):
        with self.lock:
            self.fails.pop(ip, None)
            self.locked.pop(ip, None)

    def _prune(self, now):
        if len(self.fails) + len(self.locked) < MAX_TRACKED_IPS:
            return
        self.fails = {ip: ts for ip, ts in self.fails.items() if ts and now - ts[-1] < FAIL_WINDOW}
        self.locked = {ip: u for ip, u in self.locked.items() if u > now}
        over = len(self.fails) + len(self.locked) - MAX_TRACKED_IPS // 2
        if over > 0:
            for ip in sorted(self.fails, key=lambda k: self.fails[k][-1])[:over]:
                del self.fails[ip]
        if len(self.locked) > MAX_TRACKED_IPS:
            drop = len(self.locked) - MAX_TRACKED_IPS // 2
            for ip in sorted(self.locked, key=self.locked.__getitem__)[:drop]:
                del self.locked[ip]


limiter = Limiter()


# ---------- 状态与访问流水 ----------

def build_state(now=None):
    """返回采集器生成的 state.json 并附加 now；读不到或损坏时顶层字段给 null。"""
    try:
        with open(STATE_FILE, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        data = None
    out = data if isinstance(data, dict) else {k: None for k in STATE_KEYS}
    out["now"] = int(now if now is not None else time.time())
    return out


TZ = datetime.timezone(datetime.timedelta(hours=TZ_OFFSET_H))
DAY_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
CURSOR_RE = re.compile(r"^([0-9]{4}-[0-9]{2}-[0-9]{2}):([0-9]{1,12})$")
LIVE_MAX = 1 << 20
_day_sem = threading.BoundedSemaphore(4)  # 限制并发整日流式读取，保护 MemoryMax=64M


def parse_day(raw):
    """严格校验 ASCII YYYY-MM-DD 且为合法公历日期，非法返回 None。"""
    if not isinstance(raw, str) or len(raw) != 10 or not DAY_RE.fullmatch(raw):
        return None
    try:
        datetime.date.fromisoformat(raw)
    except ValueError:
        return None
    return raw


def parse_cursor(raw):
    """严格校验 live 游标 YYYY-MM-DD:offset，非法返回 None。"""
    if not isinstance(raw, str) or len(raw) > MAX_CURSOR_LEN:
        return None
    m = CURSOR_RE.fullmatch(raw)
    if not m:
        return None
    d = parse_day(m.group(1))
    if d is None:
        return None
    return d, int(m.group(2))


def _safe_data_path(base_dir, filename):
    """仅允许读取 base_dir 内无路径穿越且非点文件的目标，阻止符号链接越界。"""
    if not filename or filename.startswith(".") or "/" in filename or "\\" in filename or "\x00" in filename:
        return None
    base_real = os.path.realpath(base_dir)
    target_real = os.path.realpath(os.path.join(base_dir, filename))
    try:
        if os.path.commonpath([base_real, target_real]) != base_real:
            return None
    except ValueError:
        return None
    if target_real == base_real:
        return None
    return target_real


def today_str(now=None):
    return datetime.datetime.fromtimestamp(now if now is not None else time.time(), TZ).strftime("%Y-%m-%d")


def _day_bytes(d):
    if parse_day(d) is None:
        return b"", 0
    plain = _safe_data_path(TRAFFIC_DIR, d + ".jsonl")
    gz = _safe_data_path(TRAFFIC_DIR, d + ".jsonl.gz")
    raw = None
    if plain:
        try:
            with open(plain, "rb") as fh:
                raw = fh.read()
        except FileNotFoundError:
            raw = None
    if raw is None and gz:
        try:
            with gzip.open(gz, "rb") as fh:
                raw = fh.read()
        except FileNotFoundError:
            return b"", 0
    if raw is None:
        return b"", 0
    end = raw.rfind(b"\n") + 1
    return raw[:end], end


def _day_slice(d, off, limit):
    """增量读取某天从字节偏移 off 起最多 limit 字节（仅完整行），用于实时轮询。"""
    if parse_day(d) is None:
        return b"", 0, 0
    plain = _safe_data_path(TRAFFIC_DIR, d + ".jsonl")
    try:
        if not plain:
            raise FileNotFoundError
        with open(plain, "rb") as fh:
            pos, end = os.fstat(fh.fileno()).st_size, 0
            while pos > 0:
                start = max(0, pos - 65536)
                fh.seek(start)
                i = fh.read(pos - start).rfind(b"\n")
                if i >= 0:
                    end = start + i + 1
                    break
                pos = start
            if off is None or off > end:
                off = end
            fh.seek(off)
            return fh.read(min(limit, end - off)), end, off
    except FileNotFoundError:
        blob, end = _day_bytes(d)
        if off is None or off > end:
            off = end
        return blob[off:off + limit], end, off


def _join(lines_blob):
    return b"[" + b",".join(x for x in lines_blob.split(b"\n") if x) + b"]"


def traffic_days():
    path = _safe_data_path(TRAFFIC_DIR, "days.json")
    if not path:
        return b'{"updated":null,"days":{}}'
    try:
        with open(path, "rb") as fh:
            return fh.read()
    except FileNotFoundError:
        return b'{"updated":null,"days":{}}'


def traffic_day(d, now=None):
    return b"".join(stream_traffic_day(d, now=now))


def stream_traffic_day(d, now=None, chunk_size=65536):
    """以 O(chunk_size) 恒定内存流式生成整日访问事件 JSON，兼容 .jsonl 与 .jsonl.gz。"""
    if parse_day(d) is None:
        yield b'{"day":"","events":[],"cursor":null}'
        return
    plain = _safe_data_path(TRAFFIC_DIR, d + ".jsonl")
    gz = _safe_data_path(TRAFFIC_DIR, d + ".jsonl.gz")
    fh = None
    if plain:
        try:
            fh = open(plain, "rb")
        except FileNotFoundError:
            fh = None
    if fh is None and gz:
        try:
            fh = gzip.open(gz, "rb")
        except FileNotFoundError:
            fh = None
    is_today = (d == today_str(now))
    if fh is None:
        cursor = b'"%s:0"' % d.encode() if is_today else b"null"
        yield b'{"day":"' + d.encode() + b'","events":[],"cursor":' + cursor + b"}"
        return
    out = bytearray(b'{"day":"' + d.encode() + b'","events":[')
    first = True
    end = 0
    rem = b""
    try:
        while True:
            blk = fh.read(chunk_size)
            if not blk:
                break
            data = rem + blk
            cut = data.rfind(b"\n")
            if cut < 0:
                rem = data
                continue
            complete = data[:cut + 1]
            rem = data[cut + 1:]
            end += len(complete)
            for line in complete.split(b"\n"):
                if not line:
                    continue
                if first:
                    first = False
                else:
                    out.append(44)
                out.extend(line)
                if len(out) >= chunk_size:
                    yield bytes(out)
                    out.clear()
    finally:
        fh.close()
    cursor = b'"%s:%d"' % (d.encode(), end) if is_today else b"null"
    out.extend(b'],"cursor":' + cursor + b"}")
    if out:
        yield bytes(out)


def metrics_day(d):
    """将 metrics/<d>.jsonl 压为 [[t, cpu, mem, rx, tx, ld, ior, iow, sw, disk_pct], ...]，坏行自动跳过。"""
    pts = []
    if parse_day(d) is None:
        return json.dumps({"day": "", "points": pts}, separators=(",", ":")).encode()
    path = _safe_data_path(METRICS_DIR, d + ".jsonl")
    if path:
        try:
            with open(path, encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    try:
                        p = json.loads(line)
                        row = [int(p["t"]), p.get("cpu"), p.get("mem")]
                        if "ld" in p or "ior" in p or "iow" in p or "sw" in p or "disk_pct" in p:
                            row += [p.get("rx"), p.get("tx"), p.get("ld"), p.get("ior"), p.get("iow"), p.get("sw")]
                            if "disk_pct" in p:
                                row.append(p["disk_pct"])
                        elif "rx" in p or "tx" in p:
                            row += [p.get("rx"), p.get("tx")]
                        pts.append(row)
                    except (ValueError, KeyError, TypeError):
                        continue
        except FileNotFoundError:
            pass
    return json.dumps({"day": d, "points": pts}, separators=(",", ":")).encode()


def traffic_live(cursor, now=None):
    """增量读取 cursor（日期:字节偏移）之后的新访问事件；跨日读完后自动推进到次日开头。"""
    now = int(now if now is not None else time.time())
    parsed = parse_cursor(cursor or "")
    if parsed is None:
        d, off = today_str(now), None
    else:
        d, off = parsed
    chunk, end, off = _day_slice(d, off, LIVE_MAX)
    cut = chunk.rfind(b"\n") + 1
    chunk = chunk[:cut]
    new_off = off + cut
    nd = d
    if new_off >= end and d < today_str(now):
        nxt = (datetime.date.fromisoformat(d) + datetime.timedelta(days=1)).isoformat()
        nd, new_off = nxt, 0
    return (b'{"events":' + _join(chunk) + b',"cursor":"' + ("%s:%d" % (nd, new_off)).encode()
            + b'","now":' + str(now).encode() + b"}")


# ---------- HTTP 服务 ----------

class Handler(BaseHTTPRequestHandler):
    server_version = "terra-console"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    timeout = 10

    def log_request(self, code="-", size="-"):
        raw_path = getattr(self, "path", "") or ""
        path = _safe_log_token(raw_path.split("?", 1)[0])
        if path == "/api/auth" and str(code) == "204":
            return
        cmd = _safe_log_token(getattr(self, "command", "-") or "-", 16)
        sys.stderr.write("%s %s %s\n" % (cmd, path, code))

    def log_message(self, fmt, *args):
        pass

    def client_ip(self):
        return resolve_client_ip(self.client_address[0], self.headers.get("X-Real-IP"))

    def _send_common_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        self.send_header("Vary", "Cookie, Accept-Encoding")
        for k, v in API_SECURITY_HEADERS:
            self.send_header(k, v)

    def send_error(self, code, message=None, explain=None):
        self.close_connection = True
        raw = json.dumps({"ok": False, "error": "请求无效"}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._send_common_headers()
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Connection", "close")
        self.end_headers()
        if getattr(self, "command", None) != "HEAD":
            self.wfile.write(raw)

    def send_json(self, code, body, cookie=None, extra=None):
        raw = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._send_common_headers()
        self.send_header("Content-Length", str(len(raw)))
        if cookie is not None:
            self.send_header("Set-Cookie", cookie)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def send_raw_json(self, raw):
        extra = {}
        if len(raw) > 2048 and "gzip" in (self.headers.get("Accept-Encoding") or ""):
            raw = gzip.compress(raw, compresslevel=5)
            extra["Content-Encoding"] = "gzip"
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._send_common_headers()
        self.send_header("Content-Length", str(len(raw)))
        for k, v in extra.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def send_stream_json(self, chunks):
        """流式输出 JSON：HTTP/1.1 走 chunked，HTTP/1.0（如 Nginx 默认反代）走 EOF 流式关闭，按需在线 gzip。"""
        use_gzip = "gzip" in (self.headers.get("Accept-Encoding") or "")
        use_chunked = (self.request_version >= "HTTP/1.1")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._send_common_headers()
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
        if use_chunked:
            self.send_header("Transfer-Encoding", "chunked")
        else:
            self.close_connection = True
            self.send_header("Connection", "close")
        self.end_headers()
        if self.command == "HEAD":
            return
        comp = zlib.compressobj(5, zlib.DEFLATED, 16 + zlib.MAX_WBITS) if use_gzip else None

        def emit(data):
            if not data:
                return
            if use_chunked:
                self.wfile.write(("%x\r\n" % len(data)).encode("ascii") + data + b"\r\n")
            else:
                self.wfile.write(data)

        for part in chunks:
            if not part:
                continue
            emit(comp.compress(part) if comp else part)
        if comp:
            emit(comp.flush())
        if use_chunked:
            self.wfile.write(b"0\r\n\r\n")
        self.wfile.flush()

    def send_empty(self, code):
        self.send_response(code)
        self._send_common_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def current_user(self):
        for token in cookie_values(self.headers.get("Cookie")):
            user = session_user(token)
            if user:
                return user
        return None

    def check_request_limits(self):
        if len(self.headers) > MAX_HEADER_COUNT:
            self.close_connection = True
            self.send_json(431, {"ok": False, "error": "请求头过多"})
            return False
        cookie_len = sum(len(v) for v in (self.headers.get_all("Cookie") or []))
        if cookie_len > MAX_COOKIE_HEADER_LEN:
            self.close_connection = True
            self.send_json(431, {"ok": False, "error": "Cookie 过长"})
            return False
        if len(self.path) > MAX_URL_LEN:
            self.send_json(414, {"ok": False, "error": "请求地址过长"})
            return False
        host_vals = self.headers.get_all("Host") or []
        if len(host_vals) > 1 or (host_vals and _normalize_host(host_vals[0]) is None):
            self.close_connection = True
            self.send_json(400, {"ok": False, "error": "Host 头无效"})
            return False
        return True

    def check_same_origin(self, state_changing=True):
        """校验 Sec-Fetch-Site / Origin / Referer 与 Host 同源，拦截跨站请求。"""
        host = self.headers.get("Host")
        sfs = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        origin_present = "Origin" in self.headers
        origin = self.headers.get("Origin")
        referer_present = "Referer" in self.headers
        referer = self.headers.get("Referer")

        if state_changing:
            if sfs and sfs not in ("same-origin", "none"):
                return False
            if origin_present:
                return _origin_matches_host(origin, host, allow_path=False)
            if referer_present:
                return _origin_matches_host(referer, host, allow_path=True)
            return True

        mode = (self.headers.get("Sec-Fetch-Mode") or "").strip().lower()
        if sfs == "cross-site" and mode != "navigate":
            return False
        if origin_present and not _origin_matches_host(origin, host, allow_path=False):
            return False
        return True

    def read_body_checked(self, limit=MAX_BODY):
        if "Transfer-Encoding" in self.headers:
            return None, 411, "不支持分块请求体"
        cl_vals = self.headers.get_all("Content-Length") or []
        if len(cl_vals) > 1:
            return None, 400, "重复的 Content-Length"
        if not cl_vals:
            return b"", None, None
        raw_len = cl_vals[0].strip()
        if not _CONTENT_LENGTH_RE.fullmatch(raw_len):
            return None, 400, "Content-Length 格式不对"
        n = int(raw_len)
        if n > limit:
            return None, 413, "请求体过大"
        data = self.rfile.read(n) if n else b""
        if len(data) != n:
            return None, 400, "请求体不完整"
        return data, None, None

    def read_body(self, limit=MAX_BODY):
        data, err_code, _ = self.read_body_checked(limit=limit)
        return data if err_code is None else None

    def parse_query(self, path):
        qs = self.path.split("?", 1)[1] if "?" in self.path else ""
        if not qs:
            return {}, None
        try:
            parsed = parse_qs(qs, keep_blank_values=True, max_num_fields=MAX_QUERY_FIELDS)
        except ValueError:
            return None, "查询参数过多"
        allowed = ALLOWED_QUERY_KEYS.get(path, frozenset())
        out = {}
        for k, vals in parsed.items():
            if k not in allowed:
                return None, "包含不允许的查询参数"
            if len(vals) != 1:
                return None, "查询参数不能重复"
            out[k] = vals[0]
        return out, None

    def route(self):
        return self.path.split("?", 1)[0]

    def config_error(self, e):
        sys.stderr.write("配置文件不可用：%s\n" % type(e).__name__)
        return self.send_json(500, {"ok": False, "error": "服务端配置不完整"})

    def traffic(self, path, q):
        if not self.current_user():
            return self.send_json(401, {"ok": False, "error": "未登录"})
        if path == "/api/traffic/days":
            return self.send_raw_json(traffic_days())
        if path == "/api/traffic/day":
            d = parse_day(q.get("d", ""))
            if d is None:
                return self.send_json(400, {"ok": False, "error": "d 要写成有效的 YYYY-MM-DD"})
            if not _day_sem.acquire(timeout=2.0):
                return self.send_json(503, {"ok": False, "error": "历史流水读取繁忙，请稍后重试"}, extra={"Retry-After": "2"})
            try:
                return self.send_stream_json(stream_traffic_day(d))
            finally:
                _day_sem.release()
        if path == "/api/metrics/day":
            d = parse_day(q.get("d", ""))
            if d is None:
                return self.send_json(400, {"ok": False, "error": "d 要写成有效的 YYYY-MM-DD"})
            return self.send_raw_json(metrics_day(d))
        cursor = q.get("cursor", "")
        if cursor and parse_cursor(cursor) is None:
            return self.send_json(400, {"ok": False, "error": "cursor 格式不对"})
        return self.send_raw_json(traffic_live(cursor))

    def _reject_body_on_get(self):
        if "Transfer-Encoding" in self.headers:
            self.close_connection = True
            self.send_json(400, {"ok": False, "error": "GET 请求不允许携带请求体"})
            return True
        cl_vals = self.headers.get_all("Content-Length") or []
        if len(cl_vals) > 1:
            self.close_connection = True
            self.send_json(400, {"ok": False, "error": "重复的 Content-Length"})
            return True
        if cl_vals:
            raw_len = cl_vals[0].strip()
            if not _CONTENT_LENGTH_RE.fullmatch(raw_len) or int(raw_len) > 0:
                self.close_connection = True
                self.send_json(400, {"ok": False, "error": "GET 请求不允许携带请求体"})
                return True
        return False

    def do_GET(self):
        if not self.check_request_limits() or self._reject_body_on_get():
            return
        if not self.check_same_origin(state_changing=False):
            return self.send_json(403, {"ok": False, "error": "跨站请求已拒绝"})
        path = self.route()
        try:
            if path in POST_ROUTES:
                return self.send_json(405, {"ok": False, "error": "只接受 POST"}, extra={"Allow": "POST"})
            if path not in GET_ROUTES:
                return self.send_json(404, {"ok": False, "error": "not found"})
            q, q_err = self.parse_query(path)
            if q_err is not None:
                return self.send_json(400, {"ok": False, "error": q_err})
            if path == "/api/auth":
                return self.send_empty(204 if self.current_user() else 401)
            if path == "/api/state":
                if not self.current_user():
                    return self.send_json(401, {"ok": False, "error": "未登录"})
                return self.send_json(200, build_state())
            return self.traffic(path, q)
        except Exception as e:
            return self.config_error(e)

    do_HEAD = do_GET

    def do_POST(self):
        if not self.check_request_limits():
            return
        body, err_code, err_msg = self.read_body_checked(limit=MAX_BODY)
        if err_code is not None:
            self.close_connection = True
            return self.send_json(err_code, {"ok": False, "error": err_msg})
        if not self.check_same_origin(state_changing=True):
            return self.send_json(403, {"ok": False, "error": "跨站请求已拒绝"})
        path = self.route()
        try:
            if path == "/api/login":
                return self.login(body)
            if path == "/api/logout":
                return self.logout(body)
            if path in GET_ROUTES:
                return self.send_json(405, {"ok": False, "error": "只接受 GET"}, extra={"Allow": "GET"})
            return self.send_json(404, {"ok": False, "error": "not found"})
        except Exception as e:
            return self.config_error(e)

    def _method_not_allowed(self):
        if not self.check_request_limits():
            return
        path = self.route()
        if path in GET_ROUTES:
            return self.send_json(405, {"ok": False, "error": "只接受 GET"}, extra={"Allow": "GET, HEAD"})
        if path in POST_ROUTES:
            return self.send_json(405, {"ok": False, "error": "只接受 POST"}, extra={"Allow": "POST"})
        return self.send_json(404, {"ok": False, "error": "not found"})

    do_PUT = _method_not_allowed
    do_DELETE = _method_not_allowed
    do_PATCH = _method_not_allowed
    do_OPTIONS = _method_not_allowed
    do_TRACE = _method_not_allowed
    do_CONNECT = _method_not_allowed

    def cookie(self, value, max_age):
        c = "%s=%s; Path=/; HttpOnly; Secure; SameSite=Lax" % (COOKIE, value)
        if max_age is not None:
            c += "; Max-Age=%d" % max_age
            if max_age == 0:
                c += "; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
        return c

    def logout(self, body):
        if body:
            if not _is_json_content_type(self.headers.get("Content-Type")):
                return self.send_json(415, {"ok": False, "error": "只接受 application/json"})
            try:
                req = json.loads(body.decode("utf-8"))
            except (ValueError, UnicodeError):
                return self.send_json(400, {"ok": False, "error": "请求格式不对"})
            if type(req) is not dict or req:
                return self.send_json(400, {"ok": False, "error": "请求格式不对"})
        for token in cookie_values(self.headers.get("Cookie")):
            info = _session_info(token)
            if info:
                _revoked.revoke(token, info[1])
        return self.send_json(200, {"ok": True}, cookie=self.cookie("", 0))

    def login(self, body):
        ip = self.client_ip()
        if not _is_json_content_type(self.headers.get("Content-Type")):
            return self.send_json(415, {"ok": False, "error": "只接受 application/json"})
        try:
            req = json.loads(body.decode("utf-8"))
        except (ValueError, UnicodeError):
            return self.send_json(400, {"ok": False, "error": "请求格式不对"})
        if type(req) is not dict or not set(req).issubset(LOGIN_ALLOWED_FIELDS):
            return self.send_json(400, {"ok": False, "error": "请求格式不对"})
        user, password = req.get("user"), req.get("password")
        remember_raw = req.get("remember", False)
        if type(remember_raw) is not bool:
            return self.send_json(400, {"ok": False, "error": "remember 必须是布尔值"})
        if type(user) is not str or type(password) is not str or not user or not password:
            return self.send_json(400, {"ok": False, "error": "请填写账号和密码"})
        if (len(user) > MAX_USER_LEN or len(password) > MAX_PASSWORD_LEN
                or any(ord(c) < 32 or ord(c) == 127 for c in user) or "\x00" in password):
            return self.send_json(400, {"ok": False, "error": "账号或密码格式不对"})
        remember = remember_raw
        wait = limiter.begin(ip)
        if wait:
            return self.locked(wait)
        if check_password(user, password):
            limiter.success(ip)
            ttl = TTL_REMEMBER if remember else TTL_DEFAULT
            token = make_session(_auth.get()["user"], ttl)
            sys.stderr.write("登录成功 %s\n" % ip)
            return self.send_json(200, {"ok": True}, cookie=self.cookie(token, TTL_REMEMBER if remember else None))
        sys.stderr.write("登录失败 %s\n" % ip)
        wait = limiter.retry_after(ip)
        if wait:
            return self.locked(wait)
        return self.send_json(401, {"ok": False, "error": MSG_BAD})

    def locked(self, wait):
        return self.send_json(429, {"ok": False, "error": MSG_LOCKED, "retry_after": wait},
                              extra={"Retry-After": str(wait)})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    try:
        _secret.get()
    except (OSError, ValueError) as e:
        sys.stderr.write("secret 不可用（%s），请先运行 deploy/install.sh\n" % type(e).__name__)
        sys.exit(1)
    try:
        _auth.get()
    except (OSError, ValueError, KeyError) as e:
        sys.stderr.write("auth.json 不可用（%s），请运行 set_password.py 设置口令\n" % type(e).__name__)
    srv = Server((HOST, PORT), Handler)
    sys.stderr.write("terra-console 已启动：http://%s:%d\n" % (HOST, PORT))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
