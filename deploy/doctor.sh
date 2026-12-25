#!/usr/bin/env bash
# 只读检查当前主机。自定义 GeoIP 目录时，请显式传入 TERRA_GEO_DIR。
set -eu
cd "$(dirname "$0")/.."
geo_dir=${TERRA_GEO_DIR:-${TC_GEO_DIR:-/opt/terra-console/geoip}}
status=0

for unit in terra-console.service terra-console-collect.timer terra-console-traffic.service; do
  if systemctl is-active --quiet "$unit" >/dev/null 2>&1; then
    printf '[OK] %s 运行中\n' "$unit"
  else
    printf '[!] %s 未运行或无法查询，请在目标主机检查 systemd\n' "$unit"
    status=1
  fi
done

# 复用采集器的读取器检查元数据，禁止回显数据库路径和异常详情。
for name in dbip-city.mmdb dbip-asn.mmdb; do
  file="$geo_dir/$name"
  if [[ ! -f "$file" || ! -r "$file" ]]; then
    printf '[!] GeoIP %s 缺失或当前用户不可读，请检查解压后的文件名和权限\n' "$name"
  elif ! command -v python3 >/dev/null; then
    printf '[!] GeoIP %s 无法验证，请检查 Python 3\n' "$name"
  elif python3 -IB -c 'import sys; sys.path.insert(0, "server"); import mmdb; mmdb.Reader(sys.argv[1]).close()' "$file" >/dev/null 2>&1; then
    printf '[OK] GeoIP %s 元数据可读\n' "$name"
    continue
  else
    printf '[!] GeoIP %s 无法解析，请检查 MMDB 格式\n' "$name"
  fi
  if [[ $name == dbip-city.mmdb ]]; then
    echo '    城市库可选，缺失时无法定位访客并绘制地理弧线。'
  else
    echo '    ASN 库可选，缺失时无法补充网络组织信息。'
  fi
  if [[ $status == 0 ]]; then status=2; fi
done
exit "$status"
