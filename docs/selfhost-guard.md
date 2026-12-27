# Terra Console 自托管防御性基线（Self-Host Guard）

本文档记录开源自托管版服务端（`server/app.py`）与反向代理模板（`server/nginx-terra.conf.example`）的安全护栏、边界与离线验证方式。

## 1. 认证原则：仅真实自托管登录

- 仅通过 `server/set_password.py`（从标准输入读取口令、PBKDF2-HMAC-SHA256，默认生成 600,000 轮迭代；服务端 `server/app.py` 强制校验下限 310,000 轮）写入的 `auth.json` 完成身份校验，并以 `hmac.compare_digest` 对用户名与口令摘要执行常数时间比对。
- 不内置演示账号、默认密码、免鉴权环境变量或未登录合成数据回退；所有私有数据接口（`/api/state`、`/api/traffic/*`、`/api/metrics/day`）在未持有有效会话时一律返回 `401`。

## 2. 数据访问与固定标识符允许列表

- **无 SQL 数据库模块**：经核查 `server/`、`tools/`、`deploy/` 全部源码，自托管版仅使用 Python 标准库读写 JSON/JSONL 文件及只读 MMDB 文件，不含 SQL/SQLite 访问层；`tests/test_showcase_guard.py` 同步固化了对 `server/*.py` 无未审计 SQL 调用与演示后门的静态检查。
- **路由与方法允许列表**：`server/app.py` 显式维护 `GET_ROUTES` 与 `POST_ROUTES` 不可变允许列表；除 `GET` / `HEAD` / `POST` 外的 HTTP 方法均返回结构化 JSON `405`（附 `Allow`）或 `404`，不输出默认 HTML 错误页。
- **查询参数与字段允许列表**：
  - `ALLOWED_QUERY_KEYS` 按接口限定合法查询键，拒绝未声明键与重复键；
  - `LOGIN_ALLOWED_FIELDS` 仅允许 `user`、`password`、`remember`，拒绝额外字段；
  - `parse_day` 与 `parse_cursor` 仅接受 ASCII 数字（拒绝 Unicode 数字及非法公历日期如 `2026-02-30`）；
  - `_safe_data_path` 结合 `os.path.realpath` 与 `os.path.commonpath` 禁止点文件、路径分隔符与目录外符号链接读取。

## 3. 请求参数类型、大小与走私防护

- **严格类型**：`POST /api/login` 强制 `Content-Type: application/json`，要求 JSON 顶层为对象；`user`（1–64 字符、禁控制字符）、`password`（1–512 字符、禁 NUL）、`remember`（严格布尔值，不接受字符串或数字隐式转换）。`POST /api/logout` 仅接受空请求体或空 JSON 对象 `{}`。
- **大小与边界限制**：
  - 请求体上限 `4096` 字节（Nginx 模板 `client_max_body_size 8k`）；
  - URL 上限 `512` 字节（超限 `414`）、请求头上限 `64` 条与 `Cookie` 总长上限 `4096` 字节（超限 `431`）；
  - 拒绝 `POST` 分块传输（`411`）、重复或非法 `Content-Length`（`400`）、`GET`/`HEAD` 携带请求体（`400`）与畸形 `Host` 头（`400`）。

## 4. 登录限速与可信代理 IP 规范化

- **双层限速**：
  - Nginx 模板通过 `limit_req_zone`（`10r/m`，`burst=5 nodelay`，返回 `429`）在边缘拦截突发暴力请求；
  - 后端 `Limiter` 在 PBKDF2 计算前记账，单 IP 10 分钟内失败 5 次即锁定 10 分钟并返回 `429` 与 `Retry-After`，且内存占用有界。
- **受信任反代与 IP 规范化**：`resolve_client_ip` 仅在直连对端属于 `TRUSTED_PROXIES`（默认 `127.0.0.1`、`::1`，可通过 `TERRA_TRUSTED_PROXIES` 配置）时采信 `X-Real-IP`，并通过 `ipaddress` 规范化（含将 `::ffff:x.x.x.x` 归一为 IPv4），防止 IPv6 变体绕过限速及伪造请求头导致的日志注入。

## 5. 会话管理与同源校验

- **会话令牌与服务端注销**：
  - 会话负载包含随机标识 `j`（每次登录唯一），严格校验令牌字符集、签名长度、`int` 类型 `exp` 及常数时间比对 `u` / `v`；
  - `POST /api/logout` 在下发清除 Cookie（`HttpOnly; Secure; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`）的同时，将当前有效会话摘要写入进程内有界 `RevocationStore`，重放旧 Cookie 立即返回 `401`（不影响同用户的其他独立会话）；
  - **边界说明**：`RevocationStore` 为进程内存储，服务重启后清空；如需跨重启永久吊销全部历史会话，执行 `server/set_password.py` 轮换口令盐值即可立即失效所有旧会话。
- **同源校验**：
  - 对所有 `POST` 状态变更接口同时校验 `Sec-Fetch-Site`（拒绝 `cross-site` 与 `same-site`）、`Origin`（含 `Origin: null`）与回退的 `Referer`，并与当前 `Host` 做大小写及默认端口归一化比对；
  - 对 `GET`/`HEAD` 私有接口拦截跨站非导航请求（`Sec-Fetch-Site: cross-site` 且 `Sec-Fetch-Mode != navigate`）及异源 `Origin`。

## 6. 私有接口缓存与安全响应头

- **后端 `server/app.py`**：所有接口响应（含流式、压缩、空响应与错误响应）统一输出：
  - `Cache-Control: no-store`、`Pragma: no-cache`、`Expires: 0`、`Vary: Cookie, Accept-Encoding`；
  - `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: same-origin`、`Cross-Origin-Resource-Policy: same-origin`、`Permissions-Policy`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`；
  - 绝不输出 `Access-Control-Allow-Origin`。
- **Nginx 模板 `server/nginx-terra.conf.example`**：
  - 关闭版本号暴露（`server_tokens off`），屏蔽隐藏点文件访问（`location ~ /\.`）；
  - 所有 `add_header`（含 HSTS、COOP、CORP、Permissions-Policy、严格 CSP `script-src 'self'` 等）严格保留在 `server` 级，`location` 内绝不使用 `add_header`，确保安全响应头完整继承；
  - 私有 API 代理段配置 `proxy_no_cache 1; proxy_cache_bypass 1;`，并隐藏与 `server` 级重复的上游安全头，避免重复头；`@api_401` 通过 `expires -1;` 禁止缓存且不破坏响应头继承。

## 7. 离线验证方式

以下测试全部使用临时合成数据与本机回环（`127.0.0.1`），不依赖外网、真实服务器或生产数据：

```bash
python3 -m unittest tests.test_showcase_guard -v
bash deploy/check.sh
PROP_N=2000 python3 -m unittest tests.test_properties
```
