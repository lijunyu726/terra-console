"""traffic.py、mmdb.py 和 collect.py 宕机记录的测试。不需要真实的 IP 库：mmdb 用现场造的迷你库，traffic 用假的 Geo。

运行：python3 -m unittest discover -s tests -v
"""
import gzip
import json
import os
import struct
import sys
import tempfile
import unittest

SERVER_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server")
sys.path.insert(0, SERVER_DIR)

import collect  # noqa: E402
import mmdb  # noqa: E402
import traffic  # noqa: E402


# ---------- 造一个最小的 MaxMind DB ----------

def enc(v):
    if isinstance(v, bool):
        return bytes([0, 14 - 7]) if not v else bytes([1, 14 - 7])  # 扩展类型：ctrl 低位是值，下一字节是类型-7
    if isinstance(v, str):
        b = v.encode()
        if 29 <= len(b) < 285:
            return bytes([(2 << 5) | 29, len(b) - 29]) + b
        return bytes([(2 << 5) | len(b)]) + b
    if isinstance(v, float):
        return bytes([(3 << 5) | 8]) + struct.pack(">d", v)
    if isinstance(v, int):
        b = v.to_bytes(4, "big").lstrip(b"\0") or b""
        return bytes([(6 << 5) | len(b)]) + b
    if isinstance(v, list):
        return bytes([len(v), 11 - 7]) + b"".join(enc(x) for x in v)
    if isinstance(v, dict):
        return bytes([(7 << 5) | len(v)]) + b"".join(enc(k) + enc(x) for k, x in v.items())
    raise TypeError(v)


def build_mmdb(path, record):
    """IPv4 库，只有一个节点：0.0.0.0/1 指向 record，128.0.0.0/1 没有数据。record_size 24。"""
    nodes = 1
    tree = (nodes + 16).to_bytes(3, "big") + nodes.to_bytes(3, "big")
    meta = {"node_count": nodes, "record_size": 24, "ip_version": 4, "database_type": "test"}
    with open(path, "wb") as f:
        f.write(tree + b"\0" * 16 + enc(record) + b"\xab\xcd\xefMaxMind.com" + enc(meta))


class MmdbTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.tmp.name, "t.mmdb")
        build_mmdb(self.path, {"city": {"names": {"en": "Hangzhou", "zh-CN": "杭州"}},
                               "location": {"latitude": 30.29, "longitude": 120.16},
                               "tags": ["a", "b"], "eu": False})
        self.r = mmdb.Reader(self.path)

    def tearDown(self):
        self.r.close()
        self.tmp.cleanup()

    def test_optional_geo_databases(self):
        for city, asn in [(False, False), (True, False), (False, True), (True, True)]:
            with self.subTest(city=city, asn=asn), tempfile.TemporaryDirectory() as folder:
                if city:
                    build_mmdb(os.path.join(folder, "dbip-city.mmdb"),
                               {"location": {"latitude": 30.29, "longitude": 120.16}})
                if asn:
                    build_mmdb(os.path.join(folder, "dbip-asn.mmdb"),
                               {"autonomous_system_organization": "Example"})
                geo = traffic.Geo(folder)
                for reader in (geo.city, geo.asn):
                    if reader is not None:
                        self.addCleanup(reader.close)
                event = geo.lookup("1.2.3.4")
                self.assertEqual(event["lat"], 30.29 if city else None)
                self.assertEqual(event["org"], "Example" if asn else "")

    def test_lookup_hit_and_miss(self):
        hit = self.r.get("1.2.3.4")
        self.assertEqual(hit["city"]["names"]["zh-CN"], "杭州")
        self.assertAlmostEqual(hit["location"]["latitude"], 30.29)
        self.assertEqual(hit["tags"], ["a", "b"])
        self.assertIs(hit["eu"], False)
        self.assertIsNone(self.r.get("200.1.1.1"))
        self.assertIsNone(self.r.get("2001:db8::1"))  # IPv4 库查 IPv6：没有

    def test_bad_ip_and_bad_file(self):
        with self.assertRaises(ValueError):
            self.r.get("not-an-ip")
        bad = os.path.join(self.tmp.name, "bad.mmdb")
        with open(bad, "wb") as f:
            f.write(b"\0" * 100)
        with self.assertRaises(ValueError):
            mmdb.Reader(bad)

    @unittest.skipUnless(os.path.exists(os.path.join(SERVER_DIR, "..", "scratch", "geoip-srv", "dbip-city.mmdb")),
                         "本机没有 DB-IP 库")
    def test_real_dbip_if_present(self):
        r = mmdb.Reader(os.path.join(SERVER_DIR, "..", "scratch", "geoip-srv", "dbip-city.mmdb"))
        try:
            self.assertEqual(r.get("8.8.8.8")["country"]["iso_code"], "US")
        finally:
            r.close()


# ---------- traffic ----------

class FakeGeo:
    def lookup(self, ip):
        dc = ip.startswith("10.")
        return {"lat": 31.23, "lon": 121.47, "city": "上海", "cc": "CN", "country": "中国",
                "org": "Cloud Co" if dc else "China Telecom", "dc": dc}


def line(ip, path="/", st=200, ua="Mozilla/5.0 (Macintosh)", when="24/Oct/2026:10:00:00 +0800"):
    req = ("GET %s HTTP/1.1" % path) if path is not None else ""
    return ('%s - - [%s] "%s" %d 512 "-" "%s"\n' % (ip, when, req, st, ua)).encode()


EVENT_KEYS = {"t", "v", "site", "kind", "st", "b", "ua", "lat", "lon", "city", "cc", "country", "org", "dc"}


class ParseTest(unittest.TestCase):
    def test_parse_line(self):
        p = traffic.parse_line(line("1.2.3.4", "/a?b=1", 404).rstrip(b"\n"))
        self.assertEqual(p[0], "1.2.3.4")
        self.assertEqual(p[2:5], ("/a?b=1", 404, 512))
        self.assertEqual(traffic.day_of(p[1]), "2026-10-24")
        self.assertIsNone(traffic.parse_line(b"garbage"))

    def test_empty_request_is_scan(self):
        p = traffic.parse_line(line("1.2.3.4", None, 400).rstrip(b"\n"))
        self.assertEqual(p[2], "")
        self.assertEqual(traffic.kind_of(p[2]), "scan")

    def test_kind_and_ua(self):
        self.assertEqual(traffic.kind_of("/wp-login.php"), "scan")
        self.assertEqual(traffic.kind_of("/.env"), "scan")
        self.assertEqual(traffic.kind_of("/api/state"), "api")
        self.assertEqual(traffic.kind_of("/app.css?v=3"), "asset")
        self.assertEqual(traffic.kind_of("/"), "page")
        self.assertEqual(traffic.ua_of("-"), "bot")
        self.assertEqual(traffic.ua_of("Googlebot/2.1"), "bot")
        self.assertEqual(traffic.ua_of("Mozilla/5.0 (iPhone)"), "human")


class DayTest(unittest.TestCase):
    def test_visitor_numbers_and_restore(self):
        day = traffic.Day("2026-10-24")
        self.assertEqual(day.visitor("1.1.1.1"), 1)
        self.assertEqual(day.visitor("2.2.2.2"), 2)
        self.assertEqual(day.visitor("1.1.1.1"), 1)
        dumped = json.dumps(day.dump())
        self.assertNotIn("1.1.1.1", dumped)
        again = traffic.Day("2026-10-24", json.loads(dumped))
        self.assertEqual(again.visitor("2.2.2.2"), 2)
        # 另一天用另一份盐：同一个 IP 的 HMAC 不同
        other = traffic.Day("2026-10-25")
        other.visitor("1.1.1.1")
        self.assertNotEqual(set(day.ids), set(other.ids))

    def test_summary_buckets(self):
        day = traffic.Day("2026-10-24")
        base = {"t": 1792807200, "site": "www", "kind": "page", "st": 200, "ua": "human", "dc": False}
        day.add(dict(base, v=1))
        day.add(dict(base, v=1))
        day.add(dict(base, v=2, ua="bot"))
        day.add(dict(base, v=3, kind="scan", st=404))
        day.add(dict(base, v=4, dc=True, st=502))
        day.add(dict(base, v=5, site="bare"))
        s = day.sum
        self.assertEqual((s["req"], s["hum"], s["people"], s["bot"], s["scan"], s["dcua"], s["s4"], s["s5"]),
                         (6, 2, 1, 1, 2, 1, 1, 1))
        self.assertEqual(s["h5"][10], 1)
        self.assertEqual(s["hh"][10], 2)


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.logs = os.path.join(self.tmp.name, "logs")
        self.out = os.path.join(self.tmp.name, "out")
        os.makedirs(self.logs)
        self.inc = os.path.join(self.tmp.name, "incidents.jsonl")
        self.geo = FakeGeo()

    def tearDown(self):
        self.tmp.cleanup()

    def log(self, name, *lines):
        with open(os.path.join(self.logs, name + ".log"), "ab") as f:
            f.write(b"".join(lines))

    def events(self, d="2026-10-24"):
        with open(os.path.join(self.out, d + ".jsonl"), encoding="utf-8") as f:
            return [json.loads(x) for x in f]

    def days(self):
        with open(os.path.join(self.out, "days.json"), encoding="utf-8") as f:
            return json.load(f)["days"]

    LOGS = {"www": "example.com", "api": "api.example.com", "blog": "blog.example.com", "bare": "203.0.113.10"}

    def poll(self, store, logs=None):
        n, more = traffic.poll_once(store, self.geo, self.logs, logs or self.LOGS)
        store.save(force=True)
        return n

    def test_tail_writes_events_without_ip_path_or_ua(self):
        self.log("example.com", line("198.51.100.9", "/secret-page"), line("127.0.0.1", "/"))
        self.log("203.0.113.10", line("10.0.0.5", "/.git/config", 404, ua="curl/8"))
        store = traffic.Store(self.out, self.inc)
        self.assertEqual(self.poll(store), 2)  # 本机请求不算
        evs = self.events()
        self.assertEqual({e["site"] for e in evs}, {"www", "bare"})
        for e in evs:
            self.assertEqual(set(e), EVENT_KEYS)
        with open(os.path.join(self.out, "2026-10-24.jsonl"), "rb") as f:
            raw = f.read()
        for secret in (b"198.51.100.9", b"secret-page", b".git", b"curl", b"Macintosh"):
            self.assertNotIn(secret, raw)
        self.assertEqual(self.days()["2026-10-24"]["hum"], 1)

    def test_incremental_partial_line_and_truncate(self):
        name = "api.example.com"
        self.log(name, line("1.1.1.1"))
        store = traffic.Store(self.out, self.inc)
        self.assertEqual(self.poll(store), 1)
        self.log(name, line("2.2.2.2")[:20])  # 写到一半的行先不读
        self.assertEqual(self.poll(store), 0)
        self.log(name, line("2.2.2.2")[20:])
        self.assertEqual(self.poll(store), 1)
        self.assertEqual([e["v"] for e in self.events()], [1, 2])
        open(os.path.join(self.logs, name + ".log"), "wb").close()  # 日志被截断：从头读
        self.log(name, line("1.1.1.1"))
        self.assertEqual(self.poll(store), 1)
        self.assertEqual([e["v"] for e in self.events()], [1, 2, 1])  # 同一天同一个 IP 还是 1 号

    def test_restart_keeps_visitor_numbers_and_never_rewrites(self):
        name = "blog.example.com"
        self.log(name, line("1.1.1.1"), line("2.2.2.2"))
        self.poll(traffic.Store(self.out, self.inc))
        self.log(name, line("2.2.2.2"))
        self.poll(traffic.Store(self.out, self.inc))  # 重启：从记下的位置继续，编号表从 .today.json 恢复
        self.assertEqual([e["v"] for e in self.events()], [1, 2, 2])
        os.remove(os.path.join(self.out, ".state.json"))  # 进度丢了但已有数据：从末尾开始，不重复写
        store = traffic.Store(self.out, self.inc)
        self.assertTrue(store.start_at_end)
        self.assertEqual(self.poll(store), 0)
        self.assertEqual(len(self.events()), 3)

    def test_new_site_log_only_fills_days_still_in_memory(self):
        """跟读了一阵之后名单里多出一个站：它的日志从头读，但只收还留着访客表的日子，更早的不补。"""
        self.log("example.com", line("1.1.1.1"))
        store = traffic.Store(self.out, self.inc)
        self.assertEqual(self.poll(store), 1)
        old = line("9.9.9.9").replace(b"24/Oct/2026", b"20/Oct/2026")
        self.log("shop.example.com", old, line("1.1.1.1"), line("3.3.3.3"))
        logs = dict(self.LOGS, shop="shop.example.com")
        self.assertEqual(self.poll(store, logs), 2)
        self.assertFalse(os.path.exists(os.path.join(self.out, "2026-10-20.jsonl")))
        self.assertEqual([(e["site"], e["v"]) for e in self.events()], [("www", 1), ("shop", 1), ("shop", 2)])
        self.assertEqual(self.days()["2026-10-24"]["sites"], {"www": 1, "shop": 2})
        self.assertEqual(store.offsets["shop.example.com"]["from"], "2026-10-24")
        self.log("shop.example.com", line("3.3.3.3"))                       # 重启后接着读，下限还在
        store = traffic.Store(self.out, self.inc)
        self.assertEqual(self.poll(store, logs), 1)
        self.assertEqual(store.offsets["shop.example.com"]["from"], "2026-10-24")
        self.assertEqual(self.poll(store, self.LOGS), 0)                       # 站撤了：不再读它，别的照常

    def test_log_list_follows_sites_file(self):
        path = os.path.join(self.tmp.name, "sites.json")
        logs = traffic.Logs(path)
        self.assertEqual(logs.current(), {})                                    # 还没有名单：什么都不读
        with open(path, "w") as f:
            json.dump({"logs": {"shop": "shop.example.com", "bad/name": "x", "evil": "../../etc/passwd"}}, f)
        self.assertEqual(logs.current(), {"shop": "shop.example.com"})          # 带斜杠的名字不要
        with open(path, "w") as f:
            f.write("{broken")
        self.assertEqual(logs.current(), {"shop": "shop.example.com"})          # 读坏了：沿用上一份
        os.remove(path)
        self.assertEqual(logs.current(), {"shop": "shop.example.com"})

    def test_unreadable_log_does_not_stop_the_others(self):
        os.makedirs(os.path.join(self.logs, "blog.example.com.log"))            # 一个打不开的“日志”（是个目录）
        self.log("example.com", line("1.1.1.1"))
        self.assertEqual(self.poll(traffic.Store(self.out, self.inc)), 1)

    def test_file_modes(self):
        self.log("example.com", line("1.1.1.1"))
        self.poll(traffic.Store(self.out, self.inc))
        mode = lambda n: os.stat(os.path.join(self.out, n)).st_mode & 0o777  # noqa: E731
        self.assertEqual(mode(".today.json"), 0o600)
        self.assertEqual(mode(".state.json"), 0o600)
        self.assertEqual(mode("days.json"), 0o640)

    def test_forget_old_days_drops_salt(self):
        store = traffic.Store(self.out, self.inc)
        for d in ("2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24"):
            store.day(d).visitor("1.1.1.1")
        store.forget_old_days(keep=2)
        self.assertEqual(sorted(store.days), ["2026-10-23", "2026-10-24"])
        self.assertIn("2026-10-21", store.summary)

    def test_compress_old(self):
        os.makedirs(self.out)
        for d in ("2026-10-20", "2026-10-23"):
            with open(os.path.join(self.out, d + ".jsonl"), "w") as f:
                f.write('{"t":1}\n')
        traffic.Store(self.out, self.inc).compress_old("2026-10-24")
        names = sorted(os.listdir(self.out))
        self.assertIn("2026-10-20.jsonl.gz", names)
        self.assertNotIn("2026-10-20.jsonl", names)
        self.assertIn("2026-10-23.jsonl", names)
        with gzip.open(os.path.join(self.out, "2026-10-20.jsonl.gz"), "rt") as f:
            self.assertEqual(f.read(), '{"t":1}\n')

    def test_incidents_go_into_days(self):
        with open(self.inc, "w") as f:
            for r in ({"t": 1792807200, "site": "api", "ev": "down"}, {"t": 1792807500, "site": "api", "ev": "up"},
                      {"t": 1792810000, "site": "docs", "ev": "down"}):
                f.write(json.dumps(r) + "\n")
        store = traffic.Store(self.out, self.inc)
        store.save(force=True)
        down = self.days()["2026-10-24"]["down"]
        self.assertEqual(down, [{"site": "api", "from": 1792807200, "to": 1792807500},
                                {"site": "docs", "from": 1792810000, "to": None}])


class IncidentTest(unittest.TestCase):
    def test_down_and_up_transitions(self):
        site = lambda n, st, since=None: {"name": n, "state": st, "down_since": since}  # noqa: E731
        ev, down = collect.incident_events([site("api", "down", 100), site("www", "ok")], {}, 130)
        self.assertEqual(ev, [{"t": 100, "site": "api", "ev": "down"}])
        ev, down = collect.incident_events([site("api", "down", 100)], down, 160)
        self.assertEqual(ev, [])
        ev, down = collect.incident_events([site("api", "slow")], down, 190)
        self.assertEqual(ev, [{"t": 190, "site": "api", "ev": "up"}])
        self.assertEqual(down, {})
        self.assertEqual(collect.incident_events(None, {"api": 1}, 200), ([], {"api": 1}))


if __name__ == "__main__":
    unittest.main()
