# 将 Public Demo 迁至腾讯云新加坡

`https://hikari.jay2312.top` 继续使用现有 Cloudflare 命名隧道。新主机运行一个应用容器（Web 和一个日刊 worker）、一个 PostgreSQL 18 容器，宿主机上的 cloudflared 由 systemd 管理。六城继续在北京时间 08:00、14:00 开始出刊，访客的浏览器本地计划本沿用原域名。

## 购买及主机准备

在腾讯云轻量应用服务器选择**新加坡、Linux 入门型、2 核 2 GB、40 GB SSD、20 Mbps、Ubuntu 24.04 LTS x86_64**。截至 2026-12-03，官方标准月租为 **30 元**，含每月 512 GB 流量。模型 API 仍使用现有账号，费用另算。[腾讯云套餐定价](https://cloud.tencent.com/document/product/1207/73452/)

使用 SSH 密钥登录，将入站 TCP 22 的来源收紧为管理员公网 IP，并验证新 SSH 会话可用。删除默认对公网开放的 HTTP 和其他用不到的规则。HTTPS 由原 Cloudflare 入口提供，源站 3310 只绑定回环，PG 5432 只通容器内网。出站需允许 DNS、天气和模型 API 的 HTTPS，以及到 Cloudflare 隧道端点的 UDP/TCP 7844。[腾讯云防火墙](https://cloud.tencent.com/document/product/1207/136745) · [Cloudflare 出站规则](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/)

按官方步骤安装 Docker Engine、Compose 插件（v2.24.4 或更高）、稳定版 cloudflared 和 curl。用 `systemctl enable --now docker` 设置开机启动，确认 `/usr/bin/cloudflared --version` 成功。**此时保持 Mac 上的 Web、worker 和隧道运行**。接下来的 Linux 命令在 root shell 中执行。[Docker 安装](https://docs.docker.com/engine/install/ubuntu/) · [cloudflared 软件源](https://pkg.cloudflare.com/)

## 发布包与私有配置

通过 SSH 将发布包传到新机，把 `BUNDLE_PATH` 设为服务器上的归档绝对路径，`BUNDLE_SHA256` 设为可信交付值。下列命令用于首次安装，目标目录须为空。数据库转储、原密钥环和隧道凭据使用私有通道分别传输。

```sh
set -e
printf '%s  %s\n' "${BUNDLE_SHA256:?请设置交付的 SHA-256}" "${BUNDLE_PATH:?请设置归档绝对路径}" | sha256sum -c -
install -d /opt/hikari-public-demo
test -z "$(ls -A /opt/hikari-public-demo)"
tar -xf "$BUNDLE_PATH" -C /opt/hikari-public-demo --strip-components=1
cd /opt/hikari-public-demo
sha256sum -c SHA256SUMS
docker load -i images-linux-amd64.tar.gz
docker image inspect --format '{{.Os}}/{{.Architecture}}' "hikari-public-demo:$(cat REVISION)" postgres:18.4-alpine
umask 077
install -d -m 700 /etc/hikari /etc/hikari/cloudflared /var/backups/hikari
install -m 600 .env.demo.example /etc/hikari/public-demo.env
install -m 600 tunnel.yml.example /etc/hikari/cloudflared/config.yml
install -m 644 hikari-cloudflared.service /etc/systemd/system/hikari-cloudflared.service
systemctl daemon-reload
```

两份镜像都应显示 `linux/amd64`。在 `/etc/hikari/public-demo.env` 填入 `REVISION` 中的值、新生成的高熵十六进制 PG 密码、Mac 上原样的完整 `HIKARI_CREDENTIAL_KEYS`（含旧 key ID 和密钥）、原 MET 联系标识。保留模板中的公网 origin、六城、live 模式及额度。DeepSeek 档案和加密凭证来自数据库。用受保护的编辑器设置密钥，校验 Compose 时使用 `config --quiet`。

将**现有命名隧道**的凭据 JSON 安装到 `/etc/hikari/cloudflared/credentials.json`，root 属主、0600。按原 UUID 填写 `config.yml`，核对 ingress 中域名、回环源站及最后的 404 规则，并保留同一隧道原有的必要路由。模板里的凭据路径指向 systemd 的运行时凭据目录。现有 DNS 已指向该 UUID。云端隧道只在切换步骤启动。

在同一个 Linux shell 中定义两套命令，分别使用独立的 Compose 项目、网络和卷。

```sh
dc() { docker compose -p hikari-public-demo --env-file /etc/hikari/public-demo.env -f docker-compose.yml "$@"; }
pf() { docker compose -p hikari-public-demo-preflight --env-file /etc/hikari/public-demo.env -f docker-compose.yml -f docker-compose.preflight.yml "$@"; }
dc config --quiet && pf config --quiet
```

## 隔离演练

1. 在 Mac 的受保护目录，用原 demo 数据库的连接（下文默认已设置相应的 PG 登录环境）执行以下命令。确认数据库名为 `hikari_public_demo`，源服务器和客户端均为 PG 18，再生成在线一致性快照。通过 SSH 经用户私有目录中转，在云主机将这两个文件以 0600 安装到 `/var/backups/hikari/`。每次使用新的空目录保留各次备份。

   ```sh
   umask 077
   PG_BIN=/opt/homebrew/opt/postgresql@18/bin
   "$PG_BIN/psql" -X -d hikari_public_demo -Atc 'SELECT current_database(), version()'
   "$PG_BIN/pg_dump" --version
   "$PG_BIN/pg_dump" -Fc --no-owner --no-acl -d hikari_public_demo -f rehearsal.dump
   shasum -a 256 rehearsal.dump > rehearsal.sha256
   ```

2. 在 Linux 导入此快照。函数先确认目标库为空，再以单个事务恢复。已有表或校验失败时停止，保留原卷，使用单独的全新项目重试。

   ```sh
   restore_empty() {
     local rows
     rows=$("$1" exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U hikari -d hikari_public_demo \
       -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'") || return 1
     [ "$rows" = 0 ] || { echo "目标库非空，停止恢复" >&2; return 1; }
     "$1" exec -T postgres pg_restore -U hikari -d hikari_public_demo \
       --exit-on-error --single-transaction --no-owner --no-acl < "$2"
   }
   migrate() {
     "$1" run --rm -T --no-deps -u node hikari-app node --conditions=react-server --import tsx scripts/workspace-migrate.ts
   }
   (cd /var/backups/hikari && sha256sum -c rehearsal.sha256) &&
     pf up -d --wait postgres &&
     restore_empty pf /var/backups/hikari/rehearsal.dump &&
     migrate pf &&
     pf up -d --wait hikari-app
   ```

3. 演练覆盖层启用 `HIKARI_DEMO_WEB_ONLY=1`，关闭 worker，使用无公网出口的内部网络，取消宿主机端口映射。用容器内回环健康检查核对 `ok: true`、`publicDemo: true`、`webOnly: true` 和与 `REVISION` 相同的 `buildRevision`。从同一网络命名空间验证首页返回 HTML 且账户 API 被关闭，再核对活动模型凭证能用原密钥解密。

   ```sh
   pf exec -T hikari-app node --input-type=module - "$(cat REVISION)" <<'JS'
   import assert from 'node:assert/strict';
   const origin = 'http://127.0.0.1:3000';
   const health = await (await fetch(origin + '/api/health')).json();
   assert.equal(health.ok, true);
   assert.equal(health.publicDemo, true);
   assert.equal(health.webOnly, true);
   assert.equal(health.buildRevision, process.argv[2]);
   const home = await fetch(origin + '/');
   assert.equal(home.status, 200);
   assert.match(home.headers.get('content-type') || '', /text\/html/i);
   assert.equal((await fetch(origin + '/api/workspace/auth/session')).status, 404);
   console.log('health, homepage and account route OK', health.buildRevision);
   JS
   pf exec -T -u node hikari-app node --conditions=react-server --import tsx -e '
     const {loadSiteConfig,decryptSiteCredential}=require("./src/server/journal/model/config.ts");
     const {closeDatabase}=require("./src/server/workspace/db.ts");
     loadSiteConfig().then(c=>{
       if(c.provider!=="openai-compatible" || !decryptSiteCredential(c)) throw Error();
       console.log("active credential OK");
     }).catch(()=>{console.error("active credential check failed");process.exitCode=1}).finally(closeDatabase)'
   ```

4. 在同一隔离网络和演练数据库上，停掉仅运行 Web 的容器，再临时按正式模式启动完整 supervisor。检查 Web 与 worker 的私有唤醒套接字，确认进程可正常退出。本步会写入演练库，外部天气和付费模型均不可达。

   ```sh
   pf stop hikari-app
   (
     set -eu
     smoke_id=$(pf run -d --no-deps -e HIKARI_DEMO_WEB_ONLY=0 hikari-app)
     trap 'docker rm -f "$smoke_id" >/dev/null' EXIT
     for attempt in $(seq 1 45); do
       state=$(docker inspect --format '{{.State.Running}}/{{.State.Health.Status}}' "$smoke_id")
       case "$state" in true/healthy) break ;; false/*) exit 1 ;; esac
       sleep 2
     done
     test "$state" = true/healthy
     docker exec -u node "$smoke_id" node -e '
       const net = require("node:net");
       const socket = net.connect(process.env.HIKARI_JOURNAL_SOCKET, () => socket.end());
       socket.on("error", () => { process.exitCode=1; });'
     docker stop -t 60 "$smoke_id" >/dev/null
     test "$(docker inspect --format '{{.State.ExitCode}}' "$smoke_id")" = 0
   )
   pf down
   ```

演练使用的是在线副本，离正式切换越久，源站新增的期刊、用量和任务越多。演练卷保留作排查，正式恢复使用另一套空卷。现在可以停在这里等候切换窗口，Mac 继续对外服务。

## 切换窗口

1. **仅在站主确认停机窗口后**，在 Mac 的日常项目目录（提供 `make public-stop` 的目录）停掉旧展示站，并禁止两个 LaunchAgent 下次登录自动恢复。仅操作这两个展示服务，保留源 PG 和原配置。

   ```sh
   domain="gui/$(id -u)"
   for agent in tunnel app; do launchctl disable "$domain/top.jay2312.hikari-public-demo.$agent"; done
   make public-stop
   ```

   确认这两个服务已从 `launchctl` 卸载，旧应用与 worker 进程均已退出，3310 不再监听。停止其他针对该 demo 库的写入。记下停写时间，在 Mac 的新私有备份目录用 PG 18 **重新导出**最终快照。

   ```sh
   umask 077
   PG_BIN=/opt/homebrew/opt/postgresql@18/bin
   "$PG_BIN/pg_dump" -Fc --no-owner --no-acl -d hikari_public_demo -f final.dump
   shasum -a 256 final.dump > final.sha256
   ```

   将最终两份文件复制到云机的 `/var/backups/hikari/`。保留 Mac 冻结库，用 `"$PG_BIN/psql" -X -d hikari_public_demo` 记录以下查询结果。

   ```sql
   SELECT (SELECT count(*) FROM workspace_migrations) AS migrations,
          (SELECT count(*) FROM journal_editions) AS editions,
          (SELECT count(*) FROM journal_evidence) AS evidence,
          (SELECT count(*) FROM journal_checks) AS checks,
          (SELECT count(*) FROM journal_artifact_objects) AS artifacts,
          (SELECT count(*) FROM knowledge_sources) AS sources,
          (SELECT count(*) FROM knowledge_versions) AS versions,
          (SELECT count(*) FROM knowledge_chunks) AS chunks;
   SELECT s.enabled,s.version,p.name,p.provider,p.model,p.revision
   FROM site_inference_configs s JOIN site_inference_profiles p
     ON (p.id,p.revision)=(s.active_profile_id,s.active_profile_revision) WHERE s.id='site';
   ```

2. 在 Linux 用正式项目启动 PG、校验并恢复最终备份。在 `dc exec -T postgres psql -X -U hikari -d hikari_public_demo` 中运行上面的 SQL，与刚才冻结的源库逐项比对。若恢复和比对均成功，再执行迁移。

   ```sh
   (cd /var/backups/hikari && sha256sum -c final.sha256) &&
     dc up -d --wait postgres &&
     restore_empty dc /var/backups/hikari/final.dump
   ```

3. 启动正式应用。此时云端成为唯一业务写入端。查看源站健康响应，确认修订号正确、`publicDemo: true`、`webOnly: false`，再接通原域名。

   ```sh
   migrate dc && dc up -d --wait hikari-app
   curl -fsS http://127.0.0.1:3310/api/health
   ```

   ```sh
   systemctl enable --now hikari-cloudflared.service
   curl -fsS http://127.0.0.1:3311/ready
   curl -fsS https://hikari.jay2312.top/api/health
   ```

## 验收与回退

- 核对公网与回环响应中的 `buildRevision`、`startedAt` 均相同。确认 `dc ps` 两个容器健康、systemd 隧道 active、Cloudflare 该隧道的在线 connector 来自云主机。旧 Mac 可保持关盖。
- 打开原域名验证上海日刊和任一非六城地点的数据版，原浏览器计划本仍可读取。访问 `/api/workspace/auth/session` 应得 404。在 `dc logs --tail=60 hikari-app` 核对 worker 启动，用 `dc exec -T -u node hikari-app node --conditions=react-server --import tsx scripts/journal-worker-status.ts` 查看队列。下一次 08:00 或 14:00 档后检查北京、上海、广州、深圳、南京、南昌均已完成对应档期出刊；留意源站所在地区对天气、地理搜索和 DeepSeek API 的实际可达性。
- 云机接手写入前如中止，先停云端隧道、应用和 worker。Mac 逐个执行 `launchctl enable "$domain/top.jay2312.hikari-public-demo.$agent"`（`agent` 依次为 app、tunnel），然后 `make public-start`。验证旧站健康，恢复旧机为唯一写入端。
- 云机接手写入后，先运行 `systemctl disable --now hikari-cloudflared.service` 和 `dc stop hikari-app`。从仍运行的云 PG 对当前库进行新的完整转储、校验和备份。将最新数据恢复到 Mac 的另一个全新 PG 18 数据库，比对以上计数、模型档案和迁移版本，确认旧程序兼容并更新旧展示服务的数据库连接后，再按上一步恢复旧机。保留切换前和切换后的快照，避免丢失迁移窗口内新增的日刊或任务。
