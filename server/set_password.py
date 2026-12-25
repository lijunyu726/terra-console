#!/usr/bin/env python3
"""设置（或重设）Terra 面板登录账号与口令，写入 /etc/terra-console/auth.json。

在服务器上以 root 运行：
    python3 /opt/terra-console/set_password.py <用户名>
口令从标准输入读取，不出现在命令行参数或历史中；写入文件权限 0600，服务端自动热加载。
重设口令会更换 salt，旧会话立即全部失效。
"""
import getpass
import hashlib
import json
import os
import pwd
import sys

AUTH_FILE = os.environ.get("TERRA_AUTH_FILE") or os.environ.get("TC_CONSOLE_AUTH") or "/etc/terra-console/auth.json"
OWNER = os.environ.get("TERRA_OWNER") or os.environ.get("TC_CONSOLE_OWNER") or "terra-console"
ITERATIONS = 600000  # OWASP 对 PBKDF2-HMAC-SHA256 的建议值；服务端要求不低于 310000


def make_record(user, password, iterations=ITERATIONS):
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return {"user": user, "salt": salt.hex(), "iterations": iterations, "hash": digest.hex()}


def read_password():
    if sys.stdin.isatty():
        first = getpass.getpass("新口令：")
        if getpass.getpass("再输一遍：") != first:
            sys.exit("两次输入不一致，没有改动")
        return first
    return sys.stdin.readline().rstrip("\r\n")


def write_auth(record, path=AUTH_FILE, owner=OWNER):
    d = os.path.dirname(path) or "."
    os.makedirs(d, exist_ok=True)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(record, f, ensure_ascii=False)
        f.write("\n")
    os.chmod(tmp, 0o600)
    if os.geteuid() == 0:
        pw = pwd.getpwnam(owner)
        os.chown(tmp, pw.pw_uid, pw.pw_gid)
    os.replace(tmp, path)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1:
        sys.exit("用法：python3 set_password.py <用户名>（口令从标准输入读）")
    user = argv[0].strip()
    if not user or len(user) > 64 or any(c.isspace() or ord(c) < 32 for c in user):
        sys.exit("用户名不能为空、不能含空白字符，最长 64 个字符")
    password = read_password()
    if not password:
        sys.exit("口令为空，没有改动")
    if os.geteuid() == 0:
        try:
            pwd.getpwnam(OWNER)
        except KeyError:
            sys.exit("系统用户 %s 不存在，请先运行 deploy/install.sh" % OWNER)
    write_auth(make_record(user, password))
    print("已写入 %s（用户 %s）；之前登录的会话全部失效" % (AUTH_FILE, user))


if __name__ == "__main__":
    main()
