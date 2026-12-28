# Terra Console 更新记录

## 未发布

### 自托管

- 从一台 Linux 服务器的 Nginx 日志读取访问记录，在 WebGL2 地球上显示来源。可按天回放并查看同一时段的 CPU、内存和网络活动。
- 城市库和 ASN 库可分别安装。未安装城市库时仍可统计请求，缺少坐标的请求不绘制弧线。可用 `bash deploy/doctor.sh` 检查本机服务和地理库。
- [CLI](terra) 新增四个支持 `--json` 的只读命令。用 `status` 查看主机概览，`sites` 检查匿名站点，`traffic` 对比近 1 至 30 天流量，`doctor` 诊断采集。
- 通过 `./terra mcp` 启动本地 [MCP 服务](server/terra_mcp.py)，将相同的四项查询提供给助手。[Terra Console Skill](skills/terra-console/SKILL.md) 说明如何选用工具和解释缺测。
- 加强登录请求、同源校验与会话注销处理。已有反向代理部署请核对[自托管安全说明](docs/selfhost-guard.md)。

### 地球与回放

- 顶栏新增「访问」「主机」及功能搜索。支持小时回放、按站点查看轨迹、7 天与 30 天汇总导出，以及从停机记录定位到当时的地球。
- 主机页新增健康评分、网站依赖图和磁盘预测。展示包可从近期合成记录中打开独立故障样本。
- 修正跨午夜时的 4xx 汇总、缺测误报恢复、手机地球与底部排行重叠、桌面署名与端口列表重叠。
- 点选可见弧线可查看该轨迹最近一次请求的摘要。支持双城同刻对比、按站点筛选、半小时趋势和峰值。
- 修正减少动态效果时卡片覆盖主机指标、手机水墨主题文字对比度偏低的问题。减少重复绘制城市卡片，提升高流量时间格计数上限。
- 新增[本机性能测试](tools/globe/benchmark.mjs)，使用临时展示包测量帧时间与浏览器资源占用。
- 深空和水墨共用半透明设置层。默认精细画质，回放默认 600 倍速，支持隐私显示与沉浸时钟。
- 修复锁屏和弹窗期间的闲置计时，调整 Windows 端控制层过渡和标签页图标。

### 公开体验与贡献

- 新增[深空分享封面](docs/media/social-preview.png)与[中英文介绍草稿](docs/launch.md)。
- [在线体验](https://demo.terra.lijunyu.com.cn/) 使用独立的合成数据，点击「进入体验」即可操作。可用 [showcase](showcase/README.md) 在本地生成静态包。
- 补充英文说明、演示视频、问题模板、[贡献指南](CONTRIBUTING.md)和[安全反馈流程](SECURITY.md)。
- 新增 [CI 工作流](.github/workflows/check.yml)，涵盖 Linux 检查、静态包构建与 Chrome 合成测试。

### 部署提示

自托管站点使用 `server/nginx-terra.conf.example`，公开展示使用 `showcase/nginx-demo.conf.example`。升级前备份配置与历史数据，核对 [README](README.md) 的安装步骤。项目按 [MITNC-1.1](LICENSE) 提供源码。
