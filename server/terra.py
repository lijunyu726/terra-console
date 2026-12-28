"""Terra 的本地只读命令行入口。"""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import terra_query as q


def display(v):
    return "—" if v is None else str(v)


def describe(command, data):
    if command == "traffic":
        print("日期          请求      访客估算      4xx      5xx")
        for row in data["days"]:
            print(row["date"], *(display(row[k]).rjust(8) for k in ("req", "people", "s4", "s5")))
        print("— 表示缺测，今天只统计已采集的请求。")
    elif command == "doctor":
        for name, value in data["services"].items():
            print(name, value)
        print(
            "主机采样",
            data["state"].get("error") or ("正常" if data["state"]["fresh"] else "过期或时钟异常"),
        )
        print("访问汇总", data["traffic"].get("error", "可读"))
        nginx = data["nginx"]
        for name, key in (("站点配置", "vhosts_readable"), ("访问日志", "logs_readable")):
            print(name, "当前用户可读目录" if nginx[key] else "请核对目录或当前用户权限")
        if nginx["baota_layout"]:
            print("检测到宝塔常见目录，请核对 TERRA_VHOST_DIR 和 TERRA_LOG_DIR。")
        print("城市库", data["geoip"]["city"], "· ASN 库", data["geoip"]["asn"])
        if data["geoip"]["city"] != "ok":
            print("城市定位库不可用时，缺少坐标的访问不会显示弧线。")
    else:
        print("采样距今", data["age_s"], "秒", "" if data["fresh"] else "（过期或时钟异常）")
        print(
            "资源使用率 (%)  CPU {}   内存 {}   磁盘 {}".format(
                *map(display, data["resources"].values())
            )
        )
        c = data["counts"]
        if c is None:
            print("本轮站点状态缺失")
            return
        print("站点  正常 {ok}   缓慢 {slow}   停机 {down}   未知 {unknown}".format(**c))
        for s in data.get("sites", []):
            print(
                "站点 #{index}   {state:<8}  响应(ms) {ms}   证书剩余天数 {cert_days}".format(
                    **{k: display(v) for k, v in s.items()}
                )
            )


def main():
    parser = argparse.ArgumentParser(prog="terra", description="Terra Console · 本地只读查询")
    parsers = parser.add_subparsers(dest="command", required=True)
    for name, help_text in (
        ("status", "主机与站点概览"),
        ("sites", "匿名站点检查结果"),
        ("traffic", "近 1–30 天流量"),
        ("doctor", "采集与服务诊断"),
        ("mcp", "启动本地 stdio MCP 服务"),
    ):
        sub = parsers.add_parser(name, help=help_text)
        if name != "mcp":
            sub.add_argument("--json", action="store_true", help="输出 JSON")
        if name == "traffic":
            sub.add_argument("--days", type=int, default=7)
    args = parser.parse_args()
    if args.command == "mcp":
        import terra_mcp

        return terra_mcp.serve()
    try:
        data = {
            "status": q.snapshot,
            "sites": lambda: q.snapshot(True),
            "traffic": lambda: q.traffic(args.days),
            "doctor": q.doctor,
        }[args.command]()
    except (q.Unavailable, ValueError) as err:
        if args.json:
            print(json.dumps({"error": str(err)}, ensure_ascii=False))
        else:
            print(str(err), file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(data, ensure_ascii=False, allow_nan=False))
    else:
        describe(args.command, data)
    if args.command == "doctor":
        if not data["ready"]:
            return 1
        return 0 if all(v == "ok" for v in data["geoip"].values()) else 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
