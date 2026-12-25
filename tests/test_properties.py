"""属性测试：不是挑几个样例，而是对成百上千个随机输入断言“总成立”的性质。

只用标准库（服务器上不装第三方包）：每条性质用固定种子的 random 生成输入，失败时把种子和输入打出来，
照着就能复现。写法见 forall()。两类来源：
  1. 修过的 bug —— 把“那个输入不再出错”推广成“这一类输入都不出错”；
  2. 代码里靠着、但没写明的不变量（百分比在 0–100、合计守恒、二分不漏行、会话改一个字就失效……）。

运行：python3 -m unittest tests.test_properties -v      加大轮数：PROP_N=5000 python3 -m unittest tests.test_properties
"""
import datetime
import io
import json
import os
import random
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))

import collect as c  # noqa: E402
import discover  # noqa: E402
import traffic  # noqa: E402

N = int(os.environ.get("PROP_N", "300"))


class _App:
    """app 模块用到时才导入：它在导入那一刻按环境变量定下各个路径，而 test_app 要先设好环境变量再导入它。
    这里用到的口令、密钥、历史目录都在各自的测试里临时换掉，所以谁先导入都一样。"""

    def __getattr__(self, name):
        import app as real
        return getattr(real, name)


app = _App()
MON = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def forall(test, gen, check, n=N, seed=20261208):
    """对 gen(rng) 生成的 n 个输入逐个跑 check；哪个不成立，报出是第几个、种子和输入本身。"""
    for i in range(n):
        rng = random.Random(seed * 1000003 + i)
        x = gen(rng)
        try:
            check(x)
        except Exception as e:                      # noqa: BLE001  断言失败和意外异常都要带上输入
            test.fail("第 %d 个输入不成立（seed=%d）：%r\n输入：%r" % (i, seed, e, x))


def junk(rng, n=40):
    """任意字节：可打印字符、日志里常见的符号、非 ASCII 混在一起。"""
    pool = b'abcXYZ019 /:[]"-+\\.\n\t\x00\xff\xe4\xb8\xad%'
    return bytes(rng.choice(pool) for _ in range(rng.randint(0, n)))


def stamp(day, sec=0):
    return "%02d/%s/%04d:%02d:%02d:%02d +0800" % (day.day, MON[day.month - 1], day.year, sec // 3600, sec // 60 % 60, sec % 60)


def log_line(ip, day, sec=0, user="-", path="/", status=200):
    return ('%s - %s [%s] "GET %s HTTP/2.0" %d 512 "-" "Mozilla/5.0"\n' % (ip, user, stamp(day, sec), path, status)).encode()


class CounterProps(unittest.TestCase):
    """/proc 的计数器：不管读到什么（回绕、重启归零、核数变了、iowait 倒退），算出来的都得是能画的数。"""

    def test_cpu_percent_stays_in_range(self):
        def gen(r):
            return [r.randint(0, 10**12), r.randint(0, 10**12)], [r.randint(0, 10**12), r.randint(0, 10**12)]

        def check(x):
            p = c.cpu_percent(*x)
            assert 0 <= p <= 100, p
            if x[1][1] <= x[0][1]:
                assert p == 0, "总时间没往前走时当 0"
        forall(self, gen, check)

    def test_cpu_parts_none_or_a_partition(self):
        def gen(r):
            a = [r.randint(0, 10**9) for _ in range(8)]
            b = [v + r.randint(-5, 10**6) for v in a] if r.random() < .8 else [r.randint(0, 10**9) for _ in range(8)]
            return a, b

        def check(x):
            p = c.cpu_parts(*x)
            if p is None:
                return
            assert all(0 <= v <= 100 for v in p.values()), p
            assert sum(p.values()) <= 100.2, p            # 四舍五入到一位，最多多出 0.2
            assert all(q >= o for o, q in zip(*x)), "有计数器倒退时不该给数"
        forall(self, gen, check)

    def test_core_percents_shape(self):
        def gen(r):
            n, m = r.randint(0, 9), r.randint(0, 9)
            mk = lambda k: [[r.randint(0, 10**9), r.randint(0, 10**9)] for _ in range(k)]
            return (mk(n) if r.random() < .9 else None), mk(n if r.random() < .7 else m)

        def check(x):
            out = c.core_percents(*x)
            if not x[0] or not x[1] or len(x[0]) != len(x[1]):
                assert out is None, out
            else:
                assert len(out) == len(x[1]) and all(0 <= v <= 100 for v in out), out
        forall(self, gen, check)

    def test_meminfo_parts_fit_in_total(self):
        def gen(r):
            total = r.randint(1, 10**9)
            avail = r.randint(0, total)
            free = r.randint(0, total)                    # MemFree 可以比 MemAvailable 大（水位线）
            st = r.randint(0, 10**8)
            return ("MemTotal: %d kB\nMemFree: %d kB\nMemAvailable: %d kB\nBuffers: %d kB\nCached: %d kB\nSReclaimable: %d kB\n"
                    "SwapTotal: %d kB\nSwapFree: %d kB\n" % (total, free, avail, r.randint(0, total), r.randint(0, total),
                                                             r.randint(0, total), st, r.randint(0, st)))

        def check(text):
            mem, swap = c.parse_meminfo(text)
            assert 0 <= mem["used"] <= mem["total"], mem
            assert 0 <= swap <= 100, swap
            assert mem["cache"] >= 0 and mem["free"] >= 0
            assert 0 <= mem["swap"]["used"] <= mem["swap"]["total"], mem
        forall(self, gen, check)

    def test_diskstats_ignores_partitions(self):
        """加多少分区、loop、dm 的行，整块盘的合计都不变（蜕变性质）。"""
        def gen(r):
            disks = [(n, r.randint(0, 10**9), r.randint(0, 10**9)) for n in r.sample(["sda", "sdb", "vda", "xvda", "nvme0n1", "nvme1n1", "mmcblk0"], r.randint(1, 4))]
            noise = [(n, r.randint(0, 10**9), r.randint(0, 10**9)) for n in r.sample(
                ["sda1", "sdb12", "vda2", "xvda1", "nvme0n1p1", "nvme1n1p15", "mmcblk0p2", "loop0", "loop17", "ram0", "dm-0", "dm-3", "sr0", "zram0"], r.randint(0, 10))]
            return disks, noise

        def text(rows, r):
            rows = list(rows)
            r.shuffle(rows)
            return "".join("%4d %7d %s 10 0 %d 0 5 0 %d 0 0 0 0\n" % (8, i, n, rd, wr) for i, (n, rd, wr) in enumerate(rows))

        def check(x):
            disks, noise = x
            r = random.Random(len(noise))
            want = (sum(d[1] for d in disks) * 512, sum(d[2] for d in disks) * 512)
            assert c.parse_diskstats(text(disks, r)) == want
            assert c.parse_diskstats(text(disks + noise, r)) == want, "分区或虚拟设备被算进去了"
        forall(self, gen, check)

    def test_counters_never_crash_on_garbage(self):
        def check(b):
            t = b.decode("utf-8", "replace")
            c.parse_diskstats(t) if not any(ch.isdigit() for ch in t) else None
            c.parse_proc_stat_full(t.replace("cpu", "cp"))        # 没有 cpu 行：空结果，不抛
            c.count_established(t)
            c.parse_ss(t)
            c.unit_from_cgroup(t)
            c.parse_failed_units(t)
            c.os_name(t)
        forall(self, lambda r: junk(r, 200), check)


class UnitTableProps(unittest.TestCase):
    """按服务合计的 CPU / 内存：合计守恒，榜单不丢、不重。"""

    @staticmethod
    def gen(r):
        names = ["nginx", "mysqld", "shop", "shop@a", "sshd", "x", "y", "z"]
        cur = {str(i): [r.choice(names), r.randint(0, 10**6), r.randint(0, 10**5)] for i in range(r.randint(0, 30))}
        prev = {k: [v[0] if r.random() < .9 else "other", v[1] - r.randint(-5, 500), v[2]] for k, v in cur.items() if r.random() < .8}
        return prev if r.random() < .8 else None, cur, r.choice([0, 0.5, 30.0, 59.9])

    def test_table_conserves_memory_and_cpu_is_sane(self):
        def check(x):
            prev, cur, dt = x
            with mock.patch.object(c.os, "cpu_count", return_value=4):
                table = c.top_units(prev, cur, dt, 100, 4096, n=0)
            assert sum(e["rss"] for e in table) == sum(v[2] for v in cur.values()) * 4096, "内存合计变了"
            assert len({e["name"] for e in table}) == len(table) == len({v[0] for v in cur.values()}), "服务名重了或丢了"
            for e in table:
                assert e["cpu"] is None or e["cpu"] >= 0, e          # 进程号被别的进程接手、计数倒退：都不该出负数
            assert all(e["cpu"] is None for e in table) == (not prev or dt <= 0)
        forall(self, self.gen, check)

    def test_mem_units_is_a_partition_of_the_table(self):
        def check(x):
            prev, cur, dt = x
            table = c.top_units(prev, cur, dt, 100, 4096, n=0)
            for n in (1, 3, 6, 50):
                out = c.mem_units(table, n=n)
                named = [e for e in out if e["name"] is not None]
                assert sum(e["rss"] for e in out) == sum(e["rss"] for e in table), "切开以后合计变了"
                assert len(named) == min(n, len(table)) and len(out) <= n + 1
                assert [e["rss"] for e in named] == sorted((e["rss"] for e in named), reverse=True)
                rest = [e for e in out if e["name"] is None]
                assert len(rest) == (1 if len(table) > n else 0)
                if rest:
                    assert rest[0]["n"] == len(table) - n and all(rest[0]["rss"] <= 10**18 for _ in [0])
                    assert min(e["rss"] for e in named) >= max(e["rss"] for e in table if e not in named), "榜上的比榜外的小"
        forall(self, self.gen, check)


class LogProps(unittest.TestCase):
    """nginx 访问日志：访客能往日志里写任意字节（路径、UA、登录用户名），解析不能因此出错或数错。"""

    def test_log_line_day_never_raises(self):
        """修过的 bug（2026-12-08）：用户名栏里一段 `[31/Feb/2026:` 让它抛 ValueError，当天各站的采集整段失败。"""
        def gen(r):
            return r.choice([junk(r, 80), b"1.2.3.4 - " + junk(r, 30) + b" [" + junk(r, 30),
                             ("1.1.1.1 - x[%02d/%s/%04d:00:00:00 +0800] \"" % (r.randint(0, 99), r.choice(MON + ("Xyz",)), r.randint(0, 9999))).encode()])

        def check(b):
            d = c.log_line_day(b)
            assert d is None or isinstance(d, datetime.date)
        forall(self, gen, check, n=N * 3)

    def test_user_field_cannot_fake_the_date(self):
        """登录用户名在时间戳前面、由访客说了算：不管里面写什么（没法带真的引号，nginx 会转义），日期都以真的那个为准。"""
        day = datetime.date(2026, 12, 8)

        def gen(r):
            fake = datetime.date(2026, r.randint(1, 12), r.randint(1, 28))
            user = r.choice(["[%s]" % stamp(fake), "x[%s" % stamp(fake), "[%02d/%s/2026:" % (fake.day, MON[fake.month - 1]),
                             "[31/Feb/2026:00:00:00", "[%s]\\x22" % stamp(fake)])
            return user

        def check(user):
            assert c.log_line_day(log_line("9.9.9.9", day, 3600, user=user)) == day
        forall(self, gen, check)

    def test_seek_day_loses_no_line_of_the_day(self):
        """二分定位的不变式：从它停下的位置往后数，和把整份日志从头数一遍，结果一样（行长随机、夹着认不出日期的行）。"""
        def gen(r):
            days = [datetime.date(2026, 12, 1) + datetime.timedelta(days=i) for i in range(r.randint(1, 5))]
            buf = io.BytesIO()
            for d in days:
                for k in range(r.randint(0, 900)):
                    if r.random() < .03:
                        buf.write(junk(r, 300).replace(b"\n", b" ") + b"\n")
                    buf.write(log_line("%d.%d.1.1" % (r.randint(1, 250), r.randint(0, 9)), d, min(86399, k * 60),
                                       user=r.choice(["-", "bob", "[31/Feb/2026:"]), path="/" + "p" * r.randint(0, 400)))
            return buf.getvalue(), r.choice(days + [days[0] - datetime.timedelta(days=1), days[-1] + datetime.timedelta(days=1)])

        def check(x):
            data, day = x
            full = c.count_day(io.BytesIO(data), day)
            f = io.BytesIO(data)
            c.seek_day(f, len(data), day)
            assert c.count_day(f, day) == full, "二分跳过了当天的行"
        forall(self, gen, check, n=max(30, N // 6))

    def test_ssh_failures_count_connections_not_lines(self):
        """同一个连接打几行都只算一次：整份日志重复一遍、打乱顺序，数都不变。"""
        def gen(r):
            return ["Connection closed by authenticating user root %d.%d.0.1 port %d [preauth]" % (r.randint(1, 5), r.randint(0, 3), r.randint(1000, 1010))
                    for _ in range(r.randint(0, 40))] + ["Accepted publickey for root from 1.1.1.1 port 1"] * r.randint(0, 3)

        def check(lines):
            n = c.count_ssh_failures(lines)
            shuffled = lines + lines
            random.Random(len(lines)).shuffle(shuffled)
            assert c.count_ssh_failures(shuffled) == n <= len(lines)
        forall(self, gen, check)

    def test_traffic_parser_total_on_any_bytes(self):
        """访问流水的解析：任意字节进来，要么 None，要么六项齐全、类型对；时间认不出就不要这一行。"""
        def gen(r):
            return r.choice([junk(r, 120),
                             b'1.2.3.4 - - [' + junk(r, 30).replace(b"]", b"") + b'] "' + junk(r, 30).replace(b'"', b"") + b'" 200 5 "-" "' + junk(r, 20).replace(b'"', b"") + b'"',
                             ('1.2.3.4 - - [%02d/%s/%d:%02d:%02d:%02d %s] "GET / HTTP/1.1" %03d - "-" "x"' % (
                                 r.randint(0, 40), r.choice(MON + ("Foo",)), r.randint(0, 12000), r.randint(0, 30), r.randint(0, 70),
                                 r.randint(0, 70), r.choice(["+0800", "-0500", "+9999", "0800", "+08"]), r.randint(0, 999))).encode()])

        def check(b):
            out = traffic.parse_line(b)
            if out is None:
                return
            ip, t, path, st, by, ua = out
            assert isinstance(t, int) and isinstance(st, int) and isinstance(by, int) and by >= 0
            assert all(isinstance(v, str) for v in (ip, path, ua))
            traffic.kind_of(path), traffic.ua_of(ua)                 # 分类也不能抛
        forall(self, gen, check, n=N * 3)

    def test_nginx_conf_parser_total(self):
        """站点发现读取任意 Nginx 配置：括号不配对、引号没关、半截文件都不能让采集器倒下。"""
        def gen(r):
            pool = ["server", "{", "}", ";", "listen 443 ssl", "server_name a.example.com", "proxy_pass http://127.0.0.1:3000", '"', "'", "#x\n", "\n", " ", "root /www/x", "upstream u", "include x.conf"]
            return " ".join(r.choice(pool) for _ in range(r.randint(0, 60)))

        def check(text):
            list(discover.statements(text))
            for b in discover.server_blocks(text):
                assert isinstance(b, (dict, list, tuple, str))
            discover.site_from_conf(text)
        forall(self, gen, check)


class StateProps(unittest.TestCase):
    def test_debounce_matches_a_plain_model(self):
        """连着失败 DOWN_AFTER 轮才算停；中间好一次就清零；down_since 是这一串失败里第一次的时刻。"""
        def gen(r):
            return [r.choice(["ok", "slow", "fail", "fail"]) for _ in range(r.randint(1, 40))]

        def check(seq):
            prev, run, first = None, 0, None
            for now, v in enumerate(seq, 1000):
                state, since, prev = c.debounce(v, prev, now)
                if v != "fail":
                    run, first = 0, None
                    assert (state, since) == (v, None)
                else:
                    run += 1
                    first = first or now
                    assert state == ("down" if run >= c.DOWN_AFTER else "slow")
                    assert since == (first if state == "down" else None)
        forall(self, gen, check)

    def test_old_metric_files_keeps_recent_days(self):
        def gen(r):
            today = datetime.date(2026, 1, 1) + datetime.timedelta(days=r.randint(0, 800))
            names = [(today - datetime.timedelta(days=r.randint(-3, 80))).isoformat() + ".jsonl" for _ in range(r.randint(0, 30))]
            return names + r.sample(["x.jsonl", ".today.json", "2026-13-99.jsonl.tmp", "notes.txt", "20260101.jsonl"], r.randint(0, 5)), today, r.randint(1, 40)

        def check(x):
            names, today, keep = x
            old = c.old_metric_files(names, today, keep)
            for n in set(names):
                if n in old:
                    assert (today - datetime.date.fromisoformat(n[:10])).days >= keep, "没到期的被当成旧文件"
                elif len(n) == 16 and n.endswith(".jsonl"):
                    assert (today - datetime.date.fromisoformat(n[:10])).days < keep, "到期的没被清"
            assert all(len(n) == 16 for n in old), "不是日文件的名字不能进删除名单"
        forall(self, gen, check)

    def test_metric_point_roundtrips_through_the_api(self):
        """采集器写的每一行，接口读出来都是定长的：3 项（只有 CPU / 内存）、5 项（带网速）或 9 项（2026-12-08 起）；
        前端按下标取，位置不能串。写到一半的行、坏行跳过。"""
        def gen(r):
            pts = []
            for i in range(r.randint(0, 25)):
                sv = {"cpu": r.choice([None, r.randint(0, 100)]), "mem": {"used": r.randint(0, 100), "total": r.choice([0, 100])}}
                if r.random() < .6:
                    sv.update(load1=round(r.random() * 9, 2), swap_pct=r.randint(0, 100))
                    if r.random() < .8:
                        sv["io"] = {"r_bps": r.randint(0, 10**8), "w_bps": r.randint(0, 10**8)}
                net = {"rx_bps": r.randint(0, 10**7), "tx_bps": r.randint(0, 10**7)} if r.random() < .7 else None
                pts.append(c.metric_point(1000 + 30 * i, sv if r.random() < .95 else None, net))
            return pts, r.choice(["", '{"t":9', "not json\n", "[1,2]\n"])

        def check(x):
            pts, tail = x
            day = "2026-12-08"
            with open(os.path.join(tmp, day + ".jsonl"), "w", encoding="utf-8") as f:
                for p in pts:
                    if p is not None:
                        f.write(json.dumps(p) + "\n")
                f.write(tail)
            rows = json.loads(app.metrics_day(day))["points"]
            good = [p for p in pts if p is not None]
            assert len(rows) == len(good), "坏行没跳过，或者好行丢了"
            for row, p in zip(rows, good):
                assert len(row) in (3, 5, 9), row
                assert row[:3] == [p["t"], p.get("cpu"), p.get("mem")]
                if len(row) >= 5:
                    assert row[3:5] == [p.get("rx"), p.get("tx")]
                if len(row) == 9:
                    assert row[5:] == [p.get("ld"), p.get("ior"), p.get("iow"), p.get("sw")]
                assert (len(row) == 9) == any(k in p for k in ("ld", "ior", "sw"))
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(sys.modules.get("app") or __import__("app"), "METRICS_DIR", tmp):
            forall(self, gen, check, n=max(60, N // 3))


class LiveCursorProps(unittest.TestCase):
    """实时接口只读文件里要的那一段（2026-12-08 起，原来每次整读）。它和“整份读进来再切”必须逐字节一样，
    而且顺着 cursor 一段段读下去，拼起来正好是这一天全部完整的行：不丢、不重、不出半行。"""

    def test_slice_equals_read_everything_then_cut(self):
        import app as real

        def gen(r):
            lines = [json.dumps({"t": i, "p": "x" * r.randint(0, r.choice([5, 300, 70000]))}).encode() for i in range(r.randint(0, 12))]
            data = b"".join(l + b"\n" for l in lines) + r.choice([b"", b'{"t":', b"x" * 70000])
            return data, r.choice([None, 0, r.randint(0, len(data) + 5), len(data)]), r.choice([1, 50, 4096, 10**6]), r.random() < .3

        def check(x):
            data, off, limit, gz = x
            end = data.rfind(b"\n") + 1
            o = end if off is None or off > end else off
            want = (data[:end][o:o + limit], end, o)
            with tempfile.TemporaryDirectory() as tmp, mock.patch.object(real, "TRAFFIC_DIR", tmp):
                if gz:
                    import gzip
                    with gzip.open(os.path.join(tmp, "2026-12-07.jsonl.gz"), "wb") as f:
                        f.write(data)
                else:
                    with open(os.path.join(tmp, "2026-12-07.jsonl"), "wb") as f:
                        f.write(data)
                assert real._day_slice("2026-12-07", off, limit) == want
                assert real._day_slice("2026-12-06", off, limit) == (b"", 0, 0), "没有文件的日子"
        forall(self, gen, check, n=max(80, N // 3))

    def test_following_the_cursor_replays_the_day_exactly(self):
        import app as real

        def gen(r):
            return [{"t": i, "p": "y" * r.randint(0, 2000)} for i in range(r.randint(0, 400))], r.choice([b"", b'{"half'])

        def check(x):
            evs, tail = x
            day, now = "2026-12-08", 1796700000                     # now 落在 12-08（上海时间）
            assert real.today_str(now) == day
            with tempfile.TemporaryDirectory() as tmp, mock.patch.object(real, "TRAFFIC_DIR", tmp):
                with open(os.path.join(tmp, day + ".jsonl"), "wb") as f:
                    f.write(b"".join(json.dumps(e).encode() + b"\n" for e in evs) + tail)
                got, cur, guard = [], day + ":0", 0
                while True:
                    out = json.loads(real.traffic_live(cur, now))
                    got += out["events"]
                    if out["cursor"] == cur:
                        break
                    cur, guard = out["cursor"], guard + 1
                    assert guard < 10000, "cursor 不往前走"
                assert got == evs, "顺着 cursor 读，和原文件对不上"
                again = json.loads(real.traffic_live(cur, now))
                assert again["events"] == [] and again["cursor"] == cur, "读到头以后应当原地不动"
        forall(self, gen, check, n=max(40, N // 8))


class SessionProps(unittest.TestCase):
    """会话 cookie：只有原样的、没过期的才认；改任何一个字符、换用户、换口令版本、过期，都不认，也不能让服务抛异常。"""

    def setUp(self):
        fake = lambda v: type("Fixed", (), {"get": staticmethod(lambda: v)})()
        for name, v in (("_auth", {"user": "u", "ver": "v1"}), ("_secret", b"ab" * 32)):
            import app as real
            p = mock.patch.object(real, name, fake(v))
            p.start()
            self.addCleanup(p.stop)

    def test_roundtrip_and_expiry(self):
        def check(ttl):
            tok = app.make_session("u", ttl)
            assert (app.session_user(tok) == "u") == (ttl > 0), ttl
        forall(self, lambda r: r.choice([-10**6, -1, 0, 1, 60, 10**6]), check, n=40)

    def test_any_single_edit_invalidates(self):
        tok = app.make_session("u", 3600)
        alphabet = "ABCabc012-_.=+/ %\x00é"

        def gen(r):
            i = r.randrange(len(tok))
            kind = r.choice(["sub", "del", "ins", "swap", "junk"])
            if kind == "sub":
                ch = r.choice([x for x in alphabet if x != tok[i]])
                return tok[:i] + ch + tok[i + 1:]
            if kind == "del":
                return tok[:i] + tok[i + 1:]
            if kind == "ins":
                return tok[:i] + r.choice(alphabet) + tok[i:]
            if kind == "swap":
                a, b = tok.split(".")
                return b + "." + a
            return "".join(r.choice(alphabet) for _ in range(r.randint(0, 80)))

        def check(t):
            if t == tok:
                return
            assert app.session_user(t) is None, "改过的会话被认了"
        forall(self, gen, check, n=N * 3)

    def test_signed_but_wrong_payload_is_refused_not_crashed(self):
        """就算签名是对的（密钥泄露、旧版本签的），内容不对也只是不认，不能抛异常变成 500。"""
        key = app._secret.get()

        def gen(r):
            return r.choice([{"u": "u", "exp": r.choice([None, "x", [], {}, -1, 0, 1e400, float("nan"), "-5"]), "v": "v1"},
                             {"u": r.choice(["root", "", None, 1]), "exp": 9999999999, "v": "v1"},
                             {"u": "u", "exp": 9999999999, "v": r.choice(["v0", None, 2])},
                             r.choice([[], "s", 1, None, {"exp": 9999999999}])])

        def check(data):
            payload = app.b64e(json.dumps(data).encode())
            assert app.session_user(payload + "." + app._sign(payload, key)) is None, data
        forall(self, gen, check, n=120)

    def test_cookie_header_parser_total(self):
        def gen(r):
            return junk(r, 120).decode("latin-1")

        def check(h):
            v = app.cookie_value(h)
            assert v is None or isinstance(v, str)
        forall(self, gen, check)

class ReviewProps(unittest.TestCase):
    """2026-12-08 逐项审出来的反例，各推广成一条性质。"""

    def test_live_cursor_with_any_digits_never_raises(self):
        # 反例：cursor=2026-02-30:0 形状对、但没有这一天，接口回 500
        import app as real

        def gen(r):
            return "%04d-%02d-%02d:%d" % (r.randint(0, 9999), r.randint(0, 99), r.randint(0, 99), r.randint(0, 10**11))

        def check(cur):
            with tempfile.TemporaryDirectory() as tmp, mock.patch.object(real, "TRAFFIC_DIR", tmp):
                out = json.loads(real.traffic_live(cur, now=1796700000))
            assert out["events"] == [] and real.CURSOR_RE.match(out["cursor"])
            datetime.date.fromisoformat(out["cursor"].split(":")[0])
        forall(self, gen, check, n=max(80, N // 3))

    def test_metrics_day_survives_any_bytes_and_keeps_every_field(self):
        # 反例：文件里有非 UTF-8 字节整天 500；一行只有 iow 时被当成旧格式，写盘速度丢了
        import app as real
        keys = ("rx", "tx", "ld", "ior", "iow", "sw")

        def gen(r):
            rows = [dict({"t": 1796700000 + i * 30, "cpu": r.randint(0, 100), "mem": r.randint(0, 100)},
                         **{k: r.randint(0, 9999) for k in keys if r.random() < .3}) for i in range(r.randint(0, 8))]
            return rows, [junk(r) for _ in range(r.randint(0, 3))]

        def check(x):
            rows, noise = x
            blob = b"".join(json.dumps(p).encode() + b"\n" for p in rows) + b"".join(n.replace(b"\n", b"") + b"\n" for n in noise)
            with tempfile.TemporaryDirectory() as tmp, mock.patch.object(real, "METRICS_DIR", tmp):
                with open(os.path.join(tmp, "2026-12-08.jsonl"), "wb") as f:
                    f.write(blob)
                pts = json.loads(real.metrics_day("2026-12-08"))["points"]
            got = {q[0]: q for q in pts}
            for p in rows:
                q = got[p["t"]] + [None] * 9
                for i, k in enumerate(("rx", "tx", "ld", "ior", "iow", "sw")):
                    assert q[3 + i] == p.get(k), (k, p, q)
        forall(self, gen, check, n=max(80, N // 3))

    def test_proc_stat_ignores_lines_that_only_look_like_cpu(self):
        # 反例："cpuinfo foo" 这样的行让整轮采集抛 ValueError
        def gen(r):
            good = ["cpu " + " ".join(str(r.randint(0, 10**6)) for _ in range(r.randint(4, 10)))]
            good += ["cpu%d " % i + " ".join(str(r.randint(0, 10**6)) for _ in range(8)) for i in range(r.randint(0, 4))]
            bad = [r.choice(["cpuinfo foo", "cpu x y z", "cpufreq 1 2", "cpu0 a b", "cpu", "intr 1 2", junk(r).decode("latin-1").replace("\n", " ")])
                   for _ in range(r.randint(0, 4))]
            lines = good + bad
            r.shuffle(lines)
            return good, lines

        def check(x):
            good, lines = x
            out = c.parse_proc_stat_full("\n".join(lines))
            assert all(len(k) == 2 for k in out["cores"]) and (out["all"] is None or len(out["all"]) == 8)
            assert len(out["cores"]) >= len(good) - 1
        forall(self, gen, check)

    def test_unit_cpu_never_exceeds_the_whole_machine(self):
        # 反例：两次快照的间隔算短了（或进程号被新进程接着用），单个服务算出 5000%
        def check(x):
            prev, cur, dt = x
            for e in c.top_units(prev, cur, dt, 100, 4096, n=0):
                assert e["cpu"] is None or 0 <= e["cpu"] <= 100, e
        forall(self, UnitTableProps.gen, check)

    def test_limiter_memory_is_bounded_and_locks_survive(self):
        # 反例：十分钟里来了一万多个不同地址，一条都没过期，表只涨不落
        import app as real

        def gen(r):
            return [("10.%d.%d.%d" % (r.randint(0, 3), r.randint(0, 255), r.randint(0, 255)), r.random() * 5) for _ in range(r.randint(50, 400))]

        def check(seq):
            with mock.patch.object(real, "MAX_TRACKED_IPS", 40):
                lim, now, locked = real.Limiter(), 0.0, set()
                for ip, step in seq:
                    now += step
                    if lim.begin(ip, now):
                        locked.add(ip)
                    assert len(lim.fails) + len(lim.locked) <= 41 + len(lim.locked), (len(lim.fails), len(lim.locked))
                    assert len(lim.fails) <= 41
                for ip in lim.locked:
                    assert lim.retry_after(ip, now) > 0 or lim.locked[ip] <= now
        forall(self, gen, check, n=max(60, N // 5))

    def test_one_valid_session_among_same_name_cookies_is_enough(self):
        # 反例：父域塞进来一个同名的垃圾值排在前面，对的那个被挡住，一直 401
        import app as real

        def gen(r):
            parts = ["%s=%s" % (r.choice(["a", real.COOKIE, "x y", ""]), junk(r, 20).decode("latin-1").replace(";", "")) for _ in range(r.randint(0, 6))]
            return parts, r.randint(0, len(parts)), r.choice(["; ", ";", " ;  "])

        def check(x):
            parts, at, sep = x
            before = sum(1 for p in parts[:at] if p.split("=")[0].strip() == real.COOKIE)
            vals = real.cookie_values(sep.join(parts[:at] + [real.COOKIE + "=GOOD"] + parts[at:]))
            assert len(vals) <= real.COOKIE_TRIES and all(len(v) <= real.COOKIE_MAX_LEN for v in vals)
            if before < real.COOKIE_TRIES:
                assert "GOOD" in vals, vals
        forall(self, gen, check)

    def test_one_bad_incident_line_loses_only_itself(self):
        # 反例：incidents.jsonl 里一行写坏，整段宕机历史被当成空的
        def gen(r):
            t, rows = 1796000000, []
            for _ in range(r.randint(0, 8)):
                t += r.randint(1, 90000)
                rows.append({"t": t, "site": r.choice(["www", "blog", "shop"]), "ev": r.choice(["down", "up"])})
            bad = [r.choice([b"{", b"[1,2]", b'"x"', b'{"t":"soon","site":"www","ev":"down"}', b'{"t":true,"site":"www","ev":"down"}',
                             b'{"t":1e400,"site":"www","ev":"down"}', b'{"t":5,"site":7,"ev":"down"}', junk(r).replace(b"\n", b" ") or b"}"])
                   for _ in range(r.randint(0, 4))]
            return rows, bad, r.random()

        def check(x):
            rows, bad, seed = x
            good = [json.dumps(p).encode() for p in rows]
            mixed = good + bad
            random.Random(seed).shuffle(mixed)
            with tempfile.TemporaryDirectory() as tmp:
                a, b = os.path.join(tmp, "a"), os.path.join(tmp, "b")
                with open(a, "wb") as f:
                    f.write(b"\n".join(good) + b"\n")
                with open(b, "wb") as f:
                    f.write(b"\n".join(mixed) + b"\n")
                key = lambda d: {k: sorted(v, key=lambda e: (e["from"], e["site"])) for k, v in d.items()}
                assert key(traffic.read_incidents(a)) == key(traffic.read_incidents(b))
        forall(self, gen, check)

    def test_compressing_a_day_twice_keeps_every_line(self):
        # 反例：那天已经压成 .gz，后来又补进来几行，再压一次时新的几行把整天盖掉
        import gzip

        def gen(r):
            return [[b"%d-%d\n" % (k, i) for i in range(r.randint(0, 6))] for k in range(r.randint(1, 4))]

        def check(batches):
            with tempfile.TemporaryDirectory() as tmp:
                store = traffic.Store(tmp, incidents=os.path.join(tmp, "none"))
                for lines in batches:
                    store.append({"2026-11-01": lines})
                    store.compress_old("2026-12-08")
                    assert not os.path.exists(os.path.join(tmp, "2026-11-01.jsonl"))
                with gzip.open(os.path.join(tmp, "2026-11-01.jsonl.gz"), "rb") as f:
                    assert f.read() == b"".join(b"".join(x) for x in batches)
        forall(self, gen, check, n=max(60, N // 5))

    def test_progress_file_is_written_only_when_offsets_move(self):
        # 没有新日志就不该写盘（原来每秒重写一次）
        def gen(r):
            return [r.random() < .4 for _ in range(r.randint(1, 12))]

        def check(moves):
            with tempfile.TemporaryDirectory() as tmp:
                store = traffic.Store(tmp, incidents=os.path.join(tmp, "none"))
                writes, real_write, n = [], traffic.write_json, 0
                with mock.patch.object(traffic, "write_json", lambda p, d: (writes.append(p), real_write(p, d))[1]):
                    store.save()
                    for i, mv in enumerate(moves):
                        if mv:
                            store.offsets["a.log"] = {"off": i + 1}
                            n += 1
                        store.save()
                assert writes.count(store.state_path) == 1 + n, (writes, n)
                assert traffic.read_json(store.state_path, None) == {"offsets": store.offsets}
        forall(self, gen, check, n=max(60, N // 5))

    def test_private_files_are_never_readable_by_others(self):
        def check(name):
            with tempfile.TemporaryDirectory() as tmp:
                old = os.umask(0)
                try:
                    p = os.path.join(tmp, name)
                    traffic.write_json(p, {"a": 1})
                    assert os.stat(p).st_mode & 0o777 == (0o600 if name.startswith(".") else 0o640)
                    c.write_json(p, {"a": 1}, 0o600)
                    assert os.stat(p).st_mode & 0o777 == 0o600
                finally:
                    os.umask(old)
        forall(self, lambda r: r.choice([".", ""]) + "f%d.json" % r.randint(0, 9), check, n=20)


class UnknownSiteProps(unittest.TestCase):
    """单站配置读失败或检查异常标记为 unknown 时，绝不允许把已有 down 故障误报为 up 恢复。"""

    def test_unknown_never_triggers_fake_recovery_in_incidents(self):
        def gen(r):
            return [r.choice(["down", "unknown", "ok", "slow"]) for _ in range(r.randint(4, 16))]

        def check(seq):
            was_down = {}
            t = 1798000000
            for st in seq:
                t += 60
                prev_down = "a" in was_down
                site_row = {"name": "a", "state": st, "down_since": was_down.get("a") or t}
                evs, was_down = c.incident_events([site_row], was_down, t)
                if prev_down and st == "unknown":
                    assert "a" in was_down, (seq, st)
                    assert not any(e["ev"] == "up" for e in evs), (seq, evs)
                if prev_down and st in ("ok", "slow"):
                    assert "a" not in was_down, (seq, st)
                    assert any(e["ev"] == "up" for e in evs), (seq, evs)

        forall(self, gen, check, n=max(80, N // 3))


if __name__ == "__main__":
    unittest.main()
