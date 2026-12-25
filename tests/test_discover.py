"""discover.py 的测试：通用 Nginx vhost 配置解析、持久化站点 ID 与防丢站验证。

运行：python3 -m unittest discover -s tests -v
"""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))

import discover as d  # noqa: E402

PROXY = """
# 反代站：80 跳转 + 443 正式
server {
    listen 80;
    listen [::]:80;
    server_name shop.example.cn;
    location ^~ /.well-known/acme-challenge/ { root /var/www/acme; }
    location / { return 301 https://$host$request_uri; }
}
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name shop.example.cn;
    ssl_certificate     /etc/letsencrypt/live/shop.example.cn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/shop.example.cn/privkey.pem;
    add_header X-Note "a;b {c}" always;   # 引号里的分号和花括号
    location = /api/agent/ws {
        proxy_pass http://127.0.0.1:8788;
        proxy_set_header Upgrade $http_upgrade;
    }
    location ^~ /mcp/ { return 404; }
    location / {
        proxy_pass http://127.0.0.1:8788;
        # proxy_pass http://127.0.0.1:9999;
    }
    access_log  /var/log/nginx/shop.example.cn.log;
    error_log   /var/log/nginx/shop.example.cn.error.log;
}
"""

STATIC_WITH_API = """
server
{
    listen 80;
    listen 443 ssl;
    listen 443 quic;
    http2 on;
    server_name example.cn www.example.cn;
    index index.html;
    root /var/www/example.cn;
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/acme;
    }
    ssl_certificate    /etc/letsencrypt/live/203.0.113.7/fullchain.pem;
    location ~* \\.(css|js)$ { add_header Cache-Control "no-cache" always; access_log off; }
    location /api/ {
        proxy_pass http://127.0.0.1:8733;
        access_log off;
    }
    location /far/ { proxy_pass http://10.0.0.8:9000; }
    location /sock/ { proxy_pass http://unix:/run/x.sock; }
    location / { try_files $uri $uri/ =404; }
    access_log  /var/log/nginx/example.cn.log;
}
"""

BARE = """
server
{
    listen 80;
    listen 443 ssl;
    server_name 203.0.113.7;
    root /var/www/acme;
    ssl_certificate    /etc/letsencrypt/live/203.0.113.7/fullchain.pem;
    location ~ .*\\.(js|css)?$
    {
        expires      12h;
        access_log /dev/null;
    }
    access_log  /var/log/nginx/203.0.113.7.log;
}
"""

DEFAULT = "server\n{\n    listen 80;\n    server_name _;\n    index index.html;\n    root /var/www/html;\n}\n"
PHPFPM = "server {\n\tlisten 80;\n\tserver_name 127.0.0.1;\n\tallow 127.0.0.1;\n\tlocation /nginx_status {\n\t\tstub_status on;\n\t}\n}\n"
UPSTREAM = """
upstream backend { server 127.0.0.1:7001; server 127.0.0.1:7002; }
server { listen 80; server_name plain.example.org; location / { proxy_pass http://backend; } }
"""


class ParseTest(unittest.TestCase):
    def test_proxy_site(self):
        s = d.site_from_conf(PROXY)
        self.assertEqual(s, {"kind": "site", "host": "shop.example.cn", "names": ["shop.example.cn"], "ssl": True, "root": None,
                             "ports": [8788], "cert": "/etc/letsencrypt/live/shop.example.cn/fullchain.pem",
                             "log": "/var/log/nginx/shop.example.cn.log"})

    def test_static_site_with_api_proxy(self):
        s = d.site_from_conf(STATIC_WITH_API)
        self.assertEqual((s["host"], s["names"], s["root"], s["ports"]),
                         ("example.cn", ["example.cn", "www.example.cn"], "/var/www/example.cn", [8733]))  # 别的机器、unix socket 不算

    def test_bare_ip_default_and_fragments(self):
        s = d.site_from_conf(BARE)
        self.assertEqual((s["kind"], s["host"], s["log"]), ("bare", "203.0.113.7", "/var/log/nginx/203.0.113.7.log"))
        for text in (DEFAULT, PHPFPM, "log_format x '$remote_addr';\n", "", "server {"):
            self.assertIsNone(d.site_from_conf(text))

    def test_upstream_and_plain_http(self):
        s = d.site_from_conf(UPSTREAM)
        self.assertEqual((s["host"], s["ssl"], s["ports"], s["cert"]), ("plain.example.org", False, [7001], None))

    def test_which_files_count(self):
        ok = [f for f in ("shop.example.cn.conf", "0.default.conf", "0.websocket.conf", "panel.example.cn.conf.bak-20261024",
                          "x.conf.bak-http", "phpfpm_status.conf", "notes.txt") if d.is_site_conf(f)]
        self.assertEqual(ok, ["shop.example.cn.conf", "phpfpm_status.conf"])   # phpfpm_status 靠 server_name 是回环被筛掉

    def test_name_kind(self):
        self.assertEqual([d.name_kind(x) for x in ("a.example.cn", "203.0.113.7", "127.0.0.1", "_", "localhost", "*.example.cn", "~^x$")],
                         ["domain", "ip", None, None, None, None, None])

    def test_log_name(self):
        self.assertEqual(d.log_name("/var/log/nginx/a.example.cn.log", "/var/log/nginx"), "a.example.cn")
        for bad in ("/var/log/a.log", "/var/log/nginx/sub/a.log", "/var/log/nginx/a.txt", None, "/var/log/nginx/.log"):
            self.assertIsNone(d.log_name(bad, "/var/log/nginx"))


class NamingTest(unittest.TestCase):
    def sites(self, *hosts, **extra):
        return [dict({"kind": "bare" if h[0].isdigit() else "site", "host": h, "names": [h]}, **extra.get(h, {})) for h in hosts]

    def test_ids_are_subdomain_labels(self):
        got = d.assign_ids(self.sites("203.0.113.7", "example.cn", "shop.example.cn", "a.b.example.cn", "other.org", "blog.other.org", "lonely.net"))
        # 第二个主域名也该叫 www，但名字已经被占了：退回整个域名
        self.assertEqual([s["id"] for s in got], ["bare", "www", "shop", "a.b", "other.org", "blog", "lonely.net"])
        # 只有子域名、主域名不在这台机器上：没有上级可减，用整个域名；带 www. 别名的单独一个站叫 www
        self.assertEqual([s["id"] for s in d.assign_ids(self.sites("x.example.cn"))], ["x.example.cn"])
        solo = d.assign_ids([{"kind": "site", "host": "solo.net", "names": ["solo.net", "www.solo.net"]}])
        self.assertEqual(solo[0]["id"], "www")

    def test_overrides_order_label_hidden_deps(self):
        sites = d.assign_ids(self.sites("203.0.113.7", "example.cn", "zeta.example.cn", "alpha.example.cn", "old.example.cn", "new.example.cn"))
        ov = {"order": ["www", "zeta"],
              "sites": {"old": {"hidden": True}, "alpha": {"label": "甲", "deps": {"units": ["u1"], "containers": ["c1"]}},
                        "new.example.cn": {"id": "fresh"}}}
        got = d.apply_overrides(sites, ov)
        self.assertEqual([s["id"] for s in got], ["www", "zeta", "alpha", "fresh", "bare"])   # 没配的按域名排在后面，直连 IP 最后
        alpha = got[2]
        self.assertEqual((alpha["label"], alpha["dep_units"], alpha["dep_containers"]), ("甲", ["u1"], ["c1"]))
        self.assertEqual((got[0]["dep_units"], got[0].get("label")), ([], None))
        # 没有 overrides：一个不少，照样显示
        self.assertEqual([s["id"] for s in d.apply_overrides(sites, {})], ["alpha", "www", "new", "old", "zeta", "bare"])

    def test_persistent_registry_prevents_id_drift_and_collision_never_drops_site(self):
        # P1-09：先发现 api.example.cn，随后新增主域 example.cn，老站 ID 不得漂移
        reg = {}
        first = d.assign_ids(self.sites("api.example.cn"), registry=reg)
        self.assertEqual(first[0]["id"], "api.example.cn")
        self.assertEqual(reg.get("api.example.cn"), "api.example.cn")

        second = d.assign_ids(self.sites("example.cn", "api.example.cn", "shop.example.cn"), registry=reg)
        by_host = {s["host"]: s["id"] for s in second}
        self.assertEqual(by_host["api.example.cn"], "api.example.cn")
        self.assertEqual(by_host["example.cn"], "www")
        self.assertEqual(by_host["shop.example.cn"], "shop")

        # 两个不同域名被 overrides 映射到同一 ID 时，不静默丢站，后者退回完整域名
        sites = d.assign_ids(self.sites("alpha.one.cn", "beta.two.cn"))
        ov = {"sites": {"alpha.one.cn": {"id": "shared"}, "beta.two.cn": {"id": "shared"}}}
        got = d.apply_overrides(sites, ov)
        self.assertEqual(len(got), 2)
        self.assertEqual({s["host"]: s["id"] for s in got}, {"alpha.one.cn": "shared", "beta.two.cn": "beta.two.cn"})


class DirTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, name, text):
        with open(os.path.join(self.tmp.name, name), "w", encoding="utf-8") as f:
            f.write(text)

    def test_find_sites_in_vhost_dir(self):
        self.put("0.default.conf", DEFAULT)
        self.put("phpfpm_status.conf", PHPFPM)
        self.put("203.0.113.7.conf", BARE)
        self.put("example.cn.conf", STATIC_WITH_API)
        self.put("shop.example.cn.conf", PROXY)
        self.put("shop.example.cn.conf.bak-20261111", PROXY.replace("shop.", "ghost."))
        os.makedirs(os.path.join(self.tmp.name, "extension.conf"))      # 目录不看
        got = d.find_sites({}, self.tmp.name)
        self.assertEqual([(s["id"], s["host"]) for s in got], [("www", "example.cn"), ("shop", "shop.example.cn"), ("bare", "203.0.113.7")])
        self.put("oop.example.cn.conf", PROXY.replace("shop.", "oop.").replace("8788", "8800"))   # 新上一个站：不改代码就多一个
        self.assertEqual([s["id"] for s in d.find_sites({}, self.tmp.name)], ["www", "oop", "shop", "bare"])

    def test_own_units_skip_symlinks(self):
        self.put("api-worker.service", "[Unit]\n")
        self.put("blog-app.service", "[Unit]\n")
        self.put("getty@.service", "[Unit]\n")
        self.put("some.timer", "[Timer]\n")
        os.symlink("/dev/null", os.path.join(self.tmp.name, "masked.service"))
        self.assertEqual(d.own_units(self.tmp.name), ["api-worker", "blog-app"])
        self.assertEqual(d.own_units(os.path.join(self.tmp.name, "nope")), [])

    def test_load_overrides_tolerates_missing_and_broken(self):
        p = os.path.join(self.tmp.name, "o.json")
        self.assertEqual(d.load_overrides(p), {})
        self.put("o.json", "{nope")
        self.assertEqual(d.load_overrides(p), {})
        self.put("o.json", json.dumps({"order": ["www"]}))
        self.assertEqual(d.load_overrides(p), {"order": ["www"]})

    def test_shipped_overrides_is_valid_json(self):
        ov = d.load_overrides(os.path.join(os.path.dirname(os.path.abspath(d.__file__)), "overrides.json"))
        self.assertIsInstance(ov.get("order"), list)
        self.assertIsInstance(ov.get("labels"), dict)


if __name__ == "__main__":
    unittest.main()
