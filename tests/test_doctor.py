"""只在临时目录内模拟 systemd 与地理库。"""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

if __package__:
    from .test_traffic import build_mmdb
else:
    from test_traffic import build_mmdb


class DoctorTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        ctl = self.root / "systemctl"
        ctl.write_text("""#!/bin/sh
echo private-message >&2
echo private-message
[ "$1" = is-active ] && [ "$2" = --quiet ] && [ "$3" != "$INACTIVE" ]
""")
        ctl.chmod(0o755)
        self.city = self.root / "dbip-city.mmdb"
        self.asn = self.root / "dbip-asn.mmdb"
        for file in (self.city, self.asn):
            build_mmdb(file, {})

    def check(self, code, inactive=""):
        env = dict(os.environ, PATH=f"{self.root}:{os.environ['PATH']}",
                   TERRA_GEO_DIR=str(self.root), INACTIVE=inactive)
        script = Path(__file__).resolve().parents[1] / "deploy" / "doctor.sh"
        result = subprocess.run(["bash", str(script)], cwd=self.root, env=env,
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, code, result.stdout)
        self.assertEqual(result.stderr, "")
        self.assertNotIn("private-message", result.stdout)
        self.assertNotIn(str(self.root), result.stdout)
        return result.stdout

    def test_healthy(self):
        self.assertEqual(self.check(0).count("[OK]"), 5)

    def test_city_missing(self):
        self.city.unlink()
        out = self.check(2)
        self.assertIn("[!] GeoIP dbip-city.mmdb", out)
        self.assertIn("[OK] GeoIP dbip-asn.mmdb", out)

    def test_asn_invalid(self):
        self.asn.write_bytes(b"invalid")
        out = self.check(2)
        self.assertIn("[OK] GeoIP dbip-city.mmdb", out)
        self.assertIn("[!] GeoIP dbip-asn.mmdb 无法解析", out)

    def test_service_failure_takes_priority(self):
        self.asn.unlink()
        unit = "terra-console-collect.timer"
        out = self.check(1, unit)
        self.assertIn(f"[!] {unit}", out)
        self.assertIn("[!] GeoIP dbip-asn.mmdb", out)
