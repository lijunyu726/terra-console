#!/usr/bin/env python3
"""面板的本地开发服务器：只用标准库，不要登录。

  python3 tools/globe/dev.py                     # http://127.0.0.1:8899/
  python3 tools/globe/dev.py --sim 2026-10-23    # 模拟实时：把那天的事件按“同一钟点”平移到今天，边走边写
  python3 tools/globe/dev.py --sim 2026-10-23 --at 14:30   # 同上，但让那天的 14:30 对上“现在”（傍晚没什么人时用）
  python3 tools/globe/dev.py --lock              # 模拟没登录：接口回 401，页面锁着；用测试账号 dev / 密码 dev 登录

提供：
  web/ 下的静态文件（带和线上一样的 CSP 头，内联脚本之类的问题在本地就能看出来）
  GET /api/state           读 --state（默认 scratch/state.json），加上 now
  GET /api/traffic/days    直接用 server/app.py 的 traffic_days / traffic_day / traffic_live，
  GET /api/traffic/day     TC_CONSOLE_TRAFFIC 指到 --traffic（默认 scratch/traffic）
  GET /api/traffic/live
  GET /api/metrics/day     app.metrics_day，TC_CONSOLE_METRICS 指到 --metrics（默认 scratch/metrics）

--lock：除了 /api/login、/api/logout，接口没有 tcdev=1 这个 cookie 时一律回 401；POST /api/login 账号密码都是 dev 才给 cookie，
密码填 bad-lock 回 429（看“试错太多”的样子），别的回 401。只在本机测试用。

--sim DAY：在 scratch/sim-traffic/ 里另建一份 traffic 目录（每次启动清空重建）：别的日子链接到原目录，
今天的文件由 DAY 的事件平移（t 加上两天 0 点之差）得到——启动时先写入“现在”之前的部分，之后每秒把到点的追加进去，
实时接口就能真的读到新事件。--at HH:MM 让那天的这个钟点对上“现在”（平移后落在今天 0 点之前的丢掉）。scratch/ 在 .gitignore 里，生成的东西不会被提交。
"""
import argparse
import datetime
import gzip
import json
import os
import shutil
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WEB = os.path.join(ROOT, "web")
TZ = datetime.timezone(datetime.timedelta(hours=8))
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
       "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


def day_start(d):
    return int(datetime.datetime.fromisoformat(d).replace(tzinfo=TZ).timestamp())


def read_day(src, d):
    p = os.path.join(src, d + ".jsonl")
    if os.path.exists(p):
        with open(p, "rb") as fh:
            raw = fh.read()
    else:
        with gzip.open(p + ".gz", "rb") as fh:
            raw = fh.read()
    return [json.loads(x) for x in raw.splitlines() if x.strip()]


def start_sim(src, day, at=None):
    """建模拟目录，返回它的路径；后台线程每秒把到点的事件追加进今天的文件。"""
    out = os.path.join(ROOT, "scratch", "sim-traffic")
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    today = datetime.datetime.now(TZ).strftime("%Y-%m-%d")
    for name in os.listdir(src):
        if name.startswith(today) or name.startswith("."):
            continue
        os.symlink(os.path.join(src, name), os.path.join(out, name))
    if at:
        hms = [int(x) for x in at.split(":")] + [0]
        shift = int(time.time()) - (day_start(day) + hms[0] * 3600 + hms[1] * 60 + hms[2])
    else:
        shift = day_start(today) - day_start(day)
    evs = sorted(read_day(src, day), key=lambda e: e["t"])
    for e in evs:
        e["t"] += shift
    evs = [e for e in evs if e["t"] >= day_start(today)]
    path = os.path.join(out, today + ".jsonl")
    now = time.time()
    i = 0
    with open(path, "w", encoding="utf-8") as fh:
        while i < len(evs) and evs[i]["t"] <= now:
            fh.write(json.dumps(evs[i], ensure_ascii=False, separators=(",", ":")) + "\n")
            i += 1
    sys.stderr.write("模拟实时：%s 的 %d 条事件平移到今天，已写入 %d 条，之后到点追加\n" % (day, len(evs), i))

    def run():
        nonlocal i
        while i < len(evs):
            time.sleep(1)
            now = time.time()
            lines = []
            while i < len(evs) and evs[i]["t"] <= now:
                lines.append(json.dumps(evs[i], ensure_ascii=False, separators=(",", ":")) + "\n")
                i += 1
            if lines:
                with open(path, "a", encoding="utf-8") as fh:
                    fh.write("".join(lines))

    threading.Thread(target=run, daemon=True).start()
    return out


def main():
    ap = argparse.ArgumentParser(description="面板本地开发服务器")
    ap.add_argument("--port", type=int, default=8899)
    ap.add_argument("--traffic", default=os.path.join(ROOT, "scratch", "traffic"))
    ap.add_argument("--metrics", default=os.path.join(ROOT, "scratch", "metrics"))
    ap.add_argument("--state", default=os.path.join(ROOT, "scratch", "state.json"))
    ap.add_argument("--sim", metavar="YYYY-MM-DD", help="把这一天的事件按同一钟点平移到今天，模拟实时")
    ap.add_argument("--at", metavar="HH:MM[:SS]", help="配合 --sim：让那天的这个钟点对上现在")
    ap.add_argument("--lock", action="store_true", help="模拟没登录（测试账号 dev / dev）")
    a = ap.parse_args()

    traffic = start_sim(a.traffic, a.sim, a.at) if a.sim else a.traffic
    os.environ["TC_CONSOLE_TRAFFIC"] = traffic          # app.py 在导入时读这个
    os.environ["TC_CONSOLE_METRICS"] = a.metrics
    sys.path.insert(0, os.path.join(ROOT, "server"))
    import app  # noqa: E402

    class H(SimpleHTTPRequestHandler):
        extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript", ".bin": "application/octet-stream"}

        def __init__(self, *args, **kw):
            super().__init__(*args, directory=WEB, **kw)

        def end_headers(self):
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, fmt, *args):
            if not self.path.startswith("/api/traffic/live"):
                sys.stderr.write("%s\n" % (fmt % args))

        def send_raw(self, raw, code=200):
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def authed(self):
            return not a.lock or "tcdev=1" in (self.headers.get("Cookie") or "")

        def do_POST(self):
            u = urlsplit(self.path)
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if u.path == "/api/login":
                try:
                    req = json.loads(body or b"{}")
                except ValueError:
                    req = {}
                if req.get("password") == "bad-lock":
                    return self.send_raw('{"ok":false,"error":"试错太多次了，过一会儿再来。","retry_after":600}'.encode("utf-8"), 429)
                if req.get("user") == "dev" and req.get("password") == "dev":
                    self.send_response(200)
                    self.send_header("Set-Cookie", "tcdev=1; Path=/; SameSite=Lax")
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.end_headers()
                    return self.wfile.write(b'{"ok":true}')
                return self.send_raw('{"ok":false,"error":"账号或密码不对"}'.encode("utf-8"), 401)
            if u.path == "/api/logout":
                self.send_response(200)
                self.send_header("Set-Cookie", "tcdev=; Path=/; Max-Age=0")
                self.end_headers()
                return
            return self.send_raw(b'{"ok":false,"error":"not found"}', 404)

        def do_GET(self):
            u = urlsplit(self.path)
            q = dict(x.split("=", 1) for x in u.query.split("&") if "=" in x)
            if u.path.startswith("/api/") and not self.authed():
                return self.send_raw('{"ok":false,"error":"未登录"}'.encode("utf-8"), 401)
            if u.path == "/api/state":
                try:
                    with open(a.state, encoding="utf-8") as fh:
                        st = json.load(fh)
                except (OSError, ValueError):
                    st = {k: None for k in app.STATE_KEYS}
                st["now"] = int(time.time())
                return self.send_raw(json.dumps(st, ensure_ascii=False).encode("utf-8"))
            if u.path == "/api/traffic/days":
                return self.send_raw(app.traffic_days())
            if u.path == "/api/traffic/day":
                d = q.get("d", "")
                if not app.DAY_RE.match(d):
                    return self.send_raw(b'{"ok":false,"error":"d"}', 400)
                return self.send_raw(app.traffic_day(d))
            if u.path == "/api/metrics/day":
                d = q.get("d", "")
                if not app.DAY_RE.match(d):
                    return self.send_raw(b'{"ok":false,"error":"d"}', 400)
                return self.send_raw(app.metrics_day(d))
            if u.path == "/api/traffic/live":
                from urllib.parse import unquote
                return self.send_raw(app.traffic_live(unquote(q.get("cursor", ""))))
            if u.path.startswith("/api/"):
                return self.send_raw(b'{"ok":false,"error":"not found"}', 404)
            return super().do_GET()

    srv = ThreadingHTTPServer(("127.0.0.1", a.port), H)
    sys.stderr.write("http://127.0.0.1:%d/globe/   traffic=%s\n" % (a.port, traffic))
    srv.serve_forever()


if __name__ == "__main__":
    main()
