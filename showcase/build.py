#!/usr/bin/env python3
"""Terra Console 公开演示独立静态包离线构建入口（仅用 Python 标准库）。

职责边界：
- 仅按白名单从本仓 web/ 复制静态与前端模块，绝不修改 web/、server/、deploy/；
- 仅在输出的静态展示包内替换为 showcase/feed.js、showcase/lock.js、showcase/demo.css 与
  showcase/scenarios.js（另组提供，导出 createDemoFeed），完全离线、不请求 /api/；
- 生产版 web/ 保持无任何演示回退逻辑。
"""

from __future__ import annotations

import argparse
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "web"
SHOWCASE_DIR = ROOT / "showcase"
DEFAULT_OUT = SHOWCASE_DIR / "dist"
DEFAULT_SCENARIOS = SHOWCASE_DIR / "scenarios.js"

# 严格白名单：仅复制公开静态展示包所需的原版前端资源（排除 feed.js、lock.js 与未用文件）
WEB_ASSET_WHITELIST: tuple[str, ...] = (
    # 原版前端模块（零修改复用）
    "globe.js",
    "styles.js",
    "sky.js",
    "sites.js",
    "board.js",
    "calendar.js",
    "rig.js",
    "favicon.js",
    "terra-studio.js",
    # 原版样式表（保持深空 / 水墨双主题与手机适配）
    "globe.css",
    "panel.css",
    "terra-filter.css",
    "terra-ctrl.css",
    "terra-studio.css",
    # 原版透明图标与桌面应用图标
    "terra-favicon.png",
    "studio/apple-touch-icon.png",
    "studio/icon-192.png",
    "studio/icon-512.png",
    "studio/icon-maskable-512.png",
    "studio/manifest.json",
    # 离线地球与星空二进制/贴图素材
    "land-points.bin",
    "land-attr.bin",
    "land-tone.bin",
    "lights.bin",
    "stars.bin",
    "elev-d.bin",
    "clouds-4k.webp",
    "milkyway.webp",
    "starfield.webp",
    "starfield-s.webp",
    *(f"earth-{month:02d}.webp" for month in range(1, 13)),
)

SHOWCASE_OVERLAYS: tuple[tuple[str, str], ...] = (
    ("feed.js", "feed.js"),
    ("lock.js", "lock.js"),
    ("demo.css", "demo.css"),
)

DEMO_VAULT_HTML = """<div class="vault" id="vault" hidden>
  <form class="lock demo-lock" id="lock" autocomplete="off" novalidate hidden>
    <div class="lh"><h3>公开演示</h3><span>Terra · 合成数据</span></div>
    <div class="demo-brief">
      <div class="demo-creds" aria-label="公开体验参数">
        <div class="demo-cred"><span>体验账号</span><code>demo</code></div>
        <div class="demo-cred"><span>演示口令</span><code>terra</code></div>
      </div>
      <p class="demo-note">全部为离线合成演示数据 · 纯展示参数，无真实权限</p>
    </div>
    <button type="button" class="go demo-quick" id="demo-enter" data-demo-quick>一键体验</button>
    <p class="demo-sep" aria-hidden="true"><span>或手动输入</span></p>
    <label class="fld"><span>账号</span><input name="username" type="text" placeholder="demo" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
    <label class="fld pw"><span>口令</span><input name="password" type="password" placeholder="terra" autocomplete="off" required><button type="button" class="eye" aria-pressed="false" aria-label="显示口令">显示</button></label>
    <button type="submit" class="go demo-manual">登录</button>
    <p class="lst" id="lst" role="status" aria-live="polite" hidden><span></span></p>
  </form>
</div>"""

DEMO_BADGE_HTML = (
    '<em class="demo-tag" id="demo-badge" '
    'title="当前展示为离线合成演示数据，不连接真实服务器">演示数据</em>'
)


def _replace_once(text: str, pattern: str, replacement: str, label: str) -> str:
    new_text, count = re.subn(pattern, lambda _: replacement, text, flags=re.DOTALL)
    if count != 1:
        raise RuntimeError(f"处理 web/index.html 时未唯一命中「{label}」（命中 {count} 次）")
    return new_text


def render_demo_index(source_html: str) -> str:
    """以原版 web/index.html 为基准生成公开演示入口页，保留透明图标、样式与主屏结构。"""
    html = source_html
    html = _replace_once(
        html,
        r"<title>[^<]*</title>",
        "<title>Terra · 公开演示（合成数据）</title>",
        "页面标题",
    )
    html = _replace_once(
        html,
        r'<link rel="stylesheet" href="terra-ctrl\.css">',
        '<link rel="stylesheet" href="terra-ctrl.css">\n<link rel="stylesheet" href="demo.css">',
        "控制层样式表挂载点",
    )
    html = _replace_once(
        html,
        r'<div class="vault" id="vault" hidden>.*?</div>\s*(?=\n<header class="mast">)',
        DEMO_VAULT_HTML,
        "星空登录框容器",
    )
    # 精确在 .mast .ttl 闭合前插入演示数据标识（不覆盖 #hostmeta，也不受手机端 .ttl span 隐藏影响）
    ttl_pattern = re.compile(
        r'(<div class="ttl">.*?<i class="eco-dot" aria-hidden="true"></i></button>)(</div>)',
        re.DOTALL,
    )
    html, count = ttl_pattern.subn(lambda m: m.group(1) + DEMO_BADGE_HTML + m.group(2), html)
    if count != 1:
        raise RuntimeError(f"处理 web/index.html 时未唯一命中刊头标识插入点（命中 {count} 次）")
    return html


def verify_inputs(scenarios_path: Path) -> None:
    if (WEB_DIR / "demo.js").exists():
        raise RuntimeError("检测到 web/demo.js：生产前端目录严禁内置演示数据文件")

    missing = [rel for rel in WEB_ASSET_WHITELIST if not (WEB_DIR / rel).is_file()]
    if not (WEB_DIR / "index.html").is_file():
        missing.insert(0, "index.html")
    if missing:
        raise RuntimeError("web/ 缺少白名单必需资源：\n  - " + "\n  - ".join(missing))

    missing_overlays = [src for src, _ in SHOWCASE_OVERLAYS if not (SHOWCASE_DIR / src).is_file()]
    if missing_overlays:
        raise RuntimeError("showcase/ 缺少展示层文件：\n  - " + "\n  - ".join(missing_overlays))

    if not scenarios_path.is_file():
        raise RuntimeError(
            f"未找到合成场景模块：{scenarios_path}\n"
            "请等待或放入另组提供的 showcase/scenarios.js（需导出 createDemoFeed(nowFn=()=>Date.now()/1000)），\n"
            "或在离线测试时通过 --scenarios <路径> 显式指定测试夹具。"
        )


def verify_dist(dist_dir: Path) -> None:
    expected = set(WEB_ASSET_WHITELIST) | {dst for _, dst in SHOWCASE_OVERLAYS} | {"scenarios.js", "index.html"}
    actual = {
        p.relative_to(dist_dir).as_posix()
        for p in dist_dir.rglob("*")
        if p.is_file()
    }
    if actual != expected:
        extra = sorted(actual - expected)
        missing = sorted(expected - actual)
        raise RuntimeError(f"产物清单与白名单不一致：missing={missing} extra={extra}")

    index_html = (dist_dir / "index.html").read_text(encoding="utf-8")
    if 'href="terra-favicon.png?v=1"' not in index_html:
        raise RuntimeError("产物 index.html 未保留原版透明图标 terra-favicon.png?v=1")
    for token in ("demo", "terra", "一键体验", "演示数据"):
        if token not in index_html:
            raise RuntimeError(f"产物 index.html 缺少预期内容：{token}")

    # CSP 约束校验：script-src 'self'，禁止内联脚本与 on*= 事件属性
    inline_scripts = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", index_html, flags=re.IGNORECASE)
    if inline_scripts:
        raise RuntimeError(f"产物 index.html 存在违背 CSP 的内联脚本标签：{inline_scripts}")
    if re.search(r"\son[a-z]+\s*=", index_html, flags=re.IGNORECASE):
        raise RuntimeError("产物 index.html 存在违背 CSP 的内联事件属性")

    # 离线与零 /api/ 校验（仅针对展示层注入模块与场景模块）
    for mod in ("feed.js", "lock.js", "scenarios.js"):
        src = (dist_dir / mod).read_text(encoding="utf-8")
        # 剥离注释后校验，避免注释中的说明词误报
        code_only = re.sub(r"//.*?$|/\*[\s\S]*?\*/", "", src, flags=re.MULTILINE)
        for forbidden in (r"\bfetch\s*\(", r"\bXMLHttpRequest\b", r"\bWebSocket\b", r"\bEventSource\b", r"['\"]/api/", r"['\"]api/"):
            if re.search(forbidden, code_only):
                raise RuntimeError(f"产物 {mod} 检测到禁止的网络或 API 调用模式：{forbidden}")

    scenarios_src = (dist_dir / "scenarios.js").read_text(encoding="utf-8")
    if not re.search(r"\bexport\b[\s\S]{0,80}\bcreateDemoFeed\b", scenarios_src):
        raise RuntimeError("scenarios.js 未检测到 createDemoFeed 导出声明")


def build(out_dir: Path, scenarios_path: Path) -> tuple[int, int]:
    verify_inputs(scenarios_path)
    out_dir = out_dir.resolve()
    out_dir.parent.mkdir(parents=True, exist_ok=True)

    staging_root = Path(tempfile.mkdtemp(prefix=".terra-showcase-build-", dir=str(out_dir.parent)))
    staging = staging_root / "dist"
    staging.mkdir(parents=True, exist_ok=True)
    backup: Path | None = None
    try:
        # 1. 白名单复制原版前端资源
        for rel in WEB_ASSET_WHITELIST:
            src = WEB_DIR / rel
            dst = staging / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)

        # 2. 复制 showcase 展示层模块与样式
        for src_name, dst_name in SHOWCASE_OVERLAYS:
            shutil.copy2(SHOWCASE_DIR / src_name, staging / dst_name)

        # 3. 复制另组提供的合成场景模块
        shutil.copy2(scenarios_path, staging / "scenarios.js")

        # 4. 生成展示包 index.html
        base_html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
        (staging / "index.html").write_text(render_demo_index(base_html), encoding="utf-8")

        # 5. 构建后安全与完整性自检
        verify_dist(staging)

        # 6. 原子切换输出目录
        if out_dir.exists():
            backup = out_dir.parent / f".terra-showcase-old-{staging_root.name.split('-')[-1]}"
            out_dir.rename(backup)
        staging.rename(out_dir)
        if backup and backup.exists():
            shutil.rmtree(backup)
    except Exception:
        if backup and backup.exists() and not out_dir.exists():
            backup.rename(out_dir)
        raise
    finally:
        if staging_root.exists():
            shutil.rmtree(staging_root, ignore_errors=True)

    files = [p for p in out_dir.rglob("*") if p.is_file()]
    total_bytes = sum(p.stat().st_size for p in files)
    return len(files), total_bytes


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="构建 Terra Console 公开演示独立静态展示包（离线零外部依赖）")
    parser.add_argument(
        "--out",
        type=Path,
        default=DEFAULT_OUT,
        help=f"输出静态目录路径（默认：{DEFAULT_OUT}）",
    )
    parser.add_argument(
        "--scenarios",
        type=Path,
        default=DEFAULT_SCENARIOS,
        help=f"合成场景模块路径（默认：{DEFAULT_SCENARIOS}）",
    )
    args = parser.parse_args(argv)
    try:
        count, size = build(args.out, args.scenarios)
    except Exception as exc:
        print(f"构建失败：{exc}", file=sys.stderr)
        return 1
    mb = size / (1024 * 1024)
    print(f"构建完成：{args.out.resolve()}（共 {count} 个文件，{mb:.2f} MiB，离线合成数据模式）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
