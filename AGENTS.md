# AGENTS.md · Terra Console

本仓库为面向自托管部署的源码公开的监控面板。产品功能与部署步骤见 `README.md`；本文件记录面向智能体的技术约束、不变量与验证方式。

## 技术约束

- **零外部依赖**：服务端 `server/*.py` 仅使用 Python 标准库；前端 `web/` 为纯静态 ES Modules，不引入构建工具、前端框架或第三方 CDN。
- **不内置演示数据**：仓库不含 `web/demo.js` 或自动退回假数据的逻辑。页面面向真实后端 `/api/*`，未登录（401）展示星空登录框，接口不可达时指数退避重试。
- **视觉语法**：首页以三维数字地球为中心，保留 `deep`（深空）与 `ink`（水墨）双主题。导航外壳与右侧贴边检视器统一消费 `web/globe.css` 与 `web/styles.js` 定义的双主题 `--ui-*` Token：严格 `0px` 直角（状态圆点除外）、零 `box-shadow`、`.ws-stage` 内零 `backdrop-filter`。
- **位置与时区单一真相源**：前端仅在 `web/sites.js` 的 `PLACE` 定义城市、坐标与时区偏移；服务端通过 `TERRA_TZ_OFFSET` 环境变量保持一致，不在业务代码中写死域名、公网 IP 或时区常量。

## 采集与节点隔离

- 城市库和 ASN 库分别可选。缺库时保留访问统计，缺失的坐标保持为空。安装后从源码目录运行 `sudo bash deploy/doctor.sh`，自定义目录需显式传递 `TERRA_GEO_DIR`。
- `web/nodes.js` 是独立的多节点数据模型，尚未接入采集和界面。节点使用稳定 ID，快照时间单位为毫秒。每次切换重新选择节点，过期选择的响应不得更新快照。用 `node tests/terra-nodes.mjs` 验证。
- 回退采集变更前先确认旧版要求的两个数据库均存在，保留配置与流水目录，恢复匹配版本的服务代码后重启流水服务。

## 安全与架构不变量

- **口令与日志**：口令仅由 `server/set_password.py` 从标准输入读取并存储 PBKDF2 哈希；`app.py` 日志仅记录方法、不含查询串的路径、状态码与 IP，绝不打印 Cookie、请求头或口令。
- **流式日流水**：`/api/traffic/day` 通过 `stream_traffic_day` + 并发信号量（上限 4）以 O(64 KB) 恒定内存流式输出；HTTP/1.1 使用 `Transfer-Encoding: chunked`，HTTP/1.0 使用 `Connection: close` 流式 EOF，按需在线 gzip，保护 `MemoryMax=64M`。
- **自动发现与防假恢复**：`discover.py` 从 `TERRA_VHOST_DIR` 读取站点，`assign_ids` 结合 `cache.json["site_ids"]` 持久化 `host -> id` 映射，新增域名不导致既有站 ID 漂移，冲突时退回完整域名不丢站；部分配置读失败或单站检查异常标为 `unknown`，`incident_events` 对 `unknown` 维持既有 `down` 状态，绝不发出虚假恢复事件。
- **前端稳健性**：
  - `web/globe.js` 在无 WebGL2 环境下通过安全占位代理降级为纯状态运维视图，保证登录、指标栏与检视器零报错可用。
  - `web/terra-nav.js` 在异步模块加载期间通过 `AbortController` 取消过期挂载，防止快速切换导致孤儿弹窗或串页。
  - `web/terra-vitals.js` 与 `web/terra-capacity.js` 基于 `feed.js` 注入的 `_fetchedAt` 计算墙钟漂移，状态过期超过 10 分钟/30 分钟自动停判。
  - 隐私模式（`P` 键或控制中心）切换时实时同步重绘已打开的检视器；所有站点名与服务名须经 `web/sites.js` 的 `siteName` / `privateSite` 输出。
- **Nginx 安全头**：CSP 等安全响应头只写在 `server` 级，`location` 内只设置 `expires` 或代理指令，避免覆盖继承；CSP 为 `script-src 'self'`，禁止内联脚本与 `on*=` 属性。

## 验证方式

1. 全量语法、依赖与单元测试：
   ```bash
   bash deploy/check.sh
   ```
2. 随机属性测试（可调高轮数）：
   ```bash
   PROP_N=2000 python3 -m unittest tests.test_properties
   ```
3. 浏览器端到端契约测试（需 Chrome 与 `playwright-core`，可用 `PLAYWRIGHT_CORE` 指定路径）：
   ```bash
   node tests/terra-contract.mjs
   ```
4. 任何新增修复均须同步补充对应的单元测试或属性测试，严禁将个人服务器 IP、真实域名、凭据或内部业务脚本写入本仓库。
