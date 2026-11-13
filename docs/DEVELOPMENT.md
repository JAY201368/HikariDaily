# 本地开发

环境和脚本以 [package.json](../package.json)、[.nvmrc](../.nvmrc)、锁文件与配置文件为准。本页记录操作方式，不保存历次测试计数；未完成事项见 [CURRENT](CURRENT.md)。

## 环境与命令

Node.js `>=24.3.0 <25`，`.nvmrc` 为 `24.3.0`；pnpm `11.26.0`。依赖精确版本由 package 与 lockfile 固定，不以整理文档为由升级。基础环境无需 `.env`；可选服务端设置见 [.env.example](../.env.example)。

| 命令 | 用途 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 按锁文件安装，不升级依赖 |
| `pnpm dev` | 开发服务，默认 `http://localhost:3000`，Ctrl-C 停止 |
| `pnpm typecheck` | 生成 Next 路由类型后执行 strict TypeScript |
| `pnpm lint` | ESLint；警告也视为失败 |
| `pnpm test` | Vitest：`tests/unit/` 与 `tests/contracts/` |
| `pnpm test:workspace` | 必须显式指定独立测试库，串行运行完整单元／契约套件，包含真实PostgreSQL验证；不读取.env |
| `pnpm exec vitest run <test-file>` | 只运行相关单元或契约测试 |
| `pnpm exec playwright install chromium` | 首次需要浏览器检查时安装 Chromium |
| `pnpm test:e2e` | Playwright，自管 `127.0.0.1:3100` 开发服务；须端口空闲 |
| `pnpm build` | 生产构建，不依赖外部天气或字体请求 |
| `pnpm start` | 运行已有生产构建，默认3000，Ctrl-C 停止 |

按 [AGENTS](../AGENTS.md) 的风险分级选择验证，不必逐条运行上表。文档、文案和纯样式小改动通常只需 diff 检查；视觉/交互任务才按实际风险使用浏览器。

当前仅核对桌面布局；界面定向检查使用 `--project=wide` / `--grep`。现有其他 project 配置保留，不作为当前验收要求，不执行窄屏检查。它通过 `HIKARI_E2E_DIST=1` 与 [独立 tsconfig](../tsconfig.e2e.json) 使用 `.next-e2e/`，不占用普通 `.next/` 服务；不能停止其他会话的进程来释放目录锁。类型生成和构建共享生成文件，避免同时运行。

## 后端图与能力扩展

后端使用精确依赖 `@langchain/langgraph@1.5.3`、`@langchain/core@1.3.0`。现有 SSR/API 经 `createBriefingService` 调用真实主图，`loadSources` 经 `createSourceLoader` 调用真实取数图，`/api/locations` 经 `createLocationSearchService` 调用地点搜索图；无需额外启动图服务、配置模型密钥或启用 LangSmith。

[后端节点图](backend-graph.md)列出全部职责、输入输出、并行汇合、`invoke` / `stream` 示例及异步 `capabilities` 注入方式。新增模型或 agent 能力时优先使用现有题材建议、解释或摘要接口；需要改变拓扑时使用 `createBriefingGraphBuilder`，保持状态通道所有权、公开 schema 和数据来源语义。

改动主图与来源编排时，可定向运行：

```sh
pnpm exec vitest run tests/contracts/briefing-graph.test.ts tests/contracts/briefing-service.test.ts tests/contracts/briefing-entrypoints.test.ts tests/contracts/source-graph.test.ts tests/contracts/source-loader.test.ts tests/contracts/sunset-source.test.ts tests/contracts/location-graph.test.ts tests/contracts/geocoding.test.ts tests/unit/photography-modules.test.ts
```

上述测试使用注入依赖及人工样例，不会自行启用共享缓存或大模型服务。按照实际改动再选择类型检查或构建，避免把整套检查作为局部修改的固定前置。

## 显式人工数据检查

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
| `HIKARI_SUNSET_ENABLED` | `true`；正式ECMWF IFS 9km晚霞空间源，无需密钥；关闭或缺数据时晚霞未知 |
| `MET_NO_USER_AGENT` | 空；须真实项目及可联系入口，缺少或占位值时 MET 禁用 |
| `HIKARI_SOURCE_CACHE` | `disabled`；`postgres` 使用 `HIKARI_DATABASE_URL` 中已迁移的 PostgreSQL；`vercel` 使用平台缓存 |
| `HIKARI_SHARED_CACHE_VERIFIED` | `false`；仅 Vercel 模式需要部署者完成真实跨实例、SDK 回退与日志/额度验证后设为 true |
| Vercel 平台环境 | 还需平台提供 `VERCEL=1`、合法 `VERCEL_PROJECT_ID` 和 `VERCEL_ENV=preview\|production`，不在本地伪造 |

本地已有 PostgreSQL 时，可设置 `HIKARI_SOURCE_CACHE=postgres` 并先运行 `pnpm workspace:migrate`；迁移013建立来源缓存表，使用同一数据库的本机进程会复用记录。没有数据库、迁移缺失或缓存读不可用时明确降级：GFS/CAMS/ECMWF晚霞空间源可直接获取，MET 禁用。晚霞使用独立缓存记录，正常1小时重验证、失败冷却15分钟，旧数据年龄最多3小时，遵守更长的Retry-After。Vercel模式仍需实际平台与跨实例验证；`shared-configured` 只表示适配器已配置，不能写成已证实共享。Vercel平台缓存可能涉及费用，启用前核实用途、套餐与预算。精确时效、条件请求和失败处理见 [来源说明](data-sources.md)；真实平台待验事项见 [CURRENT](CURRENT.md)。

Open-Meteo免费托管API无需密钥，但仅限非商业用途，当前条款要求每日少于10,000次、每小时5,000次、每分钟600次；16点晚霞请求按16个地点计量，不能按一条HTTP请求估算额度。数据的CC BY 4.0许可不替代免费服务的用途与配额限制，见[官方条款](https://open-meteo.com/en/terms)。

原型单独离线运行的方法见 [prototype/README](../prototype/README.md)。微信订阅与发送仍未接通；下方持久调度只负责已授权的私人策划自动评估。

## 私人工作区：准备、迁移与知识导入

普通天气直接请求不需要数据库；配置 PostgreSQL 来源缓存时会把来源记录保存到该库。使用策划簿需自行准备PostgreSQL15+，在本机私有`.env`配置`HIKARI_DATABASE_URL`、`HIKARI_CREDENTIAL_KEYS`和`HIKARI_APP_ORIGIN`。数据库及备份应使用访问受限账户和目录；实际值不进入Git。密钥环是key-id到base64编码32字节密钥的JSON对象，首项用于新加密，旧项用于解密旧记录。模型地址、模型名、API Key在`/planner`账户设置中填写，不能放在`NEXT_PUBLIC_*`或页面代码。

```sh
pnpm workspace:migrate
pnpm workspace:knowledge import src/content/knowledge/original-fieldcraft.v1.json
pnpm dev
```

迁移001–014在显式数据库上以事务锁运行，运行时不建表、不自动导入知识。013建立可选气象来源缓存表；014增加持久草稿／不可变快照及图片引用，保留旧历史，并从真实历史回填已有待采纳Agent提案。新计划先是未保存草稿，主动保存才生成v1；编辑、采纳、复用及恢复不自行增加历史版本。评估只读取已保存版。数据库为空或知识缺失会明确返回状态；不自动植入fixture。登录后分别验证文本、图像与工具能力，单项成功不代替其他两项，探测会调用用户配置的模型。知识更新使用连续下一版本；撤回命令和精确API见[服务README](../src/server/workspace/README.md)。

## 网页关闭后的自动评估

网页和独立worker使用同一数据库、密钥环。用户填写必要地点／时间、提前间隔并启用后，启动受进程管理器监督的worker：

```sh
pnpm workspace:worker
# 单次有界批次，可供已经授权的宿主调度调用
pnpm workspace:worker --once
```

worker每30秒检查，无需浏览器，也不依赖微信。也可由已选宿主每30秒向`POST /api/internal/jobs`发送`Authorization: Bearer <HIKARI_JOB_SECRET>`，使用独立高熵随机secret；不把secret写进URL。HTTP入口上限3项／90秒，宿主须支持120秒请求；直接worker不需要这个HTTPsecret。持久租约、取消、重试、错过和迟到结果均保存。这里说明运行方式，不会创建或启用外部Cron、服务或部署。

三个workspace CLI依次加载可选`.env`、`.env.local`，既有shell环境优先。普通网页只读取环境；修改后按宿主方式重启。关闭或删除模型配置会阻止旧代次调用与结果写入，保留手动计划、原图和历史。

## 持久数据、备份与删除

计划、原始图片`assets.bytes`、批注、版本、对话、反馈、私人资料及结果均在PostgreSQL中，无浏览器缓存作为唯一业务存储。业务没有自动过期策略，保留至用户删除；模型调用上下文只发送必要材料。删除计划／账户级联删除相关记录、任务、提醒和不再引用的附件，并撤回相关操作回执；删除／纠正反馈会撤回派生私人资料。Key删除保留历史。

本项目不自动创建或轮换备份。运维启用前必须记录实际保留期限、访问权限、到期销毁和删除重放方式；当前没有已配置或已验收的备份服务。备份包含私人数据和加密后的模型凭证，数据库备份与解密密钥环分别保管，密钥丢失无法恢复模型调用。可用受保护的PostgreSQLservice/passfile配置执行`pg_dump --format=custom`，避免在命令或日志中展开带密码的连接串。大图与历史同样占备份体积。

恢复先进入隔离数据库，关闭模型网络和worker，核对迁移、原图与引用，并根据备份后删除／撤回记录重放清理；在完成账户／会话／Key撤销与调度代次核对前，不能把历史备份直接作为生产库运行。删除活跃数据库不等于历史备份立即销毁，实际备份清理与恢复流程需目标环境另行验收。

## 串行数据库验证

```sh
HIKARI_TEST_DATABASE_URL=postgresql://user@127.0.0.1:port/hikari_test pnpm test:workspace
```

命令拒绝缺失或名称不含test的数据库，不读取私有.env，绝不回退到应用数据库；测试会运行迁移并写入／删除测试记录。串行文件避免公共知识修订／撤回和临时评估锁互相影响，保留生产`KNOWLEDGE_CHANGED`与租约检查。可在命令后附测试文件缩小范围。完整脚本使用真实PostgreSQL与独立进程，但模型／天气由显式样例注入，不能证明实际用户模型、宿主Cron或大陆直连。

相关交互任务可显式运行`playwright.planner.config.ts`，保持`http://localhost:3100`为浏览器与服务同源，测试数据库与32字节临时密钥环必须独立提供；勿复用用户数据库。测试桥接只存在于`tests/fixtures/`，生产拒绝注入模式。
