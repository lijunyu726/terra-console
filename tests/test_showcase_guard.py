"""Terra 自托管版防御性护栏测试（仅离线合成数据与本机回环）。

覆盖：
  1. 真实自托管登录约束（无演示账号、无后门、无未认证合成回退、服务端无未绑定 SQL）
  2. 固定标识符允许列表、日历合法性、非 ASCII 数字拒绝、路径与符号链接隔离
  3. 严格参数类型、Content-Type、请求体/URL/请求头大小与走私边界防护
  4. 登录限速与受信任反代 IP 规范化（IPv4 映射 IPv6 同桶、防日志注入）
  5. 会话服务端注销（防旧 Cookie 重放）、会话令牌类型检查与同源防护（Origin/Referer/Sec-Fetch-Site）
  6. 私有接口禁缓存头与 API 安全响应头
  7. server/nginx-terra.conf.example 静态配置防线核查

运行：python3 -m unittest tests.test_showcase_guard -v
"""
import gzip
import http.client
import importlib.util
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock
from urllib.parse import quote

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SERVER_DIR = os.path.join(REPO_ROOT, "server")
NGINX_EXAMPLE = os.path.join(SERVER_DIR, "nginx-terra.conf.example")

if SERVER_DIR not in sys.path:
    sys.path.insert(0, SERVER_DIR)

import set_password  # noqa: E402

SYNTH_USER = "guard-admin"
SYNTH_PASS = "synthetic-passphrase-for-loopback-guard-test"
SYNTH_STATE = {
    "ts": 1792600000,
    "sites": [{"name": "demo-free", "host": "app.example.invalid", "state": "ok", "code": 200, "ms": 18, "err": ""}],
    "server": {"uptime_days": 3, "cpu": 11, "mem": {"used": 100, "total": 200}, "disk": {"used": 10, "total": 50}},
    "net": {"rx_bps": 128, "tx_bps": 64, "rx_total": 1024, "tx_total": 512, "tcp": 4, "ssh_fail_today": 0},
    "biz": {"ts": 1792600000},
}

REQUIRED_API_HEADERS = {
    "cache-control": "no-store",
    "pragma": "no-cache",
    "expires": "0",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
}


def _load_isolated_app():
    """以私有模块名加载 server/app.py，避免污染其他测试对 sys.modules['app'] 的延迟导入。"""
    spec = importlib.util.spec_from_file_location("_terra_app_guard_mod", os.path.join(SERVER_DIR, "app.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _raw_http(port, payload):
    with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
        sock.sendall(payload)
        chunks = []
        while True:
            blk = sock.recv(4096)
            if not blk:
                break
            chunks.append(blk)
    raw = b"".join(chunks)
    head, _, body = raw.partition(b"\r\n\r\n")
    lines = head.decode("latin-1").split("\r\n")
    status = int(lines[0].split(" ", 2)[1])
    headers = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    return status, headers, body


class ShowcaseGuardLoopbackTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        d = cls.tmp.name
        cls.auth_path = os.path.join(d, "auth.json")
        cls.secret_path = os.path.join(d, "secret")
        cls.state_path = os.path.join(d, "state.json")
        cls.traffic_dir = os.path.join(d, "traffic")
        cls.metrics_dir = os.path.join(d, "metrics")
        cls.outside_secret = os.path.join(d, "outside_secret.txt")
        os.makedirs(cls.traffic_dir)
        os.makedirs(cls.metrics_dir)

        with open(cls.secret_path, "w", encoding="utf-8") as f:
            f.write(os.urandom(32).hex() + "\n")
        set_password.write_auth(set_password.make_record(SYNTH_USER, SYNTH_PASS), cls.auth_path)
        with open(cls.state_path, "w", encoding="utf-8") as f:
            json.dump(SYNTH_STATE, f)
        with open(cls.outside_secret, "w", encoding="utf-8") as f:
            f.write('{"t":1,"secret":"OUTSIDE_DO_NOT_READ"}\n')
        with open(os.path.join(cls.traffic_dir, "2026-10-01.jsonl"), "w", encoding="utf-8") as f:
            f.write('{"t":100,"v":1,"site":"www"}\n')
        with open(os.path.join(cls.traffic_dir, "days.json"), "w", encoding="utf-8") as f:
            json.dump({"updated": 100, "days": {"2026-10-01": {"req": 1}}}, f)
        with open(os.path.join(cls.traffic_dir, ".today.json"), "w", encoding="utf-8") as f:
            f.write('{"salt":"PRIVATE_SALT_TOKEN"}')
        with open(os.path.join(cls.metrics_dir, "2026-10-01.jsonl"), "w", encoding="utf-8") as f:
            f.write('{"t":100,"cpu":11,"mem":50}\n')
        # 在数据目录中放置指向目录外的符号链接，验证路径越界防护
        os.symlink(cls.outside_secret, os.path.join(cls.traffic_dir, "2026-10-09.jsonl"))
        os.symlink(cls.outside_secret, os.path.join(cls.metrics_dir, "2026-10-09.jsonl"))

        cls.log_path = os.path.join(d, "app.log")
        cls.log_file = open(cls.log_path, "wb")
        cls.port = _free_port()
        env = dict(
            os.environ,
            TERRA_AUTH_FILE=cls.auth_path,
            TERRA_SECRET_FILE=cls.secret_path,
            TERRA_STATE_FILE=cls.state_path,
            TERRA_TRAFFIC_DIR=cls.traffic_dir,
            TERRA_METRICS_DIR=cls.metrics_dir,
            TERRA_PORT=str(cls.port),
            TERRA_HOST="127.0.0.1",
            # 故意注入疑似演示开关环境变量，验证服务端不接受任何后门回退
            TERRA_DEMO="1",
            DEMO_MODE="true",
            SHOWCASE_MODE="1",
        )
        cls.proc = subprocess.Popen(
            [sys.executable, os.path.join(SERVER_DIR, "app.py")],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=cls.log_file,
        )
        deadline = time.time() + 10
        while time.time() < deadline:
            try:
                socket.create_connection(("127.0.0.1", cls.port), timeout=0.2).close()
                break
            except OSError:
                time.sleep(0.05)
        else:
            cls.proc.kill()
            raise RuntimeError("app.py 未在预期时间内启动")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(5)
        cls.log_file.close()
        cls.tmp.cleanup()

    def call(self, method, path, body=None, cookie=None, ip="203.0.113.10", raw=None, content_type=None, extra=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"X-Real-IP": ip}
        if cookie:
            headers["Cookie"] = cookie
        data = raw if raw is not None else (json.dumps(body).encode("utf-8") if body is not None else None)
        if content_type is not None:
            headers["Content-Type"] = content_type
        elif data is not None:
            headers["Content-Type"] = "application/json; charset=utf-8"
        if extra:
            headers.update(extra)
        conn.request(method, path, body=data, headers=headers)
        resp = conn.getresponse()
        raw_out = resp.read()
        hdrs = {k.lower(): v for k, v in resp.getheaders()}
        conn.close()
        return resp.status, hdrs, raw_out

    def login_cookie(self, ip="198.51.100.10", remember=False):
        st, hdrs, _ = self.call(
            "POST",
            "/api/login",
            {"user": SYNTH_USER, "password": SYNTH_PASS, "remember": remember},
            ip=ip,
        )
        self.assertEqual(st, 200)
        return hdrs["set-cookie"].split(";", 1)[0]

    def assert_guard_headers(self, hdrs):
        for k, v in REQUIRED_API_HEADERS.items():
            self.assertEqual(hdrs.get(k), v, f"响应头 {k} 不匹配：{hdrs}")
        self.assertIn("cookie", hdrs.get("vary", "").lower())
        self.assertIn("accept-encoding", hdrs.get("vary", "").lower())
        self.assertIn("default-src 'none'", hdrs.get("content-security-policy", ""))
        self.assertIn("frame-ancestors 'none'", hdrs.get("content-security-policy", ""))
        self.assertIn("geolocation=()", hdrs.get("permissions-policy", ""))
        self.assertNotIn("access-control-allow-origin", hdrs)

    # ---- 1. 真实自托管登录：无演示账号与合成回退 ----
    def test_unauthenticated_private_apis_always_401_without_fallback(self):
        for path in (
            "/api/auth",
            "/api/state",
            "/api/traffic/days",
            "/api/traffic/day?d=2026-10-01",
            "/api/traffic/live",
            "/api/metrics/day?d=2026-10-01",
        ):
            st, hdrs, raw = self.call("GET", path)
            self.assertEqual(st, 401, path)
            self.assert_guard_headers(hdrs)
            self.assertNotIn(b"demo-free", raw)
            self.assertNotIn(b"PRIVATE_SALT_TOKEN", raw)

    def test_demo_or_default_credentials_never_login(self):
        cases = [
            ("demo", "demo", "203.0.113.21"),
            ("admin", "admin", "203.0.113.22"),
            ("guest", "guest", "203.0.113.23"),
            ("terra", "terra", "203.0.113.24"),
            ("showcase", "showcase", "203.0.113.25"),
        ]
        for user, pw, ip in cases:
            st, hdrs, _ = self.call("POST", "/api/login", {"user": user, "password": pw}, ip=ip)
            self.assertEqual(st, 401, (user, pw))
            self.assertNotIn("set-cookie", hdrs)
            self.assert_guard_headers(hdrs)

    # ---- 2. 固定标识符允许列表、日历校验与路径/符号链接隔离 ----
    def test_day_and_cursor_allowlist_and_calendar_validation(self):
        cookie = self.login_cookie(ip="198.51.100.11")
        bad_days = (
            "2026-02-30",
            "2026-13-01",
            "2026-00-10",
            "٢٠٢٦-١٠-٠١",
            "２０２６-１０-０１",
            "../.today",
            ".today",
            "2026-10-01.jsonl",
        )
        for d in bad_days:
            for base in ("/api/traffic/day", "/api/metrics/day"):
                st, hdrs, raw = self.call("GET", f"{base}?d={quote(d, safe='')}", cookie=cookie)
                self.assertEqual(st, 400, (base, d))
                self.assert_guard_headers(hdrs)
                self.assertNotIn(b"PRIVATE_SALT_TOKEN", raw)

        for cur in ("not-a-cursor", "2026-02-30:0", "../.today:0", "٢٠٢٦-١٠-٠١:0", "2026-10-01:" + "9" * 20):
            st, hdrs, raw = self.call("GET", f"/api/traffic/live?cursor={quote(cur, safe='')}", cookie=cookie)
            self.assertEqual(st, 400, cur)
            self.assert_guard_headers(hdrs)
            self.assertNotIn(b"PRIVATE_SALT_TOKEN", raw)

    def test_query_parameter_allowlist_and_duplicates_rejected(self):
        cookie = self.login_cookie(ip="198.51.100.12")
        for path in (
            "/api/state?extra=1",
            "/api/traffic/days?foo=bar",
            "/api/traffic/day?d=2026-10-01&extra=1",
            "/api/traffic/day?d=2026-10-01&d=2026-10-01",
            "/api/metrics/day?d=2026-10-01&d=2026-10-02",
            "/api/traffic/live?cursor=2026-10-01:0&cursor=2026-10-01:1",
            "/api/traffic/live?evil=1",
        ):
            st, hdrs, _ = self.call("GET", path, cookie=cookie)
            self.assertEqual(st, 400, path)
            self.assert_guard_headers(hdrs)

    def test_symlink_outside_data_dir_is_blocked(self):
        cookie = self.login_cookie(ip="198.51.100.13")
        st, _, raw = self.call("GET", "/api/traffic/day?d=2026-10-09", cookie=cookie)
        self.assertEqual(st, 200)
        self.assertNotIn(b"OUTSIDE_DO_NOT_READ", raw)
        self.assertEqual(json.loads(raw)["events"], [])

        st2, _, raw2 = self.call("GET", "/api/metrics/day?d=2026-10-09", cookie=cookie)
        self.assertEqual(st2, 200)
        self.assertNotIn(b"OUTSIDE_DO_NOT_READ", raw2)
        self.assertEqual(json.loads(raw2)["points"], [])

    def test_disallowed_http_methods_return_json_405_with_guard_headers(self):
        for method in ("PUT", "DELETE", "PATCH", "OPTIONS"):
            st, hdrs, raw = self.call(method, "/api/state")
            self.assertEqual(st, 405, method)
            self.assertIn("GET", hdrs.get("allow", ""))
            self.assert_guard_headers(hdrs)
            self.assertFalse(json.loads(raw)["ok"])

            st2, hdrs2, _ = self.call(method, "/api/login")
            self.assertEqual(st2, 405, method)
            self.assertEqual(hdrs2.get("allow"), "POST")
            self.assert_guard_headers(hdrs2)

    # ---- 3. 严格参数类型、Content-Type 与请求大小/走私边界 ----
    def test_login_strict_types_fields_and_content_type(self):
        ip = "203.0.113.30"
        # 非 JSON Content-Type（防简单表单跨站提交）
        for ct in ("text/plain", "application/x-www-form-urlencoded", ""):
            st, hdrs, _ = self.call(
                "POST",
                "/api/login",
                raw=json.dumps({"user": SYNTH_USER, "password": SYNTH_PASS}).encode("utf-8"),
                content_type=ct,
                ip=ip,
            )
            self.assertEqual(st, 415, ct)
            self.assert_guard_headers(hdrs)

        # 非法字段、非布尔 remember、非对象 JSON、超长或控制字符字段
        bad_payloads = [
            {"user": SYNTH_USER, "password": SYNTH_PASS, "role": "admin"},
            {"user": SYNTH_USER, "password": SYNTH_PASS, "remember": "false"},
            {"user": SYNTH_USER, "password": SYNTH_PASS, "remember": 1},
            {"user": SYNTH_USER, "password": SYNTH_PASS, "remember": None},
            {"user": 123, "password": SYNTH_PASS},
            {"user": SYNTH_USER, "password": ["list"]},
            {"user": "a" * 65, "password": SYNTH_PASS},
            {"user": "bad\nuser", "password": SYNTH_PASS},
            {"user": SYNTH_USER, "password": "p" * 513},
            {"user": SYNTH_USER, "password": "has\x00nul"},
            ["not", "a", "dict"],
            "raw-string",
        ]
        for payload in bad_payloads:
            st, hdrs, _ = self.call("POST", "/api/login", body=payload, ip=ip)
            self.assertEqual(st, 400, payload)
            self.assert_guard_headers(hdrs)

        # 上述格式错误不应消耗有效 IP 的登录限速额度
        st_ok, _, _ = self.call("POST", "/api/login", {"user": SYNTH_USER, "password": SYNTH_PASS}, ip=ip)
        self.assertEqual(st_ok, 200)

    def test_logout_body_validation(self):
        st_empty, _, _ = self.call("POST", "/api/logout")
        self.assertEqual(st_empty, 200)
        st_bad, _, _ = self.call("POST", "/api/logout", {"unexpected": True})
        self.assertEqual(st_bad, 400)
        st_ct, _, _ = self.call("POST", "/api/logout", raw=b"{}", content_type="text/plain")
        self.assertEqual(st_ct, 415)

    def test_request_size_and_smuggling_boundaries(self):
        host = f"127.0.0.1:{self.port}"
        # 超长 URL -> 414
        st, hdrs, _ = _raw_http(
            self.port,
            f"GET /api/state?{'a' * 600} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n".encode("ascii"),
        )
        self.assertEqual(st, 414)
        self.assert_guard_headers(hdrs)

        # 超大 Cookie 头 -> 431
        st, hdrs, _ = _raw_http(
            self.port,
            f"GET /api/auth HTTP/1.1\r\nHost: {host}\r\nCookie: a={'x' * 4200}\r\nConnection: close\r\n\r\n".encode("ascii"),
        )
        self.assertEqual(st, 431)
        self.assert_guard_headers(hdrs)

        # 过多请求头 -> 431
        many_headers = "".join(f"X-H-{i}: 1\r\n" for i in range(70))
        st, hdrs, _ = _raw_http(
            self.port,
            f"GET /api/auth HTTP/1.1\r\nHost: {host}\r\n{many_headers}Connection: close\r\n\r\n".encode("ascii"),
        )
        self.assertEqual(st, 431)
        self.assert_guard_headers(hdrs)

        # POST 使用 Transfer-Encoding: chunked -> 411
        st, hdrs, _ = _raw_http(
            self.port,
            (
                f"POST /api/login HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n"
                "Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n2\r\n{}\r\n0\r\n\r\n"
            ).encode("ascii"),
        )
        self.assertEqual(st, 411)
        self.assert_guard_headers(hdrs)

        # 重复 Content-Length -> 400
        st, hdrs, _ = _raw_http(
            self.port,
            (
                f"POST /api/login HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n"
                "Content-Length: 2\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"
            ).encode("ascii"),
        )
        self.assertEqual(st, 400)
        self.assert_guard_headers(hdrs)

        # 非法 Content-Length（带正号） -> 400
        st, hdrs, _ = _raw_http(
            self.port,
            (
                f"POST /api/login HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n"
                "Content-Length: +2\r\nConnection: close\r\n\r\n{}"
            ).encode("ascii"),
        )
        self.assertEqual(st, 400)
        self.assert_guard_headers(hdrs)

        # GET 带非零请求体 -> 400
        st, hdrs, _ = _raw_http(
            self.port,
            f"GET /api/auth HTTP/1.1\r\nHost: {host}\r\nContent-Length: 4\r\nConnection: close\r\n\r\ntest".encode("ascii"),
        )
        self.assertEqual(st, 400)
        self.assert_guard_headers(hdrs)

        # 非法 Host 头 -> 400
        st, hdrs, _ = _raw_http(
            self.port,
            b"GET /api/auth HTTP/1.1\r\nHost: evil.example/path\r\nConnection: close\r\n\r\n",
        )
        self.assertEqual(st, 400)
        self.assert_guard_headers(hdrs)

    # ---- 4. 登录限速与 IP 规范化 ----
    def test_rate_limit_canonicalizes_ipv4_mapped_and_ipv6_variants(self):
        # 4 次通过 ::ffff:203.0.113.80 失败 + 第 5 次通过 203.0.113.80 应命中同一桶触发 429
        for _ in range(4):
            st, _, _ = self.call("POST", "/api/login", {"user": SYNTH_USER, "password": "wrong"}, ip="::ffff:203.0.113.80")
            self.assertEqual(st, 401)
        st5, hdrs5, _ = self.call("POST", "/api/login", {"user": SYNTH_USER, "password": "wrong"}, ip="203.0.113.80")
        self.assertEqual(st5, 429)
        self.assertIn("retry-after", hdrs5)
        self.assert_guard_headers(hdrs5)

        # IPv6 不同书写形式共享同一限速桶
        for _ in range(4):
            st, _, _ = self.call("POST", "/api/login", {"user": SYNTH_USER, "password": "wrong"}, ip="2001:0db8:0000::0001")
            self.assertEqual(st, 401)
        st_v6, _, _ = self.call("POST", "/api/login", {"user": SYNTH_USER, "password": "wrong"}, ip="2001:db8::1")
        self.assertEqual(st_v6, 429)

    # ---- 5. 会话服务端注销与同源检查 ----
    def test_logout_revokes_session_token_server_side_only_for_that_session(self):
        cookie_a = self.login_cookie(ip="198.51.100.20")
        cookie_b = self.login_cookie(ip="198.51.100.20")
        self.assertNotEqual(cookie_a, cookie_b)
        self.assertEqual(self.call("GET", "/api/auth", cookie=cookie_a)[0], 204)
        self.assertEqual(self.call("GET", "/api/auth", cookie=cookie_b)[0], 204)

        st_out, hdrs_out, _ = self.call("POST", "/api/logout", {}, cookie=cookie_a)
        self.assertEqual(st_out, 200)
        self.assertIn("Max-Age=0", hdrs_out["set-cookie"])
        self.assertIn("Expires=Thu, 01 Jan 1970 00:00:00 GMT", hdrs_out["set-cookie"])

        # 重放已注销的 cookie_a 必须立即被拒（401），cookie_b 仍有效
        self.assertEqual(self.call("GET", "/api/auth", cookie=cookie_a)[0], 401)
        self.assertEqual(self.call("GET", "/api/state", cookie=cookie_a)[0], 401)
        self.assertEqual(self.call("GET", "/api/auth", cookie=cookie_b)[0], 204)

    def test_same_origin_enforcement_origin_referer_and_fetch_metadata(self):
        own_origin = f"https://127.0.0.1:{self.port}"
        cookie = self.login_cookie(ip="198.51.100.21")

        # 跨站 POST（Origin: null / 异源 Origin / 异源 Referer / Sec-Fetch-Site: cross-site & same-site）一律 403
        blocked_headers = [
            {"Origin": "null"},
            {"Origin": "https://evil.example"},
            {"Origin": own_origin + "/extra-path"},
            {"Referer": "https://evil.example/page"},
            {"Sec-Fetch-Site": "cross-site"},
            {"Sec-Fetch-Site": "same-site"},
        ]
        for extra in blocked_headers:
            st, hdrs, _ = self.call("POST", "/api/logout", {}, cookie=cookie, extra=extra)
            self.assertEqual(st, 403, extra)
            self.assert_guard_headers(hdrs)

        # 被 403 拦截的跨站退出不得注销当前会话
        self.assertEqual(self.call("GET", "/api/auth", cookie=cookie)[0], 204)

        # 跨站非导航 GET 私有接口被拒
        st_get, _, _ = self.call(
            "GET",
            "/api/state",
            cookie=cookie,
            extra={"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors"},
        )
        self.assertEqual(st_get, 403)

        # 同源 Referer + Sec-Fetch-Site: same-origin 放行
        st_ok, _, _ = self.call(
            "POST",
            "/api/logout",
            {},
            cookie=cookie,
            extra={"Referer": own_origin + "/?style=deep", "Sec-Fetch-Site": "same-origin"},
        )
        self.assertEqual(st_ok, 200)

    # ---- 6. 私有接口缓存与流式/压缩响应头 ----
    def test_private_api_headers_on_json_stream_and_gzip(self):
        cookie = self.login_cookie(ip="198.51.100.22")
        for path in ("/api/state", "/api/traffic/days", "/api/traffic/day?d=2026-10-01", "/api/metrics/day?d=2026-10-01"):
            st, hdrs, _ = self.call("GET", path, cookie=cookie)
            self.assertEqual(st, 200, path)
            self.assert_guard_headers(hdrs)

        st_gz, hdrs_gz, raw_gz = self.call(
            "GET",
            "/api/traffic/day?d=2026-10-01",
            cookie=cookie,
            extra={"Accept-Encoding": "gzip"},
        )
        self.assertEqual(st_gz, 200)
        self.assertEqual(hdrs_gz.get("content-encoding"), "gzip")
        self.assert_guard_headers(hdrs_gz)
        self.assertEqual(len(json.loads(gzip.decompress(raw_gz))["events"]), 1)


class GuardUnitAndStaticTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = _load_isolated_app()

    def test_resolve_client_ip_trusts_only_configured_proxies(self):
        self.assertEqual(self.app.resolve_client_ip("127.0.0.1", "203.0.113.5"), "203.0.113.5")
        self.assertEqual(self.app.resolve_client_ip("127.0.0.1", "::ffff:203.0.113.5"), "203.0.113.5")
        # 非受信任来源伪造 X-Real-IP 必须被忽略
        self.assertEqual(self.app.resolve_client_ip("198.51.100.99", "203.0.113.5"), "198.51.100.99")
        # 非法或含控制字符的 X-Real-IP 回退为对端地址
        self.assertEqual(self.app.resolve_client_ip("127.0.0.1", "203.0.113.5\r\nFAKE"), "127.0.0.1")
        self.assertEqual(self.app.resolve_client_ip("127.0.0.1", "not-an-ip"), "127.0.0.1")

    def test_session_rejects_non_int_exp_types(self):
        fake_auth = type("Fixed", (), {"get": staticmethod(lambda: {"user": "u", "ver": "0123456789ab"})})()
        fake_secret = type("Fixed", (), {"get": staticmethod(lambda: b"k" * 64)})()
        with mock.patch.object(self.app, "_auth", fake_auth), mock.patch.object(self.app, "_secret", fake_secret):
            for bad_exp in ("9999999999", 9999999999.5, True):
                payload = self.app.b64e(json.dumps({"u": "u", "exp": bad_exp, "v": "0123456789ab"}).encode("utf-8"))
                tok = payload + "." + self.app._sign(payload, b"k" * 64)
                self.assertIsNone(self.app.session_user(tok), bad_exp)

    def test_server_modules_have_no_raw_sql_or_demo_backdoor(self):
        sql_pat = re.compile(r"\b(?:sqlite3|pymysql|psycopg2?|sqlalchemy)\b|\bexecute\s*\(")
        for fn in sorted(os.listdir(SERVER_DIR)):
            if not fn.endswith(".py"):
                continue
            with open(os.path.join(SERVER_DIR, fn), encoding="utf-8") as fh:
                text = fh.read()
            self.assertIsNone(sql_pat.search(text), f"{fn} 不应包含未审计的 SQL 访问")

        with open(os.path.join(SERVER_DIR, "app.py"), encoding="utf-8") as fh:
            app_src = fh.read()
        for forbidden in ("TERRA_DEMO", "DEMO_MODE", "SHOWCASE_MODE", "demo_user", "bypass_auth"):
            self.assertNotIn(forbidden, app_src)

    def test_nginx_template_security_headers_and_inheritance(self):
        with open(NGINX_EXAMPLE, encoding="utf-8") as fh:
            text = fh.read()
        self.assertIn("server_tokens off;", text)
        self.assertIn("limit_req_zone $binary_remote_addr zone=terra_login:", text)
        self.assertIn("limit_req zone=terra_login", text)
        self.assertIn("limit_req_status 429;", text)
        self.assertIn("client_max_body_size 8k;", text)
        self.assertIn("proxy_no_cache 1;", text)
        self.assertIn("proxy_cache_bypass 1;", text)
        self.assertIn("location ~ /\\.", text)
        self.assertIn("expires -1;", text)

        for hdr in (
            "Strict-Transport-Security",
            "X-Content-Type-Options",
            "X-Frame-Options",
            "Referrer-Policy",
            "Permissions-Policy",
            "Cross-Origin-Opener-Policy",
            "Cross-Origin-Resource-Policy",
            "Content-Security-Policy",
        ):
            self.assertRegex(text, rf"add_header\s+{re.escape(hdr)}\b.*always;", hdr)
        self.assertIn("script-src 'self'", text)
        self.assertIn("object-src 'none'", text)
        self.assertIn("frame-ancestors 'none'", text)

        # 验证所有 add_header 仅位于 server 级，不得出现在任何 location 块内（保持继承不变量）
        in_location = False
        loc_depth = 0
        for line in text.splitlines():
            stripped = line.split("#", 1)[0].strip()
            if not stripped:
                continue
            if not in_location and stripped.startswith("location ") and "{" in stripped:
                in_location = True
                loc_depth = stripped.count("{") - stripped.count("}")
                if loc_depth <= 0:
                    in_location = False
                continue
            if in_location:
                self.assertNotIn("add_header", stripped, f"location 内禁止使用 add_header：{stripped}")
                loc_depth += stripped.count("{") - stripped.count("}")
                if loc_depth <= 0:
                    in_location = False


if __name__ == "__main__":
    unittest.main()
