<div align="center">

# Terra Console

**把你的 Nginx 访问日志，变成一颗实时运转的地球。**

简体中文 · [English](README.en.md) · [观看演示](docs/media/terra-demo.mp4) · [安装诊断](#安装诊断)

[![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B%20stdlib-1f2937?style=flat-square&logo=python&logoColor=white)](#系统架构)
[![WebGL2](https://img.shields.io/badge/Frontend-WebGL2-0f172a?style=flat-square)](#界面预览)
[![License](https://img.shields.io/badge/License-MITNC--1.1-334155?style=flat-square)](LICENSE)

<br />

[动态演示](#动态演示) · [界面预览](#界面预览) · [让 AI 帮你部署](#让-ai-agent-直接部署到你的服务器) · [手动部署](#手动部署) · [扩展玩法](#扩展与二次开发) · [系统架构](#系统架构)

<br />

<img src="https://cdn.jsdelivr.net/gh/lijunyu726/terra-console@main/docs/media/hero-showcase.webp" alt="Terra Console 桌面端与移动端三维地球监控面板" width="100%" />

</div>

<br />

Terra Console 是一个直接部署在自有 Linux（Nginx + systemd）服务器上的自托管监控面板。它每 30 秒扫描本机 Nginx 配置、监听端口、systemd 服务和 Docker 容器，同时跟读访问日志，在浏览器里画出全球访问弧线、主机实时资源曲线和 24 小时历史回放。

仓库不包含模拟数据生成器，所有图表和状态都来自你的真实服务器。下方预览图和演示视频使用本地合成测试流录制，不含真实线上主机数据。

---

## 动态演示

<div align="center">
  <img src="https://cdn.jsdelivr.net/gh/lijunyu726/terra-console@main/docs/media/terra-demo.webp" alt="Terra Console 动态演示：深空地球、暗房控制层、水墨主题、满屏沉浸时钟与隐私脱敏" width="100%" />
  <br />
  <sub>深空三维地球与访问弧线 → 暗房控制层（<code>.</code>） → 水墨主题（<code>2</code>） → 满屏沉浸与独立时钟（<code>F</code>） → 隐私模式（<code>P</code>）</sub>
  <br />
  <a href="https://cdn.jsdelivr.net/gh/lijunyu726/terra-console@main/docs/media/terra-demo.mp4">查看 720p H.264 原画视频（terra-demo.mp4）</a>
</div>

---

## 界面预览

### 深空与水墨双主题

前端基于 WebGL2 按真实昼夜晨昏线、太阳光照和云层渲染地球，按 `1` / `2` 切换深空和水墨两种画法。遇到不支持 WebGL2 的浏览器时，页面自动退回纯文字运维视图，登录和巡检不受影响。

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/lijunyu726/terra-console@main/docs/media/dual-theme-showcase.webp" alt="深空与水墨双主题对比" width="100%" />
</p>

### 暗房控制层与满屏沉浸

主机资源（CPU、内存、网络、磁盘、内存占比、端口、服务）、三维地球、站点状态和实时流水都在同一屏里展示。点击左上角 Terra 或按 `.` 呼出无边框暗房控制层，调节画质、自动沉浸时长和防息屏；按 `F` 隐藏周边栏进入满屏沉浸，画面只留地球和底部独立时间数字。

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/lijunyu726/terra-console@main/docs/media/darkroom-immersion-showcase.webp" alt="暗房控制层与满屏沉浸模式" width="100%" />
</p>

### 鉴权锁屏与隐私模式

未登录时停在银河星空登录界面，所有 `/api/*` 数据接口由 Nginx `auth_request` 和后端共同校验。登录后按 `P` 切换隐私模式，实时把站点名替换为 `Site A / B / ...`，并隐藏服务名、目录路径与 IP 后两段，方便录屏或对外展示。

<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/lijunyu726/terra-console@main/docs/media/security-privacy-showcase.webp" alt="银河星空登录锁屏与隐私模式" width="100%" />
</p>

<details>
<summary>快捷键一览</summary>

| 快捷键 | 功能 |
|---|---|
| `1` / `2` | 切换深空 / 水墨主题 |
| `.` | 打开或关闭暗房控制层 |
| `P` | 切换隐私脱敏模式 |
| `F` | 进入满屏沉浸模式 |
| `←` / `→` | 调节底部时间轴历史回放时刻 |
| `Esc` | 关闭控制层、日历或退出沉浸模式 |

</details>

---

## 让 AI Agent 直接部署到你的服务器

如果你在用 Claude Code、Codex、Antigravity、Cursor 或 Gemini CLI 这类带 SSH / 终端能力的编程 Agent，复制下面这段提示词，把开头的服务器地址、域名和城市改成你自己的，直接发给它就能完成部署：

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
7. 【安全红线】不要把明文密码写进脚本或配置文件。部署完成后，请给出交互式设密命令 `sudo python3 /opt/terra-console/set_password.py user`，让我自己在终端输入口令。
8. 最后分层验证并汇报结果：三个 systemd 服务状态、`/var/lib/terra-console/state.json` 是否生成、`https://<我的域名>/` 是否返回 200、`https://<我的域名>/api/state` 未登录是否返回 401，以及一键停用/回退命令。
```

---

## 扩展与二次开发

服务端刻意只保留最基础的采集、日志解析与鉴权。需要更多能力时，可以直接读取 `/var/lib/terra-console/state.json` 和 `traffic/` 自行扩展，比如接入飞书、Telegram 等告警通知，或挂接自己的运维脚本。

---

## 系统架构

后端仅依赖 Python 3.9+ 标准库，前端为纯静态 ES Modules，不需要安装第三方包或执行打包构建。

```mermaid
flowchart LR
  subgraph Client["浏览器客户端"]
    UI["WebGL2 三维地球（深空 / 水墨）<br/>实时仪表与暗房控制层"]
  end

  subgraph Edge["Nginx 反向代理"]
    NGX["TLS 1.2/1.3 · CSP / HSTS<br/>静态资源 /opt/terra-console/web<br/>auth_request → /api/auth"]
  end

  subgraph Backend["systemd 沙箱服务（Python 标准库）"]
    APP["app.py · 127.0.0.1:8741<br/>ProtectSystem=strict · MemoryMax=64M<br/>鉴权与 O(64KB) 流式接口"]
    COL["collect.py · 30s Timer<br/>发现 Nginx / systemd / Docker<br/>探活、证书与主机指标"]
    TRF["traffic.py · PrivateNetwork=yes<br/>跟读 Nginx 日志 + 本地 MMDB<br/>每日随机盐 HMAC 脱敏"]
  end

  subgraph Data["本地状态目录"]
    VAR["/var/lib/terra-console/<br/>state.json · metrics/ · traffic/"]
  end

  UI <-->|"HTTPS"| NGX
  NGX <-->|"127.0.0.1:8741"| APP
  APP -.->|"只读"| VAR
  COL -->|"原子写入"| VAR
  TRF -->|"追加脱敏事件"| VAR
```

### 设计要点

| 方面 | 做法 |
|---|---|
| 后端依赖 | 仅用 Python 3.9+ 标准库，免 `pip` 与虚拟环境 |
| 前端资源 | 原生 ES Modules 与内置预处理贴图，无外部 CDN 或构建步骤 |
| 大流量内存控制 | `/api/traffic/day` 逐行流式输出并限流，配合 `MemoryMax=64M` 运行 |
| 站点与探活稳定 | 持久化 `site_ids.json` 避免新增域名导致历史编号错位；配置读取异常时标为 `unknown` |
| 日志隐私 | `traffic.py` 解析时即丢弃访问者 IP、请求路径与 UA 原文，访客编号用每日随机盐生成并跨日销毁 |

---

## 手动部署

### 环境要求

- Linux（带 `systemd`、Python 3.9+、Nginx、`ss`、`openssl`）
- 已有或可签发的 HTTPS 证书（如 Certbot、acme.sh）

### 1. 修改服务器城市与时区（可选）

编辑 [web/sites.js](web/sites.js) 中的 `PLACE`（默认上海、东八区）：

```js
export const PLACE = { city: '上海', lat: 31.23, lon: 121.47, tz: 'Asia/Shanghai', tzOff: 8 * 3600 };
```

### 2. 安装并启动服务

```bash
git clone https://github.com/lijunyu726/terra-console.git
cd terra-console
sudo bash deploy/install.sh
```

若本机 Nginx 运行用户不是 `www-data`（例如 RHEL/CentOS 或面板环境的 `nginx`、`www`），安装时加上环境变量：

```bash
sudo TERRA_LOG_USER=nginx bash deploy/install.sh
```

脚本会创建低权限系统用户 `terra-console`、生成会话签名密钥 `/etc/terra-console/secret`、复制文件到 `/opt/terra-console`，并启用 3 个 systemd 单元：
- `terra-console.service`（API 后端，仅监听 `127.0.0.1:8741`）
- `terra-console-collect.timer`（每 30 秒采集主机资源、站点探活与证书余期）
- `terra-console-traffic.service`（无网沙箱 `PrivateNetwork=yes`，常驻跟读 Nginx 日志）

### 3. 配置路径、口令与 HTTPS

1. 编辑 `/etc/terra-console/env`，核对 `TERRA_VHOST_DIR`、`TERRA_LOG_DIR` 与 `TERRA_TZ_OFFSET`（单位是小时，例如前端 `tzOff: 8 * 3600` 对应后端 `8`），重启生效：
   ```bash
   sudo systemctl restart terra-console terra-console-traffic
   sudo systemctl start terra-console-collect
   ```
2. 交互式设置登录账号与口令（示例账号密码为 `user` / `password`，正式部署建议改强口令；口令通过终端输入，不会留进命令历史）：
   ```bash
   sudo python3 /opt/terra-console/set_password.py user
   ```
3. 参考 [server/nginx-terra.conf.example](server/nginx-terra.conf.example) 配置域名与 HTTPS 证书并重载 Nginx：
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```
4. **（可选）开启地球访客弧线**：从 [DB-IP Lite](https://db-ip.com/db/lite.php) 下载免费的 `dbip-city-lite-*.mmdb` 和 `dbip-asn-lite-*.mmdb`，解压后分别命名为 `dbip-city.mmdb` 和 `dbip-asn.mmdb`，放到 `/opt/terra-console/geoip/`，然后执行 `sudo systemctl restart terra-console-traffic`。不放 GeoIP 库时其余监控照常运行。

### 4. 自定义站点展示（可选）

编辑 `/opt/terra-console/overrides.json`（格式见 [server/overrides.example.json](server/overrides.example.json)），可调整站表顺序、展示名称、隐藏内部站点、补充依赖服务、声明云防火墙放行端口及服务别名。

---

## 安装诊断

在服务器的仓库目录执行 `sudo bash deploy/doctor.sh`。脚本只读检查面板、采集定时器、访问流水服务及两个地理库。退出码 0 表示检查通过，1 表示服务异常或无法确认，2 表示仅地理库有警告。若修改了库目录，请显式传入 `sudo TERRA_GEO_DIR=/实际路径 bash deploy/doctor.sh`。

**看不到访问弧线？** 先检查访问流水服务是否运行，再确认有新请求写入配置的 Nginx 日志。城市库提供位置，ASN 库提供网络组织信息，两者独立可选。缺库时仍可统计访问。补齐文件并重启流水服务后，用新请求验证，已写入的历史记录不会自动补全位置。脚本按执行用户权限检查文件，仍需确认日志服务用户可以读取。

## 安全机制

- 登录口令采用 PBKDF2-HMAC-SHA256（600,000 次迭代，常数时间比对），会话使用 HMAC-SHA256 签名的 `HttpOnly + Secure + SameSite=Lax` Cookie。登录限速在口令计算前记账（10 分钟失败 5 次锁定 10 分钟），重设口令会立即作废旧会话。
- `terra-console.service` 以全盘只读（`ProtectSystem=strict`）运行且仅监听本机回环；`terra-console-traffic.service` 禁用网络（`PrivateNetwork=yes`），只允许向 `/var/lib/terra-console/traffic` 写入脱敏记录。
- 静态前端不含任何服务器或站点数据，所有 `/api/*` 接口均受 Nginx `auth_request` 与后端会话校验双层保护。

---

## 目录结构

<details>
<summary>展开查看文件说明</summary>

```text
web/                        纯静态前端（无打包、无外部 CDN）
  index.html                入口页与银河星空登录壳层
  globe.js / styles.js      WebGL2 地球引擎与深空/水墨着色器
  feed.js / sites.js        后端数据轮询（后台自动降频）与城市/时区配置
  board.js / rig.js         右栏站点状态与左栏主机 2×2 实时指标
  terra-ctrl.css            无框暗房控制层样式
  terra-studio.js / studio/ 满屏沉浸模式、独立时钟、画质策略与 PWA 图标
server/                     Python 标准库服务端
  app.py                    鉴权、状态与流式访问流水 HTTP API（127.0.0.1:8741）
  collect.py                每 30 秒采集主机资源、站点探活、证书与指标历史
  discover.py               Nginx vhost 与 systemd 自建服务自动发现
  traffic.py / mmdb.py      常驻跟读 Nginx 日志并查本地 GeoIP 生成脱敏事件流
  set_password.py           交互式 PBKDF2 口令设置工具
  env.example               环境变量模板
  overrides.example.json    站点排序、展示名、防火墙端口与服务别名示例
  nginx-terra.conf.example  Nginx 反向代理与 auth_request 鉴权配置模板
  terra-console*.{service,timer}
                            最小权限 systemd 服务与定时器单元
deploy/
  install.sh                目标服务器幂等安装脚本
  check.sh                  本地语法、前端完整性与全量单测校验
tools/globe/                本地开发服务器（dev.py）与地图素材工具
tests/                      Python 单元测试、随机属性测试与浏览器端到端契约测试
docs/media/                 README 演示视频、动图与展示图
```

</details>

---

## 本地开发与校验

```bash
# 语法检查、前端完整性校验、JS 单测与 Python 单元测试
bash deploy/check.sh

# 加大随机属性测试轮数
PROP_N=2000 python3 -m unittest tests.test_properties

# 浏览器端到端契约测试（需本机 Chrome 与 playwright-core）
node tests/terra-contract.mjs

# 本地预览（可自行准备 scratch/state.json、scratch/traffic、scratch/metrics）
python3 tools/globe/dev.py --port 8899
```

---

## 致谢与数据许可

- 地表与云层贴图基于 NASA Blue Marble / Visible Earth 及 Solar System Scope（CC BY 4.0）预处理。
- 星空与银河贴图基于 NASA SVS Deep Star Maps 2020 预处理。
- 若启用访客定位弧线，需按 DB-IP Lite 许可在页面保留归属说明（已内置于页脚）。

## License

[MIT + No Capture License (MITNC-1.1)](LICENSE)（原名 MIT + No Claude，来源 [the-shop/mitnc](https://github.com/the-shop/mitnc)，Source-Available 协议）
