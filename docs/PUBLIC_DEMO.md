# 公开展示版

公开入口为 [hikari.jay2312.top](https://hikari.jay2312.top)。`release/public-demo` 在独立工作树运行。本机的 Next.js 生产实例只监听 `127.0.0.1:3310`，Cloudflare Tunnel 提供公网 HTTPS。应用、日刊 worker 和 PostgreSQL 均在同一台 Mac 上。

北京、上海、广州、深圳、南京、南昌的 GeoNames 城市条目使用站点 DeepSeek 档案，每日北京时间 08:00 和 14:00 进入日刊调度。其他城市与独立区县条目提供天气与摄影数据版。后台和读取端都执行这项限制。拍摄计划、图片和批注保存在该网址下的浏览器 IndexedDB；顶栏账户入口和账户、同步接口在展示版关闭。

## 部署与运维

1. 在独立工作树安装锁定的依赖。在权限为 `0600` 的 `.env` 设置公开 HTTPS 地址 `HIKARI_APP_ORIGIN`、独立的本机 `HIKARI_DATABASE_URL`、独立的 `HIKARI_CREDENTIAL_KEYS`、`HIKARI_SOURCE_MODE=live` 与 `HIKARI_SOURCE_CACHE=postgres`。展示实例使用 Open-Meteo 免费非商用天气数据，`HIKARI_MET_ENABLED=true`，并设置经过真实取数验证、包含项目联系入口的 `MET_NO_USER_AGENT`。每个城市的天气检查至少相隔 60 秒，首次访问、重试和两档出刊共用这一间隔。免费额度按分钟、小时、日、月分别预留，上线机器设置为 500、4500、9000、250000。数据署名仍由读者页面展示。 [Open-Meteo 使用条款](https://open-meteo.com/en/terms)
2. 执行 `pnpm workspace:migrate` 与 `pnpm workspace:knowledge import src/content/knowledge/original-fieldcraft.v1.json`。通过[站点模型命令](../src/server/journal/model/README.md)在独立库保存和启用已有 DeepSeek 档案。发布库内的模型凭证使用发布版自己的密钥加密。
3. 执行 `pnpm build`。应用的前台命令为 `python3 scripts/local-services.py serve-public-demo`，同时启动 Next.js 生产服务和 worker。worker 自己唤醒调度，不需要外部定时任务。
4. 用独立的命名隧道将 `hikari.jay2312.top` 指向 `http://127.0.0.1:3310`。本机隧道配置和凭据位于 `~/.config/hikari-public-demo/`。应用和隧道分别由当前 macOS 用户的 LaunchAgent `top.jay2312.hikari-public-demo.app` 和 `top.jay2312.hikari-public-demo.tunnel` 运行。它们在用户登录后启动，访客访问依赖本机在线和网络可用。 [Cloudflare Tunnel 文档](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/create-local-tunnel/)

更新发布版时在其工作树构建，然后执行 `launchctl kill SIGTERM gui/$(id -u)/top.jay2312.hikari-public-demo.app`。监督进程会先收尾，LaunchAgent 随后重启应用。运维日志放在 `~/.config/hikari-public-demo/` 及按工作树路径区分的 `/tmp/hikari-<uid>-<hash>/`，后者包含 `web.log` 和 `worker.log`。暂停公开访问可先卸载对应的 tunnel LaunchAgent。
