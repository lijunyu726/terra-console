"""app.py 与 set_password.py 的测试：用临时目录里的 auth.json / secret / state.json，起一个真实的 app 子进程来测。

运行：python3 -m unittest discover -s tests -v
"""
import gzip
import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest

SERVER_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server")
sys.path.insert(0, SERVER_DIR)

import set_password  # noqa: E402

USER, PASSWORD = "lantern", "correct horse battery staple"

STATE = {
    "ts": 1792591311,
    "sites": [{"name": "www", "state": "ok", "code": 200, "ms": 53, "err": "", "cert_days": 62, "req": 787,
               "ips": 64, "deps": [{"name": "web-app", "ok": True, "up_days": 1}], "down_since": None}],
    "server": {"uptime_days": 9, "cpu": 7, "mem": {"used": 1, "total": 2}, "disk": {"used": 3, "total": 4},
               "load1": 0.12, "swap_pct": 0, "procs": 180},
    "net": {"rx_bps": 10, "tx_bps": 20, "rx_total": 30, "tx_total": 40, "tcp": 12, "ssh_fail_today": 5},
    "biz": {"ts": 1792591300},
}


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class AppTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        d = cls.tmp.name
        cls.auth_path = os.path.join(d, "auth.json")
        cls.secret_path = os.path.join(d, "secret")
        cls.state_path = os.path.join(d, "state.json")
        with open(cls.secret_path, "w") as f:
            f.write(os.urandom(32).hex() + "\n")
        set_password.write_auth(set_password.make_record(USER, PASSWORD), cls.auth_path)
        with open(cls.state_path, "w") as f:
            json.dump(STATE, f)
        # 访问流水：一天已压缩的旧日子、今天的日文件（最后半行还没写完）和 days.json
        cls.traffic_dir = os.path.join(d, "traffic")
        os.makedirs(cls.traffic_dir)
        with gzip.open(os.path.join(cls.traffic_dir, "2026-10-01.jsonl.gz"), "wb") as f:
            f.write(b'{"t":1,"v":1}\n{"t":2,"v":2}\n')
        with open(os.path.join(cls.traffic_dir, "days.json"), "w") as f:
            json.dump({"updated": 1, "days": {"2026-10-01": {"req": 2}}}, f)
        with open(os.path.join(cls.traffic_dir, ".today.json"), "w") as f:
            f.write('{"salt":"secret"}')
        # CPU / 内存历史：一天两点，外加一行坏的（正在写的半行）
        cls.metrics_dir = os.path.join(d, "metrics")
        os.makedirs(cls.metrics_dir)
        with open(os.path.join(cls.metrics_dir, "2026-10-01.jsonl"), "w") as f:
            f.write('{"t":100,"cpu":7,"mem":65}\n{"t":130,"cpu":12,"mem":66,"rx":900,"tx":40}\n{"t":145,"cpu":3,"mem":66,"ld":0.5,"ior":10,"iow":20,"sw":57}\n{"t":160,"cp')
        cls.log_path = os.path.join(d, "app.log")
        cls.log_file = open(cls.log_path, "wb")
        cls.port = free_port()
        env = dict(os.environ, TERRA_AUTH_FILE=cls.auth_path, TERRA_SECRET_FILE=cls.secret_path,
                   TERRA_STATE_FILE=cls.state_path, TERRA_PORT=str(cls.port),
                   TERRA_TRAFFIC_DIR=cls.traffic_dir, TERRA_METRICS_DIR=cls.metrics_dir)
        cls.proc = subprocess.Popen([sys.executable, os.path.join(SERVER_DIR, "app.py")], env=env,
                                    stdout=subprocess.DEVNULL, stderr=cls.log_file)
        deadline = time.time() + 10
        while time.time() < deadline:
            try:
                socket.create_connection(("127.0.0.1", cls.port), timeout=0.2).close()
                break
            except OSError:
                time.sleep(0.05)
        else:
            cls.proc.kill()
            raise RuntimeError("app 没有启动：" + open(cls.log_path, encoding="utf-8").read())
        # 在测试进程里也用同一份配置加载 app 模块，用来造过期 / 伪造的会话
        os.environ.update(TERRA_AUTH_FILE=cls.auth_path, TERRA_SECRET_FILE=cls.secret_path,
                          TERRA_STATE_FILE=cls.state_path, TERRA_TRAFFIC_DIR=cls.traffic_dir)
        import app
        cls.app = app
        cls.today = app.today_str()
        with open(os.path.join(cls.traffic_dir, cls.today + ".jsonl"), "wb") as f:
            f.write(b'{"t":10,"v":1}\n{"t":11,"v":2}\n{"t":12,"v"')

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(5)
        cls.log_file.close()
        cls.tmp.cleanup()

    # ---- 工具 ----
    def call(self, method, path, body=None, cookie=None, ip="203.0.113.1", raw=None, extra=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"X-Real-IP": ip, **(extra or {})}
        if cookie:
            headers["Cookie"] = cookie
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        if data is not None:
            headers["Content-Type"] = "application/json"
        conn.request(method, path, body=data, headers=headers)
        r = conn.getresponse()
        text = r.read().decode()
        conn.close()
        return r.status, dict((k.lower(), v) for k, v in r.getheaders()), text

    def login(self, password=PASSWORD, remember=False, ip="203.0.113.1", user=USER):
        return self.call("POST", "/api/login", {"user": user, "password": password, "remember": remember}, ip=ip)

    def session_cookie(self, remember=False, ip="198.51.100.7"):
        status, headers, _ = self.login(remember=remember, ip=ip)
        self.assertEqual(status, 200)
        return headers["set-cookie"].split(";", 1)[0]

    # ---- 用例 ----
    def test_auth_without_session_is_401(self):
        self.assertEqual(self.call("GET", "/api/auth")[0], 401)
        self.assertEqual(self.call("GET", "/api/auth", cookie="terra_session=garbage")[0], 401)
        self.assertEqual(self.call("GET", "/api/auth", cookie="other=1; terra_session=a.b.c")[0], 401)

    def test_wrong_password_is_401(self):
        status, headers, text = self.login(password="nope", ip="203.0.113.20")
        self.assertEqual(status, 401)
        self.assertEqual(json.loads(text), {"ok": False, "error": "账号或密码不对"})
        self.assertNotIn("set-cookie", headers)
        status, _, _ = self.login(user="someone", ip="203.0.113.20")
        self.assertEqual(status, 401)

    def test_rate_limit_locks_after_five_failures(self):
        ip = "203.0.113.50"
        for _ in range(4):
            self.assertEqual(self.login(password="nope", ip=ip)[0], 401)
        status, headers, text = self.login(password="nope", ip=ip)
        self.assertEqual(status, 429)
        body = json.loads(text)
        self.assertEqual(body["error"], "试错太多次了，10 分钟后再来")
        self.assertFalse(body["ok"])
        self.assertTrue(590 <= body["retry_after"] <= 600, body)
        self.assertEqual(headers["retry-after"], str(body["retry_after"]))
        # 锁定期间正确口令也不行；别的 IP 不受影响
        self.assertEqual(self.login(ip=ip)[0], 429)
        self.assertEqual(self.login(ip="203.0.113.51")[0], 200)

    def test_success_resets_failure_count(self):
        ip = "203.0.113.60"
        for _ in range(4):
            self.assertEqual(self.login(password="nope", ip=ip)[0], 401)
        self.assertEqual(self.login(ip=ip)[0], 200)
        for _ in range(4):
            self.assertEqual(self.login(password="nope", ip=ip)[0], 401)

    def test_rate_limit_holds_under_concurrency(self):
        # 同一 IP 同时打进来 12 个错口令：最多 5 个能走到比对口令（其中至多 4 个回 401），其余直接 429
        ip, codes = "203.0.113.70", []
        threads = [threading.Thread(target=lambda: codes.append(self.login(password="nope", ip=ip)[0]))
                   for _ in range(12)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertLessEqual(set(codes), {401, 429})
        self.assertLessEqual(codes.count(401), 4)
        self.assertGreaterEqual(codes.count(429), 8)
        self.assertEqual(self.login(ip=ip)[0], 429)

    def test_limiter_counts_attempt_before_hashing(self):
        lim, ip = self.app.Limiter(), "203.0.113.71"
        self.assertEqual([lim.begin(ip, now=100.0) for _ in range(5)], [0] * 5)
        self.assertEqual(lim.begin(ip, now=100.0), 600)
        lim.success(ip)  # 第 5 次其实是对的：解锁，计数清零
        self.assertEqual(lim.begin(ip, now=100.0), 0)

    def test_cross_site_post_is_refused(self):
        status, _, _ = self.call("POST", "/api/logout", {}, extra={"Origin": "https://evil.example"})
        self.assertEqual(status, 403)
        status, _, _ = self.call("POST", "/api/login", {"user": USER, "password": PASSWORD},
                                 ip="203.0.113.72", extra={"Origin": "https://evil.example"})
        self.assertEqual(status, 403)
        own = "https://127.0.0.1:%d" % self.port  # http.client 发的 Host 是 127.0.0.1:端口
        self.assertEqual(self.call("POST", "/api/logout", {}, extra={"Origin": own})[0], 200)

    def test_login_sets_cookie_and_auth_204(self):
        status, headers, text = self.login(ip="198.51.100.1")
        self.assertEqual((status, json.loads(text)), (200, {"ok": True}))
        c = headers["set-cookie"]
        for attr in ("HttpOnly", "Secure", "SameSite=Lax", "Path=/"):
            self.assertIn(attr, c)
        self.assertNotIn("Max-Age", c)  # 不勾“记住我”：浏览器会话 cookie，服务端 12 小时过期
        self.assertTrue(c.startswith("terra_session="))
        cookie = c.split(";", 1)[0]
        status, headers, _ = self.call("GET", "/api/auth", cookie=cookie)
        self.assertEqual(status, 204)
        self.assertEqual(headers.get("cache-control"), "no-store")
        exp = json.loads(self.app.b64d(cookie.split("=", 1)[1].split(".")[0]))["exp"]
        self.assertAlmostEqual(exp - time.time(), 12 * 3600, delta=30)

    def test_remember_me_is_30_days(self):
        status, headers, _ = self.login(remember=True, ip="198.51.100.2")
        self.assertEqual(status, 200)
        self.assertIn("Max-Age=2592000", headers["set-cookie"])
        token = headers["set-cookie"].split(";", 1)[0].split("=", 1)[1]
        exp = json.loads(self.app.b64d(token.split(".")[0]))["exp"]
        self.assertAlmostEqual(exp - time.time(), 30 * 86400, delta=30)

    def test_state_requires_session_and_returns_file_plus_now(self):
        status, _, text = self.call("GET", "/api/state")
        self.assertEqual(status, 401)
        self.assertFalse(json.loads(text)["ok"])
        cookie = self.session_cookie()
        status, headers, text = self.call("GET", "/api/state", cookie=cookie)
        self.assertEqual(status, 200)
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertTrue(headers["content-type"].startswith("application/json"))
        got = json.loads(text)
        now = got.pop("now")
        self.assertAlmostEqual(now, time.time(), delta=5)
        self.assertEqual(got, STATE)

    def test_state_missing_or_broken_file_gives_nulls(self):
        cookie = self.session_cookie()
        hidden = self.state_path + ".hidden"
        os.rename(self.state_path, hidden)
        try:
            status, _, text = self.call("GET", "/api/state", cookie=cookie)
            self.assertEqual(status, 200)
            got = json.loads(text)
            self.assertEqual({k: got[k] for k in ("ts", "sites", "server", "net", "biz")},
                             dict.fromkeys(("ts", "sites", "server", "net", "biz")))
            self.assertIsInstance(got["now"], int)
            with open(self.state_path, "w") as f:
                f.write("{half")
            status, _, text = self.call("GET", "/api/state", cookie=cookie)
            self.assertEqual(status, 200)
            self.assertIsNone(json.loads(text)["sites"])
        finally:
            os.replace(hidden, self.state_path)

    def test_traffic_requires_session(self):
        for path in ("/api/traffic/days", "/api/traffic/day?d=2026-10-01", "/api/traffic/live"):
            self.assertEqual(self.call("GET", path)[0], 401, path)
            self.assertEqual(self.call("POST", path, {})[0], 405, path)

    def test_traffic_days_and_old_day(self):
        cookie = self.session_cookie()
        status, _, text = self.call("GET", "/api/traffic/days", cookie=cookie)
        self.assertEqual((status, json.loads(text)["days"]), (200, {"2026-10-01": {"req": 2}}))
        status, _, text = self.call("GET", "/api/traffic/day?d=2026-10-01", cookie=cookie)
        got = json.loads(text)
        self.assertEqual((got["day"], got["events"], got["cursor"]), ("2026-10-01", [{"t": 1, "v": 1}, {"t": 2, "v": 2}], None))
        got = json.loads(self.call("GET", "/api/traffic/day?d=2026-01-01", cookie=cookie)[2])
        self.assertEqual(got["events"], [])

    def test_metrics_day(self):
        self.assertEqual(self.call("GET", "/api/metrics/day?d=2026-10-01")[0], 401)
        self.assertEqual(self.call("POST", "/api/metrics/day", {})[0], 405)
        cookie = self.session_cookie()
        got = json.loads(self.call("GET", "/api/metrics/day?d=2026-10-01", cookie=cookie)[2])
        self.assertEqual(got, {"day": "2026-10-01", "points": [[100, 7, 65], [130, 12, 66, 900, 40],
                                                           [145, 3, 66, None, None, 0.5, 10, 20, 57]]})  # 坏行跳过
        got = json.loads(self.call("GET", "/api/metrics/day?d=2026-01-01", cookie=cookie)[2])
        self.assertEqual(got["points"], [])
        for q in ("", "?d=..%2F.today", "?d=2026-10-1"):
            self.assertEqual(self.call("GET", "/api/metrics/day" + q, cookie=cookie)[0], 400, q)

    def test_traffic_bad_day_is_400(self):
        cookie = self.session_cookie()
        for q in ("", "?d=..%2F.today", "?d=.today", "?d=2026-10-1", "?d=2026-10-01%00"):
            self.assertEqual(self.call("GET", "/api/traffic/day" + q, cookie=cookie)[0], 400, q)
        text = self.call("GET", "/api/traffic/live?cursor=..%2F.today%3A0", cookie=cookie)[2]
        self.assertNotIn("secret", text)

    def test_traffic_today_then_live(self):
        cookie = self.session_cookie()
        got = json.loads(self.call("GET", "/api/traffic/day?d=" + self.today, cookie=cookie)[2])
        self.assertEqual(len(got["events"]), 2)  # 写了一半的第三行不给
        cursor = got["cursor"]
        live = json.loads(self.call("GET", "/api/traffic/live?cursor=" + cursor, cookie=cookie)[2])
        self.assertEqual((live["events"], live["cursor"]), ([], cursor))
        path = os.path.join(self.traffic_dir, self.today + ".jsonl")
        with open(path, "ab") as f:
            f.write(b':3}\n')
        live = json.loads(self.call("GET", "/api/traffic/live?cursor=" + cursor, cookie=cookie)[2])
        self.assertEqual(live["events"], [{"t": 12, "v": 3}])
        self.assertAlmostEqual(live["now"], time.time(), delta=5)
        # 没给 cursor：从现在开始，不回放今天已有的
        live = json.loads(self.call("GET", "/api/traffic/live", cookie=cookie)[2])
        self.assertEqual(live["events"], [])
        self.assertEqual(live["cursor"], "%s:%d" % (self.today, os.path.getsize(path)))

    def test_traffic_live_moves_past_finished_day(self):
        got = json.loads(self.app.traffic_live("2026-10-01:0"))
        self.assertEqual(len(got["events"]), 2)
        self.assertEqual(got["cursor"], "2026-10-02:0")

    def test_traffic_gzip(self):
        cookie = self.session_cookie()
        path = os.path.join(self.traffic_dir, "2026-10-02.jsonl")
        with open(path, "w") as f:
            f.write(('{"t":1,"site":"www","city":"上海"}\n') * 200)
        try:
            status, headers, _ = self.call("GET", "/api/traffic/day?d=2026-10-02", cookie=cookie)
            self.assertNotIn("content-encoding", headers)
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            conn.request("GET", "/api/traffic/day?d=2026-10-02", headers={"Cookie": cookie, "Accept-Encoding": "gzip"})
            r = conn.getresponse()
            body = r.read()
            conn.close()
            self.assertEqual(r.getheader("Content-Encoding"), "gzip")
            self.assertEqual(len(json.loads(gzip.decompress(body))["events"]), 200)
        finally:
            os.remove(path)

    def test_tampered_cookie_is_rejected(self):
        token = self.session_cookie().split("=", 1)[1]
        payload, sig = token.split(".")
        # 改 payload（把用户名换掉、过期时间拉长）但保留原签名
        forged = json.loads(self.app.b64d(payload))
        forged["exp"] += 10 ** 6
        bad_payload = self.app.b64e(json.dumps(forged, separators=(",", ":")).encode())
        # 改签名的一个字符
        bad_sig = ("A" if sig[0] != "A" else "B") + sig[1:]
        for t in (bad_payload + "." + sig, payload + "." + bad_sig, payload, token + "x", "." + sig, "\u00e9t\u00e9.\u00fc"):
            self.assertEqual(self.call("GET", "/api/auth", cookie="terra_session=" + t)[0], 401, t)
            self.assertEqual(self.call("GET", "/api/state", cookie="terra_session=" + t)[0], 401, t)
        # 用另一把密钥签的会话也不行
        import hashlib
        import hmac
        other = self.app.b64e(hmac.new(b"x" * 64, payload.encode(), hashlib.sha256).digest())
        self.assertEqual(self.call("GET", "/api/auth", cookie="terra_session=%s.%s" % (payload, other))[0], 401)
        # 原样的还有效
        self.assertEqual(self.call("GET", "/api/auth", cookie="terra_session=" + token)[0], 204)

    def test_expired_cookie_is_rejected(self):
        expired = self.app.make_session(USER, -5)
        self.assertEqual(self.call("GET", "/api/auth", cookie="terra_session=" + expired)[0], 401)
        fresh = self.app.make_session(USER, 60)  # 同一把密钥造的未过期会话可用，说明上面是因为过期才被拒
        self.assertEqual(self.call("GET", "/api/auth", cookie="terra_session=" + fresh)[0], 204)

    def test_logout_clears_cookie(self):
        status, headers, text = self.call("POST", "/api/logout", {})
        self.assertEqual((status, json.loads(text)), (200, {"ok": True}))
        self.assertTrue(headers["set-cookie"].startswith("terra_session=;"))
        self.assertIn("Max-Age=0", headers["set-cookie"])

    def test_bad_requests(self):
        self.assertEqual(self.call("POST", "/api/login", raw=b"{not json", ip="192.0.2.9")[0], 400)
        self.assertEqual(self.call("POST", "/api/login", {"user": USER}, ip="192.0.2.9")[0], 400)
        self.assertEqual(self.call("POST", "/api/login", raw=b"x" * 5000, ip="192.0.2.9")[0], 413)
        self.assertEqual(self.call("GET", "/api/login")[0], 405)
        self.assertEqual(self.call("POST", "/api/state", {})[0], 405)
        self.assertEqual(self.call("GET", "/api/nope")[0], 404)
        # 这些都不算口令错误，不触发限速
        self.assertEqual(self.login(ip="192.0.2.9")[0], 200)

    def test_traffic_day_streaming_http10_http11_gzip_and_gz_file(self):
        # P1-07：验证流式 /api/traffic/day 在大块切分、.gz 归档、HTTP/1.1 chunked+gzip 与 HTTP/1.0 反代下完全一致
        import gzip as _gzip
        import socket as _socket

        day_plain = "2026-10-05"
        day_gz = "2026-10-06"
        traffic_dir = os.path.join(self.tmp.name, "traffic")
        lines = "".join(json.dumps({"t": 1000 + i, "v": i, "s": "shop"}, separators=(",", ":")) + "\n" for i in range(120))
        with open(os.path.join(traffic_dir, day_plain + ".jsonl"), "wb") as f:
            f.write(lines.encode("utf-8") + b'{"t":9999,"half":')  # 末尾故意放半行
        with _gzip.open(os.path.join(traffic_dir, day_gz + ".jsonl.gz"), "wb") as f:
            f.write(lines.encode("utf-8"))

        # 1. HTTP/1.1 + gzip（http.client 自动解 chunked，手动解 gzip）
        cookie = self.session_cookie(ip="198.51.100.71")
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.request("GET", f"/api/traffic/day?d={day_plain}", headers={"Cookie": cookie, "Accept-Encoding": "gzip", "X-Real-IP": "198.51.100.71"})
        resp = conn.getresponse()
        raw_body = resp.read()
        hdrs = {k.lower(): v for k, v in resp.getheaders()}
        conn.close()
        self.assertEqual(resp.status, 200)
        self.assertEqual(hdrs.get("content-encoding"), "gzip")
        parsed = json.loads(_gzip.decompress(raw_body).decode("utf-8"))
        self.assertEqual(parsed["day"], day_plain)
        self.assertEqual(len(parsed["events"]), 120)
        self.assertEqual(parsed["events"][-1]["v"], 119)

        # 2. .jsonl.gz 归档文件同样流式返回 120 条
        st2, _, body2 = self.call("GET", f"/api/traffic/day?d={day_gz}", cookie=cookie)
        self.assertEqual(st2, 200)
        self.assertEqual(len(json.loads(body2)["events"]), 120)

        # 3. 原始 HTTP/1.0（模拟 Nginx 默认无 proxy_http_version 1.1）：不得输出 chunked 长度前缀
        with _socket.create_connection(("127.0.0.1", self.port), timeout=10) as sock:
            req = (f"GET /api/traffic/day?d={day_plain} HTTP/1.0\r\nHost: 127.0.0.1\r\n"
                   f"Cookie: {cookie}\r\nX-Real-IP: 198.51.100.71\r\n\r\n").encode("ascii")
            sock.sendall(req)
            chunks = []
            while True:
                b = sock.recv(4096)
                if not b:
                    break
                chunks.append(b)
        raw_http = b"".join(chunks)
        head, _, body10 = raw_http.partition(b"\r\n\r\n")
        self.assertIn(b"200 OK", head)
        self.assertNotIn(b"Transfer-Encoding: chunked", head)
        parsed10 = json.loads(body10.decode("utf-8"))
        self.assertEqual(len(parsed10["events"]), 120)

    def test_zz_password_change_invalidates_sessions(self):
        # 名字带 zz：unittest 按字母序跑，这个会改 auth.json，放最后
        cookie = self.session_cookie(ip="198.51.100.30")
        self.assertEqual(self.call("GET", "/api/auth", cookie=cookie)[0], 204)
        env = dict(os.environ, TC_CONSOLE_AUTH=self.auth_path)
        r = subprocess.run([sys.executable, os.path.join(SERVER_DIR, "set_password.py"), USER],
                           input="new secret phrase\n", text=True, capture_output=True, env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("new secret phrase", r.stdout + r.stderr)
        self.assertEqual(os.stat(self.auth_path).st_mode & 0o777, 0o600)
        self.assertEqual(self.call("GET", "/api/auth", cookie=cookie)[0], 401)
        self.assertEqual(self.login(ip="198.51.100.30")[0], 401)
        status, _, _ = self.login(password="new secret phrase", ip="198.51.100.31")
        self.assertEqual(status, 200)

    def test_zz_log_has_no_secrets(self):
        self.login(password="hunter2-should-not-be-logged", ip="198.51.100.40")
        cookie = self.session_cookie(ip="198.51.100.41")
        self.call("GET", "/api/state", cookie=cookie)
        time.sleep(0.2)
        with open(self.log_path, encoding="utf-8") as f:
            out = f.read()
        self.assertIn("/api/state", out)
        self.assertNotIn("hunter2", out)
        self.assertNotIn(cookie.split("=", 1)[1][:20], out)


class SetPasswordTest(unittest.TestCase):
    def test_record_format_and_iterations(self):
        rec = set_password.make_record("u", "p")
        self.assertEqual(set(rec), {"user", "salt", "iterations", "hash"})
        self.assertGreaterEqual(rec["iterations"], 310000)
        self.assertEqual(len(bytes.fromhex(rec["salt"])), 16)
        self.assertEqual(len(bytes.fromhex(rec["hash"])), 32)
        self.assertNotEqual(set_password.make_record("u", "p")["salt"], rec["salt"])

    def test_empty_password_refused(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "auth.json")
            r = subprocess.run([sys.executable, os.path.join(SERVER_DIR, "set_password.py"), "u"],
                               input="\n", text=True, capture_output=True,
                               env=dict(os.environ, TC_CONSOLE_AUTH=path))
            self.assertNotEqual(r.returncode, 0)
            self.assertFalse(os.path.exists(path))

    def test_needs_exactly_one_argument(self):
        r = subprocess.run([sys.executable, os.path.join(SERVER_DIR, "set_password.py"), "u", "pw"],
                           input="x\n", text=True, capture_output=True)
        self.assertNotEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main()
