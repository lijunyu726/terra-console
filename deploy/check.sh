#!/usr/bin/env bash
# 本地校验脚本语法、前端模块完整性、核心 JS 单测与全部 Python 单元测试。
set -euo pipefail
cd "$(dirname "$0")/.."

sh -n terra
bash -n deploy/install.sh
bash -n deploy/check.sh
bash -n deploy/doctor.sh

while IFS= read -r module; do
  node --check "$module"
done < <(find web -name '*.js' | sort)

python3 - <<'PY'
from pathlib import Path
import re

root = Path("web")
missing = []
for source in [root / "index.html", *root.glob("*.js")]:
    for name in re.findall(r"""['"](?:\./)?([a-zA-Z0-9_-]+\.(?:js|css))['"]""", source.read_text(encoding="utf-8")):
        if not (root / name).is_file():
            missing.append(f"{source} -> {name}")
for source in root.rglob("*.js"):
    for name in re.findall(r"""(?:from|import)\s*\(?\s*['"](\.{1,2}/[^'"]+\.js)['"]""", source.read_text(encoding="utf-8")):
        if not (source.parent / name).is_file():
            missing.append(f"{source} -> {name}")
if (root / "demo.js").exists():
    missing.append("web/demo.js 不应存在于自托管模板中")
for name in ["app.py", "collect.py", "discover.py", "traffic.py", "mmdb.py", "set_password.py",
             "terra-console.service", "terra-console-collect.service", "terra-console-collect.timer", "terra-console-traffic.service",
             "nginx-terra.conf.example", "overrides.example.json", "overrides.json", "env.example"]:
    if not (Path("server") / name).is_file():
        missing.append("server/" + name)
if missing:
    raise SystemExit("校验未通过：\n" + "\n".join(missing))
PY

node tests/terra-arc.mjs
node tests/terra-live.mjs
node tests/terra-host-model.mjs
node tests/terra-activity.mjs
node tests/terra-alias.mjs
node tests/terra-nodes.mjs
node tests/terra-timeline.mjs
node tests/terra-studio.mjs --logic
python3 -m unittest discover -s tests -q
