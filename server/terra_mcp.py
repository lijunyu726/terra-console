"""Terra MCP：仅 stdio，逐行 JSON-RPC，工具固定为四种只读查询。"""

import json
import sys

import terra_query as q

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
LIMIT = 65536
TOOLS = {
    "terra_status": (
        "Host utilization and uptime check counts. Check fresh before using the sample.",
        q.snapshot,
    ),
    "terra_sites": (
        "Anonymized site status, latency and certificate days. Indices are snapshot-local.",
        lambda: q.snapshot(True),
    ),
    "terra_traffic": (
        "Daily requests, estimated visitors, 4xx and 5xx. Missing values are null, today is partial.",
        q.traffic,
    ),
    "terra_doctor": (
        "Check Terra systemd units, local data freshness and optional GeoIP metadata.",
        q.doctor,
    ),
}


def schema(name):
    props = {}
    if name == "terra_traffic":
        props["days"] = {"type": "integer", "minimum": 1, "maximum": 30, "default": 7}
    return {"type": "object", "properties": props, "additionalProperties": False}


def describe(name):
    return {
        "name": name,
        "inputSchema": schema(name),
        "description": TOOLS[name][0],
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
    }


def tool_call(name, params):
    try:
        payload = TOOLS[name][1](**params)
    except q.Unavailable as err:
        return {"isError": True, "content": [{"type": "text", "text": str(err)}]}
    return {
        "isError": False,
        "content": [{"type": "text", "text": json.dumps(payload, allow_nan=False, ensure_ascii=False)}],
    }


def error(code, message, ident=None):
    return {"jsonrpc": "2.0", "id": ident, "error": {"code": code, "message": message}}


class Session:
    def __init__(self):
        self.version = None
        self.ready = False

    def handle(self, msg):
        if (
            not isinstance(msg, dict)
            or msg.get("jsonrpc") != "2.0"
            or not isinstance(msg.get("method"), str)
        ):
            return error(-32600, "Invalid request")
        method, params = msg["method"], msg.get("params", {})
        if "id" not in msg:
            if method == "notifications/initialized" and self.version and isinstance(params, dict):
                self.ready = True
            return None
        ident = msg["id"]
        if type(ident) not in (str, int):
            return error(-32600, "Invalid id")
        if not isinstance(params, dict):
            return error(-32602, "Invalid params", ident)
        if method == "initialize":
            v = params.get("protocolVersion")
            if self.version or not isinstance(v, str) or not v:
                return error(-32600, "Invalid initialization", ident)
            self.version = v if v in VERSIONS else VERSIONS[0]
            out = {
                "protocolVersion": self.version,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "terra-console", "version": "1.0.0"},
            }
        elif method == "ping":
            out = {}
        elif not self.ready:
            return error(-32002, "Initialize first", ident)
        elif method == "tools/list":
            out = {"tools": [describe(k) for k in TOOLS]}
        elif method == "tools/call":
            k, args = params.get("name"), params.get("arguments", {})
            if not isinstance(k, str) or k not in TOOLS or not isinstance(args, dict):
                return error(-32602, "Unknown tool or invalid arguments", ident)
            if args.keys() - schema(k)["properties"].keys():
                return error(-32602, "Unexpected argument", ident)
            if "days" in args and (type(args["days"]) is not int or not 1 <= args["days"] <= 30):
                return error(-32602, "days must be an integer between 1 and 30", ident)
            out = tool_call(k, args)
        else:
            return error(-32601, "Method not found", ident)
        return {"jsonrpc": "2.0", "id": ident, "result": out}


def serve():
    session = Session()
    stream = sys.stdin.buffer
    while True:
        line = stream.readline(LIMIT + 1)
        if not line:
            return 0
        if len(line) > LIMIT:
            while line and not line.endswith(b"\n"):
                line = stream.readline(LIMIT + 1)
            reply = error(-32600, "Message too large")
        else:
            try:
                msg = json.loads(line.decode("utf-8"))
            except (ValueError, RecursionError):
                reply = error(-32700, "Parse error")
            else:
                try:
                    reply = session.handle(msg)
                except (ValueError, TypeError, OSError, KeyError, ArithmeticError, RecursionError):
                    ident = msg.get("id") if isinstance(msg, dict) else None
                    reply = error(
                        -32603, "Query unavailable", ident if type(ident) in (int, str) else None
                    )
        if reply is not None:
            print(json.dumps(reply, ensure_ascii=True, allow_nan=False), flush=True)
