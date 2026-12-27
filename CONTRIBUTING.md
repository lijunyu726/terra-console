# 参与 Terra Console · Contributing

中文或英文均可。请先[搜索已有讨论](https://github.com/lijunyu726/terra-console/issues)，再选择部署求助、缺陷报告或功能建议。涉及隐私或安全的问题请看[安全反馈](SECURITY.md)。

## 提交修改

- 每次围绕一个问题。修复缺陷时补充回归测试，改变使用方式时更新中英文说明。
- 后端只用 Python 标准库，前端使用原生 ES 模块。合成数据只用于测试或预览。请阅读[项目约束](AGENTS.md)及[许可](LICENSE)。
- 界面变更请检查深空、水墨、手机布局、隐私模式和无 WebGL2 降级。分享前逐张检查截图，即使已按 `P` 开启隐私模式。
- 在 PR 中列出已验证结果和未测试环境。请使用虚构站点名，移除真实域名、IP、日志、凭据及个人配置。

## English

We welcome Chinese and English. [Search existing issues](https://github.com/lijunyu726/terra-console/issues) before opening a deployment question, bug report or feature request. Follow [SECURITY.md](SECURITY.md) for privacy or security concerns.

- Keep each change focused. Add a regression test for fixes and update both language guides when usage changes.
- Use the Python standard library and native ES modules. Reserve synthetic data for tests and previews. Review the [project constraints](AGENTS.md) and [license](LICENSE).
- For UI changes, check both globe styles, mobile layouts, privacy mode and the fallback without WebGL2. Inspect screenshots even after pressing `P`.
- List what you tested and what remains unverified. Replace real site names and remove IP addresses, logs, credentials and personal configuration.

## 本地验证 · Local checks

在仓库根目录运行，使用 Bash、Python 3 和支持原生 ES 模块的现代 Node.js。

Run from the repository root with Bash, Python 3 and a modern Node.js with native ES module support.

```bash
bash deploy/check.sh
```

浏览器测试另需 Chrome 和 `playwright-core`，可通过 `PLAYWRIGHT_CORE` 指向该模块。

Browser tests also require Chrome and `playwright-core`. Set `PLAYWRIGHT_CORE` to the module path if needed.

```bash
node tests/terra-contract.mjs
```
