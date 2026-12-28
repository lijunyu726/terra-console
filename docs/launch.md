# Terra Console 发布文案草稿

[深空分享封面](media/social-preview.png) · [演示视频](media/terra-demo.mp4)

## 中文社区

**我把一台 Linux 服务器的 Nginx 日志做成了可以回放的地球**

我想知道，下午那次流量高峰里，访问从哪里来？当时服务器的负载又怎样？

Terra Console 把有地理坐标的请求画成飞向服务器的弧线。点一下地球上的弧线，就能查到最近一次请求。选两座城市，还能比较它们分别在哪个半小时达到高峰。拖动底部时间轴，旁边的 CPU、内存和网络曲线也跟着回到那个时刻。按 **2** 切换到水墨，按 **F** 隐藏面板。

[点这里体验](https://demo.terra.lijunyu.com.cn/)，进去后点「进入体验」。演示使用合成数据，免注册。自己部署需要 Linux、systemd 和 Nginx。地理库可选。安装城市库后，才能为可定位的访问绘制弧线。

在「主机」里打开故障样本，点停机的网站，可以看到哪个依赖没有运行。在「访问」里选一条停机记录，地球会回到当时的访问现场。

在服务器上，我可以用 `./terra status` 看主机概览，用 `./terra sites` 查看匿名站点，用 `./terra traffic --days 7` 回看一周，用 `./terra doctor` 排查采集问题。这四项只读查询也能通过 `./terra mcp` 接到本地助手。仓库提供配套的 [Skill](https://github.com/lijunyu726/terra-console/blob/main/skills/terra-console/SKILL.md)，帮助助手区分“没有请求”和“没有数据”。

[查看源码和安装说明](https://github.com/lijunyu726/terra-console) · [MITNC-1.1 许可](https://github.com/lijunyu726/terra-console/blob/main/LICENSE)

第一次部署时哪一步最费劲？你回看访问高峰时，最希望和流量一起对照的指标是什么？

## English community

**Show HN: Terra Console – Replay a day of Nginx traffic on a 3D globe**

I built Terra Console to answer a question about one Linux server. Where did the requests in that afternoon spike come from, and what was happening to the host at the time?

[Try the demo](https://demo.terra.lijunyu.com.cn/). Click **进入体验** or press Enter. The interface is in Simplified Chinese. Pick two cities to compare traffic peaks, scrub the timeline, and watch CPU, memory and network activity change with the replay. Press **2** for the ink theme or **F** to hide the panels.

The demo uses synthetic data and requires no account. The self-hosted version runs on Linux with systemd and Nginx. It keeps counting requests without a city database. Add one to draw traffic arcs for locations it can resolve.

Open **主机** and select **查看故障样本** to inspect a simulated outage. Pick the affected site to see which service stopped. Choose **访问 → 故障回看** to replay traffic from the start of the incident.

On the server, use `./terra status` for host utilization, `./terra sites` for anonymized site checks, `./terra traffic --days 7` for the past week and `./terra doctor` for collector diagnostics. Start `./terra mcp` to expose these four read-only queries over stdio. The [companion Skill](https://github.com/lijunyu726/terra-console/blob/main/skills/terra-console/SKILL.md) explains how to interpret missing samples.

[Source and English setup guide](https://github.com/lijunyu726/terra-console/blob/main/README.en.md) · [Source-available under MITNC-1.1](https://github.com/lijunyu726/terra-console/blob/main/LICENSE)

Which host metric would you most want to compare with a traffic spike? I'd also like to hear where setup got in your way.

## 发布前核对

- 确认命令行、MCP 和 Skill 已经进入默认分支与发布包，再保留相关段落。
- 在未登录的浏览器中验证体验入口、城市选择、时间轴、故障样本、回看与手机布局。用合成数据录制素材，隐藏真实地址与服务名。
- 核对默认分支里的安装步骤、许可证、公开链接及 CI 结果，再决定发布时间。只有提交与发布包包含对应功能后才对外介绍。
- 社区帖子按目标平台规则单独调整。标题、正文和链接确认后再发布。
