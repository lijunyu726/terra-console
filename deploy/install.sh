#!/usr/bin/env bash
# Terra Console 自托管一键安装脚本（在目标 Linux 服务器上以 root 执行，幂等可重复运行）
# 用法：sudo bash deploy/install.sh
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "请使用 root 权限运行：sudo bash deploy/install.sh" >&2; exit 1; }
cd "$(dirname "$0")/.."

APP_DIR=/opt/terra-console
ETC_DIR=/etc/terra-console
DATA_DIR=/var/lib/terra-console
UNIT_DIR=/etc/systemd/system

# 自动探测 Nginx 日志读用户（优先沿用 TERRA_LOG_USER，其次依次检查 www-data / nginx / www）
LOG_USER="${TERRA_LOG_USER:-}"
if [ -z "$LOG_USER" ]; then
  for cand in www-data nginx www; do
    if id "$cand" >/dev/null 2>&1; then
      LOG_USER="$cand"
      break
    fi
  done
fi
LOG_USER="${LOG_USER:-terra-console}"

echo "== 1/5 创建系统用户与目录"
id terra-console >/dev/null 2>&1 \
  || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /sbin/nologin terra-console

install -d -m 0755 -o root -g root "$APP_DIR" "$APP_DIR/web" "$APP_DIR/geoip" "$DATA_DIR" "$DATA_DIR/metrics"
install -d -m 2750 -o "$LOG_USER" -g terra-console "$DATA_DIR/traffic"
install -d -m 0750 -o root -g terra-console "$ETC_DIR"

if [ ! -s "$ETC_DIR/secret" ]; then
  ( umask 077; openssl rand -hex 32 > "$ETC_DIR/secret.tmp" )
  chown terra-console:terra-console "$ETC_DIR/secret.tmp"
  chmod 0600 "$ETC_DIR/secret.tmp"
  mv "$ETC_DIR/secret.tmp" "$ETC_DIR/secret"
  echo "已生成会话签名密钥：$ETC_DIR/secret"
else
  echo "会话签名密钥已存在，保持不变：$ETC_DIR/secret"
fi

if [ ! -f "$ETC_DIR/env" ]; then
  install -m 0640 -o root -g terra-console server/env.example "$ETC_DIR/env"
  echo "已生成默认环境配置：$ETC_DIR/env（请按实际 Nginx 路径调整）"
fi

echo "== 2/5 安装程序与静态前端"
rm -rf "$APP_DIR/web.new"
cp -a web "$APP_DIR/web.new"
rm -rf "$APP_DIR/web.old"
[ -d "$APP_DIR/web" ] && mv "$APP_DIR/web" "$APP_DIR/web.old"
mv "$APP_DIR/web.new" "$APP_DIR/web"
rm -rf "$APP_DIR/web.old"

for f in app.py collect.py discover.py traffic.py mmdb.py set_password.py; do
  install -m 0644 "server/$f" "$APP_DIR/$f"
done
if [ ! -f "$APP_DIR/overrides.json" ]; then
  install -m 0644 server/overrides.json "$APP_DIR/overrides.json"
fi

# 查询工具由调用者按需启动，不注册全局命令。
install -d -m 0755 -o root -g root "$APP_DIR/server"
install -m 0755 terra "$APP_DIR/terra"
for f in terra.py terra_query.py terra_mcp.py mmdb.py; do
  install -m 0644 "server/$f" "$APP_DIR/server/$f"
done

echo "== 3/5 安装 systemd 服务单元"
for u in terra-console.service terra-console-collect.service terra-console-collect.timer; do
  install -m 0644 "server/$u" "$UNIT_DIR/$u"
done
sed "s/^User=www-data$/User=$LOG_USER/" server/terra-console-traffic.service > "$UNIT_DIR/terra-console-traffic.service"
chmod 0644 "$UNIT_DIR/terra-console-traffic.service"

echo "== 4/5 启用并启动服务"
systemctl daemon-reload
systemctl enable --now terra-console.service
systemctl enable --now terra-console-collect.timer
systemctl start terra-console-collect.service || true
systemctl enable --now terra-console-traffic.service

echo "== 5/5 检查运行状态"
for u in terra-console.service terra-console-collect.timer terra-console-traffic.service; do
  printf '  %-34s %s\n' "$u" "$(systemctl is-active "$u" 2>/dev/null || true)"
done

cat <<'NEXT'

安装完成！接下来只需三步即可上线：
  1. 检查 /etc/terra-console/env 中的 TERRA_VHOST_DIR 与 TERRA_LOG_DIR 是否匹配你的 Nginx 路径；
     修改后执行：systemctl restart terra-console terra-console-traffic && systemctl start terra-console-collect
  2. 设置登录账号与口令（交互输入，不会留在命令行历史）：
       sudo python3 /opt/terra-console/set_password.py admin
  3. 参考 server/nginx-terra.conf.example 配置 Nginx 站点与 HTTPS 证书，然后执行 nginx -t && systemctl reload nginx
  4. （可选）下载 DB-IP Lite 城市和 ASN 库，解压并分别命名为 dbip-city.mmdb 和 dbip-asn.mmdb，放到 /opt/terra-console/geoip/ 后重启 terra-console-traffic，即可在三维地球上显示访客地理弧线。
NEXT
