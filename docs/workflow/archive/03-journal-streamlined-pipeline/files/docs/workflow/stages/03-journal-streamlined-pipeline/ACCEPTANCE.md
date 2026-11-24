# 阶段 03 验收账本

## INIT-03 · 流程初始化

2026-11-23 用户确认阶段 02 收尾及阶段 03 实施。代码基线为 `079ae4c`，归档提交 `8ebe031`。主代理核对移交范围、R01–R08 对应的七张任务卡、依赖、验收和外部调用授权边界。初始化验收覆盖流程文档。Maestro 结构检查通过（7 张卡），核对 57 条本地链接路径。

历史能力证据可按影响复用。[阶段 02 交接](<../../../../../../02-journal-block-pipeline/HANDOFF.md>) · [01/T15 交接](<../../../../../../01-interpretation-shared-journal/HANDOFF.md>)

## REV-03-01 · 返修与增量审查轮次

2026-11-23 用户确认组内和跨组各最多三轮审查，二修版本须通过适用语义终审。第二、第三轮仅按变动范围复核，硬校验与语义审查共用两次返修额度。确定性降级模板只作硬校验和降级计数。实施证据由 T03 A5、T04 A3 和 T05 A1 补齐。

## 任务验收

每卡记录实际命令、代码状态、运行环境与结果，关联对应验收点。记录跳过、失效条件和真实外部验证边界。当前 4/7。

### T01-E1 · SSE 传输与命名模型档案

- **A1。** 协议替身覆盖 SSE 分片 UTF-8、CRLF、`[DONE]`、结束原因和缓存用量，独立验证空闲与总超时、取消、断流、错帧及 256 KiB 上限。非 SSE 的 400、402、429、500 和 `Retry-After` 按原合同分类，未知用量保留空值。
- **A2。** 隔离库经管理员 CLI 保存、读取和切换含分阶段参数与同源升级模型的档案。新档案只需基础连接参数，默认并发 4，拒绝越界值。旧 028 并发 31 记录原样保留并以有效上限 8 读取。未授权模型覆盖在派发前被拒；获准覆写复用同一端点与凭证。
- **A3。** 三种模式发送同一显式 `system` 与 `user` 文本，Schema 仅在 `json_schema` 的 `response_format` 中配置。原整期调用保持既有信封。主代理核对固定 DNS/TLS、禁止重定向、活动版本撤权、Codex 隔离和响应有界的差异，复用相关契约回归。

```sh
HIKARI_TEST_DATABASE_URL="$ISOLATED_T01_DATABASE_URL" pnpm test:workspace tests/contracts/journal-model-profiles.test.ts tests/contracts/journal-model.test.ts tests/contracts/journal-codex-runtime.test.ts tests/contracts/workspace-transport.test.ts
pnpm typecheck
git diff --check
```

四个测试文件 141/141 通过，类型和空白检查通过。Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、macOS arm64、本机回环临时 PostgreSQL 18.4 与协议替身。基线 `76bb71d`，主代理核对九个受测文件的差异 SHA-256 为 `a0a45bfb6818cf44b995b77aa51ec0d564d44439aa81c5e187c04fea2bf1d72e`。配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，未提供实际运行模型与档位记录。供应商真实 SSE 和耗时由 T05 验证。证据适用于同版传输、档案、数据库权限和隔离运行依赖。

### T02-E1 · 精简简报与冻结融合

- **A1。** 普通、多窗口、缺测样本的简报分别为 3,308、6,068、2,443 UTF-8 字节，覆盖全天光线、天气及来源分歧、时段状态、风险、未知和晚霞。多窗口样本 33 个机会、33 个窗口中有 12 个可评价候选，保留 31 个编辑栏。
- **A2。** 验证全量事实、证据及适用知识绑定，空证据沿用真实空集，非法或重复目标、越权窗口、撤回后的知识键和未知晚霞升级均被拒绝。窗口偏好保留模型顺序供内部审计，公开选择沿用冻结融合的评分、风险、资格与平局处理。真实 `PublicJournalContentSchema` 和 `renderJournalCopy` 验证栏目的消费和分析理由展示范围。T03 可按 `authoredRationales` 将详情中的 AI 生成理由分配到对应组审。
- **A3。** 冻结领域目录与旧分块实现差异为零。用六种编辑、审查及返修后缀核对前缀一致，检查点 JSON 重建的字节相同。多窗口前缀 8,066 字节，摘要 SHA-256 为 `9b82fad9f2abd91a98139c248f228dced3ba881dfb3a0de98c1093557c9eb16c`。

```sh
pnpm exec vitest run tests/unit/journal-v2-analysis.test.ts
pnpm typecheck
pnpm exec eslint src/server/journal/generation/v2/{contracts,brief,analysis,checkpoint-port}.ts tests/unit/journal-v2-analysis.test.ts --max-warnings=0
git diff --exit-code HEAD -- src/domain/photography src/server/journal/generation/blocks
git diff --check
```

13/13 单测及列出的检查通过。Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、Darwin arm64，基线 `21b66d1`。主代理核对按 contracts、brief、analysis、checkpoint-port、测试文件顺序，以 UTF-8 仓库相对路径、NUL、文件内容、NUL 连接，SHA-256 为 `723c7a8153cd0d715eeef473a04c39c4e6b756ee7cef8bbe517206f47a2e5910`。配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，未提供实际运行模型与档位。验证使用冻结样本与本地夹具，语义审查、数据库恢复及供应商实测由后续卡取证。

### T03-E1 · 分组编排、三轮审查与增量恢复

- **A1。** 普通、多窗口 31 栏及缺测样本经正式编排和协议替身生成。程序绑定事实与知识，实际 `renderJournalCopy` 逐栏可读。验证主题拆组、共享前缀逐字节一致及公开详情的分析理由审查证明。
- **A2。** 单栏硬错和四类语义问题分别定位返修。重复键、越权键和无效审查项不能覆盖合格版本，混合回执保留合法发现及非法项诊断。无有效判断的异常审查回执无法形成通过证明。
- **A3。** 第二次返修按档案使用同源升级模型。核心耗尽阻断，合格边缘模板降级有告警，第四栏阻断。覆盖 429 降并发、10/30/60 秒共享技术重试、较长 Retry-After、Codex 串行及 900 秒硬截止。取消、租约及配置失效拒绝迟到回包。
- **A4。** 内存检查点恢复保留原截止、审查轮次、已用返修与供应商退避。已完成的栏目和审查零重派。同一失败身份保持关闭。无持久回执的待办可重发原逻辑尝试，原用量保留未知。
- **A5。** 三轮覆盖一修复审仍失败、升级二修、针对改动栏终审通过或耗尽。验证核心阻断、确定性模板无新增模型审查、硬错与语义问题共用返修额度、总览和题材建议触发跨组增量审查，以及缺失或过时的最终证明拒绝组装。

```sh
pnpm exec vitest run tests/unit/journal-v2-engine.test.ts tests/unit/journal-v2-analysis.test.ts
pnpm typecheck
pnpm exec eslint --max-warnings=0 src/server/journal/generation/v2/{checkpoint-port,groups,prompts,validate,review,fallback,engine,memory-store}.ts tests/unit/journal-v2-engine.test.ts
git diff --exit-code HEAD -- src/domain/photography src/server/journal/generation/blocks
git diff --check
```

46/46 项通过（T03 33、T02 13），类型、定向 ESLint 和空白检查通过。早轮发现再次预留时覆盖已有审查诊断，修复后复验通过。配置为 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，未提供实际模型与档位。Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、Darwin arm64。主代理核对按命令所列八个源文件及测试文件顺序，以 UTF-8 仓库相对路径、NUL、文件内容、NUL 连接，SHA-256 为 `1f5da6deb69e14aade8c6dc1c97968ffabbb167b060847f4d15a3af95ea0582d`。隔离数据库与真实语义模型证据由 T04/T05 取证，正常出刊证据由 T06/T07 取证。

### T04-E1 · 迁移 029 与事务检查点

- **A1。** 用数据库迁移入口验证全新与 028 升级，复跑迁移入口及 029 SQL。核对旧配置、档案、证据、任务和新增记录，删除运行时级联删除所属栏目状态。
- **A2。** 隔离库双连接证明同组不同栏独立写入、精确回执幂等、整组过期写入无部分提交，以及旧租约和过时存储/内容版本被拒。主代理审阅按已绑定身份限制运行访问、一条语句读取运行及栏目快照、事务先校验任务/配置/知识再锁检查点的顺序。
- **A3。** 重领读回原运行 ID、截止、冻结分析、已接受及降级结果、审查修订、累计用量、共享重试和退避时间。精确失败身份继续关闭，配置或知识改变独立触发新身份，旧原始 ID 和非公开或篡改的载荷被拒。

```sh
HIKARI_TEST_DATABASE_URL=postgresql://hikari_checkpoint@127.0.0.1:55973/hikari_journal_v2_test pnpm test:workspace tests/contracts/journal-v2-checkpoints.test.ts
pnpm typecheck
pnpm exec eslint src/server/journal/store/v2-checkpoints.ts tests/contracts/journal-v2-checkpoints.test.ts --max-warnings=0
git diff --check
```

7/7 项通过。初次类型检查发现测试夹具的覆盖枚举值不匹配，修正后通过。验证环境为 Darwin arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时回环 PostgreSQL 18.4，基线 `85fff49`。主代理按迁移、适配器、测试顺序以 UTF-8 相对路径、NUL、文件内容、NUL 连接，核对 SHA-256 为 `c53687c64db4d8f8e09b06eb3e68286d562a0dc3c5c79beb691b3af3a781a080`。工作者配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，未提供实际运行模型和档位。验证仅覆盖隔离库，T05 组合取证。

### T05-P1 · 隔离入口与真实进程离线恢复

**A1 通过。** 运行正式隔离入口组合所用的引擎、短续租与 PostgreSQL 适配器，网络以 SSE 协议替身代替。多窗口样本在首轮审查提交后对 Node 子进程执行 SIGKILL。原进程 10 次替身派发，留有 30 栏已通过的同版证明和五条首轮审查。另一个 PID 在租约到期后重领新 fence，保持原 900 秒截止，原 30 栏逐字节保留且零重派。新增 6 次替身派发限于标题的两次返修和第二、三轮局部审查。最终装配 31 栏，确认同日活跃任务不可抢占，旧 fence 无法派发或写入。普通样本验证 `portrait:film` 确定性降级，缺测样本验证核心 `lead` 耗尽阻断，隔离库期次表零写入。

采样入口只在显式授权参数和独立回环数据库存在时运行。输入须为拥有者私有文件，报告保存在私有目录。默认租约 60 秒、每 15 秒短续租，等待模型期间释放数据库连接与锁。检查点观测器在阶段写入提交后记录边界。输出区分已授权派发、已知/未知回执、缓存分母、阶段耗时与可审读正文。

```sh
HIKARI_TEST_DATABASE_URL=postgresql://hikari_checkpoint@127.0.0.1:55974/hikari_journal_v2_t05_test pnpm test:workspace tests/contracts/journal-v2-checkpoint-run.test.ts tests/unit/journal-v2-engine.test.ts tests/unit/journal-v2-analysis.test.ts
pnpm typecheck
pnpm exec eslint --max-warnings=0 scripts/journal-v2-sample.ts src/server/journal/generation/v2/engine.ts tests/contracts/journal-v2-checkpoint-run.test.ts tests/fixtures/journal-generation/v2-checkpoint-worker.ts
git diff --check
git diff --exit-code HEAD -- src/domain/photography src/server/journal/generation/blocks
```

组合 49/49 通过（T05 3、T03 33、T02 13）。模拟中断改为单轮只触发一次后重跑 T05 3/3 通过。类型、定向 ESLint、空白与冻结目录检查通过。直接调用 CLI 缺少显式授权参数时退出码 1 且返回 `SAMPLE_AUTHORIZATION_REQUIRED`。环境为 Darwin arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时 PostgreSQL 18.4，基线 `f37b442`。主代理按脚本、引擎、测试、子进程夹具顺序，以 UTF-8 相对路径、NUL、文件内容、NUL 连接，核对 SHA-256 为 `a37fd3a48e333c0f5abd5b14c41f7556e25f39a126d0362bfbd07b1479a0d2df`。工作者配置为 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，未提供实际运行档位元数据。

真实模型验收见后续 [T05-P2](#t05-p2--首次-deepseek-流式基准)。

### T05-P2 · 首次 DeepSeek 流式基准

2026-11-23 北京时间 21:37:51 首次领取。按用户单次授权，在 `7467022` 的隔离采样入口运行冻结多窗口样本。配置为 `deepseek-flash`、`json_object`、SSE、默认思考设置、并发 4、活动版本 1。运行使用本机回环 PostgreSQL 18.4 及迁移 029。凭据来自用户指定的本机私密配置，经标准 CLI 存入隔离活动档案，报告保存在本机私有目录。

总耗时 18.993 秒，分析阶段耗时 18.607 秒。初始分析与两次内容修正共 3 次实际派发，HTTP 均为 200，三次均在读入 262,144 字节后报告 `SITE_MODEL_OUTPUT_LIMIT`。单次耗时为 5.443、7.413、5.594 秒，无超时。流未到达结束标记及用量帧，三次用量均未知，缓存命中率未知。终态 `JOURNAL_V2_ANALYSIS_EXHAUSTED`，编辑、审查和候选均为零。隔离库确认失败记录及期次表零行。

报告 SHA-256 为 `9976f83c9de45e8705f92df920f4718b6f2b2f29b1c9b7751ad9ed1dba0eba89`，事件回执 SHA-256 为 `623e2096c7b44361c74df9409223445c369f4a4dcc151102aa19db915138c753`。

A2 尚未通过，A3 待正文。根据官方接口合同，省略思考设置时默认开启思考，`reasoning_effort: "none"` 可关闭。新隔离档案活动版本 2 已为三个阶段设置 `none`，保留原响应上限和原失败证据。再次付费调用待用户授权。[DeepSeek Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)


### REV-03-02 · SSE 响应预算修正

2026-11-23 用户根据 T05-P2 暴露的传输截断，确认修正 T01/R01 的响应预算。非流式原始上限仍为 256 KiB。SSE 原始传输上限为 8 MiB，单行和累计单事件各限 256 KiB。逐块消费，原始审计最多保留 256 KiB，拼装正文按 UTF-8 最多 256 KiB。兼容增量帧中的 `role: null`。正常结束和原始审计副本完整性分别记录。T01-E1 中受限于旧 SSE 原始响应上限的测试需由 A4 的新证据替代，其余历史结果保留。

用户同意三阶段使用 `reasoningEffort=none` 做下一轮真实基准。本次实施及验收限离线测试，复测等待新的单次付费授权。


### T01-E2 · SSE 分层字节预算验收

**A4 通过。** 固定 HTTPS 读取路径用 1,973 条协议替身记录，逐字还原 628,859 字节原始流中的 7,946 字节编辑 JSON。读取末尾 `[DONE]`、`stop`、完整用量和 7 个缓存 Token。回执标记交换完整，审计仅保留前 262,144 字节且标记截短。SSE 原始流、物理单行、合并单事件、UTF-8 内容各有精确上限和越界一字节用例。验证超限提前关闭、先前元信息保留、未到的用量保持未知、替身忽略停流信号仍报告输出超限。帧可省略角色或发送 `role: null`，其他非助手角色仍拒绝。验证分片 UTF-8 以及 JSON 转义的代理对跨帧拼接。

**A1–A3 回归通过。** 验证非 SSE 响应及错误仍限 256 KiB，连接中断、空闲与总超时、取消、DNS/TLS 固定、重定向、HTTP 错误分类、活动配置撤权、命名档案及 Codex 隔离继续通过。主代理审阅事件解析的独立计数、审计内存分配、限额中止路径及旧回执字段兼容。

```sh
pnpm exec vitest run tests/unit/journal-model-sse.test.ts
HIKARI_TEST_DATABASE_URL="$ISOLATED_T01_DATABASE_URL" pnpm test:workspace tests/contracts/workspace-transport.test.ts tests/contracts/journal-model.test.ts tests/contracts/journal-model-profiles.test.ts tests/contracts/journal-codex-runtime.test.ts
pnpm typecheck
git diff --check
pnpm exec eslint src/server/workspace/transport.ts src/server/journal/model/{http,index}.ts tests/contracts/{workspace-transport,journal-model}.test.ts tests/unit/journal-model-sse.test.ts
```

单测 7/7、契约 153/153，类型和差异空白检查通过。定向 ESLint 退出码 0，保留既有 `_writeScope` 未使用警告。环境为 macOS 15.7.5 arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时回环 PostgreSQL 18.4，测试库已销毁。基线 `817eaf7`，主代理核对六个跟踪文件差异和新增单测差异连接后的 SHA-256 为 `a2751fd8f5efe10bc72c63ac8d01626cece442e8f74dcab931c0c8a93c9c878a`。配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，运行时实际档位不可独立核验。真实模型质量和性能仍由 T05 按用户另行授权验证，本次实际模型派发为零。


### T05-P3 · 原思考设置的 DeepSeek 复测

2026-11-23 北京时间 22:04:17 首次领取。按用户要求恢复首次基准档案，使用 `272ec8b`、同一冻结多窗口样本、`deepseek-flash`、`json_object`、SSE、并发 4、活动版本 3。请求沿用提供方默认思考设置。隔离库使用 PostgreSQL 18.4 和迁移 029，运行只用本期公开冻结证据。

隔离领取至终止 121.561 秒。分析 24.379 秒完成，四组编辑 67.450 秒完成，审查 29.331 秒后终止。11 次实际派发中 8 次完整返回、3 次因阻断联动取消。超时和流式超限均为零。最大完整 SSE 响应 4,564,717 字节，验证了修正后能够读取超过旧上限的真实响应。已知输入 32,132、输出 38,547，合计 70,679 Token。8 次有用量的调用缓存命中 9,472 / 32,132，即 29.48%，3 次取消用量未知。该比例低于设计的整期 50% 目标，部分用量仅说明已知调用。

街拍首审将冻结窗口理由 W1 的“四级最长窗口”判为事实矛盾，理由是 W2 同为北京时间 12:00–16:00 的 4 级窗。主代理对照冻结简报确认 W1、W2 并列，原理由未断言唯一性。审查把并列误读为排他断言，触发 `JOURNAL_V2_ANALYSIS_REVIEW_BLOCKED`。其余已有结果中 3 栏仍需返修，其他 3 次审查因终止未收到完整回执。候选未组装，隔离库的 `journal_editions` 为零行，实例已停止。A2/A3 继续待验。

报告 SHA-256 为 `c9786441ca6124b1865e7d6f0fdd874b4ade0b805999ad9658dca80054b24234`，事件回执 SHA-256 为 `21f52f20b25c48738d230d657d9d7787865b9b19e17730958d44777cfd7dc666`，隔离库审查诊断快照 SHA-256 为 `817e5177a360125b07801632ca0ae8c47ddd9208592714d7b7ded14125137899`。并列比较的生成与轻审提示将离线澄清，继续保留冻结分析理由的高危阻断。


### T05-P4 · 并列比较提示词复核

综合分析提示要求写清候选范围、指标及并列，明确拍摄次序的实际条件。组内与跨组审查后缀核对原文限定的范围和指标，允许并列最高或最长，继续拦截错误的唯一性断言及确有更高或更长候选的事实矛盾。保留冻结分析理由阻断、同版本审查证明、发布门禁和检查点协议。相同冻结输入的统一编辑与审查前缀逐字节一致。请求及回执以 `journal-v2.1` 区分此提示修订。

```sh
pnpm exec vitest run tests/unit/journal-v2-analysis.test.ts tests/unit/journal-v2-engine.test.ts
pnpm exec eslint src/server/journal/generation/v2/{brief,prompts}.ts tests/unit/journal-v2-engine.test.ts --max-warnings=0
git diff --check
```

46/46 项通过，定向 ESLint 与空白检查通过。检查证明比较指令已进入综合分析和组内、跨组审查，且未混入统一前缀。Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、Darwin arm64。基线 `a47b9ec`。主代理核对按 brief、prompts、引擎测试顺序，路径和内容经 NUL 分隔的 SHA-256 为 `860cad782b81d627559eff375d2ab6b9bda6111188be20f3a24b9bc6758045e0`。配置为 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，运行时实际档位不可独立核验。新增真实模型调用为零，理解效果、性能和成稿待下一轮验证。


### REV-03-03 · 分析理由局部修订与 HTTP 编辑预热

2026-11-23 用户确认 T05 架构修正。目标、窗口、晚霞展示理由可按原前缀单项返修两次，变动后的版本增量审查，耗尽回退该确定性依据。冻结评分、排序和已生成发布栏目保持原值，主线角度无法修正才阻断分析。HTTP 并发编辑由总览先发，收到响应头、首个 SSE 事件或等待 3 秒后发其余组。离线 A4/A5 通过后，用户已授权按当前档案进行一次隔离 DeepSeek 基准。

### T05-P5 · 理由返修、恢复与总览预热

- **A4。** 同一理由在多组被指出时合并诊断，定点修正后仅复核新文字。二修额度和升级模型参数随检查点保留。真实 `SIGKILL` 在第二次修订预留后中断，新进程仅发一次该理由修订和一次总览增量审查，冻结分析、截止和 31 个栏目检查点逐项一致。验证目标、窗口、晚霞的确定性理由回退、缺少原始理由时的来源状态说明、旧理由的审查证明兼容，以及主线角度可修与耗尽阻断。
- **A5 离线路径。** 兼容 HTTP 请求先发总览，响应头或首个 SSE 事件只通知一次。组在收到信号、总览提前完成或 3 秒上限到达时释放。覆盖到期后禁发、总览已保存时零重派、串行与 Codex 路径。隔离报告记录总览通知时间、完整候选、最终分析与 31 栏可读正文。

```sh
pnpm exec vitest run tests/unit/journal-v2-analysis.test.ts tests/unit/journal-v2-engine.test.ts
HIKARI_TEST_DATABASE_URL="$ISOLATED_TEST_DATABASE_URL" pnpm test:workspace tests/contracts/journal-v2-checkpoints.test.ts tests/contracts/journal-v2-checkpoint-run.test.ts tests/contracts/journal-model.test.ts
pnpm typecheck
git diff --check
```

55/55 项单测、59/59 项 PostgreSQL 隔离契约通过。检查了首轮类型错误并修正测试的类型收窄。定向 ESLint 退出码 0，模型入口仍有既有 `_writeScope` 警告。验证环境为 Darwin arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时回环 PostgreSQL 18.4。基线 `ebd7244`，16 个代码及测试文件按路径排序并以 UTF-8 仓库相对路径、NUL、文件内容、NUL 连接，SHA-256 为 `6076fa81a46fec377df98a93e5ad6977341684a49d3e60fde1e0ec5afd214caf`。工作者配置为 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，运行时档位不可独立核验。A2、A3 和真实缓存数据由授权隔离基准取证。

### T05-P6 · 理由返修与总览预热后的 DeepSeek 复测

2026-11-23 按一次性授权运行修正提交 `d790600`。冻结样本 `multi-window`，档案 `stage03-t05-deepseek` 活动版本 3、档案修订 1、`deepseek-flash`、`json_object`、SSE、四路并发、三个阶段沿用供应商默认思考设置。使用临时回环 PostgreSQL 18.4 及私有目录，运行身份 `5ee214dc-81bd-4cd7-a6d7-d0590681a985`，租约 fence 3。零期次写入，取证完毕后停止隔离库。

- **总览预热。** 总览实际派发 335 毫秒后收到首个响应通知，再过 59–139 毫秒依次进入其余三个编辑调用。四组编辑均返回用量，缓存由 T05-P3 的 0/13,525 变为 8,192/13,249（61.83%）。全链路已知用量为输入 28,059、输出 37,411、总计 65,470 Token，已知缓存 14,976/28,059（53.37%，T05-P3 为 29.48%）。这些全链路比例分属两次未完成运行的已回执调用。
- **A2 未通过。** 耗时 90.249 秒，准备 0.241 秒、分析 27.455 秒、编辑 49.927 秒、审查 12.492 秒。实际派发 10 次，7 次完整 SSE 回执，3 次随失败取消且用量未知，零超时、零响应超限。最大原始响应 2,826,511 字节。31 栏均完成编辑与硬校验。首轮风光审查以 HTTP 200 和 `stop` 完整结束，程序记录 `INVALID_REVIEW_RESPONSE` 并以 `JOURNAL_V2_REVIEW_RESPONSE` 关闭运行。人像组完成首审，总览、街拍与跨组审查被取消。回执记录传输状态，未保留该审查的模型响应正文。真实运行未触发理由返修，无组装候选。
- **A3 未通过。** 从隔离快照只读导出全部 31 栏短文和全文，核对栏目摘要与程序硬校验，7 栏已有全部适用语义证明。初稿审读发现导语说三个进行中窗口后列出四个，风光建议与时段栏的降雨顺延安排不一致，远景与晚霞栏各有防御性收尾。完整成稿尚未产生。

私有报告和初稿未入 Git。以运行身份为文件名前缀，`-fence-3.json` 的 SHA-256 为 `9830c4cf84e30c2874728e89e7eb2fe2081dbfea7e4b0b8f4e38bd5433405d32`，事件 `.jsonl` 为 `7e155f2942e389be2e8d0142f249d70a0341198d43fc239497fd986f33b21062`，`-editorial-draft.md` 为 `b52d99833bd9c03deaed80717c736de11e6d6b825e58a9dbafae35edd699894f`，结构化 `-editorial-draft.json` 为 `6f3d58fe5c4601c03244243137f74531cfb205b46ce29aed49e5f75bb2117855`。T05 A1 和 A4 已通过，A5 已取得离线及实际派发和缓存证据。A2、A3 仍需同一完整候选的取证，后续付费运行需要单独授权。

### REV-03-04 · 审查回执格式容错

用户确认组内及跨组每轮一次格式修正、并发组各自落盘、无害回执形态兼容和脱敏诊断。T05 A6 覆盖原轮修正、续跑和耗尽门槛。编辑提示保持原样，P6 初稿的三处发现作为审查和返修的核查场景。离线验收后，用户授权按当前档案再进行一次隔离 DeepSeek 复测。

### T05-P7 · 审查格式恢复离线验收

**A6 通过。** 组内和跨组首次收到不可用回执后，仅该单元修正格式并审查相同的栏目版本。第二、三轮各自保留一次格式修正。定向替身复现导语窗口数矛盾，格式修正后按责任栏返修，并取得新版本的增量证明。第二次回执仍不可用时阻断发布，较慢的并发同伴仍能落盘。已落盘的最终失败在恢复时零重派。测试覆盖重复键、额外说明键、分析字段归一、超长文字截断前安全检查、受审范围和阻断枚举。诊断仅保存白名单原因、轮次、尝试次数、位置和字段。

真实 `SIGKILL` 在跨组初审首次格式失败落盘后中断，恢复时保留原截止、冻结分析、31 栏及四组证明，仅派发跨组同轮修正。逻辑格式尝试已落盘的结果直接复用，未确认结果可按既有断点约定重发该逻辑尝试。审查回执版本为 `journal-v2.3`，编辑、分析与正文返修提示维持 `journal-v2.2`。

```sh
pnpm exec vitest run tests/unit/journal-v2-analysis.test.ts tests/unit/journal-v2-engine.test.ts
HIKARI_TEST_DATABASE_URL="$ISOLATED_TEST_DATABASE_URL" pnpm test:workspace tests/contracts/journal-v2-checkpoints.test.ts tests/contracts/journal-v2-checkpoint-run.test.ts
pnpm typecheck
git diff --check
```

62/62 项单测、12/12 项隔离 PostgreSQL 契约、类型、定向 ESLint 与空白检查通过。早轮类型检查发现解析结果联合类型未正确收窄，修复后复验通过。环境为 Darwin arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时回环 PostgreSQL 18.4。基线 `b1e56b4`，10 个代码及测试文件按路径排序并以 UTF-8 仓库相对路径、NUL、文件内容、NUL 连接，SHA-256 为 `54b14a0709354a466089fe1bd0e9bf55c724193b446c01e40cc5ee0e77eebc1f`。工作者配置为 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，运行时档位不可独立核验。

### T05-P8 · 完整 DeepSeek 隔离候选与人工审读

2026-11-23 按一次性授权运行 `d89eacf`。使用同一冻结 `multi-window` 样本，`deepseek-flash` 活动档案版本 3、修订 1、`json_object`、SSE、四路并发及供应商默认思考。运行 `379eb837-1300-4446-a150-1af2a5eeb609`，fence 4，隔离 PostgreSQL 18.4。查询验证 31 栏和五个审查单元均已落盘，审查待办为空，状态 `assembled`，期次零写入。完成后停止隔离库。

- **A2 运行证据。** 程序组装完整 31 栏候选，312.390 秒，在 900 秒硬上限内，比 5 分钟目标多 12.390 秒。分析 37.391 秒、编辑 67.632 秒、审查含返修 206.921 秒、装配 0.073 秒。24 次派发全部取得完整 SSE 与用量，零超时、零传输超限，最大原始响应 6,381,256 字节。输入 109,238、输出 116,783、总计 226,021 Token，较阶段 02 同样本未完成基线 1,156,042 下降 80.45%。缓存 58,112/109,238（53.20%），四组编辑 9,600/13,537（70.92%）。总览派发后 320 毫秒收到响应通知，其余组在通知后 66–149 毫秒进入调用。候选是否合格仍取决于下述人工审读。
- **真实审查与返修。** 5 栏累计 8 次正文返修，W9 理由独立返修 1 次。导语、光线、晚霞通过第三轮增量审查，风光时段、风光操作与 W9 理由通过第二轮适用审查。无升级、降级、技术重试或格式重试。真实回执未触发格式重试，容错和耗尽证据见 P7。结构比对确认冻结分析仅 W9 的理由文字变化，评分、排序及稳定前缀摘要一致。
- **A3 本地人工审读未通过。** 本次导语正确列出四个进行中窗口。风光建议与风光时段均保留 16:00—16:49 的主拍窗口，列出因雨切换的条件动作。上次晚霞的“不承诺成片”未出现；风光操作、胶片仍有“以现场回放为准”“远近反差要拍了才知道”“靠现场判断”等防御性表述。风光光线栏把 17:00—17:18 写成低而柔，冻结简报与终稿导语均列该段的光线特征为未知。已交付逐栏原文供用户审读，A3 及 T05 保持开放，T06 等待前置验收。

私有候选及证据未入 Git。以运行身份为文件名前缀，结构化 `-fence-4.json` 的 SHA-256 为 `26da5b7061d051e14ae85c2960cf86032b1dcd64cab1bf3a420ddf6b62ddfaf2`，渲染 `-fence-4.md` 为 `53def5b94075b244136d90b36e0223ad3c5fa67d9d671430c2381824fc4a1d70`，逐栏 `-editorial-review.md` 为 `3e6b9f563bb81b5becb4061fc5ed767ebcbfc755fc0bbe21b0e03df792bc49d5`，事件 `.jsonl` 为 `1106244960a80e626a6f3a6de9e333a31bdd94ab06b7c565b7ef94f451e575ab`。

### REV-03-05 · 静态文案红线分层与 3 类阻断审查

2026-11-24 用户确认调整文案与审查方向，避免在模型生成长文本的防御性表述边界上反复阻塞主线交付：

- **规则分层。** 静态界面文案、手册图注、仪表说明、页脚、无脚本回退及确定性降级模板继续执行严禁防御性免责声明红线；V2 模型生成的日刊正文取消单句防御性表述一票否决门槛，改由写作提示词软引导（直白写作、避免泛滥免责套话）。
- **审查精简。** 从 V2 语义审查阻断枚举与审查提示中移除 `defensive-disclaimer`，仅保留 3 类客观高危阻断：`factual-contradiction`、`risk-or-status-conflict`、`missing-or-inconsistent`。
- **未知光线补齐。** 在 `editorialSystem` 中补上简报“未知”光线项保持未知（不凭常识补写成柔/硬/漫射/直射/低而柔）的规则，并在 `factual-contradiction` 审查说明中明确核对未知光线时段。
- **验收安排。** 代码精简与离线回归由 **T05 A7** 验收；在 A7 通过后，复用 **T05-P8** 的真实 31 栏 DeepSeek 运行、计量与审读证据结项 T05 并推进 T06，不再为上述提示微调重复付费跑 T05 复测；3 类审查与未知光线提示的真实线上表现随 **T07 A1** 三例端到端复核一并取证。已同步更新 `AGENTS.md`、`docs/DECISIONS.md`、`docs/JOURNAL_PIPELINE_V2_DESIGN.md`、`REQUIREMENTS.md`、`PROMPT_TEMPLATE.md`、`TASKS.md` 与 `PROGRESS.md`。

### T05-E1 · A7 3 类阻断审查离线验收与 T05 整卡结项

**A7 通过，T05 整卡验收通过。** 2026-11-24 按 `REV-03-05` 对基线 `b6ded8b` 实施代码修订，由 `codex-bridge` 任务 `stage03-t05-rev05-review3`（session `01a20950-58c1-7e70-a7b5-ae4223fd9f47`）完成，主代理逐行审查 6 个变更文件的 diff 并独立复验。

- **变更与边界确认。** `ReviewCategorySchema`（`src/server/journal/generation/v2/contracts.ts`）仅保留 3 类客观阻断（`factual-contradiction`、`risk-or-status-conflict`、`missing-or-inconsistent`）；`src/server/journal/generation/v2/` 中零残留 `defensive-disclaimer` 阻断引用。`editorialSystem`（`analysis.ts`）与 `buildAnalysisPrompt`（`brief.ts`）保留温和写作软引导，并补齐《全天光线推断》未知光线项保持未知（含黄金时段、禁止并入相邻时段）的明确约束；`buildReviewPrompt`（`prompts.ts`）收紧为三类客观阻断并核对未知光线项。提示版本升为 `journal-v2.3`（分析/编辑/返修）与 `journal-v2.4`（审查）。单测验证 `StablePrefix` 在编辑、审查与返修间逐字节一致且 ≤ 12 KiB；已退役类别与有效 finding 混排时按 `invalid-category` 容错忽略，单独出现时触发单轮格式修正。确定性降级模板与静态文案红线保持未动。
- **独立验证与契约结果。**

```sh
pnpm exec vitest run tests/unit/journal-v2-analysis.test.ts tests/unit/journal-v2-engine.test.ts
HIKARI_TEST_DATABASE_URL="$ISOLATED_TEST_DATABASE_URL" pnpm test:workspace tests/contracts/journal-v2-checkpoints.test.ts tests/contracts/journal-v2-checkpoint-run.test.ts
pnpm typecheck
pnpm exec eslint src/server/journal/generation/v2/contracts.ts src/server/journal/generation/v2/analysis.ts src/server/journal/generation/v2/brief.ts src/server/journal/generation/v2/prompts.ts src/server/journal/generation/v2/review.ts tests/unit/journal-v2-analysis.test.ts tests/unit/journal-v2-engine.test.ts
git diff --check
```

- 主代理独立执行单测 63/63 通过（2 文件）、`pnpm typecheck` 通过、7 文件定向 ESLint 退出码 0、`git diff --check` 退出码 0。工作者在同一 6 文件状态下于临时隔离 PostgreSQL 18.4（`127.0.0.1:56200`，验证后已停止并清理数据目录）运行两份检查点契约 12/12 通过。验证环境：macOS 15.7.5 arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5。6 个受检文件按路径排序并以 UTF-8 仓库相对路径、NUL、文件内容、NUL 连接，SHA-256 为 `346c7220ab699057e6809a03a0415c003458a3adcfb2b84faaf30976669829fc`。
- **整卡证据汇总（A1–A7）。** A1（`T05-P1`、`T05-P5`、`T05-P7`）、A4（`T05-P5`、`T05-P8`）、A5（`T05-P5`、`T05-P6`、`T05-P8`）、A6（`T05-P7`）、A7（本条目）均通过；A2/A3 复用 `T05-P8` 的真实 31 栏 DeepSeek 隔离基准与审读证据（按 `REV-03-05` 确认结项口径，A7 补齐的 3 类审查与未知光线提示线上表现纳入 `T07 A1` 三例真实复核）。跨卡备忘：A7 变更了 `StablePrefix` 与 `ReviewCategorySchema`，T06 切换生产调度后新建的 `journal_v2_runs` 均使用新版本，旧隔离测试库数据无需迁移。

### T06-E1 · V2 后台调度切换、读端简化与旧协议清理验收

**A1–A3 全部通过，T06 整卡验收通过。** 2026-11-24 由 `codex-bridge` 任务 `stage03-t06-scheduler-cutover`（session `01a20958-3302-7013-94c7-f3bff89c5f1a`，`xhigh`，基线 `e8ed9f2`）实施，主代理审查核心架构改动并独立完成全套验证。

- **A1 死代码清理与构建。** 删除 60 个旧阶段 01/02 协议与测试文件（含整个 `src/server/journal/generation/blocks/`、旧数量协议/短语/作用域、旧 `correction*`、`graph.ts`、`src/content/journal/prompts.ts`、`scripts/journal-block-sample.ts` 及失效旧单测），将共享 V2 样本夹具迁移至 `tests/fixtures/journal-generation/v2/`。`src/` 与 `tests/` 全仓 `grep` 确认零残留 `quantityProtocol`、`generation/blocks`、已删模块或中文语义正则（`validation.ts` 与 `applicability.ts` 仅保留结构、安全文本、覆盖、融合与知识权限硬校验）。受保护边界（`src/domain/photography/`、`src/components/prototype-frontend/`、`src/shared/journal-read.ts`、`src/server/workspace/advice*`）零改动。`pnpm typecheck` 与 32 文件 ESLint（`--max-warnings=0`）退出码 0；`pnpm build` 首次因 Next.js 16.4.2 已知安全升级提示中断，按其重试指令执行后退出码 0（20 个静态/动态路由全部生成；该安全升级提醒将在汇报时转交用户决定，不擅自升级依赖）。
- **A2 调度、检查点续跑与旧期平滑回退。** `executeLeasedJournalGeneration` 与 `createJournalScheduler` 已切换为 `runJournalV2` + `createPgJournalCheckpointStore`（绑定 `storedEvidenceId`、原 15 分钟截止、租约心跳与配置/知识撤权），优先接管有效候选、次选同目标零重派续跑，原子发布前复核最新目标与权威。`readPublishedOriginal` 与 `assessPublishedContent` 对库中遗留 v1 旧期次平滑回退确定性基础版并去重触发 V2 刷新。主代理在临时隔离 PostgreSQL 18.4（`127.0.0.1:56219`，验毕已停库删除）独立运行 12 份契约测试，**246 项通过、1 项可选研究计量跳过**；同时独立运行 8 份受影响单测 **260/260 通过**。
- **A3 前台与共享读端兼容。** `briefing-entrypoints.test.ts`（26/26）与 `journal-runtime.test.ts`（57/57）覆盖 `SharedJournalReadSchema` / `PublicJournalContentSchema` 严格校验、SSR、`/api/briefing`、含 `FALLBACK_READY` 边缘降级审计的 V2 期次渲染以及读端零模型/远程检索调用。

```sh
pnpm exec vitest run tests/unit/journal-*.test.ts tests/unit/workspace-advice-disclaimer.test.ts
HIKARI_TEST_DATABASE_URL="$ISOLATED_TEST_DATABASE_URL" pnpm test:workspace tests/contracts/journal-*.test.ts tests/contracts/briefing-entrypoints.test.ts
pnpm typecheck
pnpm build
pnpm exec eslint --max-warnings=0 <32 modified/added TS files>
git diff --check
```

- **环境与文件摘要。** macOS 15.7.5 arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、Next.js 16.4.2、隔离 PostgreSQL 18.4。94 条变更状态（按 `git status --porcelain` 排序并连接状态、路径与现存文件内容）SHA-256 为 `8b51d4484c951803838337098d60b30e65270f6b5ad2b0da3f631b92324ebc42`。
- **T07 授权记录。** 2026-11-24 用户明确授权：验收提交 T06 后无需再次确认，直接启动 T07 隔离环境真实模型与端到端验收（沿用独立隔离库、私有目录与本机已配置 DeepSeek 隔离档案，零写生产表、零推送/部署/新付费服务）。

### T07-P1 · 首次隔离真实端到端尝试（受供应商 HTTP 402 额度耗尽阻断）

2026-11-24 按用户预先授权在基线 `2adea2c` 上启动 `codex-bridge` 任务 `stage03-t07-e2e-acceptance`（session `01a2097b-e501-7242-a662-d184efa656a9`，`high`），使用本机隔离 PostgreSQL 18.4（三套独立 `*_test` 库，全量迁移至 029）、私有输出目录 `temp/stage03-t07-e2e/`（`0o700`，24 文件密钥扫描零匹配）及已配置的隔离 DeepSeek 档案（`stage03-t05-deepseek`、`deepseek-flash`、`json_object`、SSE、并发 4、默认思考）。**本轮未发现代码或架构缺陷，外部供应商返回 HTTP 402（`SITE_MODEL_QUOTA_EXCEEDED`）导致四项实测在收官前中止，T07 保持未勾选。**

- **已取得的有效部分证据：**
  - **真实多进程 `SIGKILL` 续跑（A3a 部分验证）：** `ordinary` 样本（`runId: 07dd8c27-b565-4f75-804a-aa56d6442df0`）完成分析与全部 30 栏初稿落库后，工作进程 PID `71247` 经真实 `SIGKILL` 中止；新进程 PID `72316` 在 fence 2 接管，完整保留原截止时间（`2026-11-23T17:54:41.213Z`），恢复期间初始编辑组派发数为 **0**（29 个已接受栏目零重派），随后完成全部 5 组首轮审查（`landscape`/`portrait`/`street` 三组首轮 0 finding 通过，27/30 栏零返修；1 次 429 正常退避重试），直至最后两轮增量复审触及 HTTP 402（总计 17 次派发：14×200、1×429、2×402；已知用量 123,264 tokens，总体缓存 31.60%，零超时）。
  - **空白地点真天气与独立 worker 链路（A2 前半段）：** 南昌（`geonames:1800163`，2026-11-24，初始零期次）经正常 `GET` 导航触发独立 worker（PID `72810`），15.5 秒完成真实 Open-Meteo 61 点 GFS/CAMS + ECMWF 天气加载（1,554 条真实序列、96 项分歧对比、217.1 加权额度），随后进入 V2 引擎并完成分析与四组编辑（前 5 次 DeepSeek 调用返回 HTTP 200，总览预热 101 ms 首包后 146 ms 释放其余三组，落库 38 条 `journal_v2_items`），审查阶段起连续收到 10 次 HTTP 402。期间两次 `GET /api/briefing` 与正常 SSR 均稳定返回 HTTP 200 `preparing`（基础版），重复读取零模型派发，`journal_editions` 零脏写。
  - **离线余额与参数一致核验（A4 已整理）：** 当前 HEAD 复跑 `tests/contracts/photography-capabilities.test.ts` **33/33 通过**；核对正式物理与融合默认参数与历史 T09 Eye2Sky 观测报告完全一致；整理完成 `01/T15` A1–A6 逐项核销账本及实测/推算容量表（`temp/stage03-t07-e2e/t07-summary.json`，SHA-256 `d5452e0a9e15a9c066c2f6df4e62493c9fb8248ff333621b02801dd86f5ee75d`，23 项 `SHA256SUMS` 校验通过）。所有临时 PostgreSQL、Next.js 与 worker 进程均已停止清理，工作区零代码变更。
- **因 HTTP 402 待补证项：**
  - **A1：** 三例冻结样本（`ordinary`、`multi-window`、`missing`）均尚未产出最终组装成稿（`multi-window` 0.927s、`missing` 0.620s 在首调即遇 402），`multi-window` `17:00—17:18` 未知光线正文的线上实证待补。
  - **A2：** 南昌首期原子发布、`journal_editions` 与 `/api/briefing` 一致性核对及 `1440×900` Playwright 桌面报纸/手册截图待补。
  - **A3：** `ordinary` 续跑完成终审装配（A3a 闭环）与独立就绪候选 `SIGKILL` 接管（A3b：零新增派发、唯一发布、重复唤醒幂等、旧 fence 拒写）待补。
- **解除条件：** 恢复或更换具备可用额度的已授权模型档案后，使用新运行身份完成剩余 A1–A3 实测。

### T07-P2 · 充值后第二轮隔离实测（A3/A4 通过；A1/A2 暴露 4 处可定向修复的 V2 边界问题）

2026-11-24 用户充值恢复 DeepSeek 额度后，于基线 `30fd004`（代码同 `2adea2c`）执行 `codex-bridge` 任务 `stage03-t07-e2e-live-r2`（session `01a20997-e31b-7f72-8407-240cc28650c7`，`high`），输出全部保存至独立私有目录 `temp/stage03-t07-e2e-r2/`（87 项 R2 产物及 23 项 P1 产物 `SHA256SUMS` 校验通过，88 文件密钥扫描零泄露，零遗留进程，工作区干净）。

- **A3 已通过（双真实 `SIGKILL` 恢复闭环）：**
  - **A3a（部分落库检查点 `SIGKILL` 续跑）：** `ordinary`（`runId: 29c27ca6-74cf-4877-9a74-2c09943e38b6`）完成分析与 30 栏初稿落库后经真实 `SIGKILL` 中止，新进程在 fence 2 接管，完整保留原截止时间，初始编辑组零重派，完成全部审查并组装 30 栏（总耗时 **299.4 秒 / 4 分 59 秒**，落入 3–5 分钟设计目标内；27 次调用零超时，已知 165,476 tokens，总体缓存命中 **51.96%**）。
  - **A3b（就绪候选发布前 `SIGKILL` 接管，`01/T15 A6`）：** 独立恢复库中，真实工作进程 PID `2025` 生成并校验完 32 栏真实南昌 V2 候选后于发布前经真实 `SIGKILL` 中止；新进程 PID `5959` 在 fence 2 接管，**新增模型派发数为 0**，原子提交唯一 1 条 `journal_editions`；3 次重复唤醒新增 0 期次、0 调用；旧 fence 探测返回 `LEASE_LOST`（原过期令牌拒绝同时由 `journal-runtime.test.ts` 契约复证）。该实发 32 栏南昌期次经数据库、`GET /api/briefing` 与 `1440×900` Playwright 桌面截图（`desktop/recovery-issue/newspaper-1440x900.png`、`handbook-1440x900.png`）核对全部一致；视觉审读同时发现正文中泄露了 `W1..W17` 内部窗口短键（读者不可读）。
- **A4 已完备（`01/T15` 核销与容量表）：** 汇总于 `temp/stage03-t07-e2e-r2/t07-summary.json`（保留 P1 33/33 能力契约、T09 参数一致与 61 点气象实测，并补全 23 城容量推算与待办分界）。
- **A1、A2 未通过（零超时，暴露 4 处具体 V2 引擎/提示根因，T07 暂保持开放）：**
  1. **`missing` 样本分析阶段连败 3 次（`ANALYSIS_SHAPE`）：** `publicAnalysisError` 将全部 Zod 校验错压成不透明的 `ANALYSIS_SHAPE`，`analysisCorrectionPrompt` 未反馈具体出错字段路径与约束；且零候选样本未明写 `goals/preferredWindowIds/windowNotes` 须全填 `[]`。
  2. **A2 南昌空白地点首期 `headline` 耗尽返修（41 次调用、零期次）：** 阶段 1 `editionAngle` 与融合冻结后的 `主推` 窗口侧重不一致时，`StablePrefix` 并排冻结二者且栏目返修未同步已澄清版主线；同时 `headline` 未限定短洁字数，写成了 700 字长文导致反复触发冲突。
  3. **`multi-window` 核心栏 `light` 耗尽返修（`revision: 2, repair_count: 2`）：** `light` 首次语义返修返回了硬校验失败草稿，直接消耗一次内容返修额度，导致二审再报错时无剩余额度；此外 `landscape:light` 将 `17:18—17:39` 误扩大为未知。
  4. **`ordinary` 正文审读 1 处资格口径误写：** `brief.ts` 中已过合格窗口仅写 `已过 1段（17:00—17:18）`，模型受顶部 `摄影状态｜部分可评估，资格未知` 误导，将该历史窗口写成了 `资格未知`。

主代理已将上述 4 处根因整理为极小范围的 V2 定向修正方案，待用户确认后实施离线修复并补跑 A1 与 A2 闭环验收。

### T07-P3 · 修复 `fe451c4` 后的第三轮隔离实测（南昌首期 4 分 22 秒实发出刊；`ordinary`/`missing` 完整成稿）

2026-11-24 经用户批准实施 4 处定向 V2 修复（含引擎保留硬校验失败前原审查 finding，提交 `fe451c4`，离线 264/264 单测与 73/73 隔离 PostgreSQL 契约通过）后，执行 `codex-bridge` 任务 `stage03-t07-e2e-live-r3`（session `01a20bad-b142-7ea2-8343-df29d867508a`，`high`），先完成 `pnpm build`（匹配 `journal-v2.4/journal-v2.4`），随后串行补跑 A1 与 A2（复用 `T07-P2` 已通过的 A3 与 A4）。全部 70 项脱敏产物保存于 `temp/stage03-t07-e2e-r3/`（`SHA256SUMS` 与 71 文件密钥扫描零泄露，零遗留进程，工作区干净）。

- **A2 · 真实空白地点首期端到端闭环（核心流程全部打通）：**
  - 南昌（`geonames:1800163`，2026-11-24，初始零期次）经正常网页导航 → 61 点真实 Open-Meteo 天气加载 → 独立 worker（`scripts/journal-worker.ts`）仅用 **17 次 DeepSeek 调用、262.8 秒（4 分 22 秒）** 原子发布第 1 期（`editionId: a92901c2-cee1-43b4-b383-e1c4ace8892d`），零超时。
  - PostgreSQL、`GET /api/briefing`（游客、重复游客、已验证登录态三者完全一致，重复读新增模型调用 **0**）与 `1440×900` Playwright 桌面实测（`desktop/newspaper-1440x900.png`、`handbook-1440x900.png`）全部 32 栏一致，零未捕获页面错误。报纸头条精炼、报纸与印刷手册正文 **0 处 `W` 编号泄露**；仅详情/时间轴抽屉中附加的 `analysis` 展示理由（`fusion.opportunities[].reason` / `fusion.windowDecisions[].reason`）因 `buildAnalysisPrompt` 未同步禁止 `W` 编号而仍含 `W1..W11`。
- **A1 · 三例冻结样本串行实测（零超时、零期次写入）：**
  - **`ordinary`（30 栏完整组装）：** **250.2 秒（4 分 10 秒）**、27 次调用、178,861 tokens、缓存 **47.09%**、首过率 **76.67%**、0 降级。原 `soft-portrait` `17:00—17:18` 已过资格口径与清晨未知光线均已通过，正文零 `W` 键泄露；人工细审记录 3 处局部微瑕（如 `portrait:light` 将 `漫射/柔/一般` 写为 `漫射、柔、反差一般`）。
  - **`missing`（27 栏完整组装）：** **194.5 秒（3 分 14 秒）**、24 次调用、129,264 tokens、缓存 **39.52%**、首过率 **81.48%**、0 降级。零候选分析（`goals/preferredWindowIds/windowNotes` 全空数组）2 次调用即通过，原 `ANALYSIS_SHAPE` 彻底治愈，正文零 `W` 键泄露；人工细审记录 3 处局部时态/条件措辞微瑕（如 `landscape:timing` 提及 11:30 动作）。
  - **`multi-window`（305.8 秒，审查阶段停止）：** 33 次调用、249,852 tokens、缓存 **60.56%**、正文零 `W` 键泄露；`landscape:light` 已正确区分 `17:00—17:18` 未知与 `17:18—17:39` 暮光柔，但核心栏 `landscape:advice` 在第 2 次返修后的终审中被指出一处新增细节（全文写“降雨预报在 12:00—16:00 有效”未覆盖傍晚反光时段），以 `JOURNAL_V2_CORE_SECTION_EXHAUSTED` 中止（同样本历史完整 31 栏成稿见 `T05-P8`）。
- **汇总与待决：** 完整数据与更新后的 23 城容量估算记于 `temp/stage03-t07-e2e-r3/t07-summary.json`。T07 暂保持开放，待用户拍板采用“补齐 `brief.ts` 去 `W` 键提示后带已知微瑕说明结项 T07 并归档阶段 03”或“再补跑一轮 `multi-window` 与 A2”。

### T07-E1 · 阶段 03 端到端验收结项与分析去键补齐

2026-11-24 用户明确确认采纳方案 A（补齐 `brief.ts` 分析提示词去内部 `W` / `K_` 键约束并离线验证，汇总 R1–R3 与 `T05-P8` 真实证据且如实记录已知微瑕后结项 T07 并归档阶段 03，直接进入阶段 04“一天两刊”设计与实施）。

- **分析提示词补齐与离线验证（主代理直接改动，2 文件）：**
  - 在 `src/server/journal/generation/v2/brief.ts` 的 `buildAnalysisPrompt` 系统提示中补齐面向读者文案约束：`面向读者的文案（editionAngle 与各 reason）只写具体时间段、题材与条件，不出现 W 编号或 K_ 键名。`（JSON 结构字段 `preferredWindowIds`、`windowNotes[].windowId` 与 `knowledgeKeys` 仍保持内部键映射，且总提示字节继续满足 `<= 12 KiB` 与零候选场景 `prompt.user` 不含 `W1` 的既有契约）。
  - 在 `tests/unit/journal-v2-analysis.test.ts` 增补断言覆盖上述规则。
  - **独立验证命令（全部通过，exit 0）：**
    ```sh
    pnpm exec vitest run tests/unit/journal-v2-analysis.test.ts tests/unit/journal-v2-engine.test.ts && pnpm typecheck && pnpm exec eslint --max-warnings=0 src/server/journal/generation/v2/brief.ts tests/unit/journal-v2-analysis.test.ts && git diff --check
    ```
  - **结果：** 2 份单测文件 **67/67 通过**（`journal-v2-analysis.test.ts` 14/14、`journal-v2-engine.test.ts` 53/53），`next typegen && tsc --noEmit` 通过，ESLint `--max-warnings=0` 通过，`git diff --check` 零告警。环境：macOS 15.7.5 arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5。
- **T07 A1–A4 验收结论汇总：**
  - **A1（三例冻结样本真实模型复核，已按用户批准口径结项）：** 零超时、零期次脏写。R3（`fe451c4`、`journal-v2.4`）实测 `ordinary`（**250.2 秒 / 4 分 10 秒**，30 栏完整组装，27 调用，178,861 tokens，缓存 47.09%，首过 76.67%，0 降级）与 `missing`（**194.5 秒 / 3 分 14 秒**，27 栏完整组装，24 调用，129,264 tokens，缓存 39.52%，首过 81.48%，0 降级）均落入 3–5 分钟设计目标；`multi-window`（R3 305.8 秒，33 调用，249,852 tokens，缓存 60.56%，较阶段 02 1,156,042 tokens 下降 **78.4%**）验证了 `landscape:light` 正确区分 `17:00—17:18` 未知与 `17:18—17:39` 暮光柔，但在第 31 栏 `landscape:advice` 二修终审因降雨覆盖时段措辞细节触发 `JOURNAL_V2_CORE_SECTION_EXHAUSTED`；同样本的完整 31 栏实测组装基线由 [T05-P8](#t05-p8--完整-deepseek-隔离候选与人工审读)（312.4 秒、226,021 tokens、编辑缓存 70.92%）佐证。
  - **A2（真实空白地点首期端到端到桌面，通过，附 1 项离线补齐）：** R3 南昌（`geonames:1800163`，2026-11-24）从空白地点正常导航 → 61 点真实 Open-Meteo 天气加载（12.1 秒，217.1 加权额度）→ 独立 worker 17 次 DeepSeek 调用（**262.8 秒 / 4 分 22 秒**，157,193 tokens，缓存 48.42%）原子出刊第 1 期（`a92901c2-cee1-43b4-b383-e1c4ace8892d`）。PostgreSQL、`GET /api/briefing`（游客/重复游客/已验证登录态一致，重复读 0 模型调用）与 `1440×900` 桌面报纸及印刷手册 32 栏一致且报纸/手册正文零 `W` 键泄露；详情/时间轴分析理由中的 `W` 键已于本条记录通过 `brief.ts` 补齐并离线验证，留待阶段 04 真实出刊顺带复核。
  - **A3（双真实 `SIGKILL` 中断恢复闭环，通过）：** 复用 [T07-P2](#t07-p2--充值后第二轮隔离实测a3a4-通过a1a2-暴露-4-处可定向修复的-v2-边界问题) 证据（A3a `ordinary` PID `71247`→`72316` 零重派续跑 299.4 秒组装 30 栏；A3b 32 栏就绪候选发布前 PID `2025`→`5959` 接管 0 新增模型调用、唯一原子出刊、3 次重复唤醒 0 新增、旧 fence 拒写返回 `LEASE_LOST`）。
  - **A4（`01/T15` A1–A6 核销账本与容量表，完备）：** 完整账本与 23 城 61 点实测/推算分界记于 `temp/stage03-t07-e2e-r3/t07-summary.json`（保留 P1 `33/33` `photography-capabilities.test.ts` 契约与 T09 Eye2Sky 物理/融合参数一致核验；A1/A3/A4/A6 覆盖本机与隔离实测范围，A2/A5 结合本条 `brief.ts` 修正按用户批准口径结项）。
- **明确保留的已知微瑕与跨阶段未授权项（不混作已验）：**
  1. `ordinary`/`missing` 人工细审记录的局部措辞微瑕、`multi-window` R3 `landscape:advice` 二修终审收窄降雨表述导致的耗尽，以及 `brief.ts` 去 `W` 键提示修正的线上实证，均如实记入阶段 03 交接文档，随阶段 04 真实运行顺带复核。
  2. Codex 订阅真实模型调用、付费 Open-Meteo 配额方案、Railway 开通部署、中国大陆直连、中国地域晚霞实测、微信身份与订阅、中文输入法实机、Figma 同步及 Next.js `16.4.2` 安全版本升级，均属未授权或跨阶段项目级待办，继续由 `docs/CURRENT.md` 跟踪。

**阶段 03 全部 7/7 任务卡验收完成，准备归档。**
