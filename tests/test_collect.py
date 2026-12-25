"""collect.py 里纯函数的测试：样例文本都照服务器上的真实格式写（IP、用户名、点子原文都是编的）。

运行：python3 -m unittest discover -s tests -v
"""
import contextlib
import datetime
import io
import json
import os
import random
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))

import collect as c  # noqa: E402

DAY = datetime.date(2026, 10, 21)


def log_line(ip, day, hms, path="/", status=200):
    stamp = "%02d/%s/%04d:%s +0800" % (day.day, ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep",
                                                   "Oct", "Nov", "Dec")[day.month - 1], day.year, hms)
    return ('%s - - [%s] "GET %s HTTP/2.0" %d 512 "-" "Mozilla/5.0"\n' % (ip, stamp, path, status)).encode()


class SiteStateTest(unittest.TestCase):
    def test_judge(self):
        self.assertEqual(c.judge(200, 50, True), "ok")
        self.assertEqual(c.judge(302, 50, True), "ok")    # 3xx 重定向（如跳转登录页）算正常应答
        self.assertEqual(c.judge(404, 50, True), "ok")    # 4xx 也是正常应答
        self.assertEqual(c.judge(200, c.SLOW_MS + 1, True), "slow")
        self.assertEqual(c.judge(None, 6000, True), "fail")
        self.assertEqual(c.judge(502, 20, True), "fail")
        self.assertEqual(c.judge(200, 20, False), "fail")  # 依赖停了

    def test_debounce_sequence(self):
        # 正常 -> 失败一轮报 slow -> 再失败报 down（down_since 是第一次失败） -> 再失败仍是同一个 down_since -> 恢复
        state, since, mark = c.debounce("ok", None, 100)
        self.assertEqual((state, since, mark), ("ok", None, {"fails": 0, "since": None}))
        state, since, mark = c.debounce("fail", mark, 130)
        self.assertEqual((state, since), ("slow", None))
        state, since, mark = c.debounce("fail", mark, 160)
        self.assertEqual((state, since), ("down", 130))
        state, since, mark = c.debounce("fail", mark, 190)
        self.assertEqual((state, since, mark["fails"]), ("down", 130, 3))
        state, since, mark = c.debounce("slow", mark, 220)
        self.assertEqual((state, since, mark), ("slow", None, {"fails": 0, "since": None}))
        # 恢复后再失败，down_since 重新算
        _, _, mark = c.debounce("fail", mark, 250)
        state, since, _ = c.debounce("fail", mark, 280)
        self.assertEqual((state, since), ("down", 250))

    def test_cert_days_left(self):
        now = c.ssl.cert_time_to_seconds("Oct 21 00:00:00 2026 GMT")
        self.assertEqual(c.cert_days_left({"notAfter": "Dec 20 12:00:00 2026 GMT"}, now), 60)
        self.assertEqual(c.cert_days_left({"notAfter": "Oct 20 00:00:00 2026 GMT"}, now), -1)
        self.assertIsNone(c.cert_days_left({}, now))
        self.assertIsNone(c.cert_days_left(None, now))

    UNITS = ("Type=simple\nResult=success\nId=web-app.service\nActiveState=active\nSubState=running\n"
             "ActiveEnterTimestamp=@1792593132\n\n"
             "Type=simple\nResult=exit-code\nId=api-svc.service\nActiveState=failed\nSubState=failed\n"
             "ActiveEnterTimestamp=@1792388953\n\n"
             "Type=oneshot\nResult=success\nId=terra-console-collect.service\nActiveState=inactive\nSubState=dead\n"
             "ActiveEnterTimestamp=\n\n"
             "Type=simple\nResult=success\nId=gone.service\nActiveState=inactive\nSubState=dead\nActiveEnterTimestamp=\n")

    def test_parse_unit_details_and_state(self):
        got = c.parse_unit_details(self.UNITS)
        self.assertEqual(got["web-app"], {"active": "active", "sub": "running", "type": "simple", "result": "success",
                                          "since": 1792593132})
        self.assertIsNone(got["gone"]["since"])
        self.assertEqual({n: c.service_state(d) for n, d in got.items()},
                         {"web-app": "run", "api-svc": "failed", "terra-console-collect": "done", "gone": "off"})
        self.assertEqual(c.service_state(None), "off")

    def test_service_list_links_sites_and_ports(self):
        now = 1792593132 + 2 * 86400
        ports = [{"p": 8733, "proto": "tcp", "x": "local", "svc": "web-app"}, {"p": 443, "proto": "tcp", "x": "open", "svc": "nginx"}]
        got = c.service_list(["web-app", "api-svc", "new-thing"], c.parse_unit_details(self.UNITS), {"web-app": "www"}, ports, now)
        self.assertEqual(got, [{"name": "web-app", "st": "run", "up_days": 2, "site": "www", "ports": [8733]},
                               {"name": "api-svc", "st": "failed"}, {"name": "new-thing", "st": "off"}])

    def test_site_deps_follow_the_proxied_port(self):
        site = {"ports": [8788, 9000], "dep_units": ["extra"], "dep_containers": ["box"]}
        self.assertEqual(c.site_deps(site, {8788: "shop-api", 22: "sshd"}, {"9000": "worker"}),
                         (["shop-api", "worker", "extra"], ["box"], {"8788": "shop-api", "9000": "worker"}))
        self.assertEqual(c.site_deps({"ports": [8788]}, {8788: None}, {"8788": "old"}), ([], [], {}))
        self.assertEqual(c.site_deps({"ports": []}, {}, None), ([], [], {}))

    def test_firewall_open_from_overrides(self):
        self.assertEqual(c.firewall_open(["tcp/22", "UDP/443", "bogus", "tcp/x"]), {("tcp", 22), ("udp", 443)})
        self.assertEqual(c.firewall_open(None), c.FIREWALL_DEFAULT)

    def test_tag_ports_and_site_logs(self):
        ports = [{"p": 8788, "proto": "tcp", "x": "local", "svc": "shop-api"}, {"p": 443, "proto": "udp", "x": "fw", "svc": "nginx"}]
        c.tag_ports(ports, [{"name": "shop", "up": [{"p": 8788, "on": True, "svc": "shop-api"}]}, {"name": "blog", "up": []}])
        self.assertEqual(ports[0]["site"], "shop")
        self.assertNotIn("site", ports[1])
        found = [{"id": "shop", "log": c.LOG_DIR + "/shop.example.com.log"}, {"id": "bare", "log": c.LOG_DIR + "/203.0.113.7.log"},
                 {"id": "odd", "log": "/tmp/elsewhere.log"}, {"id": "none", "log": None}]
        self.assertEqual(c.site_logs(found), {"shop": "shop.example.com", "bare": "203.0.113.7"})

    def test_parse_docker_inspect(self):
        text = "/worker-a true 2026-10-19T05:48:06.251911544Z\n/worker-b false 0001-01-01T00:00:00Z\n"
        got = c.parse_docker_inspect(text)
        self.assertEqual(got["worker-a"], (True, int(datetime.datetime(2026, 10, 19, 5, 48, 6,
                                                                       tzinfo=datetime.timezone.utc).timestamp())))
        self.assertFalse(got["worker-b"][0])
        self.assertNotIn("missing", got)

    def test_dep_entry(self):
        now = 1792593132 + 3 * 86400 + 5
        self.assertEqual(c.dep_entry("a", (True, 1792593132), now), {"name": "a", "ok": True, "kind": "unit", "up_days": 3})
        self.assertEqual(c.dep_entry("b", (False, 1792593132), now, "container"), {"name": "b", "ok": False, "kind": "container"})
        self.assertEqual(c.dep_entry("c", None, now), {"name": "c", "ok": False, "kind": "unit"})


class NginxLogTest(unittest.TestCase):
    def test_log_line_day(self):
        self.assertEqual(c.log_line_day(log_line("1.2.3.4", DAY, "22:14:23")), DAY)
        self.assertEqual(c.log_line_day(log_line("2001:db8:0:0:0:0:0:1", DAY, "00:00:00")), DAY)
        self.assertIsNone(c.log_line_day(b"garbage line\n"))
        self.assertIsNone(c.log_line_day(b'1.2.3.4 - - [21/Xyz/2026:00:00:00 +0800] "GET /"\n'))

    def test_count_day_requests_ips_and_hits(self):
        yesterday = DAY - datetime.timedelta(days=1)
        lines = [
            log_line("1.1.1.1", yesterday, "23:59:59"),
            log_line("1.1.1.1", DAY, "00:00:01"),
            log_line("1.1.1.1", DAY, "08:00:00", "/pkg/index.json"),
            log_line("2.2.2.2", DAY, "09:00:00", "/pkg/index.json?v=2"),
            log_line("2.2.2.2", DAY, "09:00:01", "/pkg/index.json.bak"),
            log_line("2001:db8::1", DAY, "10:00:00"),
            log_line("127.0.0.1", DAY, "10:00:00", "/pkg/index.json"),  # 本机探测，不算
            log_line("::1", DAY, "10:00:01"),
            b"broken line without date\n",
        ]
        self.assertEqual(c.count_day(lines, DAY), (5, 3, 0))
        self.assertEqual(c.count_day(lines, DAY, "/pkg/index.json"), (5, 3, 2))
        self.assertEqual(c.count_day(lines, yesterday), (1, 1, 0))

    def test_scan_log_bisects_large_file(self):
        rnd = random.Random(7)
        days = [DAY - datetime.timedelta(days=k) for k in (3, 2, 1, 0)]
        lines = []
        for d in days:
            for i in range(2500):
                ip = "10.0.%d.%d" % (rnd.randrange(4), rnd.randrange(250))
                path = rnd.choice(["/", "/a.css", "/pkg/index.json"])
                lines.append(log_line(ip, d, "%02d:%02d:%02d" % (i // 120, (i // 2) % 60, i % 60), path))
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "x.log")
            with open(path, "wb") as f:
                f.writelines(lines)
            self.assertGreater(os.path.getsize(path), 512 * 1024)
            for d in days + [DAY + datetime.timedelta(days=1), DAY - datetime.timedelta(days=9)]:
                want = c.count_day(lines, d, "/pkg/index.json")
                self.assertEqual(c.scan_log(path, d, "/pkg/index.json"), want, d)
            self.assertEqual(c.scan_log(os.path.join(tmp, "missing.log"), DAY), (0, 0, 0))

    def test_seek_day_skips_old_part(self):
        old = [log_line("1.1.1.1", DAY - datetime.timedelta(days=1), "12:00:00")] * 20000
        new = [log_line("2.2.2.2", DAY, "12:00:00")] * 10
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "x.log")
            with open(path, "wb") as f:
                f.writelines(old + new)
            with open(path, "rb") as f:
                c.seek_day(f, os.path.getsize(path), DAY)
                rest = f.read()
            self.assertLess(len(rest), 70 * 1024)  # 只剩今天之前不到一个二分窗口的内容
            self.assertEqual(rest.count(b"2.2.2.2"), 10)


class ProcTest(unittest.TestCase):
    def test_proc_stat_and_cpu_percent(self):
        a = c.parse_proc_stat("cpu  4242815 28275 3725507 1287290823 230235 0 80490 0 0 0\ncpu0 1 2 3 4 5 6 7 8 9 10\n")
        self.assertEqual(a, (1287290823 + 230235, 4242815 + 28275 + 3725507 + 1287290823 + 230235 + 80490))
        b = (a[0] + 750, a[1] + 1000)
        self.assertEqual(c.cpu_percent(a, b), 25)
        self.assertEqual(c.cpu_percent(a, a), 0)
        with self.assertRaises(ValueError):
            c.parse_proc_stat("intr 1 2 3\n")

    def test_meminfo(self):
        text = ("MemTotal:        3742748 kB\nMemFree:          114664 kB\nMemAvailable:     780716 kB\n"
                "Buffers:           10000 kB\nCached:           500000 kB\nSReclaimable:      40000 kB\n"
                "SwapTotal:       3146744 kB\nSwapFree:        2360058 kB\nHugePages_Total:       0\n")
        mem, swap = c.parse_meminfo(text)
        self.assertEqual(mem, {"used": (3742748 - 780716) * 1024, "total": 3742748 * 1024,
                               "cache": 550000 * 1024, "free": 114664 * 1024,
                               "swap": {"used": (3146744 - 2360058) * 1024, "total": 3146744 * 1024}})
        self.assertEqual(swap, 25)
        _, swap = c.parse_meminfo("MemTotal: 10 kB\nMemAvailable: 5 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n")
        self.assertEqual(swap, 0)

    def test_default_iface(self):
        route = ("Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n"
                 "eth1\t00000000\t0101000A\t0003\t0\t0\t200\t00000000\t0\t0\t0\n"
                 "eth0\t00000000\t0100000A\t0003\t0\t0\t100\t00000000\t0\t0\t0\n"
                 "docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0\n")
        self.assertEqual(c.default_iface(route), "eth0")
        self.assertIsNone(c.default_iface(route.splitlines()[0] + "\n"))

    def test_net_dev(self):
        text = ("Inter-|   Receive                                                |  Transmit\n"
                " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets\n"
                "    lo: 999 9 0 0 0 0 0 0 999 9 0 0 0 0 0 0\n"
                "  eth0: 38338114703 35341224    0    0    0     0          0         0 3816547901 11540757"
                "    0    0    0     0       0          0\n")
        self.assertEqual(c.parse_net_dev(text, "eth0"), (38338114703, 3816547901))
        with self.assertRaises(ValueError):
            c.parse_net_dev(text, "eth9")

    def test_count_established(self):
        text = ("  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid\n"
                "   0: 0100007F:17C1 00000000:0000 0A 00000000:00000000 00:00000000 00000000 0\n"
                "   1: 0400000A:0016 0100000A:D2A4 01 00000000:00000000 02:000A7D4B 00000000 0\n"
                "   2: 0400000A:01BB 0200000A:C350 01 00000000:00000000 00:00000000 00000000 0\n"
                "   3: 0400000A:01BB 0300000A:C351 06 00000000:00000000 03:00000F5A 00000000 0\n")
        self.assertEqual(c.count_established(text), 2)

    def test_ssh_failures_counted_per_connection(self):
        lines = [
            "Accepted publickey for root from 203.0.113.5 port 30411 ssh2: ED25519 SHA256:xxx",
            "Connection closed by authenticating user root 198.51.100.1 port 50001 [preauth]",
            "Connection closed by authenticating user root 198.51.100.1 port 50002 [preauth]",
            "Invalid user admin from 198.51.100.2 port 40000",
            "Connection closed by invalid user admin 198.51.100.2 port 40000 [preauth]",  # 同一个连接
            "Invalid user  from 198.51.100.3 port 40001",
            "Connection closed by invalid user  198.51.100.3 port 40001 [preauth]",
            "Failed password for invalid user test from 2001:db8::9 port 222 ssh2",
            "Disconnected from authenticating user root 198.51.100.4 port 1 [preauth]",
            "error: kex_exchange_identification: read: Connection reset by peer",
            "Connection reset by 198.51.100.9 port 5555",
            "Connection closed by 198.51.100.9 port 5556 [preauth]",
            "pam_unix(sshd:session): session opened for user root(uid=0) by root(uid=0)",
        ]
        self.assertEqual(c.count_ssh_failures(lines), 6)

    SS = (
        'tcp LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=1180,fd=3))\n'
        'tcp LISTEN 0 128 [::]:22 [::]:* users:(("sshd",pid=1180,fd=4))\n'
        'udp UNCONN 0 0 0.0.0.0:443 0.0.0.0:* users:(("nginx",pid=8344,fd=31),("nginx",pid=889,fd=31))\n'
        'tcp LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("nginx",pid=889,fd=6))\n'
        'tcp LISTEN 0 128 *:8888 *:* users:(("admin-panel",pid=1412,fd=7))\n'
        'tcp LISTEN 0 100 127.0.0.1:25 0.0.0.0:* users:(("master",pid=1684,fd=13))\n'
        'tcp LISTEN 0 100 [::1]:25 [::]:* users:(("master",pid=1684,fd=14))\n'
        'tcp LISTEN 0 128 127.0.0.1:65488 0.0.0.0:* users:(("sshd",pid=1869,fd=9))\n'
        'udp UNCONN 0 0 [fe80::6c00:432b:8f77:62e4]%eth0:546 [::]:* users:(("NetworkManager",pid=970,fd=25))\n'
    )

    def test_parse_ss(self):
        rows = c.parse_ss(self.SS)
        self.assertIn(("tcp", "::", 22, "sshd", 1180), rows)
        self.assertIn(("tcp", "*", 8888, "admin-panel", 1412), rows)
        self.assertIn(("udp", "fe80::6c00:432b:8f77:62e4", 546, "NetworkManager", 970), rows)
        self.assertEqual(c.parse_ss("garbage\n\n"), [])

    def test_port_list_groups_by_exposure(self):
        units = {1180: "sshd", 889: "nginx", 8344: "nginx", 1412: "admin", 1684: "postfix"}
        got = c.port_list(c.parse_ss(self.SS), units.get)
        self.assertEqual([(e["x"], e["proto"], e["p"], e["svc"]) for e in got], [
            ("open", "tcp", 22, "sshd"), ("open", "tcp", 443, "nginx"),      # IPv4 / IPv6 合成一条
            ("fw", "udp", 443, "nginx"), ("fw", "tcp", 8888, "admin"),       # 听在公网网卡、防火墙没放行
            ("local", "tcp", 25, "postfix"), ("local", "tcp", 65488, "sshd"),
        ])                                                                   # fe80 的 DHCPv6 不算

    def test_unit_from_cgroup(self):
        self.assertEqual(c.unit_from_cgroup("0::/system.slice/api-worker.service\n"), "api-worker")
        self.assertIsNone(c.unit_from_cgroup("0::/user.slice/user-0.slice/session-4.scope\n"))

    def test_identity_cached_for_an_hour(self):
        cache = {"identity": {"t": 1000, "v": {"ip": "203.0.113.7", "region": "ap-east-1"}}}
        with mock.patch.object(c, "METADATA", "http://metadata.example.invalid/"), \
             mock.patch.object(c._opener, "open", side_effect=AssertionError("不该再问")):
            self.assertEqual(c.collect_identity(cache, 1000 + 3599), {"ip": "203.0.113.7", "region": "ap-east-1"})
        with mock.patch.object(c, "METADATA", "http://metadata.example.invalid/"), \
             mock.patch.object(c._opener, "open", side_effect=OSError("down")):
            self.assertEqual(c.collect_identity(cache, 1000 + 3600)["ip"], "203.0.113.7")

    def test_cpu_parts_and_cores(self):
        a = c.parse_proc_stat_full("cpu  100 0 50 800 20 0 10 20 0 0\ncpu0 60 0 30 400 5 0 5 0 0 0\ncpu1 40 0 20 400 15 0 5 20 0 0\ncpufreq 1 2\n")
        self.assertEqual(a["all"], [100, 0, 50, 800, 20, 0, 10, 20])
        self.assertEqual(a["cores"], [[405, 500], [415, 500]])
        b = [150, 10, 70, 1600, 60, 0, 10, 100]                    # 差：user 50、nice 10、sys 20、idle 800、iowait 40、steal 80，共 1000
        self.assertEqual(c.cpu_parts(a["all"], b), {"user": 6.0, "sys": 2.0, "iowait": 4.0, "steal": 8.0})
        self.assertIsNone(c.cpu_parts(a["all"], a["all"]))           # 没走时间
        self.assertIsNone(c.cpu_parts(None, b))                      # 上一轮是旧格式
        self.assertEqual(c.core_percents(a["cores"], [[405 + 50, 600], [415 + 100, 600]]), [50, 0])
        self.assertIsNone(c.core_percents(a["cores"], [[1, 2]]))     # 核数变了

    def test_diskstats_whole_disks_only(self):
        text = ("   8       0 sda 100 0 2000 0 50 0 1000 0 0 0 0\n"
                "   8       1 sda1 90 0 1900 0 40 0 900 0 0 0 0\n"         # 分区：不重复算
                " 259       0 nvme0n1 10 0 200 0 5 0 100 0 0 0 0\n"
                " 259       1 nvme0n1p1 10 0 200 0 5 0 100 0 0 0 0\n"
                "   7       0 loop0 5 0 999 0 0 0 0 0 0 0 0\n"
                " 253       0 dm-0 5 0 999 0 0 0 999 0 0 0 0\n"
                " 252       0 vda 1 0 8 0 1 0 16 0 0 0 0\n")
        self.assertEqual(c.parse_diskstats(text), ((2000 + 200 + 8) * 512, (1000 + 100 + 16) * 512))

    def test_mem_units(self):
        cur = {"1": ["nginx", 0, 10], "2": ["nginx", 0, 10], "3": ["api", 0, 500], "4": ["a", 0, 3], "5": ["b", 0, 2]}
        table = c.top_units(None, cur, 0, 100, 4096, n=0)
        self.assertEqual(len(table), 4)                                                  # n=0：全表
        got = c.mem_units(table, n=2)
        self.assertEqual(got, [{"name": "api", "cpu": None, "rss": 500 * 4096}, {"name": "nginx", "cpu": None, "rss": 20 * 4096},
                               {"name": None, "rss": 5 * 4096, "n": 2}])
        self.assertEqual(len(c.mem_units(table[:1], n=2)), 1)                            # 不够多就没有“其余”

    def test_parse_proc_pid_stat(self):
        line = "123 (tmux: server) S 1 123 123 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 1 0 900 1000 77 18446744073709551615"
        self.assertEqual(c.parse_proc_pid_stat(line), ("tmux: server", 300, 77))

    def test_top_units_merges_by_unit(self):
        prev = {"1": ["nginx", 100, 10], "2": ["nginx", 50, 10], "3": ["api", 0, 500]}
        cur = {"1": ["nginx", 160, 10], "2": ["nginx", 90, 10], "3": ["api", 20, 500], "9": ["sshd", 999, 5]}
        with mock.patch.object(c.os, "cpu_count", return_value=4):
            top = c.top_units(prev, cur, 10, 100, 4096)
        self.assertEqual([e["name"] for e in top], ["nginx", "api", "sshd"])
        self.assertEqual(top[0], {"name": "nginx", "cpu": 2.5, "rss": 20 * 4096})
        self.assertEqual(top[2]["cpu"], 0.0)
        with mock.patch.object(c.os, "cpu_count", return_value=4):
            first = c.top_units(None, cur, 0, 100, 4096)
        self.assertEqual(first[0], {"name": "api", "cpu": None, "rss": 500 * 4096})

    def test_failed_units_and_os(self):
        txt = "ipmi.service   loaded failed failed IPMI Driver\nfoo.timer loaded failed failed Foo\n"
        self.assertEqual(c.parse_failed_units(txt), ["ipmi", "foo.timer"])
        self.assertEqual(c.os_name('NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04 LTS"\n'), "Ubuntu 24.04 LTS")


class MetricsTest(unittest.TestCase):
    def test_point(self):
        sv = {"cpu": 9, "mem": {"used": 3, "total": 4}}
        self.assertEqual(c.metric_point(50, sv), {"t": 50, "cpu": 9, "mem": 75})
        self.assertIsNone(c.metric_point(50, None))                      # server 整块采集失败
        self.assertIsNone(c.metric_point(50, {"cpu": None, "mem": sv["mem"]}))
        self.assertEqual(c.metric_point(50, sv, {"rx_bps": 10, "tx_bps": 20}), {"t": 50, "cpu": 9, "mem": 75, "rx": 10, "tx": 20})
        full = dict(sv, load1=0.42, io={"r_bps": 1000, "w_bps": 2000}, swap_pct=57)
        self.assertEqual(c.metric_point(50, full), {"t": 50, "cpu": 9, "mem": 75, "ld": 0.42, "ior": 1000, "iow": 2000, "sw": 57})

    def test_append_and_prune(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        mdir = os.path.join(tmp.name, "metrics")
        os.makedirs(mdir)
        for n in ("2026-07-27.jsonl", "2026-07-28.jsonl", "notes.txt"):
            open(os.path.join(mdir, n), "w").close()
        today = datetime.date(2026, 10, 25)
        with mock.patch.object(c, "METRICS_DIR", mdir):
            c.append_metric({"t": 1, "cpu": 5, "mem": 60}, today)
            c.append_metric({"t": 31, "cpu": 6, "mem": 61}, today)
            c.append_metric(None, today)
        # 留 90 天：今天往前数第 90 天是 07-28，再早的删掉；别的文件不动
        self.assertEqual(sorted(os.listdir(mdir)), ["2026-07-28.jsonl", "2026-10-25.jsonl", "notes.txt"])
        with open(os.path.join(mdir, "2026-10-25.jsonl")) as f:
            self.assertEqual([json.loads(l)["cpu"] for l in f], [5, 6])


if __name__ == "__main__":
    unittest.main()
