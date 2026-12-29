# AGENTS.md · Terra Console

本仓库为面向自托管部署的源码公开（Source-Available，MITNC-1.1）监控面板。产品功能与部署步骤见 `README.md` / `README.en.md`，安全基线见 `docs/selfhost-guard.md`，独立展示包规范见 `showcase/README.md`；本文件记录面向智能体的技术约束、不变量与验证方式。

## 技术约束

- **零外部依赖**：服务端 `server/*.py` 与展示包构建脚本 `showcase/build.py` 仅使用 Python 标准库；前端 `web/` 为纯静态 ES Modules，不引入构建工具、前端框架或第三方 CDN。
- **自托管与展示包严格隔离**：
  - 生产前端 `web/` 与服务端 `server/` 严禁包含 `web/demo.js`、默认口令、演示账号或未登录合成数据回退；`web/feed.js` 保持 `DEMO_LOGIN = null`，未登录（`401`）展示星空登录框，接口不可达时指数退避重试。
  - 独立公开展示包仅存在于 `showcase/`，通过白名单从 `web/` 只读复制资产构建至 `showcase/dist/`，零 `/api/` 与外网请求；序幕页无账号口令输入框，点击「进入体验」（或按 `Enter`）直接进入离线合成演示，严禁混入生产逻辑。
- **视觉语法与前端边界**：
  - 首页以三维数字地球为中心，保留 `deep`（深空）与 `ink`（水墨）双主题，统一消费 `web/globe.css` 与 `web/styles.js` 定义的双主题 `--ui-*` Token（直角设计，状态圆点除外）。
  - 暗房控制层 `#ctrl-pop`（`web/terra-ctrl.css`）保持无边框纯半透明中心径向暗幕（深空中心 `rgba(8, 8, 8, .76)` 至外围 `.44` / 水墨中心 `rgba(238, 233, 222, .90)` 至外围 `.66`），打开时彻底隐藏周边数据（`html.ctrl-open`），**禁止恢复 `backdrop-filter`**（由 `tests/terra-contract.mjs` 断言锁定）。
  - `web/terra-studio.js` 负责闲置/手动沉浸模式、独立时钟、画质策略与动态注入 `studio/manifest.json`；仅在 `localStorage['terra-studio']` 持久化显示偏好，**禁止引入 Service Worker 或缓存监控数据**（由 `tests/test_terra_studio.py` 锁定）。
  - 标签页图标（`web/favicon.js`）使用静态透明边缘写实地球 `web/terra-favicon.png?v=1`，仅在站点停机时通过 Canvas 叠加主题色告警红点。
- **位置与时区单一真相源**：前端仅在 `web/sites.js` 的 `PLACE` 定义城市、坐标与时区偏移（秒）；服务端通过 `TERRA_TZ_OFFSET`（小时）保持一致，不在业务代码中写死真实域名、公网 IP 或个人路径。

## 采集与节点隔离

- 城市库（`dbip-city.mmdb`）和 ASN 库（`dbip-asn.mmdb`）分别可选。缺库时继续保留访问统计，缺失的坐标与网络组织保持为空。安装后从源码目录运行 `sudo bash deploy/doctor.sh`，自定义目录需显式传递 `TERRA_GEO_DIR`。
- `web/nodes.js` 是独立的多节点数据模型，尚未接入采集、界面与 `showcase/build.py` 白名单。节点使用稳定 ID，快照时间单位为毫秒；每次切换重新选择节点，过期选择的响应不得更新快照。用 `node tests/terra-nodes.mjs` 验证。
- 回退采集变更前先确认旧版要求的两个数据库均存在，保留配置与流水目录，恢复匹配版本的服务代码后重启流水服务。

## 安全与架构不变量

- **口令与日志**：口令仅由 `server/set_password.py` 从标准输入读取并以 PBKDF2-HMAC-SHA256（默认 600,000 轮）写入 `auth.json`，服务端强制下限 310,000 轮；`app.py` 的 `log_request` 仅输出 `方法 不含查询串的路径 状态码`（`/api/auth` 返回 `204` 时静默），仅登录成功/失败行额外记录规范化后的客户端 IP，绝不打印 Cookie、请求头或口令。
- **请求防护与会话注销**：路由/查询参数/登录字段白名单、大小与走私边界、`RevocationStore` 进程内会话吊销、同源校验（`Sec-Fetch-Site` / `Origin` / `Referer`）及 `TERRA_TRUSTED_PROXIES` 可信反代 IP 规范化均由 `server/app.py` 强制执行，完整规范见 `docs/selfhost-guard.md` 并由 `tests/test_showcase_guard.py` 固化。
- **流式日流水**：`/api/traffic/day` 通过 `stream_traffic_day` + 并发信号量（上限 4，超时 2s 返回 `503`）以 O(64 KB) 恒定内存流式输出；HTTP/1.1 使用 `Transfer-Encoding: chunked`，HTTP/1.0 使用 `Connection: close` 流式 EOF，按需在线 gzip，保护 `MemoryMax=64M`。
- **自动发现与防假恢复**：`discover.py` 从 `TERRA_VHOST_DIR` 读取站点，`assign_ids` 结合 `cache.json["site_ids"]` 持久化 `host -> id` 映射，新增域名不导致既有站 ID 漂移，冲突时退回完整域名不丢站；部分配置读失败或单站检查异常标为 `unknown`，`incident_events` 对 `unknown` 维持既有 `down` 状态，绝不发出虚假恢复事件。
- **前端稳健性与隐私边界**：
  - `web/globe.js` 在无 WebGL2 环境下通过安全占位 `Proxy` 降级为纯状态运维视图（`.no-webgl`），保证登录、双栏仪表与控制层零报错可用。
  - 隐私模式（`P` 键或暗房控制层）所有站点名经 `web/sites.js` 的 `siteName` / `privateSite` 输出，隐藏服务名、端口段、站表上游/目录与 IPv4 后两段（注意：IPv4 前两段、地域标识、访客城市/ASN 与 SSH 失败计数仍保留可见，修改文案或对外说明时不得夸大脱敏范围）。
- **Nginx 安全头与配置隔离**：
  - 生产模板 `server/nginx-terra.conf.example` 与展示包模板 `showcase/nginx-demo.conf.example` 严禁混用；
  - CSP 等安全响应头只写在 `server` 级，`location` 内禁止使用 `add_header`（只写 `expires`、拒绝或代理指令），防止覆盖继承；CSP 保持 `script-src 'self'`，禁止内联脚本与 `on*=` 属性。

## 验证方式

1. 全量语法、前端完整性、JS 单测与 Python 单元测试（含 `test_showcase_guard` 与默认轮数属性测试）：
   ```bash
   bash deploy/check.sh
   ```
2. 单独运行自托管安全护栏测试与高轮数随机属性测试：
   ```bash
   python3 -m unittest tests.test_showcase_guard -v
   PROP_N=2000 python3 -m unittest tests.test_properties
   ```
3. 浏览器端到端契约与沉浸模式测试（需 Chrome 与 `playwright-core`，可用 `PLAYWRIGHT_CORE` 指定路径）：
   ```bash
   node tests/terra-city.mjs
   node tests/terra-inspector.mjs
   node tests/terra-contract.mjs
   node tests/terra-studio.mjs
   ```
4. 独立静态展示包构建、合成场景单测与浏览器隔离验收（改动 `showcase/` 或公共前端模块时必跑）：
   ```bash
   python3 showcase/build.py
   node showcase/tests/scenarios.mjs
   node showcase/tests/demo-browser.mjs
   ```
5. 任何新增修复均须同步补充对应的单元测试或属性测试，严禁将个人服务器 IP、真实域名、凭据或私人主站专属脚本写入本仓库。

## 只读 CLI、MCP 与 Skill

- `./terra` 复用 server/terra_query.py，MCP 只允许固定工具和数字天数。禁止从客户端传入文件路径、命令和凭据。输出按字段白名单构造，不能回显站名、主机名、地址和原始访问日志。
- 修改时运行 `python3 -m unittest discover -s tests -p test_terra_tools.py`。检查 `./terra --help`、stdio 初始化、无效请求恢复、输入限制、权限失败和缺测。新版安装脚本仅在应用目录提供入口。停用时移除客户端的 MCP 配置与技能目录引用，原采集服务可继续运行。
- 对外展示使用合成数据。分享封面是 docs/media/social-preview.png，独立于首页的实际界面截图。GitHub 分享封面需要仓库管理员另行设置。

## 访问与主机分析

- `web/terra-dock.{js,css}`、`web/traffic-plot.{js,css}` 与 `web/timeline.js` 是两版共用的源文件。这里只提供通用组件。由调用方传入菜单、分桶和回放回调。改动后运行 `node tests/terra-timeline.mjs`，再跑下方浏览器验收。回退需同时恢复调用方和展示包白名单。
- 每小时总请求按已播放事件统计，5xx 已包括在内。时间轴每格 10 分钟，悬停不跳转，拖动松手时精确定位。两张图各自保留原来的时间范围。
- 顶栏按钮、分隔线和搜索快捷键共用 `web/terra-dock.css`，首页与全屏分析层复用同一组按钮。断点和位置由 `inspector.css` 负责，内容与动效分别在 `inspector-content.css`、`inspector-motion.css`。新增资源要同步更新展示包白名单。
- `inspector.js` 由地球页按需加载，原生对话框与控制中心互斥。访问统计取打开或更新时的播放头，主机采样独立于回放。关闭后释放分析结果并中止未完成的磁盘请求。图中节点只用名册下标、文字按隐私模式映射，CSV 限定日期和整数。
- 磁盘指标沿用 `metrics/day` 返回的第 10 项，老记录缺失时留空。主机页用采样时间判定过期，缺测维持未知。停机确认及跨午夜的日汇总在 `live-summary.js`。动态加载的模块和 CSS 同步加入 `showcase/build.py` 白名单。
- `showcase/feed.js` 独有 `exampleAt(t)`，依据已发生的合成停机生成独立快照。展示包仅使用合成数据，自托管没有示例数据回退。验收用 `node tests/terra-inspector.mjs` 覆盖两种来源、隐私、触屏、回放和中止请求。若需回退，同步恢复前端与展示包白名单，重新构建静态资源。
