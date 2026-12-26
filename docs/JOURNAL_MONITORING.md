# 六城日刊巡检与故障处置

展示站由宿主定时调用只读探针。运行报表保存在宿主，数据库或应用失联时仍能记录故障。程序不自动重启、补刊或修改站点配置。

## 采集与查询

在含下列脚本的检出目录使用 Python 3.10+、curl 与 Docker Compose。镜像需包含同版本的 `scripts/journal-worker-status.ts`。以下示例沿用[常驻展示站部署](PUBLIC_DEMO_HOSTING.md)的配置位置。公开地址须指向自身健康接口。

```sh
export HIKARI_HEALTH_PUBLIC_URL=https://hikari.jay2312.top/api/health
export HIKARI_DEMO_COMPOSE_FILE=/opt/hikari-public-demo/docker-compose.yml
export HIKARI_MONITOR_DB=/var/lib/hikari-monitor/monitor.sqlite3
scripts/public-demo-healthcheck.sh --compose
scripts/public-demo-healthcheck.sh --compose --record
scripts/public-demo-healthcheck.sh --latest
scripts/public-demo-healthcheck.sh --report YYYY-MM-DD
```

- 单次检查返回 JSON，`ok` 为真时退出码为 0。无参数只检查源站、隧道、宿主磁盘及已配置的公网地址。HTTP 0 表示请求失败。`checks` 中 true 表示异常。用 `--worker` 代替 `--compose` 可在宿主直接运行 Node。原生模式读取所在项目的环境文件，只用于对应展示实例。
- `--record` 要求公网地址和一种 Worker 模式。宿主 SQLite 只保留最近 30 天的样本与事件，使用独立运维账户的私有目录，不放在站点、仓库或容器内。默认路径为 `~/.local/state/hikari/monitor.sqlite3`。每次写入清理旧记录，持续中的告警单独保留。
- `--latest` 查看最近检查、当前告警、宿主一分钟负载、CPU 核数、可用内存、磁盘、数据库锁等待、配额与本档最近 100 条六城任务记录。按 `placeId`、`jobId` 追溯检查、排队、尝试起止、失败代码、V3 步骤状态及用量。用量缺失为 null，`unknownUsageCalls` 单列。更详细的任务回执在应用容器内用 `node --conditions=react-server --import tsx scripts/journal-worker-status.ts --job <uuid>` 查询。
- `--report` 按北京时间查询当日 12 期、两次观察点、首次发布时间、首次观测到可读的时间和告警变化。任务列表按 jobId 保留最后一次采样，避免重复计算累计用量。日报始终以 12 为分母，尚未到达的观察点和漏采均为未知。使用完整产品日评估服务目标。
- 底层 `--probe` 通过 Unix 套接字发送 `ping`，另做数据库连通检查。它从共享读取器检查实际可用正文和天气，不请求上游、续期、唤醒、登记刷新或写复用审计。HTTP 健康与刊文可读分开记录。天气年龄取未结束且有值的观察点样本中最早的实际下载时钟，忽略重新验证时间。
- 晨刊、午刊分别在 08:00、14:00 调度。09:30 和 15:30 起各取五分钟内的首次观察，状态分整刊、缺章、数据版、不可用、未知。前两者计入头版可读率。稍后补印或恢复不会追改观察结果。凌晨与六城外不判缺刊。

## 通知与处置

按[部署示例](PUBLIC_DEMO_HOSTING.md#源码部署模板的告警与切换验收)每五分钟执行一次。记录模式只在异常首次成立和恢复时输出 `firing` / `resolved` JSON，供 cron 邮件或现有通知程序接收。新告警退出 1，重复故障静默，恢复输出后退出 0。不要只转发非零退出。采集失败时，无法判断的已有告警保留。检查宿主最近采集时间可发现 cron 中断。以下为初始运维阈值，可按实际运行记录调整。

| 告警 | 触发与处置 |
| --- | --- |
| origin / public / tunnel | 源站失败立即告警，公网或隧道连续两次失败才告警。核对回环、隧道注册与公网响应，源站正常时先恢复隧道连接或路由 |
| probe / read-probe | 命令超时、报告无效或单城未知。核对镜像版本、Compose 路径、探针权限与服务日志，恢复后重跑只读检查 |
| database / worker | 分别检查 PostgreSQL 连接与 Worker 消息响应。核对数据库健康、锁等待、进程状态与套接字路径，恢复服务后先观察租约回收 |
| queue / stale-run | 可执行工作已等待 900 秒，或 V3 运行逾期未关闭。查最近尝试、配额与有效租约，恢复阻塞依赖后观察积压消退。禁止手动重复派发 |
| check / generate | 同类任务连续两次观察仍有城市最新任务失败或等待重试。检查气象失败原因、模型步骤与重试预算。解决上游或配置问题后按既有策略恢复 |
| memory | Linux 宿主可用内存连续两次低于 5%。检查容器内存、交换活动与同档任务积压，优先释放非关键负载。无 Linux 指标时为 null |
| quota / disk | Open-Meteo 当前任一加权窗口达到额度，或宿主磁盘可用比例低于 10%。检查配额重置时间、异常重试和存储增长，核实已备份再处理过期文件。数据卷独立挂载时指定 `HIKARI_HEALTH_DISK_PATH` |
| edition/地点 | 观察点起六城某地只剩数据版或不可用。按地点查看天气年龄、正文失效原因、站点配置与任务轨迹。恢复可读后解除。未知状态不确认恢复 |

## 请求与模型指标

展示站默认写入脱敏 JSON。其他环境可用 `HIKARI_JOURNAL_METRICS=1` 显式开启。用[托管指南](PUBLIC_DEMO_HOSTING.md)定义的 `dc` 读取限定时段的日志，管道末端在检出目录运行。

```sh
dc logs --no-log-prefix --no-color --since 1h hikari-app | python3 scripts/operations/metrics.py
```

按 SSR 简报、API 与模型步骤统计次数、错误、耗时分位数和进程内日刊 LRU 命中率。SSR 只计服务端简报调用，未包含页面传输。API 含序列化。`lookupMs` 为地点解析，`readMs` 为共享读取。模型步骤成功指调用返回，整期可读以巡检为准。只记录六城 ID，其他地点统一为空。不打印原始 URL、正文、模型输入、密钥或计划内容。Compose 日志按每份 10 MB、最多三份滚动，报表覆盖范围取决于剩余日志。
