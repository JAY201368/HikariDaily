# 本地开发

环境和脚本以 [package.json](../package.json)、[.nvmrc](../.nvmrc)、锁文件与配置文件为准。本页记录操作方式，不保存历次测试计数；未完成事项见 [CURRENT](CURRENT.md)。

## 环境与命令

Node.js `>=24.22.3 <25`，`.nvmrc` 为 `24.22.3`。pnpm 使用 `11.26.0`。依赖精确版本由 package 与 lockfile 固定，不以整理文档为由升级。基础环境无需 `.env`。可选服务端设置见 [.env.example](../.env.example)。

| 命令 | 用途 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 按锁文件安装，不升级依赖 |
| `make start` / `make stop` | 后台启动或停止本地应用与日刊 worker，默认 `http://localhost:3000`；`start` 使用 `HIKARI_LOCAL_MODEL_PROFILE` 或默认 `default` |
| `make codex-start` | 使用 `default` Codex 档案启动；档案名可用 `CODEX_PROFILE` 覆盖 |
| `make ds-start` | 使用 `local-deepseek` DeepSeek 档案启动；档案名可用 `DEEPSEEK_PROFILE` 覆盖 |
| `pnpm dev` | 开发服务，默认 `http://localhost:3000`，Ctrl-C 停止 |
| `pnpm typecheck` | 生成 Next 路由类型后执行 strict TypeScript |
| `pnpm lint` | ESLint；警告也视为失败 |
| `pnpm test` | Vitest：`tests/unit/` 与 `tests/contracts/` |
| `pnpm test:workspace` | 必须显式指定独立测试库，串行运行指定单元和契约测试，包含真实 PostgreSQL 验证。完整 CI 使用下方脚本分组运行 |
| `pnpm exec vitest run <test-file>` | 只运行相关单元或契约测试 |
| `pnpm exec playwright install chromium` | 首次需要浏览器检查时安装 Chromium |
| `pnpm test:e2e` | Playwright，自管 `127.0.0.1:3100` 开发服务；须端口空闲 |
| `pnpm build` | 生产构建，不依赖外部天气或字体请求 |
| `pnpm start` | 运行已有生产构建，默认3000，Ctrl-C 停止 |

按 [AGENTS](../AGENTS.md) 的风险分级选择验证，不必逐条运行上表。文档、文案和纯样式小改动通常只需 diff 检查；视觉/交互任务才按实际风险使用浏览器。

界面定向检查按改动选择 `--project=wide`、`--project=narrow` 或 `--project=reduced-motion`，可用 `--grep` 缩小范围。浏览器验证通过 `HIKARI_E2E_DIST=1` 与 [独立 tsconfig](../tsconfig.e2e.json) 使用 `.next-e2e/`，不占用普通 `.next/` 服务；不能停止其他会话的进程来释放目录锁。类型生成和构建共享生成文件，避免同时运行。

本地启动命令需要 Python 3.10+、已迁移的本机 PostgreSQL 和已保存的站点模型档案。`make start` 默认启用 `default`，也可用 `HIKARI_LOCAL_MODEL_PROFILE` 指定档案；`make codex-start` 和 `make ds-start` 分别默认选择 `default` 与 `local-deepseek`，可用 `CODEX_PROFILE` 和 `DEEPSEEK_PROFILE` 覆盖档案名，例如 `make ds-start DEEPSEEK_PROFILE=deepseek`。Codex 档案使用 Codex `gpt-6-luna` / `max`。按[站点模型说明](../src/server/journal/model/README.md#trusted-codex-runner)配置原生 CLI 和独立登录目录。每次执行启动目标都会应用该目标选择的日刊档案；服务已运行时会保留应用与 worker 进程并切换活动档案。

启动时打印日志目录。此模式只处理本次启动后从网页访问的地点，同一地点重新访问后可沿用已保存的天气、任务和日刊。命令重复执行时复用现有服务。`make stop` 关闭由本工作目录启动的应用及 worker。

## 持续集成与展示候选

[基础 CI](../.github/workflows/ci.yml)在 push 与 pull request 上运行两项独立作业。应用作业按锁文件安装、验证门禁、检查 lint 和类型，在新建 PostgreSQL 18.4 上从空库迁移并跑离线测试，最后执行生产构建。浏览器作业只使用显式人工样例，覆盖桌面读报、换地点、迟到响应与手机计划本本地恢复。

本地复跑使用干净检出和一次性空库，将 `HIKARI_TEST_DATABASE_URL` 指向本机的专用测试库，库名须含 test。脚本拒绝非本机、非空库或带参数的地址。不使用开发库或线上配置。

```sh
pnpm install --frozen-lockfile
node --test tests/ci/*.test.mjs tests/release/*.test.mjs
python3 -B -m unittest discover -s tests/operations -p 'test_*.py'
pnpm lint && pnpm typecheck
bash scripts/ci/workspace.sh
pnpm build
HIKARI_SOURCE_MODE=fixture NODE_OPTIONS='--import=./tests/fixtures/briefing-browser-preload.mjs' pnpm test:e2e --test-list=tests/ci/browser.txt --workers=1
```

天气运行库用例要求没有同库的应用连接地址，其他数据库契约要求应用连接指向测试库。[数据库脚本](../scripts/ci/workspace.sh)分两次执行，最后合并核对测试报告。仅显式联网天气探针和独立研究测量可跳过。缺库、空套件、漏跑必需用例、用例失败都会阻断后续作业。

[展示站候选](../.github/workflows/public-demo-candidate.yml)只在 `codex/public-demo-singapore` 手动触发。输入已验收源提交的完整 `source_sha`，流水线确认目标提交包含它，随后复用 CI，额外要求展示站地点限制与访问来源契约，并在展示模式跑浏览器测试。镜像只构建一次，禁网启动 Web 核对修订号、账户入口和接口。产物 `image.tar.gz`、`revision.json` 和 `SHA256SUMS` 保留 7 天，不自动推送镜像或部署。后续预演先用 `sha256sum -c SHA256SUMS` 验证归档，使用同一镜像和候选完整 SHA。Web-only 不验证 Worker，运行状态另见[日刊巡检](JOURNAL_MONITORING.md)。

## 公网演示站与本地开发

公网展示站运行在腾讯云新加坡轻量服务器，Cloudflare 命名隧道将原域名转发到该主机。云端 Compose 服务、日志、健康检查和回退操作见[常驻托管指南](PUBLIC_DEMO_HOSTING.md)。[在线体验](https://hikari.jay2312.top/)

`make public-start`、`make public-stop` 和 `make public-restart` 只控制旧 Mac 上的展示站 LaunchAgent。原站应用与隧道已停止并禁用登录自启，原数据库作为切换时的冻结副本保留。本地开发继续使用 `make start` 和 `make stop`，端口为 `3000`。

## 后端接入与能力扩展

SSR、各 API 和复用控制器见[后端能力规格](BACKEND_API_AND_CAPABILITIES.md)。正式日刊通过共享 reader 读取，后台 worker 处理天气和 V3 出刊。新增天气或摄影分析能力使用[统一能力服务](../src/server/capabilities/README.md)。

`/api/locations` 由[地点搜索服务](../src/server/location-service/service.ts)处理。定向检查见[搜索服务契约](../tests/contracts/location-service.test.ts)和[地名提供方与 HTTP 契约](../tests/contracts/geocoding.test.ts)。

## 显式人工数据检查

共享日刊的桌面视觉用例载入固定期刊样例，地点搜索与天气读取使用测试响应。单独核对报纸与手册交互时可运行：

```sh
pnpm exec playwright test tests/e2e/interpretation-v10.spec.ts tests/e2e/handbook-overlay.spec.ts --project=wide
```

普通命令不会自动启用人工天气。需要确定性浏览器样例时：

```sh
HIKARI_SOURCE_MODE=fixture NODE_OPTIONS='--import=./tests/fixtures/briefing-browser-preload.mjs' pnpm test:e2e
```

preload 提供测试地名，仅用于非生产检查。fixture 明确标记人工数据；生产拒绝此模式，live 失败不回退。可在命令末尾加测试文件、`--project` 和 `--grep` 缩小范围。样例测试不能证明真实源覆盖、准确率、许可或部署可用。

## 服务端来源配置

开关只接受字面 `true` / `false`，不使用 `NEXT_PUBLIC_*`，不提交真实联系方式或密钥。

| 变量 | 默认与作用 |
| --- | --- |
| `HIKARI_SOURCE_MODE` | `live`；`fixture` 仅非 production 可用 |
| `HIKARI_GFS_ENABLED` / `HIKARI_MET_ENABLED` / `HIKARI_CAMS_ENABLED` | `true`；源级启用，MET 还有下方前提 |
| `HIKARI_SUNSET_ENABLED` | `true`；控制 IFS 观测点对照分区 |
| `MET_NO_USER_AGENT` | 空；须真实项目及可联系入口，缺少或占位值时 MET 禁用 |
| `HIKARI_SOURCE_CACHE` | `disabled`；`postgres` 使用 `HIKARI_DATABASE_URL` 中已迁移的 PostgreSQL；`vercel` 使用平台缓存 |
| `HIKARI_SHARED_CACHE_VERIFIED` | `false`；仅 Vercel 模式需要部署者完成真实跨实例、SDK 回退与日志/额度验证后设为 true |
| Vercel 平台环境 | 还需平台提供 `VERCEL=1`、合法 `VERCEL_PROJECT_ID` 和 `VERCEL_ENV=preview\|production`，不在本地伪造 |

正式取数的运行时缓存、配额与失败处理见[增强天气运行合同](../src/server/providers/weather-evidence/README.md)。地点搜索通过 Next Data Cache 复用结果。

免费档无需密钥。用途与额度依据服务条款，数据署名与使用许可单独核对。计量按实际采样点和字段计算。见[服务条款](https://open-meteo.com/en/terms)。

增强日刊天气入口使用 `loadPlaceWeatherEvidence`，需要 `HIKARI_SOURCE_CACHE=postgres`、数据库及迁移023。它按来源更新复用空间场，用持久租约合并请求，并在实际派发时核对分钟、小时、日、月额度。`HIKARI_OPEN_METEO_TIER` 默认 `free`，`customer` 选择固定付费主机并要求服务端 `HIKARI_OPEN_METEO_API_KEY`。四项 `HIKARI_OPEN_METEO_LIMIT_{MINUTE,HOUR,DAY,MONTH}` 默认600、5000、10000、300000，必须为有限正数。空密钥适用于free配置。开通及启用付费服务仍需具体授权。

以 61 点／12 层、23 省会按全天各来源更新频次完整刷新估算，历史高频方案约需 16,569.2 加权单位／日。每日两刊下的实际用量仍待测量。取数失败、修订、首次填充及其他活跃地点另计，生产额度须按实际配置和用量确定。元数据日/月免计量，分钟/小时各保守计1单位。逐源与元数据验证回执保留实际时间、缺口、失败及计量，详见[增强天气运行合同](../src/server/providers/weather-evidence/README.md)。

早期首页离线原型已退役，旧版查看方式见[视觉原型档案](archive/visual-prototype/README.md)。微信订阅与发送仍未接通；账户模型用于显式私人建议。首页出刊使用站点模型档案。

## 公开演示与 README 素材

在线体验使用 [Public Demo](https://hikari.jay2312.top/) 的正式首页。旧 `/showcase` 路径永久跳转到首页。README 实机素材位于 `docs/images/readme/`，人工样例与本机计划种子位于 `tests/fixtures/`。

## 账户、模型与公共摄影知识

账户及 AI 建议使用 PostgreSQL15+。在本机私有环境中配置 `HIKARI_DATABASE_URL`、`HIKARI_CREDENTIAL_KEYS` 和 `HIKARI_APP_ORIGIN`。密钥环为 key-id 到 base64 编码32字节密钥的 JSON 对象，首项用于新加密，旧项用于解密历史凭证。

```sh
pnpm workspace:migrate
pnpm dev
```

公共知识检索默认为 `empty`。若要在本机使用 SQL 语料，运行 `pnpm workspace:knowledge import src/content/knowledge/original-fieldcraft.v1.json`，在 `.env.local` 设置 `HIKARI_KNOWLEDGE_RETRIEVER=sql` 后重启应用和日刊工作进程。

通过主页顶栏登录／注册并设置模型地址、模型名与 API Key。保存配置时先调用用户模型验证文本对话，成功后才写入配置；独立的 `/api/workspace/model/probe` 接口仍可分别检测文本、图像和工具能力。迁移005、013、015分别建立公共知识、来源缓存与账户基础表，运行时不自动迁移或植入样例。旧库已执行的迁移记录与资料继续保留。

模型凭证与私人生成内容按账户隔离。删除 Key 使旧配置调用与迟到结果失效。检索成功但没有适用条目时，建议基于事实生成。检索或生成失败时显示具体状态并保留规则建议。

## 持久数据与备份

账户、会话、加密模型配置、公共知识和可选来源缓存保存在 PostgreSQL。数据库与备份使用访问受限的账户及目录，密钥环与数据库备份分开保管。项目尚无自动备份服务，启用前应明确保留期限、删除重放和恢复隔离。

恢复先进入隔离数据库，核对迁移、账户与会话撤销记录，验证后再用于目标环境。

## 隔离数据库验证

```sh
HIKARI_TEST_DATABASE_URL=postgresql://user@127.0.0.1:port/hikari_test pnpm test:workspace
```

命令要求显式独立测试库，拒绝名称不含 test 的数据库，不加载用户环境文件。知识修订与撤回检查串行运行，具体文件按变更选择。模型和天气注入样例只证明本地服务行为，真实模型质量与目标环境另验。

## 拍摄计划本的本机与账户保存

未登录即可在浏览器使用计划本。文字、图片、批注草稿和阅读位置保存在 IndexedDB，数据库名为 `hikari-shooting-planner`。登录后在账户管理的“拍摄计划”区域选择导入与同步操作。开启同步后，导入与保存写入当前账户。

运行 `pnpm workspace:migrate` 应用迁移016。当前私有图片与计划文档共用 `HIKARI_DATABASE_URL` 指定的 PostgreSQL。部署时可替换 `src/server/workspace/planner/images.ts` 的图片存储适配器，保持账户校验、内容摘要与私有读取约定。

针对计划本的本机存储和分页检查可运行 `pnpm exec vitest run tests/unit/shooting-planner-storage.test.ts tests/unit/shooting-planner-pagination.test.ts tests/unit/peer-objects.test.ts`。账户、版本和图片隔离检查使用显式隔离数据库运行 `pnpm test:workspace tests/contracts/shooting-planner.test.ts`。
