"""CLI 与 MCP 共用的只读查询。只接受部署端配置的文件位置，输出固定字段。"""

import datetime as dt
import json
import math
import os
import stat
import struct
import subprocess
import time
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

MAX_BYTES = 4 * 1024 * 1024
MAX_SITES = 512
STATES = ("ok", "down", "slow", "unknown")
UNITS = ("terra-console.service", "terra-console-collect.timer", "terra-console-traffic.service")


class Unavailable(Exception):
    """错误消息使用固定文案，避免泄露服务器路径和文件内容。"""


def configured(new, old, default):
    return Path(os.environ.get(new) or os.environ.get(old) or default)


def source(kind):
    base = configured("TERRA_DATA_DIR", "TC_CONSOLE_DATA", "/var/lib/terra-console")
    if kind == "state":
        return configured("TERRA_STATE_FILE", "TC_CONSOLE_STATE", base / "state.json")
    return configured("TERRA_TRAFFIC_DIR", "TC_CONSOLE_TRAFFIC", base / "traffic") / "days.json"


def read_object(kind):
    path = source(kind)
    if not path.is_absolute() or ".." in path.parts:
        raise Unavailable("数据路径须为绝对路径")
    try:
        with ExitStack() as stack:
            parent = None
            for part in path.parts[:-1]:
                parent = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
                stack.callback(os.close, parent)
            fd = os.open(path.name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=parent)
            with os.fdopen(fd, "rb") as f:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise Unavailable("数据文件类型不受支持")
                raw = f.read(MAX_BYTES + 1)
                if len(raw) > MAX_BYTES:
                    raise Unavailable("汇总文件超过 4 MiB")
                data = json.loads(raw)
    except FileNotFoundError:
        raise Unavailable("尚无采集文件") from None
    except PermissionError:
        raise Unavailable("当前用户没有读取权限") from None
    except (ValueError, OSError, RecursionError):
        raise Unavailable("汇总文件不可读或格式错误") from None
    if not isinstance(data, dict):
        raise Unavailable("汇总格式错误")
    return data


def number(value, maximum=1e22, minimum=0):
    if type(value) in (int, float) and minimum <= value <= maximum:
        return value
    return None


def pct(pair):
    if isinstance(pair, dict):
        total = number(pair.get("total"))
        used = number(pair.get("used"), total or 0)
        if total and used is not None:
            return round(100 * used / total, 1)
    return None


def freshness(data, key):
    stamp = number(data.get(key), 4102444800, 1)
    if stamp is None:
        raise Unavailable("缺少有效的采样时间")
    age = int(time.time() - stamp)
    return {"ts": int(stamp), "age_s": age, "fresh": -60 <= age <= 120}


def snapshot(show_sites=False):
    data = read_object("state")
    out = freshness(data, "ts")
    server = data.get("server")
    if not isinstance(server, dict):
        server = {}
    out["resources"] = {
        "cpu_pct": number(server.get("cpu"), 100),
        "memory_pct": pct(server.get("mem")),
        "disk_pct": pct(server.get("disk")),
    }
    rows = data.get("sites")
    if not isinstance(rows, list):
        if show_sites:
            raise Unavailable("本轮站点数据缺失")
        return dict(out, counts=None, p95_ms=None)
    if len(rows) > MAX_SITES:
        raise Unavailable("站点列表超过 512 条")
    counts, timings, sites = Counter(), [], []
    for index, item in enumerate(rows, 1):
        site = item if isinstance(item, dict) else {}
        status = site.get("state")
        if status not in STATES:
            status = "unknown"
        counts[status] += 1
        ms = number(site.get("ms"), 3600000) if status != "unknown" else None
        if ms is not None:
            timings.append(ms)
        sites.append(
            {
                "index": index,
                "state": status,
                "ms": ms,
                "cert_days": number(site.get("cert_days"), 36500, -36500),
            }
        )
    out["counts"] = {k: counts[k] for k in STATES}
    out["p95_ms"] = sorted(timings)[math.ceil(0.95 * len(timings)) - 1] if timings else None
    if show_sites:
        out["sites"] = sites
    return out


def traffic(days=7):
    if type(days) is not int or not 1 <= days <= 30:
        raise ValueError("天数须为 1–30 的整数")
    data = read_object("traffic")
    rows = data.get("days")
    if not isinstance(rows, dict):
        raise Unavailable("按日汇总缺失")
    try:
        tz = dt.timezone(dt.timedelta(hours=float(os.environ.get("TERRA_TZ_OFFSET", "8"))))
    except (ValueError, OverflowError):
        raise Unavailable("时区配置无效") from None
    today = dt.datetime.now(tz).date()
    series = []
    for i in reversed(range(days)):
        date = (today - dt.timedelta(days=i)).isoformat()
        row = rows.get(date)
        item = {"date": date}
        for field in ("req", "people", "s4", "s5"):
            v = row.get(field) if isinstance(row, dict) else None
            item[field] = v if type(v) is int and 0 <= v <= 2**53 - 1 else None
        series.append(item)
    # 流水静默期间文件时间不更新，不能据此断言采集器停机。
    return {"updated": freshness(data, "updated")["ts"], "days": series}


def service(unit):
    try:
        proc = subprocess.run(
            ["/usr/bin/systemctl", "is-active", unit],
            check=False,
            timeout=2,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"},
        )
        word = proc.stdout.strip()
        if word in (b"active", b"inactive", b"failed", b"activating", b"deactivating"):
            return word.decode("ascii")
    except (OSError, subprocess.TimeoutExpired):
        pass
    return "unknown"


def geo_status(name):
    root = configured("TERRA_GEO_DIR", "TC_GEO_DIR", "/opt/terra-console/geoip")
    path = root / name
    try:
        if not path.is_file():
            return "missing"
        import mmdb

        mmdb.Reader(str(path)).close()
        return "ok"
    except (
        OSError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        OverflowError,
        RecursionError,
        struct.error,
    ):
        return "invalid"


def nginx_paths():
    # 只检查已知目录，绝不读取配置正文、日志内容或猜测用户名。
    vhosts = Path(os.environ.get("TERRA_VHOST_DIR") or "/etc/nginx/conf.d")
    logs = configured("TERRA_LOG_DIR", "TC_TRAFFIC_LOGS", "/var/log/nginx")

    def readable(path):
        return path.is_absolute() and path.is_dir() and os.access(path, os.R_OK | os.X_OK)

    return {
        "vhosts_readable": readable(vhosts),
        "logs_readable": readable(logs),
        "baota_layout": all(
            Path(p).is_dir() for p in ("/www/server/panel/vhost/nginx", "/www/wwwlogs")
        ),
    }


def doctor():
    result = {
        "nginx": nginx_paths(),
        "services": {u: service(u) for u in UNITS},
        "geoip": {k: geo_status("dbip-" + k + ".mmdb") for k in ("city", "asn")},
    }
    for key, query in (("state", snapshot), ("traffic", lambda: traffic(1))):
        try:
            row = query()
            result[key] = {k: row[k] for k in ("ts", "fresh", "updated") if k in row}
        except Unavailable as err:
            result[key] = {"error": str(err)}
    result["ready"] = (
        all(v == "active" for v in result["services"].values())
        and result["state"].get("fresh") is True
        and "error" not in result["traffic"]
    )
    return result
