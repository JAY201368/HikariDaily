# 六城 Public Demo 常驻托管

[公网展示站](https://hikari.jay2312.top/) 运行在腾讯云新加坡轻量服务器，Web 与一个日刊 worker 在同一容器中运行，PostgreSQL 18.4 使用独立容器与持久卷。北京、上海、广州、深圳、南京、南昌按北京时间 08:00 和 14:00 调度。原域名继续使用同一条 Cloudflare 命名隧道，计划本仍保存在访客浏览器中。

## 云端日常维护

线上镜像为 `hikari-public-demo:<buildRevision>`，以源站和公网 `/api/health` 的返回值为准。Compose 按私有环境文件中的 `HIKARI_BUILD_REVISION` 选择镜像，原始安装包的 `REVISION` 记录首次部署版本。发布包安装在 `/opt/hikari-public-demo`。私有环境文件为 `/etc/hikari/public-demo.env`，隧道配置和凭据存放在 `/etc/hikari/cloudflared/`，数据库备份在 `/var/backups/hikari/`。凭据、密钥环和数据库转储仅在私有通道保管和传输。

腾讯云 Ubuntu 镜像的登录用户是 `ubuntu`。在 Mac 上将 `DEMO_HOST` 设为实例控制台的公网 IPv4，执行 `ssh -t -i ~/.ssh/tencent_cloud "ubuntu@$DEMO_HOST" 'sudo -i'`。进入云主机的 root shell 后可用以下命令查看正式服务。

```sh
cd /opt/hikari-public-demo
dc() { docker compose -p hikari-public-demo --env-file /etc/hikari/public-demo.env -f docker-compose.yml "$@"; }
dc ps
dc logs --tail=60 hikari-app
systemctl is-active hikari-cloudflared.service
curl -fsS http://127.0.0.1:3311/ready
curl -fsS http://127.0.0.1:3310/api/health
curl -fsS https://hikari.jay2312.top/api/health
```

公网与回环健康响应应返回相同的 `buildRevision` 和 `startedAt`，以及 `publicDemo: true`、`webOnly: false`。需要重启 Web 和 worker 时执行 `dc restart hikari-app`。出刊后用 `dc exec -T -u node hikari-app node --conditions=react-server --import tsx scripts/journal-worker-status.ts` 查看日刊队列。

切换时的完整备份在云机 `/var/backups/hikari/final-20261203/` 和 Mac 的 `~/.local/share/hikari-public-demo-backups/20261203-singapore-final/`，两处均保留 SHA-256 校验文件和源库核对记录。Mac 上的旧展示站和隧道已停用。若要回切，先停云端隧道及写入端，把最新云库备份恢复到 Mac 的新库并核对，再启动旧站。完整步骤可在源码仓库运行 `git show 2cda672:docs/PUBLIC_DEMO_HOSTING.md` 查看。

## 同步本地改动到新加坡展示站

在实际验收的开发工作区记录 `git rev-parse HEAD`，将输出作为 `SOURCE_REV`。在 `codex/public-demo-singapore` 工作区合入该提交并保留六城、账户隔离与本机计划本配置。构建前核对来源，避免只合入尚未包含本地改动的 `main`。

```sh
test -z "$(git status --porcelain)" && git merge-base --is-ancestor "${SOURCE_REV:?}" HEAD || exit 1
git rev-parse --short HEAD
```

用输出的展示站修订号同时标记镜像与构建参数 `HIKARI_BUILD_REVISION`。在云端保留上一版镜像，确认没有执行中的日刊任务后，仅切换 `hikari-app`。按上节核对健康响应、应用镜像和目标修订号。若应用未通过检查，将私有环境文件中的修订号改回上一版，再执行 `dc up -d --no-deps --wait hikari-app`。

排查访问耗时时，分别从服务器回环和公网读取同一城市，分开记录第一次和再次访问的首字节时间。检查浏览器实际请求的图片路径与传输量，确认版本化 WebP 能访问且有长期缓存，带有效日刊快照的页面在刷新到期前不会立即重复请求简报。留意 `vmstat 1 5` 中持续的换入换出。当前小内存展示站的 Web 进程在页面和 API 间共用读版服务，每类缓存最多 3 项，串行 worker 每类最多 2 项。日刊响应保持动态读取。

## 其他部署选项

| 方案 | 运维与成本 |
| --- | --- |
| 1–2 GB Linux VPS + Docker Compose + Cloudflare Tunnel | 单机运行 PostgreSQL 和应用，可选第三个容器运行隧道。主机按月租用，磁盘、备份和补丁自管。2 GB 较方便，1 GB 机器可在相同 CPU 架构的构建机生成镜像，再用 `docker save` / `docker load` 搬运。用 `docker stats` 观察六城出刊高峰。 |
| Railway Hobby 单副本应用 + PostgreSQL | 应用服务的 Dockerfile 同时启动 Web 和 worker，PG 单独挂持久卷。用量与计费以开通时的套餐为准。关闭两个服务的 Serverless 休眠，使用平台 HTTPS 域名映射。常驻 demo worker 自行按档期唤醒。 [计费](https://docs.railway.com/pricing/plans) · [休眠设置](https://docs.railway.com/deployments/serverless) |

## 从源码部署到另一台 VPS

以下命令由运维人员在切换窗口执行。目标主机需装好 Docker Engine、Compose v2、curl 和 Python 3，并设置 Docker 随系统启动。示例检出目录为 `/opt/hikari`。此模板用于从源码构建的独立部署。将 `DEMO_SOURCE_BRANCH` 设为已包含六城限制、账户接口保护、对应 Compose 构建配置及健康路由的可检出分支。新加坡现网的预构建镜像和配置目录见上节。

1. **准备目标主机和私有配置。** 检出已通过部署验收的展示分支或修订。在新机的运维账户执行下列命令，`REPO_URL` 指向项目的 Git 仓库。配置文件与备份均放在 Docker 构建目录外。

   ```sh
   sudo install -d -m 700 -o "$(id -un)" /etc/hikari /var/backups/hikari /opt/hikari
   git clone --branch "$DEMO_SOURCE_BRANCH" "$REPO_URL" /opt/hikari
   cd /opt/hikari
   umask 077
   install -m 600 deploy/public-demo/.env.demo.example /etc/hikari/public-demo.env
   git rev-parse --short HEAD
   ```

   将结果填入 `HIKARI_BUILD_REVISION`。使用新生成的十六进制 `POSTGRES_PASSWORD`，通过独立私密渠道复制原站完整的 `HIKARI_CREDENTIAL_KEYS`、有效的 MET 联系标识和公开 HTTPS origin。DeepSeek 的活动档案与加密凭证随数据库一起搬迁，原 key ID 和旧密钥都要保留。这个 HTTP 档案只需 PG 和密钥环，容器无需提供 Codex 登录文件。保留模板的六城 ID、live 模式、PostgreSQL 缓存及免费额度 500/4500/9000/250000。

2. **对齐 PostgreSQL 版本并先构建。** 在源机运行 `psql -X -d hikari_public_demo -Atc 'SHOW server_version'`。模板默认 PG 16。源库主版本更高时，在首次创建目标卷前将 `POSTGRES_MAJOR` 设为源库主版本。源端使用与源库匹配的 `pg_dump`，目标端使用镜像自带的 `pg_restore`。下列目标机命令均在同一个 shell、仓库根目录运行。

   ```sh
   dc() { docker compose --env-file /etc/hikari/public-demo.env -f deploy/public-demo/docker-compose.yml "$@"; }
   dc config --quiet
   dc build hikari-app
   dc up -d --wait postgres
   dc exec -T postgres psql -X -U hikari -d hikari_public_demo -Atc \
     "SELECT count(*) FROM pg_tables WHERE schemaname='public'"
   ```

   全新目标库的输出应为 0。已有数据时改用新主机或独立的新 Compose 项目与空卷。只有 PG 在此步启动。不要把展开了环境变量的 `docker compose config` 输出写入日志。

3. **停旧写入并传输一致副本。** 在源机运行 `make public-stop`，确认旧 Web、worker、隧道已停止。备份整个 `hikari_public_demo`，包含迁移历史、知识来源／版本／分块、DeepSeek 活动档案、期刊与工件。以下命令使用本机已授权的 PG 登录方式。将 `demo-host` 换成新主机的 SSH 别名。

   ```sh
   umask 077
   backup=$(mktemp -d)
   pg_dump -Fc --no-owner --no-acl -d hikari_public_demo -f "$backup/demo.dump"
   cd "$backup"
   shasum -a 256 demo.dump > demo.sha256
   scp demo.dump demo.sha256 demo-host:/var/backups/hikari/
   ```

4. **恢复并比对。** 在新主机执行以下命令。`--single-transaction` 让失败的恢复整体回滚。保留原机的冻结数据库与档案。先比对两机下列只读 SQL 的结果，再运行迁移和启动应用。

   ```sh
   (cd /var/backups/hikari && sha256sum -c demo.sha256)
   dc exec -T postgres pg_restore -U hikari -d hikari_public_demo \
     --exit-on-error --single-transaction --no-owner --no-acl < /var/backups/hikari/demo.dump
   ```

   ```sql
   SELECT (SELECT count(*) FROM journal_editions) AS editions,
          (SELECT count(*) FROM journal_evidence) AS evidence,
          (SELECT count(*) FROM journal_checks) AS checks,
          (SELECT count(*) FROM journal_artifact_objects) AS objects,
          (SELECT count(*) FROM knowledge_sources) AS sources,
          (SELECT count(*) FROM knowledge_versions) AS versions,
          (SELECT count(*) FROM knowledge_chunks) AS chunks;
   SELECT s.enabled,s.version,p.name,p.provider,p.model,p.revision
     FROM site_inference_configs s LEFT JOIN site_inference_profiles p ON p.id=s.active_profile_id;
   ```

   ```sh
   dc run --rm --no-deps -u node hikari-app node --conditions=react-server --import tsx scripts/workspace-migrate.ts
   dc run --rm --no-deps -u node hikari-app node --conditions=react-server --import tsx scripts/journal-model-config.ts status
   dc up -d --wait hikari-app
   curl -fsS http://127.0.0.1:3310/api/health
   ```

   核对活动 DeepSeek 档案、知识库计数、健康响应中的修订号和 `publicDemo: true`。PG 只对容器网络开放，主机上的应用端口仅监听回环。

5. **切换隧道。** 若用 Compose 的 `tunnel` profile，在 Cloudflare 为远程管理的命名隧道配置公网域名，服务地址填 `http://hikari-app:3000`，将隧道 token 存入私有 env 文件。旧 connector 停止后再切换域名路由，随后执行下列命令。

   ```sh
   dc --profile tunnel up -d --wait
   scripts/public-demo-healthcheck.sh
   curl -fsS https://hikari.jay2312.top/api/health
   ```

   若沿用本机管理的命名隧道，把 YAML 与凭据经私密渠道迁到宿主机，YAML 的 `credentials-file` 指向新绝对路径，ingress 指向 `http://127.0.0.1:3310`。由宿主机服务管理器运行下列命令，此时仅启 Compose 的 PG 和应用。Mac 的 LaunchAgent 也可将程序入口切换到该脚本，保留原配置路径。

   ```sh
   HIKARI_TUNNEL_CONFIG=/etc/hikari/tunnel.yml /opt/hikari/scripts/public-demo-tunnel.sh
   ```

   脚本默认使用系统路由，DHCP 换址后由 cloudflared 重连。运营商要求固定出口时才设置 `HIKARI_TUNNEL_BIND_ADDRESS`，并清理配置文件里的旧 `edge-bind-address`。宿主探针默认访问 `127.0.0.1:3311/ready`，200 表示已有注册连接，503 表示连接数为零。改端口时同时设置 runner 的 `HIKARI_TUNNEL_METRICS_ADDR` 与探针的 `HIKARI_HEALTH_TUNNEL_URL`。[Cloudflare 隧道指标](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/monitor-tunnels/metrics/)

## 源码部署模板的告警与切换验收

`scripts/public-demo-healthcheck.sh` 输出一行 JSON 和退出码，0 表示探针通过。HTTP 状态 000 表示连接或请求失败。可用 `HIKARI_HEALTH_ORIGIN_URL` 调整源站探测地址。加 `--compose` 后从容器内运行只读 worker status，加 `--worker` 则使用宿主仓库的 Node 与该实例环境。返回未关闭的过期 V3 run 数和本档缺少已发布 AI 刊头的城市 ID。按原稿评估时刻判定档期，并核对刊头绑定的活动模型配置版本，凌晨不要求 AI 刊。此检查仅观察已落库的刊头，阅读器还会根据当前气象与知识状态评估适用性。

将下列行写入运维用户的 crontab，给 `MAILTO` 填入已配置投递的告警邮箱，或让现有监控接收非零退出和 JSON。第一条每五分钟检查源站与注册连接，第二条在北京时间 09:30 和 15:30 检查六城出刊，给串行生成留出时间。示例按 **UTC 主机时区** 编排。Mac 使用本机 PATH、当前仓库绝对路径与 `--worker`。探针只告警，由 cloudflared 自行重连。

```cron
PATH=/usr/local/bin:/usr/bin:/bin
*/5 * * * * result=$(/opt/hikari/scripts/public-demo-healthcheck.sh) || echo "$result"
30 1,7 * * * result=$(/opt/hikari/scripts/public-demo-healthcheck.sh --compose) || echo "$result"
```

- 比对本机与公网健康响应的修订号，重启后检查 `startedAt`，确认旧笔记本离线时域名仍可访问。
- 检查 `dc ps` 的三个健康状态，`dc logs --tail=40 hikari-app` 中的 supervisor / worker 启动时间和版本。新主机重启后再做一次源站与隧道探测。
- 运行 `dc exec -T -u node hikari-app node --conditions=react-server --import tsx scripts/journal-worker-status.ts` 查看队列、表大小、过期未租用缓存和 V3 运行数。核对六城的晨刊、午刊，及任一非六城地点的数据版。确认账户 API 关闭、计划本仍使用原域名下的本地数据。
- 切换中止时先停新隧道与新 worker，再把路由切回旧 connector 并启动原机。新机已接受写入时，先冻结并保存新库，核对切换点后的数据差异再回切，保持单一写入端。

## 源码部署模板的存储保留和冷归档

worker 启动 60 秒后清理一次，之后每小时清理，每类每轮最多 200 行，跳过其他事务持锁的行。已派发／释放的天气请求保留 7 天；未完成预留及有请求引用的缓存继续保留。运行缓存与来源缓存过期后保留 24 小时，运行缓存还遵守重试冷却。已释放的空租约孤行可直接回收。用量的分钟、小时、日、月桶分别保留 48 小时、14 天、90 天和 400 天。MET HTTP 与逐日预报按各自的 `purge_at` 回收，活动租约保护对应日期。

`storage.weatherEntries.expiredUnleased` 统计已过期且无活动租约的记录及已释放的空行，包含宽限期内和仍被引用的记录。`storage.relations` 给出各表精确行数与含索引、TOAST 的字节数。PostgreSQL 可复用删除行占用的空间，文件大小可能保持原值。

自动清理仅处理天气运行数据。历史 `journal_editions`、`journal_evidence`、`journal_checks` 和 `journal_artifact_objects` 完整保留。按磁盘增长安排人工冷归档，使用上述全库自定义格式转储，校验 SHA-256，在独立空库完成恢复并核对四表计数和引用，再将加密备份离机保存。凭证密钥环使用独立保管通道。冷归档保留线上原件。

Railway 使用同一发布修订与镜像，构建参数传入 Git SHA。把原密钥环、六城和天气配置设为应用服务私有变量，`HIKARI_DATABASE_URL` 指向目标 PG 私网地址，单副本挂载 `/data`。同样先恢复数据库并迁移，再启用应用与域名；平台健康路径设为 `/api/health`。平台 HTTPS 替代隧道时监控公网健康和 worker 状态。[应用部署细节](JOURNAL_DEPLOYMENT.md)
