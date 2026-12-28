"""仅使用合成数据，检查 CLI 和 MCP 的一致性、协议与信息边界。"""

import datetime as dt
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import terra_query as q

if __package__:
    from .test_traffic import build_mmdb
else:
    from test_traffic import build_mmdb


class Tools(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.env = {
            "PATH": os.environ["PATH"],
            "TERRA_DATA_DIR": str(self.root),
            "TERRA_GEO_DIR": str(self.root),
            "TERRA_TZ_OFFSET": "0",
        }
        (self.root / "traffic").mkdir()
        self.ts = int(time.time())
        self.state = self.root / "state.json"
        self.sample = {
            "ts": self.ts,
            "host": {"ip": "192.0.2.1"},
            "server": {"cpu": 0, "mem": {"used": 35, "total": 70}, "disk": {"used": 120, "total": 100}},
            "biz": {"text": "sensitive"},
            "sites": [
                {"name": "private", "state": "down", "ms": 240, "err": "sensitive"},
                {"state": "unknown", "ms": 0},
                {"state": "ok", "ms": 31, "cert_days": -1},
                {"state": "slow", "ms": 2000},
                {"state": "private"},
            ],
        }
        self.state.write_text(json.dumps(self.sample))
        yesterday = dt.datetime.now(dt.timezone.utc).date() - dt.timedelta(days=1)
        self.days = self.root / "traffic/days.json"
        self.days.write_text(
            json.dumps(
                {
                    "updated": self.ts,
                    "days": {
                        str(yesterday): {
                            "req": 123,
                            "people": 10,
                            "s4": 4,
                            "s5": 0,
                            "sites": {"sensitive": 100},
                        }
                    },
                }
            )
        )

    def cli(self, *args, code=0, env=None, exe=None, stdin=None):
        result = subprocess.run(
            [str(exe or ROOT / "terra"), *args],
            input=stdin,
            env=env or self.env,
            text=True,
            capture_output=True,
            check=False,
            timeout=12,
        )
        self.assertEqual(result.returncode, code, result.stderr)
        for secret in ("sensitive", "private", "192.0.2.1", str(self.root), "Traceback"):
            self.assertNotIn(secret, result.stdout + result.stderr)
        return result.stdout

    def test_cli(self):
        s = json.loads(self.cli("status", "--json"))
        self.assertEqual(s["counts"], {"ok": 1, "slow": 1, "unknown": 2, "down": 1})
        self.assertEqual(s["resources"], {"cpu_pct": 0, "memory_pct": 50, "disk_pct": None})
        self.assertEqual(s["p95_ms"], 2000)
        self.assertNotIn("sites", s)
        self.assertIn("站点 #1", self.cli("sites"))
        self.assertIn("CPU 0", self.cli("status"))
        rows = json.loads(self.cli("sites", "--json"))["sites"]
        self.assertEqual(rows[2]["cert_days"], -1)
        self.assertIsNone(rows[1]["ms"])

    def test_installed_layout(self):
        target = self.root / "installed"
        (target / "server").mkdir(parents=True)
        shutil.copy(ROOT / "terra", target / "terra")
        for f in ["terra.py", "terra_query.py", "terra_mcp.py", "mmdb.py"]:
            shutil.copy(ROOT / "server" / f, target / "server" / f)
        self.assertTrue(json.loads(self.cli("status", "--json", exe=target / "terra"))["fresh"])

    def test_traffic(self):
        rows = json.loads(self.cli("traffic", "--days", "3", "--json"))["days"]
        self.assertEqual([r["req"] for r in rows], [None, 123, None])
        self.assertEqual(rows[1]["s5"], 0)
        self.assertIn("123", self.cli("traffic"))
        for n in ("0", "31", "-3"):
            self.assertIn("error", json.loads(self.cli("traffic", "--days", n, "--json", code=2)))
        self.cli("traffic", "--json", env=dict(self.env, TERRA_TZ_OFFSET="invalid"), code=2)

    def test_untrusted_files(self):
        self.state.write_text("invalid")
        self.cli("status", "--json", code=2)
        self.state.write_text("x" * (q.MAX_BYTES + 1))
        self.cli("status", "--json", code=2)
        self.state.unlink()
        self.cli("status", "--json", code=2)
        self.state.symlink_to(self.days)
        self.cli("status", "--json", code=2)
        self.state.unlink()
        os.link(self.days, self.state)
        self.cli("status", "--json", code=2)
        self.state.unlink()
        os.mkfifo(self.state)
        self.cli("status", "--json", code=2)

    def test_stale_missing(self):
        for age in (-900, 301):
            self.state.write_text(json.dumps({"ts": self.ts - age}))
            d = json.loads(self.cli("status", "--json"))
            self.assertFalse(d["fresh"])
            self.assertIsNone(d["counts"])
            self.cli("sites", "--json", code=2)

    def test_nginx_layout(self):
        with patch.dict(
            os.environ, {"TERRA_VHOST_DIR": str(self.root), "TERRA_LOG_DIR": str(self.root / "missing")}
        ):
            result = q.nginx_paths()
            self.assertTrue(result["vhosts_readable"])
            self.assertFalse(result["logs_readable"])
            self.assertNotIn(str(self.root), json.dumps(result))
        with patch.object(Path, "is_dir", return_value=True):
            self.assertTrue(q.nginx_paths()["baota_layout"])

    def test_doctor(self):
        with (
            patch.dict(os.environ, self.env, clear=True),
            patch.object(q, "service", return_value="active"),
        ):
            self.assertEqual(q.doctor()["geoip"]["city"], "missing")
            build_mmdb(self.root / "dbip-city.mmdb", {})
            (self.root / "dbip-asn.mmdb").write_bytes(b"bad")
            self.assertEqual(q.doctor()["geoip"], {"city": "ok", "asn": "invalid"})
            self.assertTrue(q.doctor()["ready"])
            self.state.write_text("{}")
            self.assertFalse(q.doctor()["ready"])

    def rpc(self, *messages):
        chunks = [m if isinstance(m, str) else json.dumps(m) for m in messages]
        return [json.loads(x) for x in self.cli("mcp", stdin="\n".join(chunks) + "\n").splitlines()]

    @staticmethod
    def request(method, **params):
        return {"jsonrpc": "2.0", "method": method, "params": params, "id": 1}

    def test_mcp(self):
        req = self.request
        rows = self.rpc(
            req("tools/list"),
            req("initialize", protocolVersion="2025-06-18"),
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            req("tools/list"),
            req("tools/call", name="terra_sites"),
            req("tools/call", name="terra_traffic", arguments={"days": 3}),
            req("ping"),
        )
        self.assertEqual(len(rows), 6)
        self.assertEqual(rows[0]["error"]["code"], -32002)
        self.assertEqual(rows[1]["result"]["protocolVersion"], "2025-06-18")
        tools = rows[2]["result"]["tools"]
        self.assertEqual(len(tools), 4)
        self.assertTrue(all(t["annotations"]["readOnlyHint"] for t in tools))
        self.assertEqual(
            json.loads(rows[3]["result"]["content"][0]["text"])["sites"],
            json.loads(self.cli("sites", "--json"))["sites"],
        )
        self.assertEqual(len(json.loads(rows[4]["result"]["content"][0]["text"])["days"]), 3)
        self.assertEqual(rows[5]["result"], {})

    def test_mcp_errors(self):
        req = self.request
        self.days.write_text("no")
        args = [{"path": "/etc/hosts"}, {"days": False}, {"days": 9999}, {"days": 1.1}, {"days": 0}]
        rows = self.rpc(
            req("initialize", protocolVersion="other"),
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            *(req("tools/call", name="terra_traffic", arguments=a) for a in args),
            req("tools/call", name="terra_traffic"),
            req("tools/call", name="unknown"),
            "invalid",
            " " * 70000,
            req("ping"),
        )
        self.assertTrue(all("error" in r for r in rows[1:6]))
        self.assertTrue(rows[6]["result"]["isError"])
        self.assertEqual([r["error"]["code"] for r in rows[7:10]], [-32602, -32700, -32600])
        self.assertEqual(rows[-1]["result"], {})
