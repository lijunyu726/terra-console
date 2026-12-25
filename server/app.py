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
import json
import math
import os
import re
import sys
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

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

# 登录限速：同一 IP 10 分钟内失败 5 次，锁定 10 分钟（第 5 次即返回 429）
FAIL_WINDOW = 600
FAIL_LIMIT = 5
LOCK_S = 600
MAX_TRACKED_IPS = 10000

STATE_KEYS = ("ts", "sites", "server", "net", "biz")

MSG_BAD = "账号或密码不对"
MSG_LOCKED = "试错太多次了，10 分钟后再来"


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
    rec = {
        "user": str(a["user"]),
        "salt": bytes.fromhex(a["salt"]),
        "iterations": int(a["iterations"]),
        "hash": bytes.fromhex(a["hash"]),
    }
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


def _sign(payload, key):
    return b64e(hmac.new(key, payload.encode("utf-8"), hashlib.sha256).digest())


def make_session(user, ttl, now=None):
    exp = int(now if now is not None else time.time()) + ttl
    body = json.dumps({"u": user, "exp": exp, "v": _auth.get()["ver"]}, separators=(",", ":"))
    payload = b64e(body.encode("utf-8"))
    return payload + "." + _sign(payload, _secret.get())


def session_user(token):
    """会话有效返回用户名，否则返回 None。配置文件不可用时抛出异常交由上层返回 500。"""
    a, key = _auth.get(), _secret.get()
    if not token or token.count(".") != 1:
        return None
    payload, sig = token.split(".")
    if not hmac.compare_digest(sig.encode("utf-8"), _sign(payload, key).encode("utf-8")):
        return None
    try:
        data = json.loads(b64d(payload))
        if not isinstance(data, dict) or int(data.get("exp", 0)) <= time.time():
            return None
    except (ValueError, TypeError, UnicodeError, OverflowError):
        return None
    if data.get("u") != a["user"] or data.get("v") != a["ver"]:
        return None
    return a["user"]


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
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
CURSOR_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}):(\d{1,12})$")
LIVE_MAX = 1 << 20
_day_sem = threading.BoundedSemaphore(4)  # 限制并发整日流式读取，保护 MemoryMax=64M


def today_str(now=None):
    return datetime.datetime.fromtimestamp(now if now is not None else time.time(), TZ).strftime("%Y-%m-%d")


def _day_bytes(d):
    plain = os.path.join(TRAFFIC_DIR, d + ".jsonl")
    try:
        with open(plain, "rb") as fh:
            raw = fh.read()
    except FileNotFoundError:
        try:
            with gzip.open(plain + ".gz", "rb") as fh:
                raw = fh.read()
        except FileNotFoundError:
            return b"", 0
    end = raw.rfind(b"\n") + 1
    return raw[:end], end


def _day_slice(d, off, limit):
    """增量读取某天从字节偏移 off 起最多 limit 字节（仅完整行），用于实时轮询。"""
    try:
        with open(os.path.join(TRAFFIC_DIR, d + ".jsonl"), "rb") as fh:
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
    try:
        with open(os.path.join(TRAFFIC_DIR, "days.json"), "rb") as fh:
            return fh.read()
    except FileNotFoundError:
        return b'{"updated":null,"days":{}}'


def traffic_day(d, now=None):
    return b"".join(stream_traffic_day(d, now=now))


def stream_traffic_day(d, now=None, chunk_size=65536):
    """以 O(chunk_size) 恒定内存流式生成整日访问事件 JSON，兼容 .jsonl 与 .jsonl.gz。"""
    plain = os.path.join(TRAFFIC_DIR, d + ".jsonl")
    fh = None
    try:
        fh = open(plain, "rb")
    except FileNotFoundError:
        try:
            fh = gzip.open(plain + ".gz", "rb")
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
    try:
        with open(os.path.join(METRICS_DIR, d + ".jsonl"), encoding="utf-8", errors="replace") as fh:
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
    m = CURSOR_RE.match(cursor or "")
    if not m:
        d, off = today_str(now), None
    else:
        d, off = m.group(1), int(m.group(2))
        try:
            datetime.date.fromisoformat(d)
        except ValueError:
            d, off = today_str(now), None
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
        path = self.path.split("?", 1)[0]
        if path == "/api/auth" and str(code) == "204":
            return
        sys.stderr.write("%s %s %s\n" % (self.command, path, code))

    def log_message(self, fmt, *args):
        pass

    def client_ip(self):
        return (self.headers.get("X-Real-IP") or self.client_address[0]).strip()

    def send_json(self, code, body, cookie=None, extra=None):
        raw = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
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
        self.send_header("Cache-Control", "no-store")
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
        self.send_header("Cache-Control", "no-store")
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
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def current_user(self):
        for token in cookie_values(self.headers.get("Cookie")):
            user = session_user(token)
            if user:
                return user
        return None

    def read_body(self, limit=MAX_BODY):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        if n < 0 or n > limit:
            return None
        return self.rfile.read(n)

    def route(self):
        return self.path.split("?", 1)[0]

    def config_error(self, e):
        sys.stderr.write("配置文件不可用：%s\n" % type(e).__name__)
        return self.send_json(500, {"ok": False, "error": "服务端配置不完整"})

    def traffic(self, path):
        if not self.current_user():
            return self.send_json(401, {"ok": False, "error": "未登录"})
        q = parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
        if path == "/api/traffic/days":
            return self.send_raw_json(traffic_days())
        if path == "/api/traffic/day":
            d = (q.get("d") or [""])[0]
            if not DAY_RE.match(d):
                return self.send_json(400, {"ok": False, "error": "d 要写成 YYYY-MM-DD"})
            if not _day_sem.acquire(timeout=2.0):
                return self.send_json(503, {"ok": False, "error": "历史流水读取繁忙，请稍后重试"}, extra={"Retry-After": "2"})
            try:
                return self.send_stream_json(stream_traffic_day(d))
            finally:
                _day_sem.release()
        if path == "/api/metrics/day":
            d = (q.get("d") or [""])[0]
            if not DAY_RE.match(d):
                return self.send_json(400, {"ok": False, "error": "d 要写成 YYYY-MM-DD"})
            return self.send_raw_json(metrics_day(d))
        return self.send_raw_json(traffic_live((q.get("cursor") or [""])[0]))

    def do_GET(self):
        path = self.route()
        try:
            if path == "/api/auth":
                return self.send_empty(204 if self.current_user() else 401)
            if path == "/api/state":
                if not self.current_user():
                    return self.send_json(401, {"ok": False, "error": "未登录"})
                return self.send_json(200, build_state())
            if path in ("/api/traffic/days", "/api/traffic/day", "/api/traffic/live", "/api/metrics/day"):
                return self.traffic(path)
            if path in ("/api/login", "/api/logout"):
                return self.send_json(405, {"ok": False, "error": "只接受 POST"}, extra={"Allow": "POST"})
            return self.send_json(404, {"ok": False, "error": "not found"})
        except Exception as e:
            return self.config_error(e)

    do_HEAD = do_GET

    def do_POST(self):
        path = self.route()
        body = self.read_body(limit=MAX_BODY)
        if body is None:
            self.close_connection = True
            return self.send_json(413, {"ok": False, "error": "请求太大或格式不对"})
        origin = self.headers.get("Origin")
        host = self.headers.get("Host")
        if origin and (not host or origin not in ("https://" + host, "http://" + host)):
            return self.send_json(403, {"ok": False, "error": "跨站请求已拒绝"})
        try:
            if path == "/api/login":
                return self.login(body)
            if path == "/api/logout":
                return self.send_json(200, {"ok": True}, cookie=self.cookie("", 0))
            if path in ("/api/auth", "/api/state", "/api/traffic/days", "/api/traffic/day", "/api/traffic/live", "/api/metrics/day"):
                return self.send_json(405, {"ok": False, "error": "只接受 GET"}, extra={"Allow": "GET"})
            return self.send_json(404, {"ok": False, "error": "not found"})
        except Exception as e:
            return self.config_error(e)

    def cookie(self, value, max_age):
        c = "%s=%s; Path=/; HttpOnly; Secure; SameSite=Lax" % (COOKIE, value)
        if max_age is not None:
            c += "; Max-Age=%d" % max_age
        return c

    def login(self, body):
        ip = self.client_ip()
        try:
            req = json.loads(body.decode("utf-8") or "{}")
            user, password = req.get("user"), req.get("password")
            remember = bool(req.get("remember"))
        except (ValueError, UnicodeError, AttributeError):
            return self.send_json(400, {"ok": False, "error": "请求格式不对"})
        if not isinstance(user, str) or not isinstance(password, str) or not user or not password:
            return self.send_json(400, {"ok": False, "error": "请填写账号和密码"})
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
