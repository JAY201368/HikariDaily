# 阶段 02 验收账本

## INIT-02 · 初版流程切换与设计准备（baf7165）

2026-11-20，本地仓库 cc22598 上的本次文档变更。主代理核对旧任务卡、进度、T15-P1/P2、T08D-E1、T11-E2 与提交记录，确认 31/32 已接受，唯一未勾选卡为 T15。先生成旧流程交接、项目快照与摘要清单，再建立 02 阶段映射。T15 的未满足条件对应新 T09；模型入口按用户答复沿用管理员命令。

设计核对的源码入口包括正常生成图、数量编译/校验、逐块修订、审计与候选恢复、知识选择/权威校验、站点模型配置、HTTP 传输和 CLI。验收关注 R01–R07 的任务归属、旧消费合同及新设计的停止边界。

文档核验结果：

- `validate_workflow.py --repo .` 返回 9 张结构有效的卡，依赖无环。逐项交叉核对 R01–R07 的需求表和任务声明一致，九卡均未勾选，唯一无前置的卡是 T01。
- 核对旧归档 manifest 中 10 项 SHA-256 全部匹配，含交接和旧流程/项目快照。旧 T15 保留 A1–A6、未完成标记和迁移去向。
- 检查本次 25 份 Markdown 的 278 个本地路径引用，目标均存在。`git diff --check` 通过。上述结果适用于本次流程文档；变更卡、路径或快照时重核相应部分。

## REV-02 · 首次派发前的设计复核

2026-11-20，主代理以 baf7165 为变更基线，比对现行知识查询、原整期模型入口、配置、队列、30 分钟限制及 01/T15-P2 耗时。按用户反馈调整语义分批、写作说明、时间预算和实施次序。T02 首先交付，T03/T04 完成模型接口，T07 的真实候选验收先于 T06；旧 01/T15 余额继续归 T09。

本轮只验文档。检查九项需求与九张卡的双向覆盖、全部未勾选状态、唯一就绪卡和各里程碑的先后关系，运行 `validate_workflow.py --repo .`、差异空白和本地链接检查。真实出刊成功与否、两种模型的实际耗时及最终文案一致性，均在后续卡的证据范围内。

## MERGE-02 · 讨论方案与工作流最终设计合并

2026-11-20，以 `b1e20ea` 工作流为变更基线；用户提供的《摄影日刊生成与重试架构设计》作为讨论输入原样保留。主代理与只读协作审阅比对两份方案，源码核实 `sectionPlan` 的26固定加动态栏目、整阶段首稿/共享纠错、Codex 临时调用与既有数量编译。最终设计沿用现有主路径，加入逻辑组上下文、三层合同映射、完整块返修、带版本问题的语义审查与缓存分层，明确规划、配置、并发、回退和预算取舍。R01–R09、任务卡、规格和当前入口同步；所有实施卡仍未派发。

本轮为 L0 文档验证：审阅差异与设计内部一致性，检查本次 Markdown 本地路径，核对 R01–R09 与九卡双向对应，确认九卡均未勾选、T02 仍唯一无前置卡；`validate_workflow.py --repo .` 返回九张结构有效任务卡，`git diff --check` 通过。新增 Reviewer 的格式失败、重开/CAS、两次审查及共享技术预算、审查容量和旧候选兼容均有明确任务/验收去向。本轮未运行应用测试、构建、浏览器或真实模型；30分钟、审查效果和恢复能力仍待对应实施卡取证。以上证据仅适用于此次设计文档，相关合同变更时重核。

## CONCURRENCY-02 · 多期并发扩展预备

2026-11-20，以 `34f34d2` 为变更基线。按用户“后续支持多期并发、当前工作流不实现”的要求，补充生成轮次身份、每轮协调者/租约、三类容量、取消/预算隔离和同地点日发布顺序；相关规格与当前入口同步。多期调度、共享容量池、分布式批 worker 和运行验证明确留在后续工作流，当前九张卡及其依赖/验收正文不变。

本轮为 L0 文档检查：主代理审阅差异，并由只读协作复核身份、容量、期限和发布规则的一致性；`git diff --check` 与本地路径检查通过。原技能 `validate_workflow.py` 路径已不存在，查找未发现替代位置，未运行该脚本；改以临时只读检查对比九卡正文与基线相同、核对未勾选状态、依赖无环和需求双向对应。未运行测试、构建、浏览器或模型调用，未新增实现任务；本记录不构成多期并发运行证据。

## 实施证据

### T02-E1 · 公共知识检索和权威回读

- **A1。** 用正式公开语料，经真实 SQL 和原整期后台入口对照条件排名、窗口覆盖和全文摘要。空集可生成；新增语料在下一次后台检查命中。生成、发布复核和读取未增加检索派发。移除可选快照字段后的旧对象仍可校验和读取。
- **A2。** 只替换候选适配器，验证伪造、过期、撤回、不适用和注入分别拒绝。有效候选存自 SQL；混合拒绝在后续准备重查。事务前撤回阻止发布。补充刷新网关失败保留有效期，恢复后重试；计算输入变化走现有权威刷新事务。
- **A3。** reader 检索派发为零，公开查询结构不含账户数据。真实 PostgreSQL 的 62 项账户建议合同通过；网关故障、无效候选或外部指令保留基础版且无模型实发。

环境为 Node v24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时 PostgreSQL 18.4、替身模型。测试对应 `53bfe65` 加本次源码及测试差异，主代理核对跟踪差异 SHA-256 为 `b27c29981393671939307df4e9c52bf315a13d71af9fe41e53db3c74e1e766ee`，新增 `retrieval.ts` 为 `8199f57eaa4beb83846ef07419f109db7c548a2351bd399cc6343b4cd8cc7c9e`。工作者配置为 `spec-worker-sol-high`、gpt-6.2-sol / high。运行工具未提供实际模型与推理档位。

```sh
HIKARI_TEST_DATABASE_URL=postgresql://hikari_t02@127.0.0.1:56422/hikari_t02_test pnpm test:workspace tests/contracts/journal-runtime.test.ts tests/contracts/journal-generation-store.test.ts tests/contracts/workspace-advice.test.ts -t 'T02|T10[B-C] A[12]|same-hour knowledge|knowledge revocation|normal generation|proves the codec|config revocation|first visit is durable|same-hour temporal invalidation|weather numbers can change|versioned advice quality|real PostgreSQL shared'
pnpm exec vitest run --fileParallelism=false tests/unit/journal-generation.test.ts tests/unit/journal-spatial-validation.test.ts tests/unit/journal-scoped-references.test.ts tests/unit/journal-applicability.test.ts tests/unit/workspace-advice-disclaimer.test.ts
pnpm exec tsc --noEmit --incremental false
git diff --check
```

最终串行 99 项契约通过（含 7 项 T02，21 项不在筛选范围内），390 项单元测试、类型和空白检查通过。早期并行试跑有数据库级锁争用和两项超时，串行消除争用后通过。主代理审查了正常入口、读取边界、快照摘要、撤回事务及不存在新增面向用户文案。本证据适用于同版检索、权威、快照及整期接口，相关实现或运行依赖改变时重核所影响的边界。真实模型、浏览器和完整构建未运行。

### T03-E1 · 命名模型配置和迁移

- **A1。** 隔离库覆盖新库及旧启用 HTTP、启用 Codex、停用和未配置状态。启用记录迁入 `default` 修订 1，保留活动版本。旧 HTTP 保留 `json_schema` 请求模式，新档案默认 `text`。旧 AAD 或旧 Key 错误、迁移标记写入失败、提交前 SIGKILL 均回滚旧表和凭证，修正后可重试。迁移确认新密文能以新绑定解密后提交。
- **A2。** 正常管理员 CLI 保存两个 HTTP 档案和一个 Codex 档案，以原模型服务和替身传输验证 A→B→A→Codex→A，活动版本 1–5。同版重选幂等，普通切换复用已存密钥。
- **A3。** 并发激活仅一个不同目标取得同一活动版本。过期派发及迟到结果被拒，切回原档案后旧发布权限仍失效。覆盖进程内取消、活动档案编辑和删除、停用清凭证、同名重建拒绝旧修订及 CLI 脱敏。旧 `status/update/recover-runtime` 路径通过。主代理审阅配置锁、事务外取消、有效配置读取、原子迁移和私有文件边界。

Node v24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时 PostgreSQL 18.4、Python 3.9.6。测试用密钥、隔离库和协议替身。工作者配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，工具未报告实际模型或推理档位。测试基线 `ae07f3e`，主代理核对本卡跟踪源码与测试差异 SHA-256 为 `56f4187af24399def22fcfa65db7c76d2e0684fd43f938c3f82ac61b79a4bbca` 并核对五个新增文件摘要。

```sh
env -i PATH="$PATH" NODE_ENV=test TZ=Asia/Shanghai HIKARI_TEST_DATABASE_URL=postgresql://hikari_t03@127.0.0.1:56423/hikari_t03_test pnpm test:workspace tests/contracts/journal-model-profiles.test.ts tests/contracts/journal-model.test.ts tests/contracts/journal-codex-runtime.test.ts
env -i PATH="$PATH" NODE_ENV=test TZ=Asia/Shanghai HIKARI_TEST_DATABASE_URL=postgresql://hikari_t03@127.0.0.1:56423/hikari_t03_test pnpm test:workspace tests/contracts/journal-generation-store.test.ts tests/contracts/journal-runtime.test.ts tests/contracts/journal-store.test.ts tests/contracts/journal-store-reuse.test.ts -t 'applies new and upgraded schemas|normal generation|exactly one immutable edition|checks current site config|keeps current revocations|checks current configuration|config revocation|disabled configuration|same-hour config'
pnpm typecheck
git diff --check
```

模型、档案、Codex 48 项和调度、存储、生成集成 11 项通过，118 项在筛选范围外。类型和空白检查通过。初验修正了旧超限样本与 256 KiB 合同的差异，以及中途退出测试对观察连接的误计数。真实模型、浏览器、研究资产回放和完整构建未运行。证据适用于同版档案、密钥和活动版本合同，T04 修改传输后复核受影响的组合入口。

### T04-E1 · 整期模型接入和单次调用回执

- **A1。** 隔离库通过管理员 CLI 切换 Codex→默认 HTTP 文本→Codex。三个活动版本均经原整期领取、生成、保存、发布和读取。观测 Codex 隔离夹具进程四次启动及 HTTP 协议替身两次授权派发。HTTP 仅配置 Base URL、Key、Model ID，保留路径前缀、单个 Chat Completions 后缀，并发送非流式普通文本请求。
- **A2。** 验证 `text`、`json_object`、`json_schema` 的请求字段和响应解析。底层保留完整 JSON 围栏和重复键原文供后续编译器校验；旧入口严格解码 JSON、复核完整 Schema 并复用既有修订流程。
- **A3。** 验证 DNS 和 TLS 固定、证书失败时拒绝派发、禁止重定向、活动版本撤销、本地和跨进程授权、调用去重、截止和用量。真实文件锁试验证明等待中无本地派发，运行中取消保留未知耗用。原链路使用 job ID 作轮次身份，调用 ID 单列。期内并发准入与持久去重由后续协调和账本处理。
- **A4。** 协议替身覆盖截断、拒绝、429、Retry-After、不完整响应、坏 JSON、工具、超限和协议错误，保留受控原件及零、部分或未知用量。Codex 夹具验证后续坏事件仍可捕获先前的回包和用量。审查请求类型和运行时均仅允许空写入键。回执采用既有审计和诊断 JSON 可选字段。主代理审阅了授权、私有捕获、权威截止、原有账户适配和调用方式。

Node v24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时 PostgreSQL 18.4 和 Python 3.9.6。真实数据库及本机隔离过程配合协议替身。测试基线 `c72a197`，主代理核对本卡跟踪差异 SHA-256 为 `775941875a2ac5f350bafd508e9291cba9ab9d94334800d2709e75a5486602c3` 及三个新增文件摘要。工作者配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，工具未提供实际模型和推理档位。

```sh
env -i PATH="$PATH" NODE_ENV=test TZ=Asia/Shanghai HIKARI_TEST_DATABASE_URL=postgresql://hikari_t04@127.0.0.1:56424/hikari_t04_test pnpm test:workspace tests/contracts/journal-model.test.ts tests/contracts/journal-model-profiles.test.ts tests/contracts/journal-codex-runtime.test.ts tests/contracts/workspace-transport.test.ts tests/contracts/journal-generation-store.test.ts tests/unit/journal-input-budget.test.ts tests/unit/journal-generation.test.ts tests/unit/journal-correction.test.ts
env -i PATH="$PATH" NODE_ENV=test TZ=Asia/Shanghai HIKARI_TEST_DATABASE_URL=postgresql://hikari_t04@127.0.0.1:56424/hikari_t04_test pnpm test:workspace tests/contracts/journal-runtime.test.ts tests/contracts/journal-store.test.ts tests/contracts/journal-store-reuse.test.ts -t 'diagnostics|exactly one immutable edition|checks current site config|config revocation|checks current configuration|keeps current revocations|disabled configuration|same-hour config'
pnpm typecheck
git diff --check
```

第一组 187 项、第二组 16 项通过（110 项在筛选范围外），类型和空白检查通过。初验修复了整期夹具储存时钟与真实调用时钟的错配，以及预算夹具活动行格式。256 KiB 输入限制沿用公共提示信封口径，后续规划另量外层 HTTP 封装。实际供应商服务、生成质量、真实整期耗时、浏览器与完整构建未运行。相关传输、运行宿主或配置权限改变时复核所影响的证据。

### T01-E1 · 清单、组批、写作说明和整期预算

- **A1。** 普通、多窗口、缺测及 209 点空间样本分别覆盖 54、99、33、52 个块，含全部 26 个固定栏目和实际动态目标。测试清单乱序、无环、空机会与窗口、跨午夜、不同块种类逐键校验及拒绝越权键。
- **A2。** 同一输入和容量下对比旧顺序与意群打包。风光建议、相关目标和手册时机可以同批。209 点样本保留 12,540 个源序列。完整晚霞块为 155,792 提示字节，超过显式 100,000 字节限制时返回超限原因。编辑试验的全部关系对由 61 降为 51，保留了要求同批的关系，重复证据减少。
- **A3。** 无主推、多窗口、混合时态均能确定性生成同版写作说明。编辑与修订取得相同版本和对应职责。晚霞判断变化更新晚霞栏消费摘要，肖像胶片栏摘要一致。
- **A4。** 用南昌历史分析 451,812 ms、修订 212,532 ms 和约 420,000 ms 等锁输入模拟时限。串行估计 2,016,156 ms，两模拟并发槽位估计 1,534,344 ms。覆盖合批后可行、仍超限、到期、收尾和两次审查预留。冻结[样本索引](<../../../../../../../../../tests/fixtures/journal-generation/blocks/samples.v1.json>)保存公开天气、知识、参数、键与旧失败身份。
- **A5。** 从 JSON 重建同版消息，拆合批和改短键保持块身份。31 栏的两轮完整审查提示硬上界为 1,161,444 与 1,321,114 字节，受控测量包络为 29,964 与 189,634 字节。问题容量 310，紧凑输出上界 144,472 字节。检查全部短/长文、问题与修订差异、实际信封、缺测量、容量超限及 B/N/R/T 额度。正文沿用既有长度合同。

| 样例 | 旧→新调用数 | 旧→新重复证据字节 | 旧→新同批关系对 | 新版最大提示字节 |
| --- | ---: | ---: | ---: | ---: |
| 普通分析 | 7→6 | 381,215→253,029 | 0→9 | 129,649 |
| 普通编辑 | 5→5 | 28,820→27,004 | 61→51 | 59,752 |
| 209 点空间分析 | 3→2 | 125,679→37,775 | 0→10 | 261,776 |

测试基线 `c74ba71`。主代理核对 12 个新增文件有序 `shasum -a 256` 清单摘要为 `20cbb035949a1e6f97efa2dcbeb9a52bbcc4e131dc937551b5282574a076437a`，审阅稳定身份、选批规则、容量检查及模块边界。环境为 macOS arm64、Node v24.3.0、pnpm 11.26.0、Vitest 5.0.5。工作者配置 `spec-worker-sol-high`、gpt-6.2-sol / high，工具未报告实际模型或推理档位。

```sh
env -i PATH="$PATH" TZ=Asia/Shanghai HIKARI_BLOCK_SPATIAL_REPLAY=1 pnpm test tests/unit/journal-block-planning.test.ts --reporter=verbose
pnpm typecheck
pnpm exec eslint src/server/journal/generation/blocks tests/unit/journal-block-planning.test.ts tests/fixtures/journal-generation/blocks --max-warnings=0
git diff --check
```

13 项通过，含空间回放。类型、定向 ESLint、跟踪差异及新增文件空白检查通过。初验修正了测试配置类型和未用绑定。真实生成、供应商容量与耗时留待 T07 实测。本证据依赖同版模型输入、样本、规划合同及配置测量范围。

### T05-E1 · 逐块编译、责任归属和审查证明

- **A1。** 同一草稿得到相同规范片段、摘要和数量证明。检查集合规范化、偏好顺序、单位和比较、精度、范围与未知。
- **A2。** 原南昌 fence 4 回放定位六个失败键并保留原修订拒发。同一证据构造的新 wire 得到三个合格键和三个局部失败键。修订回包带越权晚霞时整批拒绝。另检查坏 JSON、重复键、缺键及独立坏手册片段。
- **A3。** 普通、多窗口和缺测成稿符合现有消费合同，逐栏经过短/长读端。检查程序渲染事实、已过时段、风险、跨栏重复和免责尾句。融合篡改及来源撤回阻止装配。同一来源条目可服务多个题材，目录独立保存范围，消费者继续使用出处键。
- **A4。** Review 收到整理后的完整短文、全文及相应依据，模型请求无写入键。无效引用、归属、原文和过时版本均拒绝；措辞偏好保留为建议。最终文字或块版本向量变化使旧证明失效。主代理审查了解码、编译、现有消费校验、权威比对及回执绑定。

原件 SHA-256 为 `239fb20af652b5fd9f82a26e86f6cfaba01c5b57ae63decc2c8ee5e33dbb0279`。在本机隔离 schema `hikari_t15_20261119_live` 经 `BEGIN READ ONLY` 核实模型存储对象与三个原输入身份。模型规范摘要为 `b2ccb65110fd54f3586288f4404d0ebe3ee8978c1eb1a505b77b2dbede77a9df`，私有临时导出 SHA-256 为 `9b5b248af2a4856cb632733bc8d9554c0fe51a359d7b856f77569948fa5dcdb2`，真实原件验证前后一致。该证据仅用于历史回放。

测试基线 `83b138e`。主代理核对 14 个源码和测试文件有序 `shasum -a 256` 清单摘要为 `3aa06a2a5f96cd2aff1926df9a5fea2a866486a11952e4149edef95a19260012`。环境为 macOS arm64、Node v24.3.0、pnpm 11.26.0、Vitest 5.0.5、历史隔离 PostgreSQL 18.4。工作者配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，工具未报告实际模型和推理档位。

```sh
env -i PATH="$PATH" TZ=Asia/Shanghai HIKARI_BLOCK_SPATIAL_REPLAY=1 HIKARI_T05_FENCE4_MODELS="$FENCE4_MODELS_PATH" pnpm test tests/unit/journal-block-compiler.test.ts tests/unit/journal-block-planning.test.ts tests/unit/journal-generation.test.ts tests/unit/journal-correction.test.ts tests/unit/journal-scoped-references.test.ts tests/unit/journal-quantity-protocol.test.ts tests/unit/journal-legacy-quantities.test.ts --reporter=dot
env -i PATH="$PATH" TZ=Asia/Shanghai pnpm test tests/unit/journal-block-compiler.test.ts -t 'review is read-only' --reporter=verbose
pnpm typecheck
pnpm exec eslint src/server/journal/generation/blocks src/server/journal/generation/{scoped-quantities,validation}.ts src/content/journal/editorial.ts tests/unit/journal-block-compiler.test.ts --max-warnings=0
git diff --check
```

定向回归 148 项通过，含 209 点空间及原审计回放。最终二审依据映射与证明结构修改后，涉及的两项审查检查复跑通过。类型、定向 ESLint 和空白检查通过。初验已修正夹具证据选择、覆盖前提和一处同义免责检测。空间分析仍为两批，最大 262,061 提示字节，T07 依提供方实测完整信封。真实模型、天气、浏览器及完整构建未运行。代码、版本或证据变化时重新核实受影响条件。

### T07-P1 · 正式引擎离线证据与真实运行前置

- **A1。** 正式引擎用协议替身在普通、多窗口、缺测冻结输入上完成 30、31、27 栏候选。实际消费函数逐栏读取短文及全文。编辑和修订绑定同一写作说明，审查证明覆盖完整成稿。
- **A2。** 注入过时邀请、跨批重复、缺键、重复键及坏块。只有责任键可修订，合格兄弟的摘要与派发次数保持。
- **A4。** 验证截断拆批、共同根因合修、两轮审查和两次技术重派、派发前拒绝、固定截止、锁等待及 Retry-After。实际派发计数与预约分开。迟到回包以不可用结果结算，保留用量和指纹，可重放载荷为空。组上下文可由记录重建。
- **A3 待验。** [隔离入口](<../../../../../../../../../scripts/journal-block-sample.ts>)固定使用 31 栏多窗口样本，经实际适配器生成候选，区分校准与验收。运行需明确授权及获准的 Codex、OpenAI 兼容配置。两类配置各须完成包含审查的整期，实测墙钟加持久化和发布预留须在 1,800 秒内。当前 T07 保持待验，T06 依赖此项通过。

环境为 macOS arm64、Node v24.3.0、pnpm 11.26.0、Vitest 5.0.5。测试基线 `c45cf6a`，主代理核对 13 个任务文件按 `LC_ALL=C` 排序的 SHA-256 清单摘要为 `f6cc435daab62057560976c175a7848d1da1eb02f474dbc3632d5db9c620b59c`，审阅运行权限、截止、进度可重建性、两轮审查、隔离入口及晚到回包结算。工作者配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，工具未报告实际模型或推理档位。

运行 `pnpm test tests/unit/journal-block-{run,planning,compiler}.test.ts --reporter=verbose`，41 项通过；单独启用 209 点空间回放通过，最大提示 262,061 字节。最终调整后复跑坏信封、缺测、迟到回包和派发前拒绝四项，全部通过。类型检查、脚本单独类型检查、定向 ESLint、`git diff --check` 及新文件空白检查通过。南昌历史原件沿用 T05-E1。未连接隔离测量库或调用真实模型，离线证据不计作实际墙钟。

### T07-P2 · DeepSeek 首轮隔离实测

2026-11-21，用户授权 OpenAI 兼容配置隔离实测，Codex 暂缓。使用 Node 24.3.0、macOS arm64、新建回环 PostgreSQL 18.4、迁移 028 和管理员 CLI。启用 `deepseek-flash`，文本模式，串行，独立档案修订与活动版本均为 1。鉴权 `GET /models` 返回 200。容量口径采用 1,048,576 上下文 tokens 和未提交 `max_tokens` 时的高推理 65,536 默认输出上限，单独记录端点声明的 393,216 最大值。 [DeepSeek 模型列表](https://api-docs.deepseek.com/api/list-models/) · [Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)

在基线 `7d431ef` 复现冻结输入时区表示导致的 `MEASUREMENT_FROZEN_SAMPLE_MISMATCH`，派发为零。修复测量脚本，以同一有效时刻比较 UTC 和北京时间字符串并保留其余冻结检查。修复后无容量计时依据能正确停在 `call-timing`，随后经 `node --conditions=react-server --import tsx scripts/journal-block-sample.ts --authorized-isolated-provider-run` 运行固定 `multi-window` 样本。定向脚本类型、ESLint 和空白检查通过。工作者配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，工具未报告实际档位。

首轮墙钟 290.707 秒，收尾预留 30 秒。预留参考同机五次 3.35 MB 冻结 JSON、同步写 WAL 的两次提交实验，耗时 72–90 ms，实际发布见后续卡。6 次正式派发均 HTTP 200，含 3 次初稿和 3 次返修，41 个首发块中 22 个通过，返修通过 5 个。58 个必需块尚未首发。合计 409,512 输入、61,652 输出 tokens，缓存命中 109,952 输入 tokens。外层 HTTP 请求体 1,103,529 字节，响应体 218,887 字节。提供方耗时合计 274.610 秒，派发等待 0.797 秒。另有四次校准，两次早期分析探针因校准助手读取错误缺用量回执。夹具成稿的 31 栏审查校准耗时 66.717 秒，正式运行尚未派发 Reviewer。

初始紧凑计划为 1,356.500 秒。第三个分析批 14 块全部拒绝，产生 16 项证据范围、23 项精度和 7 项数量依据问题。修订计划替换初始预留后，剩余预计 1,567.500 秒，超可用时间 58.088 秒，终态 `edition-deadline`。已完成的 1–2 键修订用时 18.356–36.076 秒。最大待修订信封 255,222 提示字节含 8 键，尚缺同量级修订实测。拒绝的证据键均在候选范围中，实际许可还依赖所选事实。确认原指令缺这项条件与显示模式对应的掩码说明，返修只调整模型可见说明、版本及必要元数据。

本轮无完整候选，无法核对跨栏成稿或取得最终审查证明，A3 仍未通过。独立库的期次、候选、审计、任务和地点均为 0 行，库已停止。主代理核对私有报告及诊断文件权限与脱敏摘要。回执位于本机 `temp/t07-private/live-http-FKNXPfg3`，正式报告 SHA-256 为 `17872747067998037ba23569dcc4f306056c075421750a92a64348e61a1c2ceb`，诊断为 `f4091d0f04ae0ca567ac2c9f9fa4e76f5b1c7290485944e577d0804d8d25eec9`。

### T07-P3 · DeepSeek 修正版隔离重测

修正版将证据候选中依赖所选天气事实的键投影到模型输入，并解释对应的 `exact`、`approximate` 掩码和 `precision:null`。提示、目录和组上下文的版本及摘要与该变更绑定。继续用同一冻结案例的 99 个必需键、既有校验、`deepseek-flash`、文本模式、单并发及首轮的计时上界。无新增付费校准。工作者为 `t07_live_http`，配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh。主代理核对受测源码清单、回执和文件权限。

两轮共同的 41 个首发分析块由 22 个首过增至 41 个。首轮这 41 键上的证据范围、精度、数量断言和通透度问题未重现。新到达的第四批中，6 个块把湿路面反光写成已观测事实。一次定向返修改为条件表达，其中 5 块同时在自由文本中加入数值字面表达，触发 `analysis-free-quantity`。终态 `block-repair-exhausted`，编辑、正式 Reviewer 和完整候选均为零。

初始紧凑计划为 1,463.500 秒，实测停止墙钟 392.025 秒，收尾预留 30 秒，停止距绝对截止仍有 1,407.975 秒。5 次真实派发均 HTTP 200，包括 4 批初稿和 1 批返修。55 个初稿块中 49 个通过，6 个返修块中 1 个通过。5 次合计 479,069 输入 tokens、94,014 输出 tokens，缓存命中 2,816 输入 tokens，外层请求体 1,287,867 字节、响应体 328,647 字节。请求实测耗时合计 377.960 秒，预估 551 秒。独立 PostgreSQL 18.4 的期次、候选、分析、任务和地点均为 0 行，实例已停止。A3 仍待验。

源码基线 `898f8f9` 加提示、目录、清单与规划回归测试差异，经正式 `scripts/journal-block-sample.ts --authorized-isolated-provider-run` 运行。执行 `HIKARI_BLOCK_SPATIAL_REPLAY=1 pnpm test tests/unit/journal-block-{planning,compiler,run}.test.ts --reporter=verbose`，43 项通过，1 项按需历史回放未启用。209 点样本两批覆盖全部 22 个分析块，最大 249,617 提示字节、275,639 HTTP 请求体字节。定向类型、ESLint 和空白检查通过。未改变受保护的用户配置。报告位于本机私有目录 `temp/t07-private/live-http-v2-THmcrMY2`，正式报告 SHA-256 为 `1ab29fbad4f5bbd469a8ebb9ecd3efce641dd50c2595b803c4efb915c11dcad1`，两轮对照 SHA-256 为 `720e20ba034850b6d206079f02986f55a7ed4ba972cccff77e432e0646fd4cf0`。

### T07-P4 · DeepSeek 完成分析及编辑信封诊断

用户要求继续工作流。分析提示 v3 将地表观测与降水预报分开，要求数值、单位和时钟放入结构化数量，为对应拒发原因加具体返修指导。保持冻结证据、分析键、校验和修订额度。回放 P3 原件复现 6 个地表观测问题和 5 个自由数量问题，仅替换对应解释表述后相应 14 个初稿块和 6 个返修块全部通过离线校验。

正式隔离重测延续 `deepseek-flash`、文本模式、单并发及已有耗时依据。初始紧凑计划 1,463.500 秒。8 次真实派发含 6 个初稿批、2 个返修批，68 个分析块全部通过，其中 65 个首过、3 个返修通过。实测墙钟 479.252 秒，收尾预留 30 秒。累计 596,717 输入与 100,183 输出 tokens，缓存命中 4,864。HTTP 请求体合计 1,607,797 字节，响应体 345,072 字节，提供方耗时 456.835 秒。

融合后的编辑请求按栏目重复发送分析依赖。回执重建得到 10 个紧凑编辑批，合计 2,409,199 提示字节，其中依赖字段占 1,675,662 字节。与预分析阶段预计的 3 个编辑批相比，实际编辑预留增至 1,370 秒。保留审查与收尾后的最短剩余计划为 1,785.000 秒，估算时可用 1,321.848 秒，差 463.152 秒。终态 `edition-deadline`，31 栏编辑和 Reviewer 派发均为零，A3 仍待验。依赖在共享目录去重、按栏目保留路径及精确重测属于该卡后续纠正。

基线 `6aab1fb` 加模型分析提示及定向回归差异。28 项编译、规划检查和 3 项相关引擎检查通过。209 点回放保留两批且最大片段为 249,897 提示字节、275,920 HTTP 请求体字节。类型、定向 ESLint、空白检查通过。离线装配验证 99 块、31 栏、62 个消费出口及审查绑定。主代理核对正式回执及四个受测文件摘要。私有报告为 `temp/t07-private/live-http-v3-my8TkNri/representative-report.json`，SHA-256 为 `b2c356df0cf3063618b546a34c9cb55b9b5a6f4f0ff3ec7990f76c021e953278`。工作者 `t07_live_http`，配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh。Codex 实测暂缓。

### T07-P5 · 共享编辑依赖与 DeepSeek 余额阻塞

编辑提示及组上下文版本更新。各栏目保留自己的依赖键，批内共用完整依赖目录和引用 ID 目录，往返测试覆盖原始值、引用顺序、版本及冲突拒绝。使用第三轮实际分析及写作说明，在正式组批器离线重放全部 31 栏，编辑由 10 批降为 3 批，提示总量由 2,409,199 降为 775,488 字节，单批最大 261,534 提示字节及 284,941 HTTP 请求体字节。沿用计时上界后该阶段最短剩余计划为 819.000 秒。依据回放实测的最大新增负荷每栏 17,826 字节，把隔离测量的未生成栏目预留上调至每栏 18,000 字节。正式第四轮初始计划为 1,739.500 秒。

第四轮继续使用同一 `deepseek-flash` 文本串行配置，基线 `9974964` 加编辑信封与定向测试差异。实测墙钟 237.975 秒，共派发 4 次，3 次 HTTP 200 后收到 HTTP 402 `SITE_MODEL_QUOTA_EXCEEDED`。26 块首过、1 块返修通过，编辑、Reviewer 和候选均为零。成功回执合计 241,251 输入、39,816 输出 tokens，缓存命中 1,920。402 的用量未知。四次共发 909,496、接收 134,766 HTTP 字节，请求耗时合计 224.459 秒。独立 PostgreSQL 的期次、候选、分析、任务及地点表均为零，实例已停止。余额可用后才能完成该配置真实时限与审查证明。 [DeepSeek 错误码说明](https://api-docs.deepseek.com/quick_start/error_codes/)

使用 macOS arm64、Node 24.3.0、独立 PostgreSQL 18.4 和正式隔离入口。29 项编译、规划检查和 3 项相关引擎检查通过。组上下文版本更新后复跑 3 项相关身份与往返检查。类型、定向 ESLint、空白检查通过。主代理核对五个受测文件摘要及实际 HTTP 回执。正式报告位于 `temp/t07-private/live-http-v4-VXUFbGJ2/representative-report.json`，SHA-256 为 `5750638c911733819abb2cf33d559ab11b7c5a4372a1217492c1f6f057964a89`，对应的原件编辑重放摘要为 `80f201ff9624ef549bafe65d47db5371a70b7461843bf5eb8597866df22bcd55`。工作者 `t07_live_http`，配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，工具未报告实际运行档位。A3 保持待验。

### T07-P6 · 余额恢复后的 DeepSeek 重测

2026-11-21，用户确认余额恢复。在干净基线 `fd56443` 用正式隔离入口运行相同 `deepseek-flash` 文本串行档案，复用 P5 计时、每个未生成编辑栏目 18,000 字节和收尾 30 秒的预留。已核对 P5 对应的五个源码摘要，新建的本机隔离 PostgreSQL 18.4 经迁移及管理员 CLI 定义独立活动档案。无新增校准，Codex 暂缓。工作者 `t07_balance_retest`，配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh。

实测墙钟 266.542 秒，4 次派发均 HTTP 200，确认余额故障恢复。3 批首发覆盖 41 个分析键，21 个首过。首个返修批 6/6 通过，累计接受 27 个键。后续一个 14 键分析批出现 123 项条件证据适用范围错误，回包缺少支持相应引文的已选天气事实。返修合批以含收到值和逐键许可的整条问题生成根因键，将此批同一类问题拆为 7 次返修。紧凑剩余预计 2,206.500 秒，高于可用的 1,533.581 秒，终态 `edition-deadline`。编辑、Reviewer 及候选均为零。后续纠正同时处理证据展示和同根因返修组批。

4 次合计 384,193 输入、58,410 输出 tokens，缓存命中 212,352。外层 HTTP 请求体 1,034,651 字节，响应体 193,254 字节，提供方用时 250.834 秒。隔离库七个期刊表均为零，实例已停止。主代理核对私有正式回执，位于 `temp/t07-private/live-http-v5-0yEkNZOC/representative-report.json`，SHA-256 `c09915f9d04e371ecb1dec1e2438a96751f8a8abaa9114ea3c968c1dcef4fc9f`。A3 未满足。

### T07-P7 · 同根因返修合批与首次真实编辑

条件证据改为分别列出可直接选用的键和每个条件键所需的事实别名组，保留多条原件共同支持的情形。来自同次回包、同类证据范围的错误按共同根因合批，逐键保留原稿、问题、许可及修订额度。多键返修共用各块均已允许的目录项，每块其余目录项单列。精确回放 P6 的 14 键信封由 7 次返修降至 1 次，实际提示 242,697 字节，外层 HTTP 276,017 字节。沿用同版测量假设，紧凑剩余预计 1,438.500 秒，低于 P6 同一时点可用的 1,533.581 秒。

基线 `dbed6cd` 加六份源码与定向测试差异，经隔离 PostgreSQL 18.4、正式入口及原 `deepseek-flash` 文本串行配置重测。12 次实发均 HTTP 200，9 次初稿、3 次分析返修。68 个分析块全部通过，63 个首过、5 个返修通过，条件证据范围错误为零。正式编辑分 5、12、14 键三个批覆盖 31 栏，1 栏首过。运行墙钟 812.142 秒，另预留 30 秒。合计 912,839 输入、165,011 输出 tokens，缓存命中 8,064。

编辑回执重放绑定同版写作说明和全部实际信封。编辑自由文本重复了受控数值、时钟和物理判断，产生 48 项自由事实值和 39 项自由物理断言问题。另见头条主推冲突、未来写成已过和一处防御性尾句。头条输入明示了不符合版面主推规则的推荐别名，后续纠正将可写别名与现有校验等同，并明确数值、时态和物理判断应由引用片段生成。失败时紧凑剩余预计 1,269 秒，实际可用 987.865 秒，终态 `edition-deadline`，未实发正式 Reviewer，未成候选。隔离库七个期刊表均为零，实例已关闭。

29 项规划/编译测试及 3 项引擎定向测试通过，209 点回放两批，最大提示 250,178 字节。类型、定向 ESLint 和空白检查通过，历史南昌测试按需选项未启用。主代理核对七个受测文件及正式回执，报告位于 `temp/t07-private/live-http-v6-pQ41lvfS/representative-report.json`，SHA-256 `738d290336c32a9a091eec72ed62a52596aaaae6a6f105c0b297349c427a013b`。工作者 `t07_balance_retest`，配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，运行工具未报告实际档位。Codex 暂缓，A3 保持待验。

### T07-P8 · 编辑校准与整期响应超时

将编辑可写主张与现有编译授权绑定，头条的推荐选择限于整期主推，写作说明仍提供阅读上下文。提示明确通过受控引用生成事实、测值和窗口状态，自由文本承载具体拍摄动作。更新编辑提示与组上下文版本。离线重放 P7 原件，31 栏的编辑计划仍为 3 批、预计 819 秒，原测量与 30 秒收尾预留保持。

对 P7 中首过 0/5 的同一批保留输入进行一次隔离校准，正规 HTTPS 模型适配器实发 1 次且 HTTP 200，标题、导语、时间轴、动态目标及街拍建议全部首过，耗时 57.544 秒。100,001 输入、11,266 输出 tokens，无缓存命中。逐栏复核了受控时态、栏目职责和拍摄动作。跨栏建议重复仍需要在完整候选上验证。该记录属于校准。私有校准报告 SHA-256 `5b11f1ae2826f3b76acd43a59283594094eddb1a9e9bf004cc0f6ea743d31c9f`。

第五轮至第七轮沿用同一获准 `deepseek-flash` 文本串行配置。本轮经新建本机隔离 PostgreSQL、正式脚本及相同冻结样本运行。首个 14 键分析批用时估计 106.000 秒，实际在 154.024 秒派发截止处超时，收到 HTTP 200 响应头和 2 字节不完整响应体，用量未知。全轮墙钟 166.936 秒，结算进入 `censored-call-timing`，一次技术重派预约及零技术实发。余 1,633.200 秒时，离线重放显示即使沿用原耗时估计和零退避，保留完整正文、两次审查及收尾的剩余计划也需 1,739.500 秒，超 106.300 秒。编辑、Reviewer 和整期候选均为零。隔离库七个期刊表为零，实例已停止。

测试状态为 `4dbf213` 加五份源码与回归差异。32 项定向检查通过，含 209 点空间回放和多窗口替身审查。跨批修订测试在与校准并行时触及 40 秒上限，单独定向复跑以 38.870 秒通过。类型、定向 ESLint、空白检查通过。配置角色 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，实际工作者档位未提供。主代理核对受测文件清单和真实回执。私有报告位于 `temp/t07-private/live-http-v7-RtZoqXN9`，正式报告 SHA-256 `688763aa3fa4e5a3f1625753363a2b96359802b5bb93d9b231ecee4b9d68cf6c`，时限回放 SHA-256 `d88ea8e17e1d43a76afbcfd81d1c61a6ff411524a9e358ddc7308c8ce522c245`。T07 A3 仍待验。

### T07-P9 · 同配置重测与分析文案拒发

2026-11-21 北京时间，用户指定用现有 DeepSeek 配置跑一次整期、维持 30 分钟时限并等待终态，Codex 暂缓。在干净源码 `d80d36a` 使用新建回环 PostgreSQL 18.4、正式管理员 CLI 和 `scripts/journal-block-sample.ts --authorized-isolated-provider-run`。保持冻结多窗口样本、`deepseek-flash` 文本串行、P8 测量数据及 30 秒收尾预留，重绑隔离配置身份。执行一次正式运行。依据源码对应性沿用 P8 离线证据。

真实墙钟 187.112 秒。三次派发均 HTTP 200 且完成原因均为 `stop`，首稿覆盖 27 个分析键且通过 26 个。人像机会 `opportunity:fnv64:190d67b80dc0a2fc` 的初稿触发 `analysis-unobserved-surface`，唯一一次返修触发 `analysis-free-quantity`，终态 `block-repair-exhausted`。触发位置的离线回放与正式回执一致，湿路面表达的条件分句位于句中，改作独立句后该块通过，12 个同批合格键的回执保持相同。返修的构图术语「半身」因「半」命中自由数量规则，仅替换成「胸像」后该块通过。离线验证只用于解释两处拒发。返修前剩余计划 1,545.500 秒，可用 1,628.031 秒。正式编辑、Reviewer 和整期候选均为零。

实际 237,793 输入、36,646 输出 tokens，缓存命中 108,672 输入 tokens。提示、外层 HTTP 请求体和响应体累计为 580,652、640,769 和 123,989 字节。提供方耗时 170.324 秒，派发等待 3.290 秒。隔离库七个期刊表均为空且实例已停止。工作者 `t07_deepseek_v8`，配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，实际运行档位未报告。主代理核对正式回执和非发布检查。私有报告位于 `temp/t07-private/live-http-v8-hsR7ax4i`，正式报告 SHA-256 `43506fc2091ae2f0b6c16458539a54be3f7b8da5c9cab63ab40a160692edf000`，回放 SHA-256 `a0c95c137cff68ac09746e6efa9b53aefce838186b2aa1a54be09e97a7c2155c`。T07 A3 仍待验。

### T07-P10 · 新版发表规则和原样回放

用户确认新版分块日报只由提示词引导风格，事实、风险、必需内容和结构构成发表门槛。15 分钟为生成加终审的耗时目标，30 分钟为含收尾预留的硬上限。任务卡记录 T08 每小时更新的接入口径。

用新版常规编译器重放 P9 两份原始响应。句中地表条件和构图术语「半身」原文均通过，初稿同批 12 个合格键的原稿与片段摘要不变。错误天气百分比、错误钟点、未观测积水的无条件表述，以及独立出现的新观测断言均拒绝。离线回放证据 `temp/t07-private/a5-offline/replay-summary.json`，SHA-256 `e0a45d4c49c04b475b27c456341674302b70c95a93c14fa9afef97af5d6fc3db`。

分块回归核对缺栏目和风险冲突的拒绝、纯风格审查项不触发返修、可以定位的必需内容问题仅重开责任栏及原证明版本失效。按原配置和冻结样本估算初始预算为 1739.5 秒，包含 30 秒收尾预留和两次审查容量。此估算只作为实测前的容量检查。

定向测试串行复验七文件共通过 674 项，2 项可选历史/空间用例跳过。完整整期引擎套件通过 17 项，最终源码的风格、跨批时态返修和二次审查证明三个场景复验通过。`pnpm typecheck` 和 `git diff --check` 通过。工作者 `t07_publication_gates`，配置 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，实际工作者档位未报告。受测版本为 `bc14aa1`。

### T07-P11 · 新版发表规则下的 DeepSeek 整期实测

北京时间 2026-11-21 23:48:56 起，使用 `bc14aa1`、现有 `deepseek-flash` 文本串行配置和同一多窗口冻结样本。首次环境启动因本机 PostgreSQL 缺有效区域设置失败，未派发。设定有效区域后用新的回环 PostgreSQL 18.4 实例完成唯一一次真实运行。硬上限 1800 秒，预留 30 秒收尾。实测结束后七个期刊表均为空，隔离实例已停止。

真实墙钟 107.800 秒，首批一次 HTTP 200，结束原因 `stop`。14 个初稿键通过 2 个，其余 12 个共触发 14 次 `analysis-free-quantity`，未派发返修、编辑或 Reviewer，无可发表候选。重估时剩余 1692.324 秒，剩余工作预计 5049.500 秒，包括 28 个分析批、4 个分析修订批、9 个编辑批和两次审查预留，终态 `edition-deadline`。900 秒目标未取得有效候选证据。模型耗时 96.648 秒，输入／输出 107,261／18,968 tokens，缓存命中为 0。请求提示／外层 HTTP 请求／响应体为 260,812／287,813／63,157 字节。

拒发字段在正文重述相同理由内的结构化机会等级、能见度和窗口时长。正式报告和审计位于 `temp/t07-private/live-http-v9-QzcHacXI`，SHA-256 分别为 `f6f3186ee7edf05d202a221366178f9bbf82928943a87c988b7598bbb1ecfeb7` 与 `30139e225675c8170e42359b9497846b717e6f487acf964ce4dd6898299a0beb`。T07 A3、A5 的真实完整候选仍待验。

### T07-P12 · 已绑定数量复述的离线复验

分析编译与重验允许正文复述本段已经绑定的同一数量，并核对字段、范围、单位、精度和比较关系。范围改变后会重新验证。首次评估时总时长和剩余时长引用完全相同的区间时，两者可等值表达；窗口已经推进时，剩余时长据新的区间独立验证。提示词引导模型省略程序已经写出的数字。分析提示升为 v6、块校验升为 v3。

用正式编译入口原样回放 P11 首批，14/14 通过，含原先仅因数量复述被拒的 12 键。14 个原稿与片段摘要保持相同。11 项负例继续拒绝，涵盖错值、错字段、错单位、错时段、伪精度、错界限和跨段借用依据。P9 两份原样回放继续通过。五个定向文件通过 631 项，1 项可选历史用例跳过；`pnpm typecheck` 与 `git diff --check` 通过。依据位于 `temp/t07-private/a5-quantity/replay-v9.json`，SHA-256 `f52a24e53d47c4c0037261f1affb615cab484b0a8c634fd73fae280e8facb2b2`。该修正获得离线证据，获准的一次真实实测终态见 P11。

### T07-P13 · 数量修正后 DeepSeek 整期重测

北京时间 2026-11-23 16:25:25 起，用 `53ac20c`、现有 `deepseek-flash` 文本串行配置、同一多窗口冻结样本与 30 秒收尾预留执行一次。95 个受测源码和样本文件指纹前后一致。隔离 PostgreSQL 18.4 的七个期刊表均为空，实例已停止。

墙钟 782.246 秒，13 次调用均 HTTP 200，结束原因均为 `stop`。68 个分析块在 532.430 秒时完成装配，62 个首过、6 个返修通过。31 个编辑初稿全部收到，11 个首过。首次编辑返修覆盖 6 栏，4 栏通过，2 栏耗尽块级返修额度，另有 14 栏未发返修。终态 `block-repair-exhausted`，无完整候选或 Reviewer。首轮编辑返修前剩 1081.473 秒，剩余时间估算 945 秒，包含 30 秒收尾。900 秒生成与终审目标仍待真实候选验证。

终止原因定位至两个规则：蓝调城市栏的「不再作为出发目标」被当成邀请读者赶去已过时段；时间轴的「城市轮廓与雨面反光同时段出现时」被当成已发生的地表观测。实测报告位于 `temp/t07-private/live-http-v10-HOMK8RIh`，正式报告及核对摘要 SHA-256 分别为 `34bae4858725235719611b339e502ad1dc0fc86e95a7c8ed979c8f41f1a559e9`、`89af41768a0afdfb78cbc2d22e96127be747884e9d097254b3265f0103fdcb15`。提供方 751.795 秒，输入／输出 1,005,425／150,617 tokens，缓存命中 8,064。T07 A3 与 A5 保持待验。

### T07-P14 · 编辑否定和条件句原样复验

新版校验 v4 能识别已取消的出发动作，以及以具体动作接续的地表条件。真实出发邀请、风险户外行动和独立观测断言仍须通过既有事实与资格校验。复建第十轮的 68 个分析块、融合与同版写作说明，经正式编译原样回放首次编辑返修，6/6 通过，6 栏原稿和片段摘要不变。7 个篡改或肯定式负例仍被拦截。

初稿审读另外 14 个尚未返修的栏目，确认 6 栏为误拦、3 栏有实质问题、5 栏两类并存。反复命中的问题还包括正文复述已绑定钟点和插入事实片段后误判对主推时段的说明。这些栏目没有真实返修结果。分类见 `temp/t07-private/a5-editorial/unattempted-initial-review.json`，SHA-256 `c5d88824290741449af4fb163005da6062d47b1b10251dd9fd8244b9a422be56`。

编译与旧版生成定向测试 50 项通过、1 项可选历史用例跳过。最终受测源码的 3 项受影响用例、`pnpm typecheck` 和 `git diff --check` 通过。原样复验报告 `temp/t07-private/a5-editorial/replay-v10.json`，SHA-256 `3bc07c29922c6f4bcf4630caab461a54866091bbbdcb0307c150d7e1271e183a`。该修正为离线证据。

### T07-P15 · 正文含义交由终审模型

用户明确要求删除新版程序对生成文字的语义判断。取消新版初稿、返修与整期复验中针对否定、时态、出发动作、风险含义、条件地表和自由数量的文案拦截。保留程序对结构、覆盖、容量、可安全消费文本、结构化数量、引用范围和发布资格的校验。`journal-review-v3` 在同一有界请求中读取栏目短文、全文和公开分析理由，报告绑定原文、责任块、冻结依据和最终版本。

按原样离线回放第十轮，31 栏初稿和 6 栏返修原文均通过结构化编译，公开终审请求完整覆盖 31 栏短文、全文和 67 个分析理由。分析初稿 65/68 通过，其余 3 块因结构化证据作用域拒绝；原始 6 块分析返修通过。两轮计划提示大小为 159,113 与 253,453 字节，低于 262,144 字节，含原 30 秒收尾预留的实测期限合同不变。容量预检及新增公开理由包络见 `temp/t07-private/a5-editorial/a6-replay-summary.json`，SHA-256 `bd172b4fd4aa27a53c3a6ab33187c2e15b3e515c0f2776158e77ae47a09cf972`。下一次隔离测量可用同目录 `representative-v3-measurement-template.json` 重绑配置身份。此处为离线包络及原件回放。

定向模拟终审覆盖分析问题与栏目问题的局部修订、无变化依赖的原稿重编，以及结构化选择变化时只重开受影响栏目。编译和计划 33 项通过、2 项可选历史用例跳过；数量协议 54 项通过。19 个当前整期引擎场景经组合运行和定向复验通过，其中一项受并行负载影响超时后单独通过。类型检查、定向 ESLint、差异检查通过。本次未调用真实模型，T07 整期真实终审仍待验。

### T07-P16 · 存稿单次真实终审

2026-11-23 17:30:47（北京时间），按用户授权，用现有 `deepseek-flash` 文本配置对第十轮原稿和已存返修重组稿执行一次 `journal-review-v3`。源码 `823f31f`，正式编译器及调用适配器，隔离回环 PostgreSQL 18.4，31 栏短文和全文及 67 个公开分析理由。实际提示 129,522 字节、HTTP 请求体 140,082 字节，与 P15 离线预检相同。单次授权和派发，初稿及返修调用均为零。

墙钟 180.037 秒，提供方计时 179.807 秒。收到 HTTP 200 响应头，截止时仅收到 2 字节未完成响应体，终态 `SITE_MODEL_TIMEOUT`，用量未知。没有可解析的模型终审回执、通过证明或退回清单。该结果仅验证了存稿在新版协议下的真实终审派发与超时，T07 仍待取得完整终审。隔离库七个期刊表均为空，实例已停止。`temp/t07-private/live-review-v3-Ej6K6GHm` 的请求快照与回执 SHA-256 为 `376aed690b4da578183ee3a81cb386faf0602da5058d0bb6385294dd1635d5bd` 与 `f5c90c7842a7ba022d4c18d25dfccb874b753f9dca47ebc5626391d3c2919223`。
