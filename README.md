<div align="center">

# Terra Console

**把你的 Nginx 访问日志，变成一颗实时运转的地球。**

简体中文 · [English](README.en.md) · [在线体验](https://demo.terra.lijunyu.com.cn/) · [CLI 与 MCP](docs/agent-tools.md) · [观看演示](docs/media/terra-demo.mp4) · [手动部署](#手动部署)

[![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B%20stdlib-1f2937?style=flat-square&logo=python&logoColor=white)](#系统架构与安全机制)
[![WebGL2](https://img.shields.io/badge/Frontend-WebGL2-0f172a?style=flat-square)](#界面预览)
[![License](https://img.shields.io/badge/License-MITNC--1.1%20Source--Available-334155?style=flat-square)](LICENSE)

<br />

[界面预览](#界面预览) · [离线展示包](#离线展示包预览) · [AI Agent 部署](#让-ai-agent-直接部署到你的服务器) · [安装诊断](#安装诊断) · [系统架构与安全](#系统架构与安全机制) · [安全基线](docs/selfhost-guard.md)

<br />

<img src="docs/media/hero-showcase.webp" alt="Terra Console 桌面端与移动端三维地球监控面板" width="100%" />

</div>

<br />

Terra Console 是一个部署在自有 Linux（Nginx + systemd）服务器上的自托管监控面板。它每 30 秒采集本机 Nginx 配置、监听端口、systemd 服务、Docker 容器与主机资源，同时跟读 Nginx 访问日志，在浏览器中呈现全球访问弧线、实时指标曲线与 24 小时历史回放。

[打开在线 Demo](https://demo.terra.lijunyu.com.cn/)，点击「进入体验」即可查看模拟流量，无需账号。[静态演示包](showcase/README.md) 独立运行，访问与故障均为合成数据。

自托管版从自己的服务器采集数据。登录后才能查看站点、访问流水和历史指标。两种版本共用地球界面。

## 在地球上追踪一次访问

1. 点一条正在飞行的弧线，查看来源城市、这条弧最近一条请求的时间、站点、HTTP 状态码和传输量。重叠时优先选择城市。隐私模式使用站点代称。
2. 在城市卡片点「对比城市」，再点另一座城市，或从列表中选择。两城使用相同的时间范围和纵轴，每格 30 分钟。
3. 拖动底部时间轴，查看两地流量从何时开始分化。筛选站点后比较只统计该站。换日或按 Esc 清除对比。

底部时间轴每 10 分钟一格。悬停或拖动时，附近几根柱子会提亮，读数显示该时段的请求总量、真人与机器请求。5xx 包含在总量里。悬停不改变播放位置，拖动时地球跟随回放。

## 从一次停机查到关联服务

打开顶部「主机」，点开停机条目，网站拓扑会标出该站依赖的服务和容器。选中一个共享服务，可以看到还有哪些网站依赖它。独立展示包中可先点「查看故障样本」，查看合成故障发生时的快照。

![一次模拟停机，已选中的网站连接到一个停止的服务和一个运行中的缓存容器](docs/media/host-topology.webp)

| 入口 | 可查看的内容 |
| --- | --- |
| 访问 → 流量分布 | 柱顶显示每小时请求总量，未满一小时的柱子颜色较浅，播放头之后留空。选小时柱回放该时段，选网站查看地球轨迹。 |
| 访问 → 周期报告 | 最近 7 或 30 个自然日的请求、访客估算和 4xx、5xx。支持导出按日汇总 CSV，缺测留空。 |
| 访问 → 故障回看 | 近 30 天的停机与恢复记录。点击记录，地球定位到当时的站点和时间。 |
| 主机 → 健康总览 | 独立查看最新采集快照。评分列出依据，采样过期或信息不足时暂停计分。 |
| 主机 → 网站拓扑 | 搜索网站或服务，查看异常、共享依赖和待核对的关系。依赖关系仅供排查。 |
| 主机 → 磁盘预测 | 取近 7 天的有效指标估算到 90% 的时间。需要至少 4 天记录，清理或扩容后重新积累样本。 |

按 `⌘K` 或 `Ctrl K` 搜索功能，按 `P` 切换隐私，按 `Esc` 返回地球。主机页的采集时间独立于地球回放，点击「重新读取」获取新快照。

## 命令行与 Agent

在采集机上运行 `./terra status` 查看资源使用率和站点状态。用 `./terra traffic --days 7 --json` 获取一周请求与错误统计。排查站点或地理定位问题可运行 `./terra doctor`。

[CLI 与 MCP 接入指南](docs/agent-tools.md) · [Terra Skill](skills/terra-console/SKILL.md) · [版本记录](CHANGELOG.md)

---

## 动态演示

<div align="center">
  <img src="docs/media/terra-demo.webp" alt="Terra Console 动态演示：星空序幕、深空地球、暗房控制层、水墨主题、满屏沉浸时钟与隐私脱敏" width="100%" />
  <br />
  <sub>星空序幕一键进入体验 → 深空三维地球与访问弧线 → 零磨砂暗房控制层（<code>.</code>） → 水墨主题（<code>2</code>） → 满屏沉浸与独立时钟（<code>F</code>） → 隐私模式（<code>P</code>）</sub>
  <br />
  <sub>预览图与演示视频由本地合成测试流录制，不含真实线上主机数据。</sub>
  <br />
  <a href="docs/media/terra-demo.mp4">查看 720p H.264 原画视频（docs/media/terra-demo.mp4）</a>
</div>

---

## 界面预览

### 深空与水墨双主题

前端基于 WebGL2 按真实昼夜晨昏线、太阳光照与云层渲染地球，按 `1` / `2` 切换深空和水墨两种画法。遇到不支持 WebGL2 的浏览器时，页面自动退回纯状态运维视图，登录与巡检不受影响。

<p align="center">
  <img src="docs/media/dual-theme-showcase.webp" alt="深空与水墨双主题对比" width="100%" />
</p>

### 暗房控制层与满屏沉浸

主机资源（CPU、内存、网络、磁盘、内存占用、端口、服务）、三维地球、站点状态与实时流水同屏呈现。点击左上角 **Terra** 或按 `.` 呼出无边框、零磨砂中心径向暗幕控制层——打开时自动隐藏周边数据栏，仅保留清晰地球、星空与居中控制项，可调画法、隐私、画质、自动沉浸、沉浸保留项与辅助项（异常自动唤醒、屏幕常亮）；按 `F` 隐藏周边栏进入满屏沉浸，可选仅留地球或叠加底部独立时间。

<p align="center">
  <img src="docs/media/darkroom-immersion-showcase.webp" alt="零磨砂中心径向暗幕控制层与满屏星海沉浸模式" width="100%" />
</p>

### 鉴权锁屏与隐私模式

未登录时停在银河星空登录界面，`/api/*` 数据接口由 Nginx `auth_request` 与后端会话校验双层把关。登录后按 `P` 切换隐私模式，实时把站点名替换为 `Site A / B / ...`，隐藏服务名、目录路径、上游端口、端口段、网络累计流量与 IPv4 后两段。

<p align="center">
  <img src="docs/media/security-privacy-showcase.webp" alt="银河星空登录锁屏与隐私模式" width="100%" />
</p>

<details>
<summary>快捷键与交互一览</summary>

| 快捷键 | 功能 |
|---|---|
| `1` / `2` | 切换深空 / 水墨主题 |
| `.` | 打开或关闭暗房控制层 |
| `P` | 切换隐私脱敏模式 |
| `F` | 进入满屏沉浸模式（沉浸态按任意键或点击返回） |
| `Space` | 播放或暂停时间轴回放 |
| `←` / `→` | 底部时间轴前后跳转 10 分钟（按住 `Shift` 跳转 1 小时） |
| 日历内方向键 | 日历切换前后 1 天（`←`/`→`）或前后 7 天（`↑`/`↓`） |
| `Esc` | 关闭城市卡片、控制层、日历、移动底栏或退出沉浸模式 |

</details>

---

## 离线展示包预览

无需配置真实 Linux 服务器或后端服务，可在本地一键构建并预览独立纯静态展示包（基于 30 天确定性合成场景，零外网与 `/api/` 请求）：

```bash
python3 showcase/build.py
python3 -m http.server -d showcase/dist 8898 --bind 127.0.0.1
```

在浏览器打开 `http://127.0.0.1:8898/`，在星空序幕页点击「进入体验」（或直接按 `Enter`）即可体验完整交互（含光缝对开进场、双主题、暗房控制层、时间轴回放、异常停机场景、隐私模式与手机端适配）。更多隔离约束与独立静态托管配置见 [showcase/README.md](showcase/README.md)。

---

## 让 AI Agent 直接部署到你的服务器

如果你在用带 SSH / 终端能力的编程 Agent（如 Claude Code、Codex、Antigravity、Cursor、Gemini CLI），替换开头参数后直接发给它即可完成自托管部署：

```text
请帮我将项目 https://github.com/lijunyu726/terra-console 部署到我的 Linux 服务器上，作为我自己的服务器监控面板。

【我的环境参数（请按实际替换）】
- 目标服务器 SSH：ssh root@<你的服务器IP或别名>
- 面板访问域名：<monitor.example.com>（已解析到该服务器）
- 服务器所在城市与时区：<上海 / 31.23, 121.47 / Asia/Shanghai / UTC+8>
- 本机 Nginx 站点配置目录与日志目录：请先在服务器上自动探测（常见为 /etc/nginx/conf.d 或 /etc/nginx/sites-enabled，以及 /var/log/nginx）

【请你按以下步骤执行，不得影响服务器上已有业务】
1. 只读探测服务器环境：确认系统发行版、systemd、python3 (>= 3.9)、nginx 运行用户（www-data / nginx / www）、Nginx vhost 目录、access log 目录、本地端口 8741 是否空闲，以及是否已有 HTTPS 证书工具（certbot / acme.sh）。
2. 在服务器上克隆 https://github.com/lijunyu726/terra-console.git，将 web/sites.js 中的 PLACE（city、lat、lon、tz、tzOff）改为我上面指定的城市与时区。
3. 执行安装脚本 `sudo TERRA_LOG_USER=<实际nginx用户> bash deploy/install.sh`（若 8741 端口被占用，先告诉我并协调空闲端口）。
4. 编辑 `/etc/terra-console/env`，填好实际的 `TERRA_VHOST_DIR`、`TERRA_LOG_DIR`、`TERRA_TZ_OFFSET`、`TERRA_HOST_IP`、`TERRA_HOST_REGION`，重启 `terra-console` 与 `terra-console-traffic`，并立即触发一次 `terra-console-collect` 确认 `/var/lib/terra-console/state.json` 正常生成。
5. 参考 `server/nginx-terra.conf.example` 为我的域名新增独立 Nginx HTTPS 站点配置（不要修改其他已有站点），申请或绑定 TLS 证书；修改前先备份，`nginx -t` 通过后再 `reload`。
6. （可选）询问我是否需要下载免费的 DB-IP Lite GeoIP 数据库，解压并重命名为 dbip-city.mmdb 和 dbip-asn.mmdb，放到 `/opt/terra-console/geoip/` 后重启 terra-console-traffic。
7. 【安全红线】不要把明文密码写进脚本或配置文件，也不要使用 showcase 演示参数作为生产凭据。部署完成后，请给出交互式设密命令 `sudo python3 /opt/terra-console/set_password.py admin`，让我自己在终端输入强口令。
8. 最后运行 `sudo bash deploy/doctor.sh` 并分层验证汇报：三个 systemd 单元状态、`/var/lib/terra-console/state.json` 是否生成、`https://<我的域名>/` 是否返回 200、`https://<我的域名>/api/state` 未登录是否返回 401，以及一键停用/回退命令。
```

---

## 手动部署

### 环境要求

- Linux（含 `systemd`、Python 3.9+、Nginx、Bash、Git、`ss`、`openssl`）
- 已解析域名及 HTTPS 证书（如 Certbot / acme.sh）

### 1. 修改服务器城市与时区（可选）

编辑 [web/sites.js](web/sites.js) 中的 `PLACE`（默认上海、东八区；升级时请保留该修改，因安装脚本会整体替换部署的 `web/` 目录）：

```js
export const PLACE = { city: '上海', lat: 31.23, lon: 121.47, tz: 'Asia/Shanghai', tzOff: 8 * 3600 };
```

### 2. 安装并启动服务

```bash
git clone https://github.com/lijunyu726/terra-console.git
cd terra-console
sudo bash deploy/install.sh
```

若本机 Nginx 运行用户不是 `www-data`（例如 `nginx`、`www`），可显式指定（未指定时脚本也会按 `www-data`/`nginx`/`www` 自动探测）：

```bash
sudo TERRA_LOG_USER=nginx bash deploy/install.sh
```

安装脚本会创建低权限用户 `terra-console`、生成会话签名密钥 `/etc/terra-console/secret`、复制程序到 `/opt/terra-console`，并启用 3 个 systemd 单元：
- `terra-console.service`（API 后端，仅监听 `127.0.0.1:8741`）
- `terra-console-collect.timer`（每 30 秒采集主机资源、站点探活与证书余期）
- `terra-console-traffic.service`（无网沙箱 `PrivateNetwork=yes`，常驻跟读 Nginx 日志）

### 3. 配置路径、口令与 HTTPS

1. 参照 [server/env.example](server/env.example) 编辑 `/etc/terra-console/env`，核对 `TERRA_VHOST_DIR`、`TERRA_LOG_DIR` 与 `TERRA_TZ_OFFSET`（单位为小时，例如前端 `tzOff: 8 * 3600` 对应 `8`），然后重启生效：
   ```bash
   sudo systemctl restart terra-console terra-console-traffic
   sudo systemctl start terra-console-collect
   ```
2. 交互式设置生产登录账号与强口令（从终端标准输入读取，不进入命令历史）：
   ```bash
   sudo python3 /opt/terra-console/set_password.py admin
   ```
3. 参考 [server/nginx-terra.conf.example](server/nginx-terra.conf.example) 配置独立 Nginx 站点与 HTTPS 证书，校验后重载：
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```
4. **（可选）开启地球访客弧线**：从 [DB-IP Lite](https://db-ip.com/db/lite.php) 下载免费的 `dbip-city-lite-*.mmdb` 和 `dbip-asn-lite-*.mmdb`，解压后重命名为 `dbip-city.mmdb` 与 `dbip-asn.mmdb` 放到 `/opt/terra-console/geoip/`，执行 `sudo systemctl restart terra-console-traffic`。两个库相互独立且均为可选，缺失时其余监控与访问统计照常运行。

### 4. 自定义站点展示（可选）

编辑 `/opt/terra-console/overrides.json`（格式见 [server/overrides.example.json](server/overrides.example.json)），可调整站表顺序、展示名称、隐藏内部站点、补充依赖服务、声明云防火墙放行端口及服务别名。

---

## 安装诊断

在服务器的仓库目录执行：

```bash
sudo bash deploy/doctor.sh
```

脚本只读检查面板服务、采集定时器、访问流水服务及两个 GeoIP 库。退出码：`0` 正常，`1` 服务异常或无法确认，`2` 仅 GeoIP 有警告。自定义目录时请显式传入 `sudo TERRA_GEO_DIR=/实际路径 bash deploy/doctor.sh`。

**看不到访问弧线？** 依次确认：`terra-console-traffic.service` 运行中 → Nginx 访问日志有来自公网 IP 的新请求 → `dbip-city.mmdb` 存在且对日志读取用户可读。补齐 GeoIP 库并重启流水服务后，请用新请求验证（已写入的历史记录不会自动补全位置）。

---

## 系统架构与安全机制

后端仅依赖 Python 3.9+ 标准库，前端为纯静态 ES Modules，无需构建工具或第三方 CDN。需要告警通知或自定义联动时，可直接消费 `/var/lib/terra-console/state.json` 与 `traffic/` 扩展，服务端核心保持精简。

```mermaid
flowchart LR
  subgraph Client["浏览器客户端"]
    UI["WebGL2 三维地球（深空 / 水墨）<br/>实时仪表与暗房控制层"]
  end

  subgraph Edge["Nginx 反向代理"]
    NGX["TLS 1.2/1.3 · CSP / HSTS · limit_req<br/>静态资源 /opt/terra-console/web<br/>auth_request → /api/auth"]
  end

  subgraph Backend["systemd 服务（Python 标准库）"]
    APP["app.py · 127.0.0.1:8741<br/>ProtectSystem=strict · MemoryMax=64M<br/>鉴权、请求校验与 O(64KB) 流式接口"]
    COL["collect.py · 30s Timer<br/>发现 Nginx / systemd / Docker<br/>探活、证书与主机指标"]
    TRF["traffic.py · PrivateNetwork=yes<br/>跟读 Nginx 日志 + 本地 MMDB<br/>每日随机盐 HMAC 脱敏"]
  end

  subgraph Data["本地状态目录"]
    VAR["/var/lib/terra-console/<br/>state.json · cache.json · metrics/ · traffic/"]
  end

  UI <-->|"HTTPS"| NGX
  NGX <-->|"127.0.0.1:8741"| APP
  APP -.->|"只读"| VAR
  COL -->|"原子写入"| VAR
  TRF -->|"追加脱敏事件"| VAR
```

### 关键设计与安全基线

| 方面 | 实现方式 |
|---|---|
| 认证与会话 | PBKDF2-HMAC-SHA256（`set_password.py` 默认 600,000 轮，服务端强制校验下限 310,000 轮），HMAC-SHA256 签名 Cookie（`HttpOnly + Secure + SameSite=Lax`），支持 `POST /api/logout` 进程内吊销与改密全量失效旧会话 |
| 限速与请求校验 | Nginx 前置登录限速（`10r/m`，`burst=5`）+ 后端 PBKDF2 前记账锁定（10 分钟失败 5 次锁 10 分钟）；路由/查询参数/登录字段严格白名单、同源校验、可信反代 IP 规范化（`TERRA_TRUSTED_PROXIES`）与请求走私边界防护 |
| 最小权限与内存 | `terra-console.service` 全盘只读且仅监听回环（`MemoryMax=64M`）；`/api/traffic/day` 按 O(64 KB) 恒定内存流式输出并限流（并发上限 4）；`terra-console-traffic.service` 断网沙箱运行（`PrivateNetwork=yes`） |
| 发现稳定与日志隐私 | 通过 `cache.json["site_ids"]` 持久化站点 ID，配置读失败标为 `unknown` 且不触发虚假恢复；`traffic.py` 解析时即丢弃访问者 IP、请求路径与 UA 原文，访客编号以每日随机盐生成并跨日销毁 |

完整的服务端与反向代理安全边界见 [docs/selfhost-guard.md](docs/selfhost-guard.md)。

---

## 已知限制

- **目标平台**：自托管服务端仅面向 Linux + systemd + Nginx 环境；前端界面目前为简体中文。
- **采集权限**：`terra-console-collect.service` 以 root 定时执行以读取宿主机指标、端口、证书与容器状态；API 与日志流水服务分别以低权限与无网沙箱隔离运行。
- **GeoIP 定位**：访客弧线坐标由 IP 经本地 MMDB 估算，受代理与 IP 库精度影响。
- **会话吊销边界**：`POST /api/logout` 吊销表保存在进程内存中，服务重启后清空；如需跨重启永久作废全部历史会话，重新运行 `set_password.py` 即可。
- **隐私模式边界**：开启 `P` 隐私模式后，IPv4 前两段、主机地域标识、访客来源城市/ASN 与右上角 SSH 失败次数仍会显示，对外分享截图前建议复核。
- **多节点支持**：[web/nodes.js](web/nodes.js) 目前仅为独立多节点数据模型，尚未接入采集与前端界面。

---

## 目录结构

<details>
<summary>展开查看文件说明</summary>

```text
web/                        纯静态自托管前端（无打包、无外部 CDN）
  index.html                入口页与银河星空登录壳层
  globe.js / styles.js      WebGL2 地球引擎与深空/水墨着色器
  arc-hit.js                地球弧线的屏幕点击与遮挡判定
  live-summary.js           跨日计数与站点状态转换
  inspector*.js / .css      全屏分析、搜索与页面交互
  activity.js / host-model.js
                            流量、停机、健康、依赖与容量计算
  feed.js / sites.js        真实后端轮询（后台自动降频）与城市/时区配置
  board.js / rig.js         右栏站点状态与左栏主机 2×2 实时指标
  calendar.js / sky.js      24h 日历热力图与太阳/星空计算
  favicon.js / terra-favicon.png
                            透明边缘写实地球图标与停机红点提示
  terra-ctrl.css            无框零磨砂中心径向暗幕控制层样式
  terra-studio.js / studio/ 满屏沉浸模式、独立时钟、画质策略与 PWA 图标
  nodes.js                  独立多节点数据模型（尚未接入采集与界面）
server/                     Python 标准库服务端
  app.py                    鉴权、请求校验、状态与流式访问流水 API（127.0.0.1:8741）
  collect.py                每 30 秒采集主机资源、站点探活、证书与指标历史
  discover.py               Nginx vhost 与 systemd 自建服务自动发现
  traffic.py / mmdb.py      常驻跟读 Nginx 日志并查本地 MMDB 生成脱敏事件流
  terra*.py                 本机查询、CLI 与只读 MCP 服务
  set_password.py           交互式 PBKDF2 口令设置工具
  env.example               环境变量模板
  overrides.example.json    站点排序、展示名、防火墙端口与服务别名示例
  nginx-terra.conf.example  Nginx 反向代理与 auth_request 鉴权配置模板
  terra-console*.{service,timer}
                            systemd 服务与定时器单元
deploy/
  install.sh                目标服务器幂等安装脚本
  doctor.sh                 目标主机只读安装诊断脚本
  check.sh                  本地语法、前端完整性与全量单测校验
terra                      本地只读 CLI 与 stdio MCP 入口
skills/terra-console/       可选的 Agent 诊断技能
showcase/                   完全隔离的独立静态公开展示包（构建脚本、合成场景与测试）
docs/
  selfhost-guard.md         自托管防御性安全基线文档
  agent-tools.md            CLI、MCP 与 Skill 接入说明
  performance.md            绘制基准与恢复测试
  media/                    README 演示视频、动图与展示图
tools/globe/                本地开发服务器、绘制基准与地图素材预处理工具
tests/                      Python 单元测试、安全护栏测试、属性测试与浏览器契约测试
```

</details>

---

## 本地开发与验证

```bash
# 1. 全量语法、前端完整性、JS 单测与 Python 单元测试（含自托管安全护栏与默认属性测试）
bash deploy/check.sh

# 2. 单独运行自托管安全护栏测试 / 加大随机属性测试轮数
python3 -m unittest tests.test_showcase_guard -v
PROP_N=2000 python3 -m unittest tests.test_properties

# 3. 浏览器端到端契约与沉浸模式测试（需本机 Chrome 与 playwright-core，可用 PLAYWRIGHT_CORE 指定路径）
node tests/terra-city.mjs
node tests/terra-inspector.mjs
node tests/terra-contract.mjs
node tests/terra-studio.mjs

# 4. 独立静态展示包：构建、合成场景单测与浏览器隔离验收
python3 showcase/build.py
node showcase/tests/scenarios.mjs
node showcase/tests/demo-browser.mjs

# 5. 自托管前端本地联调（可自行准备 scratch/state.json、scratch/traffic、scratch/metrics，启动后访问 http://127.0.0.1:8899/）
python3 tools/globe/dev.py --port 8899
```

---

[性能基准](docs/performance.md) 提供短测和长测命令，输出实际绘制帧间隔与 JS 堆占用。

## 项目分享

[深空分享封面](docs/media/social-preview.png) · [演示与发布素材说明](docs/launch.md)

封面由 Terra 自身的 WebGL 地球和合成访问轨迹渲染，沿用以下素材署名。

## 致谢与数据许可

- 地表与云层贴图基于 NASA Blue Marble / Visible Earth 及 [Solar System Scope](https://www.solarsystemscope.com/textures/)（CC BY 4.0）预处理。
- 星空与银河贴图基于 NASA SVS Deep Star Maps 2020 预处理。
- 若启用访客定位弧线，需按 DB-IP Lite 许可在页面保留归属说明（已内置于页脚）。

## License

本项目采用源码公开（Source-Available，非 OSI 开源）协议：[MIT + No Capture License (MITNC-1.1)](LICENSE)（SPDX: `LicenseRef-MITNC-1.1`，来源 [the-shop/mitnc](https://github.com/the-shop/mitnc)）。复用或再分发前请查阅协议中的适用范围与限制条款。
