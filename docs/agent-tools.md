# 用命令行或 Agent 查询 Terra Console

适用于已部署的单台 Linux 主机。工具直接读采集器的本地快照，使用当前系统用户的文件权限。公开 Demo 是静态网站，不能作为 MCP 地址。浏览器用户无需安装这些工具。

## 从终端开始

在仓库根目录运行以下命令。新版安装脚本也会将入口安装到 `/opt/terra-console/terra`，无须修改 PATH。已有部署可以直接使用配套源码目录，避免为了试用命令而重新安装服务。

```sh
./terra status
./terra sites --json
./terra traffic --days 7
./terra doctor --json
```

| 命令 | MCP 工具 | 结果 |
| --- | --- | --- |
| `status` | `terra_status` | CPU、内存、磁盘使用率和站点状态计数。样本超过 120 秒或超前超过 60 秒时 `fresh=false`。 |
| `sites` | `terra_sites` | 最多 512 个站点的状态、耗时和证书剩余天数。序号只对当前快照有效。P95 取当前有耗时的各站点的第 95 百分位。 |
| `traffic --days 7` | `terra_traffic` | 含今天在内的 1–30 天，默认 7 天。按采集时区列出请求、估算访客、4xx、5xx。缺测为 null，今天为部分数据。 |
| `doctor` | `terra_doctor` | 检查 3 个 systemd 单元、快照、按日汇总、GeoIP 库和 Nginx 目录。只报告当前用户的目录可读性，不能证明服务用户能解析每份日志。 |

四个命令均支持 `--json`。数据查询成功返回 0，文件不可用或参数有误返回 2。状态查询成功只代表读到了快照，仍应检查 `fresh` 和 `counts`。`doctor` 有核心服务异常、采样过期或数据不可读时返回 1，仅 GeoIP 告警返回 2，正常为 0。目录可读性和宝塔布局是提示，不影响退出码。流量汇总只在有数据等变化时更新。

## 与面板使用同一份数据

命令读取启动进程的环境变量，不执行或解析服务器的 env 文件。默认读 `/var/lib/terra-console/state.json` 与 `/var/lib/terra-console/traffic/days.json`。可按需设置 `TERRA_DATA_DIR`、`TERRA_STATE_FILE`、`TERRA_TRAFFIC_DIR`、`TERRA_GEO_DIR`、`TERRA_TZ_OFFSET`（小时，默认 8）。请使用绝对路径。两个汇总文件均限制为 4 MiB，拒绝目录链中的符号链接、非普通文件和多重硬链接。

宝塔环境可先对照以下常用目录运行只读检查。以实际安装位置为准。

```sh
TERRA_VHOST_DIR=/www/server/panel/vhost/nginx TERRA_LOG_DIR=/www/wwwlogs ./terra doctor
```

如有请求但没有弧线，请检查城市库、实际访问是否有可定位的公网地址，以及日志采集服务是否在运行。站点为空时检查 `*.conf` 与 `server_name`。站点存在但统计为零时，核对 Nginx 的实际 `access_log`、日志文件名、宿主机路径与采集账户权限。容器内的路径可能与宿主机不同。

## MCP 接入

在能读取上述文件的采集机上，使用支持 stdio 的 MCP 客户端。以下为常见配置格式，按客户端的配置规则调整路径。

```json
{
  "mcpServers": {
    "terra-console": {
      "command": "/opt/terra-console/terra",
      "args": ["mcp"],
      "env": {"TERRA_TZ_OFFSET": "8"}
    }
  }
}
```

使用源码目录时，替换为该目录内 `terra` 的绝对路径。进程通过标准输入输出通信。它不监听端口，也没有 SSH、账号管理、部署、删除或任意路径读取工具。以仅能读取必要数据的低权限身份运行，避免以 root 启动整个智能体。如客户端运行在个人电脑上，默认只会看到电脑本地文件。

工具不输出域名、IP、请求路径、访客编号、服务名或日志原文。调用者仍能看到利用率和流量统计，接入远端模型前请确认这些信息可共享。停用时从客户端移除对应项。

## Skill

需要对话式诊断时，将 [skills/terra-console](../skills/terra-console/SKILL.md) 所在目录复制到客户端的技能目录。支持项目级技能的客户端也可直接使用仓库目录。示例问题：

- 当前是采集停了，还是某个网站响应慢？
- 最近两个完整日的 5xx 占比各是多少？缺测就标出来。
- 有访问记录却看不到地球飞线，下一步检查什么？

Skill 提供查询和解读步骤。执行需要已接入的 MCP 工具，或有权在采集机上运行 CLI。不会自行获取权限。
