# Terra Console 公开展示包（Showcase）

本目录用于离线构建独立部署的 **Terra Console 纯静态演示站点**，与自托管生产版本严格隔离。主项目说明见 [README.md](../README.md) / [README.en.md](../README.en.md)，自托管安全基线见 [docs/selfhost-guard.md](../docs/selfhost-guard.md)。

## 隔离边界与原则

- **零生产修改**：不改动 `web/`、`server/`、`deploy/` 或真实账号与配置；生产版 `web/feed.js` 保持 `DEMO_LOGIN = null` 与纯真实接口模式，无任何自动演示回退。
- **白名单构建**：`showcase/build.py` 仅使用 Python 标准库，按显式白名单从 `web/` 只读复制静态资源与渲染模块，并在产物目录中替换为 `showcase/feed.js`、`showcase/lock.js`、`showcase/demo.css` 与 `showcase/scenarios.js`。
- **零 `/api/` 与零外网请求**：展示包完全离线运行，不发起任何 `/api/*` 或外部域名请求。
- **极简星空序幕（免登录一键体验）**：星空序幕页不设账号口令输入框，访客点击「进入体验」（或直接按 `Enter`）即可伴随光缝对开动效进入三维地球；点击控制中心「退出」可回到序幕页。展示包无任何真实权限，与自托管生产环境的鉴权体系完全分离。
- **隐私与会话标记**：进入演示后仅在当前标签页 `sessionStorage` 写入局部标记 `terra_demo_session = "1"`，不写入 Cookie 或持久化凭据；点击控制中心「退出」即清除局部标记并回到星空序幕。
- **原版视觉保留**：完整保留原版透明写实地球图标（`terra-favicon.png?v=1`）、深空 / 水墨双主题、无框纯半透明控制中心与手机端适配，并在登录页与主界面刊头明确标注「合成演示数据 / 演示数据」。
- **GitHub 仓库静态入口**：仅在公开展示包的星空序幕页、主界面左上刊头与控制中心底部提供指向项目 GitHub 仓库的静态外链（新标签打开、`rel="noopener noreferrer"`，内联 SVG 图标，不产生任何页面自动外网请求）。

## 体验一次故障

进入体验后，打开「主机 → 健康总览 → 查看故障样本」，点停机网站查看关联服务。选择「返回最新采样」即可退出样本。也可以打开「访问 → 故障回看」，选择记录直接从停机时刻开始回放。

故障样本来自同一套合成日历。包装层 `feed.exampleAt(t)` 仅接受近 30 天已发生的模拟停机时刻，独立生成状态，不更改当前游标和登录状态。正常自托管数据源只使用已认证的采集接口。

## 与 `showcase/scenarios.js` 的接口契约

仓库内置确定性合成数据源 [scenarios.js](scenarios.js)（30 天虚构拓扑与异常场景，零网络请求）。如需自定义场景，需导出兼容工厂函数：

```js
export function createDemoFeed(nowFn = () => Date.now() / 1000) {
  return {
    mode: 'demo',
    state() { /* 返回与 /api/state 一致的对象或 Promise */ },
    days() { /* 返回与 /api/traffic/days 一致的 { updated, days } 或 Promise */ },
    day(d) { /* 返回与 /api/traffic/day 一致的 { day, events, cursor } 或 Promise */ },
    metrics(d) { /* 返回与 /api/metrics/day 一致的 { day, points } 或 Promise */ },
    live(cursor) { /* 返回与 /api/traffic/live 一致的 { events, cursor, now } 或 Promise */ },
  };
}
```

`showcase/feed.js` 会为 `state()` 自动补全 `_fetchedAt`（若未返回），并在所有方法上以 `Promise.resolve(...)` 同时兼容同步与异步实现。

## 离线构建与本地预览

在仓库根目录执行：

```bash
python3 showcase/build.py
python3 -m http.server -d showcase/dist 8898 --bind 127.0.0.1
```

随后在浏览器打开 `http://127.0.0.1:8898/` 即可本地预览。也可指定输出目录或自定义场景文件：

```bash
python3 showcase/build.py --out /path/to/dist --scenarios showcase/scenarios.js
```

构建脚本在写入完成后会自动校验：
1. 产物文件集合与白名单严格一致，无多余或缺失文件；
2. 保留原版透明图标 `terra-favicon.png?v=1`，满足 CSP（无内联脚本与 `on*=` 属性）；
3. `feed.js`、`lock.js`、`scenarios.js` 剥离注释后不含网络或 `/api/` 请求。

## 本地测试与合成浏览器验收

```bash
# 合成数据源单测与 30 天一致性校验（仅需 Node.js）
node showcase/tests/scenarios.mjs

# 离线构建 + Nginx 边界 + Playwright 浏览器验收（需本机 Chrome 与 playwright-core，可用 PLAYWRIGHT_CORE 指定路径）
node showcase/tests/demo-browser.mjs
node tests/terra-inspector.mjs
```

测试说明：
- `demo-browser.mjs` 默认基于 `showcase/scenarios.js` 构建并验收（同时保留 `showcase/tests/fixture-scenarios.mjs` 用于验证自定义场景缺失时的报错保护与夹具回退测试），测试在系统临时目录执行并自动清理，不污染仓库。
- 浏览器层全局拦截并阻断所有外部域名请求与 `/api/*` 请求，最终断言外部请求数、API 请求数、同源错误响应与 JS 异常均为 `0`。
- 同时验证：Demo 专用 Nginx 配置边界、极简星空序幕（零输入框）、点击与回车「进入体验」、`sessionStorage` 仅局部标记且无凭据/Cookie、同标签刷新保态、纯半透明控制中心（无 `backdrop-filter`）、深空/水墨双主题、透明图标、退出回到序幕以及手机视口（390×844）适配。

## 仅 Demo 专用 Nginx 静态配置

参见 [nginx-demo.conf.example](nginx-demo.conf.example)：
- 仅托管构建产物目录（如 `/opt/terra-showcase/dist`），**严禁与生产动态配置 `server/nginx-terra.conf.example` 混用**；
- 不包含任何 `proxy_pass`、`upstream` 或 `auth_request`；
- 显式拒绝全部 `/api` 与 `/api/`（`return 404`），仅允许 `GET`/`HEAD`；
- 全部安全响应头（含 `Content-Security-Policy` `script-src 'self'`）只写在 `server` 级。
