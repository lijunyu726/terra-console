# Terra Console 公开展示包（Showcase）

本目录用于离线构建独立部署的 **Terra Console 公开静态演示站点**，与生产自托管版本严格隔离。

## 隔离边界与原则

- **零生产修改**：不改动 `web/`、`server/`、`deploy/` 或真实账号与配置；生产版 `web/feed.js` 保持纯真实接口模式，无任何自动演示回退。
- **白名单构建**：`showcase/build.py` 仅使用 Python 标准库，按显式白名单从 `web/` 复制静态资源与渲染模块，并在产物目录中替换为 `showcase/feed.js`、`showcase/lock.js`、`showcase/demo.css` 与 `showcase/scenarios.js`。
- **零 `/api/` 与零外网请求**：展示包完全离线运行，不发起任何 `/api/*` 或外部域名请求。
- **公开体验参数**：星空登录页以原版暖白简洁排印展示公开体验账号 `demo` 与公开演示口令 `terra`（纯展示参数，无任何真实权限，不是生产口令），支持点击「一键体验」直接进入、手动输入进入及退出。
- **隐私与会话标记**：进入演示后仅在当前标签页 `sessionStorage` 写入局部标记 `terra_demo_session = "1"`，**绝不保存输入口令**，不写入 Cookie 或持久化登录态；点击控制中心「退出登录」即清除局部标记并回到星空登录页。
- **原版视觉保留**：完整保留原版透明地球图标（`terra-favicon.png?v=1`）、深空 / 水墨双主题、无框控制中心与手机端适配，并在登录页与主界面刊头明确标注「合成演示数据 / 演示数据」。

## 与 `showcase/scenarios.js` 的接口契约

独立构建默认读取另组提供的 `showcase/scenarios.js`，需导出工厂函数：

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

## 离线构建

在仓库根目录执行（需确保 `showcase/scenarios.js` 已就位）：

```bash
python3 showcase/build.py
```

默认输出独立静态目录 `showcase/dist/`，也可指定输出位置或自定义场景文件：

```bash
python3 showcase/build.py --out /path/to/dist --scenarios showcase/scenarios.js
```

构建脚本在写入完成后会自动校验：
1. 产物文件集合与白名单严格一致，无多余或缺失文件；
2. 保留原版透明图标 `terra-favicon.png?v=1`，满足 CSP（无内联脚本与 `on*=` 属性）；
3. `feed.js`、`lock.js`、`scenarios.js` 不含网络或 `/api/` 请求。

## 本地回环测试与合成浏览器验收

需本机已安装 Chrome 与 `playwright-core`（可通过 `PLAYWRIGHT_CORE` 环境变量指定路径）：

```bash
node showcase/tests/demo-browser.mjs
```

测试说明：
- 若仓库已存在 `showcase/scenarios.js`，测试会自动使用它构建并验收；若尚未合入，测试会先验证默认构建明确报错（不静默回退），再使用 `showcase/tests/fixture-scenarios.mjs` 在系统临时目录构建并完成全量浏览器验收（结束自动清理，不污染仓库）。
- 浏览器层全局拦截并阻断所有外部域名请求与 `/api/*` 请求，最终断言外部请求数、API 请求数、同源错误响应与 JS 异常均为 `0`。
- 同时验证：Demo 专用 Nginx 配置边界、星空登录页暖白排印、错误口令拒绝与清空、一键体验、手输登录与密码显隐切换、`sessionStorage` 仅局部标记且零口令泄露、同标签刷新保态、深空/水墨双主题、透明图标、退出登录以及手机视口（390×844）适配。

## 仅 Demo 专用 Nginx 静态配置

参见 [nginx-demo.conf.example](./nginx-demo.conf.example)：
- 仅托管构建产物目录（如 `/opt/terra-showcase/dist`），**严禁与生产动态配置 `server/nginx-terra.conf.example` 混用**；
- 不包含任何 `proxy_pass`、`upstream` 或 `auth_request`；
- 显式拒绝全部 `/api` 与 `/api/`（`return 404`），仅允许 `GET`/`HEAD`；
- 全部安全响应头（含 `Content-Security-Policy` `script-src 'self'`）只写在 `server` 级。
