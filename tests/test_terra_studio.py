"""装成应用用到的静态文件：清单、图标齐全且尺寸对得上；前端不留会缓存私有数据的东西。"""
import json
import os
import re
import struct
import unittest

WEB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web")
STUDIO = os.path.join(WEB, "studio")


def png_size(path):
    with open(path, "rb") as fh:
        head = fh.read(24)
    assert head[:8] == b"\x89PNG\r\n\x1a\n"
    return "%dx%d" % struct.unpack(">II", head[16:24])


class StudioAssets(unittest.TestCase):
    def test_manifest_icons(self):
        with open(os.path.join(STUDIO, "manifest.json"), encoding="utf-8") as fh:
            m = json.load(fh)
        self.assertEqual((m["id"], m["start_url"], m["scope"], m["display"]), ("/", "/", "/", "standalone"))
        for icon in m["icons"]:
            path = os.path.join(STUDIO, icon["src"])
            self.assertTrue(os.path.isfile(path), icon["src"])
            if icon["type"] == "image/png":
                self.assertEqual(png_size(path), icon["sizes"])
        have = {(i["sizes"], i["purpose"]) for i in m["icons"]}
        self.assertLessEqual({("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")}, have)
        self.assertEqual(png_size(os.path.join(STUDIO, "apple-touch-icon.png")), "180x180")

    def test_icons_are_png_only(self):
        with open(os.path.join(STUDIO, "manifest.json"), encoding="utf-8") as fh:
            m = json.load(fh)
        self.assertFalse(os.path.exists(os.path.join(STUDIO, "icon.svg")))
        self.assertTrue(all(i["type"] == "image/png" for i in m["icons"]))
        self.assertEqual(m["background_color"], "#05070b")
        self.assertEqual(m["theme_color"], "#05070b")

    def test_only_preferences_are_stored(self):
        with open(os.path.join(WEB, "terra-studio.js"), encoding="utf-8") as fh:
            js = fh.read()
        self.assertNotRegex(js, r"serviceWorker|caches\.|indexedDB|sessionStorage|document\.cookie")
        self.assertEqual(re.findall(r"localStorage\.setItem\(([^)]*\))", js), ["KEY, JSON.stringify(prefs)"])


if __name__ == "__main__":
    unittest.main()
