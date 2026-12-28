---
name: terra-console
description: "Use for a self-hosted Terra Console health check, anonymized site check, recent traffic analysis, or missing globe arcs. Supports Terra MCP and the local read-only terra CLI. 不操作账号、文件或服务。"
---

# Terra Console 运维查询

优先使用已经连接的 MCP 工具。没有 MCP 时，在目标采集机的受信任仓库根目录使用 `./terra`，安装后可用 `/opt/terra-console/terra`。先确认是自托管环境。静态 Demo 只包含合成数据，不能据此判断真实站点。

| 用户的问题 | MCP 工具 | CLI |
| --- | --- | --- |
| 当前资源、站点状态 | `terra_status` | `./terra status --json` |
| 异常站点或证书 | `terra_sites` | `./terra sites --json` |
| 最近 N 天的请求与错误 | `terra_traffic`，参数 `{"days":7}` | `./terra traffic --days 7 --json` |
| 采集缺失、地球没有弧线 | `terra_doctor` | `./terra doctor --json` |

## 判断和回复

- 只查询解决问题所需的工具。先看 `ts`、`age_s` 与 `fresh`，过期或时钟异常只说明上次采样。区分站点停机、响应慢、探测未知和采集器无数据。
- `index` 只在本次快照内有效。站点间的 `p95_ms` 不是某站全部访问请求的 P95。不要根据序号推断真实域名。
- 比较最近两个完整日时至少取三天，排除今天。缺测不是 0，零分母不算百分比。`people` 是按日估算，跨日相加不能得到独立访客总数。不要把 HTTP 错误直接归为攻击。
- 没有弧线时先查服务、城市库和当天请求，再看是否有可定位的公网来源。ASN 库缺失只影响组织信息。诊断只查元数据，不证明每个地址都能定位。汇总更新时间较早也可能是期间没有流量。
- 先给结论，再列采样时间、关键数值、限制和下一项核对建议。CLI 返回非零时仍应检查 JSON。没有数据时说明缺失项，不能改用原始日志、密钥、真实访客记录或自动提权。
