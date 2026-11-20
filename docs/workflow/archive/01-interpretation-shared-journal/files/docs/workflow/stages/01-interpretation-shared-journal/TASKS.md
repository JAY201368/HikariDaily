# 摄影解释层与共享日刊任务

主代理维护本账本和全部共享文档。每卡采用全新worker，单worker单任务，禁止递归派发。阶段与需求见 [REQUIREMENTS](<REQUIREMENTS.md>)。派发授权见[当前执行边界](<../../../../../../../current.md>)，状态由PROGRESS与验收证据管理。

## 派发与验证约定

- 卡中的目录为模块所有权，测试范围随明确契约收窄。新路径为预定实现位置，派发前由主代理在架构中固定公共类型/路由、精确文件、已有改动及相邻所有者。所有共享文档由主代理据worker报告更新。
- T01之后的卡均以其已接受的技术合同为入口。若必要字段、算法输入、预算或产品决策未落实，相关卡继续等待。任务不得以默认值掩盖缺口。
- 全局按现有代码入口兼容，保留旧schema/存量数据迁移路径、显式fixture、未知、真实来源和风险。范围排除原型、无关功能、外部发布、付费开通与共享工作流文档。
- L0检查文档diff/路径。L1运行定向行为检查。L2补相关类型检查。L3补隔离数据库、安全和并发检查。浏览器只用于相关桌面交互。复用仍有效证据，主代理不因接手重复全套验证。
- 新测试仅覆盖现有测试遗漏的具体回归。下列新功能检查在卡内实现后，记录实际文件/命令。已有定向入口列出可复用位置。真实响应和人工检查记录时间、输入和版本。

### [x] T01 — 核实运行条件并形成可实施合同

**Dependencies:** None
**Worker:** spec-worker-astra-high
**Routing rationale:** 气象字段、物理方法、历史观测、Serverless运行与公共模型预算存在相互约束，需要跨来源综合，适合Astra high。配置拟用gpt-6-astra/high，派发时复核。
**Requirements:** [I01/I04/I06–I09/I13/I14](<REQUIREMENTS.md>)，设计§2/4/9/10及spec§13。
**Scope:** 只读调查现有providers/source-loader/photography、workspace transport/credentials/db、计划存储和正式前端调用关系。读取公开官方资料并做授权内低量只读探测。输出完整调查报告及建议合同到worker报告，由主代理写入架构/决策和任务卡。实际源码、数据库、部署配置和产品内容不在本卡写入范围。
**Behavior:** 输入为确认设计、源码与可用环境。返回逐字段来源表、研究方法及输入近似、观测配对/筛选/划分方案、站点模型配置与预算方案、持久状态/事务/调度方案、公共schema兼容与能力路由合同。记录实际可用环境，不输出凭证。核实常用地点的维护来源与三天活跃语义。需要产品决定时提交具体选项和影响。
**Boundaries:** 免费只读探测遵守实际条款/额度。无密钥、额度未知、下载鉴权或网络失败时记录具体阻塞与受影响任务。付费模型调用和外部资源启用取得已有或新增明确授权。原始数据大批量下载、观测标注、模型运行、产品实现分别归后续卡。本卡并发为独立只读，不修改共享状态。
**Acceptance:**
- A1. 补充字段的官方定义及可获取响应、模型原生/派生、起报可得性、网格/单位/时序、覆盖、限额、延迟和必要原始产品需求逐项核实，失败项有明确去向。
- A2. 可复现模型/融合接口、发布事务和重试状态、计划操作类型/版本、旧调用方兼容以及技术决策草案完整。主代理已将可决定合同写入当前架构，产品/授权缺项已显式标记。
- A3. 公共模型、预算、调度宿主、持久存储、观测许可/取样与评估方法的证据及可执行验证方案可追溯。受阻的下游卡有具体解除条件。
**Verification:** L1调查。A1使用官方原始文档与最小真实请求的脱敏结果。A2源码调用链检查和主代理合同审查。A3官方配额/运行文档、可用配置状态和方案检查。本卡不跑应用全套测试。外部核验失败不得标记该项通过。

**Evidence:** [T01-E1](<ACCEPTANCE.md#t01-e1--运行条件与技术合同调查>)，只读核验与主代理合同落实完成，真实推理/宿主/历史观测缺口保留对应下游验收。

### [x] T02 — 增强天气证据与版本化数据合同

**Dependencies:** T01
**Worker:** spec-worker-sol-high
**Routing rationale:** 多源数据和时序对齐跨越provider、缓存及公开schema，错误会污染所有模型，采用gpt-6.1-sol/high。
**Requirements:** [I01/I14](<REQUIREMENTS.md>)，设计§2，spec§4/5/13.1。
**Scope:** src/server/providers、src/server/source-loader、src/server/cache相关键/记录，src/domain/normalization、schemas、types中的天气证据合同及对应来源测试。冻结新证据/模型结果公共类型，供下游引用。
**Behavior:** 由现有loadSources及新增后台证据加载入口接收解析后的地点、日期/时段，返回GFS压力云/高度、CAMS AOD、适用辐射及既有天气。每项保留真实模型、三种时间、单位、网格、粒度、派生、来源关联及稳定证据ID。旧简报调用方保持可读，缓存按字段/模型/版本隔离。
**Boundaries:** 乱序、漏层、缺网格、单位不符、跨日、非覆盖日期、旧值与分歧独立处理。missing保持null/unknown，禁止同源当独立佐证。单源故障保留其他源，原有MET条件和请求预算在前台路径保持有效。后台预算按T01合同执行，取消/重试遵守源时效。
**Acceptance:**
- A1. 全部确认字段通过正常源加载路径到达领域证据，保存真实响应与耗时/覆盖记录。缓存与旧schema兼容有证明。
- A2. 错位、缺项、旧值、派生和共享上游按合同输出。字段状态和真实时间可由详情/模型追溯。
- A3. 新旧请求、缓存命中、失败与取消路径可运行，真实字段验证及单位/时间适配完整。
**Verification:** L2。A1/A2定向weather-sources、sunset-source、schemas、source-loader测试及新增压力层/AOD/辐射回归。A3 source-graph/缓存定向检查、pnpm typecheck和最小真实provider请求。真实覆盖证据独立记录，复用T01仍适用响应。

**Evidence:** [T02-E1](<ACCEPTANCE.md>)，主代理审查、定向行为证据及交汇类型检查通过。


### [x] T02A — 保留历史预报的通用均值与累计区间

**Dependencies:** T02, T04
**Worker:** spec-worker-sol-high
**Routing rationale:** 历史真实数据揭示跨证据schema、归一化与模型消费的区间合同缺口，需保持时间与风险语义，采用gpt-6.1-sol/high的新worker。
**Requirements:** [I01/I03/I13/I14](<REQUIREMENTS.md>)，设计§2/3/9.2。属于既定真实原生时间粒度和观测配对范围。
**Scope:** src/domain/schemas/evidence.ts、normalization/evidence.ts、photography/evidence-sampling/light/windows/opportunities/analysis及必要类型、src/server/cache/evidence-key和证据定向测试。与T03 scripts/research文件独立，T03负责研究数据适配。
**Behavior:** temporalSemantics增加interval-mean/interval-sum，要求真实validRange和对应结束validTime，保存单位、原生与输出步长。覆盖、读取、均值配对和比较按实际区间处理。3/6小时辐射可作为该区间均值分析，窗口保留实际天气时间覆盖。累计降水不均摊为小时值。
**Boundaries:** 跨日原始区间可保留并对请求范围裁剪覆盖，数值不能因裁剪而缩放。不同长度/边界区间不混合。同源辐射配对必须同区间。长累计不能进入每小时降水风险或目标强度判据，缺小时量时标资格未知，保留其他已知风险。长累计分歧不能套小时阈值，记录实际可比较差值及未标定状态。现有hourly/instant与旧Briefing路径兼容。
**Acceptance:**
- A1. 真实3/6小时均值、累计、跨日和部分相交区间可通过schema并保留原值/原范围/来源。
- A2. 光线均值配对、覆盖与窗口不伪造小时粒度，长累计的小时风险/强度维持未知，已知危险仍阻断。
- A3. 同实际区间比较、不同区间隔离及既有hourly路径有回归，T03获得可调用适配合同。
**Verification:** L2。A1证据schema/coverage定向检查和T03实际GRIB元数据例；A2模型采样/光线/资格测试；A3比较/旧hourly回归与pnpm typecheck。复用T02真实API响应，新增区间证据不重复天气请求。

**Evidence:** [T02A-E1](<ACCEPTANCE.md>)，实际GRIB区间摘录、74项定向测试与类型检查通过，主代理已接受。

### [x] T03 — 建立可复查观测与历史预报案例集

**Dependencies:** T01, T02
**Worker:** spec-worker-sol-high
**Routing rationale:** 历史预报与影像标注需要防止时间泄漏并正确适配输入，采用gpt-6.1-sol/high。
**Requirements:** [I13/I14](<REQUIREMENTS.md>)，设计§9.2。
**Scope:** 新增scripts/interpretation-evaluation下的数据准备程序、research/interpretation下的清单/标注/许可与数据格式，相关定向测试。大体积原始影像放本机数据目录，通过清单和摘要定位，派发时确定可提交小型样本的许可。
**Behavior:** 接收T01确认的Eye2Sky站点/日期范围和历史GFS来源，筛选缺帧、曝光切换/欠曝、遮挡与视野，保存校准/地平线掩罩及发生、强弱、方向、范围、时段标注。预报配对保留起报、有效时间和提前量，观测发生前已发布。固定校准和独立评估清单，保留正负例及筛除理由。全窗与连续可判区间标签分开，区间筛选在模型评估前冻结，定量单位遵循ARCHITECTURE的T03可观测范围合同。
**Boundaries:** 下载可重试且按摘要去重，缺失/损坏样本有状态。版权与访问限制如实处理。样本规模与标签判据先由T01报告并经主代理确定，再执行采集。独立集冻结后调参不得读取其结果。数据不足反馈主代理扩充本阶段样本，完整定量交付保留。
**Acceptance:**
- A1. 可复查样本/标注清单包含站点日期、来源许可、质量筛选、相机视野及正负例。人工检查标签依据。
- A2. 所有配对预报的起报早于观测，原始输入、有效时间、提前量、适配差异齐全。
- A3. 校准/独立集按日期/站点隔离且可重建，失败下载与排除样本可追踪。
**Verification:** L2数据。A1影像与元数据人工抽查。A2时间配对和输入适配定向测试。A3清单重建、摘要与分组泄漏检查。记录实际样本数、地域和覆盖。数据准备程序的试运行范围与下载成本明确。

**Evidence:** [T03-E1](<ACCEPTANCE.md>)，64站点日/84区间、真实209点历史输入、22项研究检查及正式schema/摘要通过，代码30a8c11。

### [x] T04 — 实现光线、摄影机会与统一窗口语义

**Dependencies:** T02
**Worker:** spec-worker-sol-high
**Routing rationale:** 三题材目标、风险资格及进行中/未来窗口跨多模块，采用gpt-6.1-sol/high。
**Requirements:** [I02/I03/I14](<REQUIREMENTS.md>)，设计§3.1/3.3，spec§6.1–6.3。
**Scope:** src/domain/photography中light/hour-light/genre/windows及纯函数组合，src/content/interpret中相应确定性表达，相关单元测试。晚霞模型由T05负责，公共类型通过主代理协调。
**Behavior:** 显式输入证据、太阳、摄影目标和now，输出光线分项、三题材不同画面机会、候选/主推/等待/已过窗口及依据和版本。进行中显示剩余时长，天文窗口保留起止，天气保持原生粒度。同一筛选供推荐、小时标记和文字使用。
**Boundaries:** 雷暴、降水、风及冻雨沿用spec§6.2明确风险门槛。无机会、短窗、跨午夜、无日出日落、数据缺失、源分歧输出可用分项及明确状态。雨天机会在满足风险资格时可进入推荐。纯函数无I/O、隐式时钟或并发写状态。
**Acceptance:**
- A1. 三题材按具体画面目标给出可复现机会，直射/漫射、反差、通透和变化有对应证据。
- A2. 未来/进行中/已结束、多窗口、等待和天文范围在所有结构化输出中一致。
- A3. 风险不可被分数覆盖，雨天、未知及边界案例通过。基础版文案符合红线。
**Verification:** L2。A1 photography-modules及目标机会定向检查。A2 time、interpret-temporal和窗口测试。A3 photography风险、interpret-consistency/wording定向测试与人工语义检查。pnpm typecheck。

**Evidence:** [T04-E1](<ACCEPTANCE.md>)，目标模型、风险/时段回归、审查修正与类型检查通过，参数等待T09实证校准。

### [x] T04A — 正确选择北京时间日内的跨时区太阳事件

**Dependencies:** T04
**Worker:** spec-worker-sol-medium
**Routing rationale:** 已复现的相邻太阳周期选择错误，修复范围限定太阳函数、schema和定向回归，采用gpt-6.1-sol/medium。
**Requirements:** [I02/I03/I13/I14](<REQUIREMENTS.md>)，产品北京时间、完整天文范围及德国观测评估。
**Scope:** src/domain/solar/index.ts、src/domain/schemas/index.ts太阳范围校验、tests/unit/solar.test.ts及必要solar fixture/evidence-photography回归，另含evidence-windows/light/analysis对完整occurrences的消费与匹配。
**Behavior:** 从覆盖目标北京时间日的相邻太阳周期选择实际日出/日落，按各自周期配对晨/昏范围，完整保留与目标日相交的天文范围。日期始终Asia/Shanghai，观测原UTC/当地日期保持独立。中国既有结果及正常入口兼容。SolarEvents可选occurrences保留全部实际事件/范围，兼容单字段按ARCHITECTURE合同选主事件。
**Boundaries:** 不得强制同一北京时间日内先日出后日落。各晨/昏组内部顺序校验，避免跨周期拼接。无事件/极昼夜/无效坐标保留未知。跨午夜范围保留完整原范围并据实际相交判断归属，不能为通过schema裁剪天文范围或移日期。明确海平面SunCalc与研究相机高度Astral的输入差异。
**Acceptance:**
- A1. 德国2022-04-02晚霞对应北京时间4/3的实际日落/昏光由正式函数返回，T04正常分析入口可用。
- A2. 中国已有分钟级回归保持，相邻周期、跨午夜范围、先日落后日出、极地与无效输入有定向证明。
- A3. Briefing太阳校验接受实际相交天文范围，拒绝无关日期/倒置区间；T03/T05取得同一接口。
**Verification:** L2。复用既有solar城市fixture，新增德国实际太阳周期及跨日回归，太阳/evidence-photography/schema相关定向测试与pnpm typecheck。无天气请求/浏览器/build。

**Evidence:** [T04A-E1](<ACCEPTANCE.md>)，相邻太阳周期、完整事件数组、旧记录兼容及定向检查通过，代码3f807e7。

### [x] T05 — 实现可复现的自建晚霞物理模型

**Dependencies:** T02, T02A, T04, T04A
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 多层云几何、双路径消光、空间时序及缺失传播耦合，采用gpt-6.1-sol/xhigh。
**Requirements:** [I03/I04/I14](<REQUIREMENTS.md>)，设计§4，spec§6.4。
**Scope:** src/domain/photography/sunset-physics/新增纯物理模块、photography/index.ts导出、src/content/interpret/sunset-words.ts及必要新表达模块，晚霞定向测试和方法注释。现有sunset.ts/sunset-input.ts作为冻结基线，精确新入口/基线/采样合同见ARCHITECTURE的T05节。
**Behavior:** 从T02证据计算太阳到各云层与云到观察者的几何、遮挡、瑞利/气溶胶消光，综合可见方向和完整有效序列输出霞色表现、五档等级、方向、范围、峰值与整体关系、等待窗口和分项解释。近似与参数进入版本化模型记录。
**Boundaries:** 柱积分AOD的高度近似、缺层/缺时段、旧值、来源冲突及无有效太阳几何按输入覆盖处理。未知独立于最低档。部分可用分项保留，禁止用局部最优值代替整体持续性。日落后窗口仍有效时继续推荐。纯函数保持确定性。
**Acceptance:**
- A1. 方法来源与每个近似可追溯，双路径、多层、方向/范围和序列实际参与计算，输入版本相同结果可复现。
- A2. 至少五档及未知、等待价值、强弱、方向/范围和真实评价窗口完整输出。
- A3. 缺失/错位/遮挡/消光/序列边界与基线接口可验证，提供T09校准入口。
**Verification:** L2。A1公式与量纲人工检查、确定性与合成几何用例。A2/A3定向sunset-spatial和新增物理边界测试、pnpm typecheck。定量观测由T09验收。

**Evidence:** [T05-E1](<ACCEPTANCE.md>)，双路径/完整时空积分、缺层传播、窗口/表达及28项定向证据通过，代码0e727bf。

### [x] T06 — 接入站点公共模型配置与安全调用

**Dependencies:** T01, T02
**Worker:** spec-worker-sol-high
**Routing rationale:** 公共/账户凭证归属、SSRF和撤销直接影响安全，采用gpt-6.1-sol/high。
**Requirements:** [I06/I07/I14](<REQUIREMENTS.md>)，设计§5，spec§13.2/13.4。
**Scope:** 新增src/server/journal/model配置与可切换调用适配，默认Codex订阅gpt-6-luna/max。复用src/server/workspace的endpoint/transport/credentials/inflight时仅修改必要提取点，.env.example中的无密钥配置说明，相关安全测试。另拥有迁移019_site_inference_configs.sql、scripts/journal-model-config.ts及必要package脚本；站点配置和调用精确边界见ARCHITECTURE的T06节。
**Behavior:** 接受仅服务端站点配置、明确配置版本和预算，通过T01核实的Codex订阅运行环境或所选OpenAI兼容Chat Completions适配器调用。返回结构化输出、用量、耗时与错误状态。配置读取仅返回状态/遮罩。公共任务按站点配置撤销。账户模型沿用原归属、加密、撤销行为。
**Boundaries:** HTTPS主机/端口/路径、DNS/实际连接、重定向和内嵌凭证沿用安全校验。超时、取消、无配置、额度耗尽、配置更新/删除及迟到响应均按版本检查，凭证不进入日志/提示/客户端。付费试调用使用获准预算。
**Acceptance:**
- A1. 指定Codex订阅gpt-6-luna/max可真实受控调用并记录实际能力/用量/时长，配置可切换。站点总用量无上限，单次超时和有限修正生效。
- A2. 公共与账户配置权限/生命周期隔离。撤销与迟到结果检查成立，账户既有调用可用。
- A3. SSRF、重定向、凭证泄漏和未授权访问的定向安全用例通过。
**Verification:** L3。A1获准的最小真实模型调用。A2/A3 workspace-transport/foundation相关测试及公共配置回归、日志/响应脱敏检查、pnpm typecheck。无真实调用条件保留A1待验。

**Evidence:** [T06-E1](<ACCEPTANCE.md>)，站点配置、持久无工具运行器、真实订阅调用与定向安全证据通过。

### [x] T06A — 保留失败调用已返回的执行用量

**Dependencies:** T06
**Worker:** spec-worker-sol-medium
**Routing rationale:** T08接入复现结构校验失败丢弃已返回用量，修正限定错误元数据与现有服务边界，采用gpt-6.1-sol/medium。
**Requirements:** [I06/I07/I14](<REQUIREMENTS.md>)，设计§5的生成任务用量与安全记录。
**Scope:** src/server/journal/model/index.ts、errors.ts及必要专属类型，tests/contracts/journal-model.test.ts与模块README相关说明。不改supervisor/认证/账户传输/配置及T08目录。
**Behavior:** SiteModelError向受信服务端调用方提供可选execution安全元数据，与StructuredResult除output之外的记录一致。已取得的provider用量、模型回报、耗时与版本在输出JSON/schema错误、输出预算或响应后配置失效时仍保留。未取得字段保持null。
**Boundaries:** 原code/currentVersion与撤销/取消优先级不变，无额外调用或重试。元数据严格限于安全字段，排除原始响应、生成正文、提示、路径、凭据和上游错误详情。正常成功返回向后兼容，HTTP/CLI均使用相同记录语义。
**Acceptance:**
- A1. 成功响应经过结构/预算检查失败时仍记录真实已知用量和耗时，未知字段不编造。
- A2. 配置撤销/取消及错误脱敏语义保留，不把被拒绝正文附到错误对象。
- A3. T08能够稳定读取execution，既有成功调用及旧错误调用方兼容。
**Verification:** L2与相关安全回归。定向journal-model检查模拟CLI/HTTP的有效用量与无效输出、撤销、预算和未知元数据，diff/脱敏检查；类型交汇检查与T08协调。复用T06原传输/进程证据，无额外真实付费调用。

**Evidence:** [T06A-E1](<ACCEPTANCE.md>)，25项隔离model检查及交汇typecheck通过，代码9cf4dee。

### [x] T07 — 建立共享期刊持久存储与原子状态转换

**Dependencies:** T01, T02, T06
**Worker:** spec-worker-sol-high
**Routing rationale:** 迁移、原子发布、幂等与恢复需要数据库一致性保证，采用gpt-6.1-sol/high。
**Requirements:** [I07/I08/I09/I14](<REQUIREMENTS.md>)，设计§6，spec§13.2–13.4。
**Scope:** 新增src/server/journal/store与持久任务模块、src/server/workspace/migrations/020_journal.sql迁移、必要db/migrate注册点、期刊存储定向测试。019由T06站点配置使用，020在派发时再次检查，不覆盖现有迁移。
**Behavior:** 持久保存活跃地点、检查记录、任务/租约/尝试、版本化证据/生成元数据与不可变期刊快照，维护地点/北京时间日期的当前发布指针。地点/日期/期次去重。事务或比较交换校验期次、配置与证据版本后切换指针。保存内容生成/天气检查/发布时间。
**Boundaries:** 并发首访、重复调度、进程退出、租约过期、重试及跨日可恢复。旧任务不能覆盖新版本。公共记录排除私人内容/密钥，既有账户表及资料保留。恢复进入隔离环境，账户删除/撤销不得由备份重放复活。无数据库返回明确存储状态供基础版读取。
**Acceptance:**
- A1. 新旧数据库均能应用新增迁移，去重、租约恢复与原子发布在真实隔离库有效。
- A2. 迟到/旧版本/失效配置拒绝发布。公共表及输出无私人数据或凭证。
- A3. 失败回滚、重复迁移、恢复和既有账户/计划数据兼容可验证。
**Verification:** L3。A1/A2隔离PostgreSQL并发/故障注入测试。A3迁移重复应用与恢复检查、受影响workspace/planner测试、pnpm typecheck。使用HIKARI_TEST_DATABASE_URL的独立测试库，记录实际命令和数据库版本。

**Evidence:** [T07-E1](<ACCEPTANCE.md>)，真实隔离数据库65项存储/兼容证据、交汇typecheck及主库020迁移通过，代码4ed0a5a。

### [x] T07A — 持久保存生成分析与发布绑定

**Dependencies:** T07
**Worker:** spec-worker-sol-high
**Routing rationale:** 独立分析产物涉及事务、不可变摘要、旧数据及隔离恢复兼容，采用gpt-6.1-sol/high。
**Requirements:** [I05/I06/I09/I14](<REQUIREMENTS.md>)，设计§5/6中模型、AI、融合、提示与检查可追溯要求。
**Scope:** src/server/journal/store/、新增021迁移、tests/contracts/journal-store.test.ts及必要专属恢复测试。已有020不可改写。生成审计业务schema由T08定义，禁止修改其generation/fusion/content目录。共享文档归主代理。
**Behavior:** createJournalStore增加可选受信generationAnalysisSchema，saveCandidate(lease, body, metadata, generationAnalysis?)增加第四参。配置schema时必须提供对应产物，与候选在同事务保存不可变记录，绑定job/fence/evidence与摘要。发布绑定generationAnalysisDigest，正常read只返回该摘要，getGenerationAnalysis(digest)为服务端可信读取。未配置的旧调用方与旧期次兼容，缺产物显式null。产物引用原证据，不要求重复完整天气/物理数据。失败生成通过saveGenerationAnalysis(lease, analysis)在有效generate租约保存一次不可变审计，candidateDigest:null，不造候选；同fence不可从失败升级成功，重试以新fence记录。
**Boundaries:** 相同候选/产物幂等，冲突产物拒绝；事务失败无半成品，旧租约不可写。公共数据安全检查适用于产物。备份导出包含完整新产物与绑定，必要时升级v2并支持旧v1导入，严格验证摘要及引用关系。失败产物恢复须验证job/历史attempt/evidence和同fence无候选，历史fence可早于job当前fence。恢复继续隔离、当前权限判断与任务superseded规则。旧无产物期次不能被描述为具备新审计。
**Acceptance:**
- A1. 正常保存/验证/发布/读取及可信审计读取具有同一不可变摘要与证据绑定，普通读取保持紧凑，严格schema必填生效；失败无候选也保留已发生用量。
- A2. 重复、冲突、事务回滚、租约失效、摘要或引用篡改按合同拒绝，旧调用方/旧期次显式null兼容。
- A3. 021可重复应用，v2导出/隔离恢复保留产物并验证关系，v1恢复兼容，既有权限与旧任务保护不回退。
**Verification:** L3定向持久检查。隔离数据库覆盖A1–A3及既有journal-store回归，迁移重复应用、恢复篡改检查；主代理审查事务/普通读取路径。与T08协调一次类型交汇检查，复用T07未变权限与其他业务证据，无真实模型调用。

**Evidence:** [T07A-E1](<ACCEPTANCE.md>)，36项隔离存储检查、T08联合typecheck及主库021迁移通过，代码6210dbd。

### [x] T08 — 实现AI融合、整期编辑和发布前检查图

**Dependencies:** T04, T05, T06, T06A, T07, T07A
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 多节点图、事实引用、融合权限、知识有效性和有界修正耦合，采用gpt-6.1-sol/xhigh。
**Requirements:** [I05/I06/I07/I14](<REQUIREMENTS.md>)，设计§3.2/5/7.3，spec§13.1/13.2。
**Scope:** 新增src/server/journal生成graph/nodes、src/domain/photography融合模块、公共知识检索适配及src/content整期基础版/提示。复用现有briefing-service能力与workspace knowledge/transport。相关图、融合和语义检查测试。具体所有权为新增journal/generation/及其contracts/store适配、photography/fusion/、content/journal/和专属测试；已有model/store、旧Briefing及前端保持独立任务边界。
**Behavior:** 输入同一证据快照、确定性模型、知识版本与站点配置，执行知识筛选→AI分析→程序融合→日刊编辑→事实/语义检查，输出完整可发布候选或明确失败/基础版。保存模型与AI结果、权重、调整理由、版本、知识引用、提示、用量和检查状态。短段与全文共同生成且独立可读。
**Boundaries:** 物理权重和调整上限强制执行，风险资格及天气/太阳/缺失事实不可被改写。知识不适用/撤回、恶意外部文本、模型格式错误、重复调用、超预算、取消与配置撤销均受约束。修正次数有界，未通过检查不发布。公共上下文不包含账户计划/图片/Key。
**Acceptance:**
- A1. 实际LangGraph节点通过正常生成入口运行，整期全部设计内容及版本/用量齐全。融合参数改变可观察结果。
- A2. 事实引用、时段、知识适用性、风险、缺失、融合边界、短全文和各出口一致性及文案红线可检查。失败返回有用基础版。
- A3. 知识修订/撤回、配置失效、超预算、外部注入与生成失败阻断错误候选，调用边界保持隔离。
**Verification:** L2并补L3相关安全边界。A1图执行/融合定向测试与一次获准真实生成。A2语义校验回归和真实整期人工阅读。A3配置/知识撤回与注入测试、pnpm typecheck。T06凭证传输证据未变时复用。

**Evidence:** [T08-E1](<ACCEPTANCE.md>)，31项单元、2项隔离生成存储、typecheck、真实三调用及终稿/持久审计通过，代码ec5229c。

### [x] T08A — 修正完整空间证据的引用范围与数值校验

**Dependencies:** T08, T06B
**Worker:** spec-worker-sol-high
**Routing rationale:** E6定位为已实现数量resolver与公开提示/纠错元数据的局部合同缺口，保留E5数值语义，由全新gpt-6.1-sol/high完成完整单位映射、精确错误反馈和兼容验证。
**Requirements:** [I01/I05/I06/I14](<REQUIREMENTS.md>)，完整空间输入经正常分析与发布检查。
**Scope:** src/server/journal/generation/{evidence,validation,aliases,contracts}.ts、必要数量语义helper及service.ts、src/content/journal/prompts.ts的引用/数值说明、对应generation单元/fixture及README。T09研究脚本/参数/原审计只读；共享记录归主代理。
**Behavior:** T09真实209点分析发现summary把本地与远点同字段合为sN，机会引用该组被本地范围校验拒绝。修正摘要/引用合同使程序提供的本地事实可由合法本地引用支持，远点保留真实空间范围；核对模型已给出的能见度单位换算表述被unsupported-number拒绝的原因，统一事实与数值允许规则。通过冻结原响应离线复验与正常多点入口回归确认，保留真实不相关引用及违规文案拒绝。
**Boundaries:** 不放宽任意跨点/时段引用、不编造数值、不删除必要空间证据。新生成提示/校验版本可追溯，历史审计可读且不改变摘要，原失败不可重标成成功。没有完整正常成功证据前不重启整批AI。真实运行由T09继续，修复worker只读原审计并使用mock/离线验证。
**Acceptance:**
- A1. 完整多点正常入口中，观察者机会和日刊事实有清楚可用的本地支持组，远程空间支持仍完整，引用错点/错时段/不相关字段继续拒绝。
- A2. 正常模型提供的单位换算与精度表达通过一致的数字核对，虚构数值与无依据的确定断言继续拒绝；已知真实免责声明继续失败。
- A3. 真实原响应复验逐项报告实现误报与模型实际错误；旧提示/审计保留，新版本、预算、修正上限、存储摘要兼容有定向证据。
**Verification:** L2。冻结真实响应离线复验、正常多点模型/生成及错误边界单元测试、pnpm typecheck、git diff --check。无新模型/天气调用、数据库、浏览器或无关全套。
**Evidence:** [T08A-E1](<ACCEPTANCE.md>)，代码8f68f4b，49项定向检查、typecheck、两例完整209点mock与旧审计原样离线重验。真实新版调用由T09补证。
**Reopened and accepted:** T08A-E2已接受，代码1f03ab7，52项定向、最终联合typecheck、r6完整空间及旧审计离线报告通过。T09真实v3首例暴露同一数值合同缺口。本卡重开并派发全新worker，修正程序直射比例的等义表达和同窗口可计算时长的近似/比较；旧真实错时段和错物理引用仍拒绝。以有类型、绑定窗口的程序数量证据统一校验，避免按单例追加无作用域数字白名单。明确处理阿拉伯/常见中文数词、单位、约数、上/下界及总时长/剩余时长区别；计算时长按所写单位精度舍入，显式精确词要求等值，严格比较使用真实值。未出现的自由格式仍明确拒绝。保持原ai-v3提示/响应/失败和计量，仅新增离线重验。真实下一调用由T09执行。受控correction问题定位中的完整机会/窗口/事实ID须正确映射到该次提示的短别名，模型能对应实际输入；存储原语义定位及历史提示保持。原A1与旧审计证据继续有效，新增A2及正常修正路径接受前本卡未完成。

**Reopened after E2:** ai-v4首例两次响应各余一处unsupported-number。主审定位为“约24.1公里能见度”的后置字段无法绑定，以及NFKC将中文分号变为ASCII分号后分句器漏切，导致“不足两分钟”继承上一分句“物理等级”。改为一次规范化、统一分句及显式数量短语绑定，支持前/后字段与组合变体，保留歧义/单位/作用域拒绝。不能按单句追加互相覆盖的补丁。保持prompt v4，只有validator升级v5；若实现发现确需改提示，先报告具体原因。旧原件/失败/成本不变，通过新离线重验说明实际误报，禁止再取样获取更易通过的响应。

**Current acceptance:** [T08A-E3](<ACCEPTANCE.md>)，代码98de52e，492项定向、最终联合typecheck、r2完整空间/旧原件重验通过。ai-v4两原响应均0问题，原实际失败与计量保持。

**Reopened after E3:** OLDLR ai-v5原2调用混合了实现误报与真实错误。统一处理多字段各自带值、共享同值、数量后非绑定描述及显式引用的全局晚霞事实；真实错窗引用和面积×时间冒充时长继续拒绝。新上下文先只读诊断，主代理决定修正架构后再实施，原响应/失败/用量保留。

**Current acceptance E4:** [T08A-E4](<ACCEPTANCE.md>)，代码e335d1d，593项定向、联合typecheck、r3五份完整空间重验和旧T08语义重验通过。prompt-v4保持、validator-v6，OLDLR真实量纲/错窗错误继续失败。

**Reopened after E4:** OLUOL-May技术恢复两响应正常返回，第二响应仅“整体与局部峰值分开看：模型均为3级”字段指代误报。第一响应有低层云量/直射/太阳高度等表达待逐项分类。原prompt-v4/validator-v6失败与199012tokens保持。新上下文重新诊断数量表达协议和事实绑定方案，保持完整分析能力、可读理由和证据，主代理决策后再实施。

**Current implementation contract:** 主代理采纳ARCHITECTURE的“T08A结构化数量表达与历史兼容”。新prompt-v5/validator-v7、严格v2 wire、typed数量引用与程序数值句、自由摄影解释、持久绑定及读时原断言核验。旧审计身份保持，冻结v4原件通过独立离线span绑定重验，真实错误继续失败。显式面积时间字段的分钟简写按skyFraction加权量处理，新输出固定天空比例·分钟。T08A拥有生成schema/helper/service/alias/提示与对应测试，T10拥有reader迁移调用和边界测试，T09拥有研究接入。须验证完整206KB级原输入升级后的256KiB预算、原始wire/解码/渲染摘要及所有全文出口保留完整数量。

**Final acceptance:** T08A-E5，prompt-v5/validator-v7及可信旧原件兼容已接受。126项、六份完整回放、最终类型检查与70依赖文件身份核对通过。真实新版生成由T09补证。

**Reopened E6:** 真实ai-v7a首例暴露canonical单位指引缺口，按ARCHITECTURE“结构化单位提示补齐”执行。使用新spec-worker-sol-high/gpt-6.1-sol/high，局部元数据及纠错合同需与现有resolver一致，不改数值语义。范围quantity-contracts/protocol、prompt、必要aliases/contracts/service及直接测试；原审计身份保持。A2补所有字段/路径单位元数据一致性及定位纠错回归，A3补原失败不改和输入预算。T09当前在途例结束后冻结源交接再修改，剩余案例换新prompt。E5既有范围证据保留，整卡重开。

**E6 acceptance:** T08A-E6已接受，prompt-v6/validator-v7。105项定向、完整May预算/mock、两v7a失败原件身份、最终类型检查通过。旧已运行案例不重抽，T09从新series继续未运行3例及独立8例。

**Reopened E7:** T09在冻结独立执行期间人工审阅校准OLDLR-July自动成功原件，发现sunset.reason含“模型等级不能推出具体色相”。主代理判其为模型能力式免责声明，原自动成功与数值/用量保留，公开文案QA失败。为完成T09 A3，局部修复共用hasDefensiveDisclaimer及正常分析/编辑/发布/reader出口。E7精确所有权为src/server/workspace/advice-policy.ts、src/server/journal/generation/{validation,contracts}.ts、generation/README.md及相关journal/workspace定向测试。提示已禁止同义免责声明，默认不改prompt-v6；validator升级v8，历史版本继续可读且摘要不改。覆盖同义模型/分级/评分能力尾句，并保留具体数据缺失、来源分歧、未知状态及方法/来源信息。冻结T09执行根和研究原件完全不改，新修正仅作独立补证。验证含真实该句的正常分析拒绝、编辑/成品与读取复验、必要正反例及typecheck，不新增模型调用。新worker采用spec-worker-sol-high/gpt-6.1-sol/high，原因是单一共用文案策略漏检及跨出口回归。主代理接受后T09可完成报告与暂停，本轮不启动T15。

**E7 r3 diagnosis:** v8仅覆盖模型能力关系而漏过观测确认式免责；v9补此关系后，未见ESENS-July尾句“不预设霞色”仍漏检。根因是按已出现句式逐类补充，未先形成覆盖仓库语义红线的完整分类及正向事实边界。主代理停止/root/t08a_disclaimer_guard，换全新spec-worker-astra-high/gpt-6-astra/high先审阅全部已知语义类别及允许事实，再实现统一可读关系规则与盲测。新版本v10，v8/v9证据原样保留。可在有具体必要性时同步修正prompts措辞并独立升版本，禁止增加真实调用或更改研究冻结根。LEEER-July全部正文保持未见到新源码封存。

**Current acceptance E7:** validator-v12 / prompt-v6已接受。共享五类文案关系同时用于分析、编辑、成品及reader，旧v1–v11审计摘要兼容。417项定向、typecheck、3份真实原件回放及主代理新预固定人工未见12/12通过。v8/v9实际漏检及v10/v11人工补证失败保留。最后独立例超时无正文，新守卫实际新模型正文覆盖为0，详见T08A-E7验收记录。

### [x] T09 — 完成模型与融合参数校准及独立定量对照

**Dependencies:** T03, T04, T05, T08
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 物理与融合参数校准、跨输入基线对照和数据泄漏控制需要较深推理，采用gpt-6.1-sol/xhigh。
**Requirements:** [I04/I05/I13/I14](<REQUIREMENTS.md>)，设计§3.2/4/9.2。
**Scope:** scripts/interpretation-evaluation运行与统计、research/interpretation结果/方法、已拥有模型模块的参数配置。与T04/T05/T08串行交接，主代理更新参数合同。
**AI evaluation:** 按ARCHITECTURE的预登记16站点日协议执行真实分析，T08A新数量协议接受后对已有v4原件使用可信离线绑定重验，采用原序最早通过响应，原失败/用量与重验结果分开记录；余下5个技术恢复案例保持原顺序和有界真实调用，使用prompt-v5/validator-v7。实际生成成功率按提示/校验版本分层，融合统计保留分析来源。固定每站每月最早日期并在调用前保存清单摘要。全量物理/基线与AI子样本分别报告分母。校准8例逐参数记录摄影目标与画面取舍依据，统一协议、参数及执行源码冻结后运行独立输入。
**Behavior:** 用T03校准集比较现有基线和新模型，确定物理/等级/融合权重与上限并保存选择依据。冻结版本后运行独立集。输出发生误报/漏报、强弱、方向、范围及时间判断结果，记录实际地域、样本数、近似、输入差异与AI参与部分的复现方式。独立结果用于报告。
**Boundaries:** 预报提前量/起报不可泄漏实况。基线缺少所需来源时完整报告适配方式，必要数据在本阶段补充核实。未知案例单独计数，报告分母，不能静默排除困难样本。独立评估后改参数需新独立集或明确记录探索性结果并补独立验证。模型调用受获准预算约束。 T03标签/区间/划分/几何冻结摘要保持不变，使用全部84合格区间，按站点日聚类。先确定评价协议、覆盖完整Astral[-60,+45]观察窗的模型范围、等级映射、范围/时间支持及缺失处理，再用校准集选择参数并保存冻结产物，之后才读独立标签计算指标。保留整窗无阴性、完整事件时刻删失及强度3/4未覆盖事实。T08的analyzeJournalEvidence和纯fuseJournalAnalysis可分离使用，缓存实际AI分析后比较融合参数，避免每组参数重复编辑整期；记录真实调用/错误/用量和提示摘要。旧生产基线源码不改，研究适配不得伪装ECMWF来源、实际获取时间或小时降水。若需研究副本扩展时间输出，逐项列出与冻结算法的差异并验证重叠输入一致性。
**Acceptance:**
- A1. 基线和新模型在公开清单上可重跑，输入来源、适配、样本筛选与指标定义齐全。
- A2. 实际定量表、错误案例、参数和版本完整，覆盖误报/漏报/强弱/方向/范围/时段。校准与独立证据分离。
- A3. 采用参数进入正常模型/融合入口，结果与报告一致，真实覆盖明确。发现实现或验证方法缺陷时在本阶段修正并补对应独立证据，实际效果如实报告。
**Verification:** L2研究。A1运行评估程序与清单/泄漏检查。A2重算指标及人工核对典型正负/错误案例。A3参数调用链审查与受影响定向模型/融合测试。记录完整实际命令、随机性/模型版本、输入摘要和结果文件。

**Evidence:** T09-E1。64输入日/84区间全量校准与独立对照、16例AI原件/失败/分版本计量、正常参数与融合网格、统计重算及原图复核完成。E7v12文案修正已接受，453拥有文件及导出原件SHA核对。独立AI1/8自动成功、公开文案QA0/8，面积误差与整窗漏检保持实际结果。T15未启动，用户要求本卡完成后暂停。

### [x] T06B — 按真实空间证据调整公共模型输入预算

**Dependencies:** T06, T06A, T08
**Worker:** spec-worker-sol-medium
**Routing rationale:** 两个既有预算常量及相应边界回归，行为与所有权明确，采用gpt-6.1-sol/medium。
**Requirements:** [I01/I06/I13](<REQUIREMENTS.md>)，完整空间证据与实测生成预算。
**Scope:** src/server/journal/model/config.ts、generation/contracts.ts、相应model/generation预算定向测试与两个模块README。不修改研究输入、摘要算法或共享记录。
**Behavior:** T09首个209点/12层/24frame真实分析请求138057bytes在调用前触及131072bytes上限。将公共模型与整期生成输入预算同时提升为256KiB，复用同一权威常量或增加一致性检查，保留完整证据。输出256KiB、三次调用/一次修正、整期30分钟及站点超时保持当前合同。
**Boundaries:** 预算覆盖实际UTF-8完整请求信封，超限在provider调用前拒绝，未知用量不虚构。已有调用与错误类型保持兼容，历史128KiB失败审计保留。无需新模型调用或修改主库配置版本。
**Acceptance:**
- A1. 同一T09实际信封通过新输入预算，256KiB边界内可达mock provider，超出边界及多字节误计拒绝且零调用。
- A2. 两层预算一致，既有输出/修正/超时边界及安全错误通过相关回归，类型检查通过。
**Verification:** L1/L2局部。真实信封离线预算核对、相关预算单元测试、pnpm typecheck、git diff --check；T09承担随后真实分析。避免全套、数据库或浏览器。

**Evidence:** [T06B-E1](<ACCEPTANCE.md>)，代码86e23f9，39项预算/生成回归、真实信封离线核对和typecheck通过。

### [x] T07B — 保持相同天气下跨小时生成目标与最新检查独立

**Dependencies:** T07, T07A, T08
**Worker:** spec-worker-sol-high
**Routing rationale:** 不可变证据、目标CAS、并发发布及迁移/备份兼容涉及持久一致性，采用gpt-6.1-sol/high。
**Requirements:** [I08/I09/I14](<REQUIREMENTS.md>)，设计§6的每小时检查、内容复用和后台恢复。
**Scope:** src/server/journal/store/、必要jobs/policy.ts、新增022_journal_generation_target.sql，以及journal-store定向契约测试。主代理拥有共享文档；T09研究与参数目录归另一worker。
**Behavior:** 落实ARCHITECTURE的T07B合同，最新检查和仍有效生成目标独立。可信completeCheck显式retainGeneration且天气内容完全相同时，推进最新检查/投影并保留原任务。无显式保留沿用原失效语义，无效保留请求原子拒绝；调用方提交新目标后按原规则作废旧任务。read提供当前生成目标身份，旧调用继续兼容。
**Boundaries:** 保留参数必须同generation=null，核对完整目标CAS及versions、当前配置/知识，重新计算天气内容身份排除获取/检查时钟，不能相信外部id。候选/审计/期刊原证据不可重写，跨地点/日期、过期fence、迟到检查、失效知识/配置不得越过。022迁移保留020/021历史；备份新格式兼容v1/v2，恢复任务保持隔离。无需天气/模型调用、浏览器、部署或改主库。
**Acceptance:**
- A1. 连续相同天气小时检查期间，原生成任务完成并发布，最新检查时间/投影前进，生成证据/正文时间保持原值。无显式保留的旧调用语义保持。
- A2. 值/状态/缺项/来源/采样改变、版本/知识失效、错误CAS、并发新目标和过期租约均拒绝保留或发布。跨小时排队不因时钟变化反复作废。
- A3. 既有020/021数据升级、当前备份和v1/v2恢复完整可用，双证据绑定可查，重算摘要后的关系篡改拒绝；恢复不复活任务。
**Verification:** L3。隔离PostgreSQL的journal-store定向回归和新增上述边界，相关generation-store集成、pnpm typecheck、git diff --check。复用T07/T07A其余未变证据，主库迁移由主代理审查后执行。

**Evidence:** [T07B-E1](<ACCEPTANCE.md>)，代码2c4b31b，58项隔离PG检查、类型检查及主库022迁移保留核对通过。

### [x] T10P — 落实后台运行与资源衔接合同

**Dependencies:** T07B, T08
**Worker:** spec-worker-astra-high
**Routing rationale:** 串行订阅长任务、按需宿主、天气更新身份/共享缓存和配额相互制约，需要跨系统设计，采用gpt-6-astra/high。
**Requirements:** [I01/I07/I08/I09](<REQUIREMENTS.md>)，设计§6及T10运行设施验收。
**Scope:** 只读T10相关存储/生成/来源/配置/部署入口与当前官方资料，使用低量免费元数据探测。报告交主代理落实架构和精确所有权，不修改文件、主库、认证或启用部署。
**Behavior:** 给出可实施的Railway服务/进程/磁盘/定时唤醒与恢复方案，长期串行模型队列公平性、小时检查与推荐时段失效衔接、可复用天气源版本与额度核算、台北固定地点解析，以及T10/T13可并行的文件/API界限。T09最终数值尚未冻结时使用实际当前参数并明确依赖。
**Boundaries:** 样本/压力层/每小时检查/23固定地点保持完整；预算不足应提供可执行资源方案与费用证据。实际购买/部署仍需授权，当前只读核查不能宣称宿主验证通过。保留latest-composite与来源元数据的区别。
**Acceptance:**
- A1. 启动/首访/定时/排空/重试/睡眠/跨日/撤销流程及精确接口可以交给全新实现worker，未决项具具体解除条件。
- A2. 使用实际字段/点数/更新次数/串行耗时推导容量与配额，明确实测、文档事实与估计；识别必要付费或认证边界。
- A3. T10/T13所有权和共享稳定接口明确，主代理将认可方案写入当前合同。
**Verification:** L1只读。代码调用链、官方资料和低量元数据，复用已有实测调用与T07B证据。无模型、浏览器、构建或全套测试。
**Evidence:** [T10P-E1](<ACCEPTANCE.md>)，主代理已落实运行、天气/存储基础设施及T10/T13合同。目标托管平台和最终吞吐仍由实现卡实测。

### [x] T02B — 按来源更新复用空间天气并持久计量

**Dependencies:** T02, T02A, T05, T10P
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 元数据验证、跨进程取数租约、真实加权配额和多分区兼容同时影响证据完整性及费用，采用gpt-6.1-sol/xhigh。
**Requirements:** [I01/I07/I08/I09/I11/I14](<REQUIREMENTS.md>)，设计§2/6/8及ARCHITECTURE的T02B合同。
**Scope:** src/server/providers/weather-evidence/**、source-loader/evidence.ts及新增evidence-service/place-evidence/metadata/validation模块、source-loader/index.ts必要导出、cache/evidence-key/evidence-store及新的持久租约/额度模块、postgres-source-store的增强适配、providers/shared/http.ts必要固定customer端点支持、source-loader/config.ts相关服务端配置、新迁移023_weather_evidence_runtime.sql及定向测试/模块README。旧Vercel适配仅在类型兼容需要时调整。不得修改journal、geocoding、T09参数、公开路由、Railway或共享流程文档。
**Behavior:** 保留loadWeatherEvidence旧完整字段调用，新增loadWeatherEvidenceWithValidation返回evidence及严格验证回执。显式生产策略按实际采样点/层分区为全点压力云高/AOD和观察点其他天气，按对应元数据身份合并刷新。正常生产入口使用持久租约和事务加权额度预留，真实请求、失败、Retry-After和额度耗尽可追溯。免费默认限额生效，customer配置可切换且凭证仅服务器可见。T10/T13共同消费该入口，HTTP不接受provider/字段/采样/密钥覆盖。
**Boundaries:** 旧缓存/旧4秒6秒调用兼容，fixture必须显式。元数据成功延长验证不改fetchedAt/run；90分钟验证期限、availability+interval+70分钟强制刷新及实际覆盖截止生效。失败沿原获取时间3小时，字段缺失保留。跨进程并发/崩溃/旧fence/取消不可重复计费或覆盖，已发失败请求计量，未发预留可释放。缺持久设施返回明确状态，不降为无额度控制的生产取数。无需T09冻结值，采样参数化且所有点/层完整。
**Acceptance:**
- A1. 正常服务入口对61/209点及可变层数完成精确分区、实际字段/日期加权计量和回执，旧完整字段入口兼容，所有点/层保留。
- A2. 注入时钟证明未更新复用、新token/修订/截止刷新、失败3小时/Retry-After/部分缺失/覆盖不足/取消，原获取及来源身份真实。
- A3. 隔离PG多实例只发一个同目标请求，租约恢复及旧写入拒绝，分钟/小时/日/月额度并发预留无超额，密钥/URL/原错误不泄漏。最小免费真实探测通过正常入口，付费配置只做离线验证。
**Verification:** L3费用与并发。A1/A2定向provider/source-loader与计量测试，复用T02真实字段证据并补最小分区/metadata真实请求。A3隔离数据库并发/恢复测试、定向安全检查、pnpm typecheck及git diff --check。无需完整23地点取数、真实模型、浏览器、部署或付费服务。
**Evidence:** [T02B-E1](<ACCEPTANCE.md>)，15efc1a及7e8078e，111项分批定向、最小免费真实probe、typecheck，主库023已应用。

### [x] T07C — 复用压缩证据与独立小时检查投影

**Dependencies:** T07, T07A, T07B, T10P, T02B
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 内容寻址、旧摘要/多版本备份、租约CAS及时间投影关系跨越不可变持久状态，采用gpt-6.1-sol/xhigh。
**Requirements:** [I06/I08/I09/I14](<REQUIREMENTS.md>)，设计§6/9及ARCHITECTURE的T07C合同。
**Scope:** src/server/journal/store/**、新增generation/persistence.ts及generation/store.ts的codec注册、新迁移024_journal_artifact_reuse.sql、journal-store/generation-store定向测试与备份fixture。不得修改generation contracts/service/evidence/validation/prompts、T09参数/研究、weather loader、调度、公开路由或共享文档。
**Behavior:** 新证据以weather/analysis固定压缩对象和不可变清单保存，旧inline证据可读，getEvidence重建同一逻辑对象及摘要。可选analysis codec固定去掉models.evidence重复值，原摘要公式保持。completeCheck可记录reuseContext，新增completeReusedCheck核对实际天气与完整计算输入、最新check CAS和可选T07B目标保留。read最新投影来自新check，两个时间分别保持。backup-v4对象去重，兼容v1/v2/v3读取/恢复。
**Boundaries:** 原completeCheck继续使用原语义。新completeReusedCheck省略retainGeneration时明确失效当前生成目标，即使evidenceId相同；显式保留须通过完整CAS。旧证据缺计算输入时拒绝显式复用。仅获取/检查时钟变化允许复用，当前真实时钟保存回执可重建。参数内容变化即使version未改也拒绝，配置/知识撤销、跨日/地点、迟到租约/重复CAS保持严格。事务外gzip，解压长度/摘要/schema/codec必须校验，不能改变原候选/审计摘要。恢复隔离全部旧任务并清空实时目标，缺对象/篡改/重算外层checksum均拒绝，无自动删除留存数据。
**Acceptance:**
- A1. 原内联与新压缩证据深度相等及原摘要一致，正常generation/store读取兼容；相同依据24次检查大对象数量/字节稳定，新投影/回执增长实测。
- A2. 实际天气、参数、知识变化与并发CAS/租约/撤销均按合同处理，时钟重建/原assessedAt/inputHash/独立最新投影可核验，原T07B同天气跨小时语义保持。
- A3. v1/v2/v3/v4真实隔离恢复、破损对象和关系伪造回归通过，任务保持隔离。现有209点研究大对象压缩耗时/峰值内存/PG占用实测，注明其范围，不外推最终全天容量。
**Verification:** L3持久迁移。定向journal-store/generation-store隔离PG测试及新对象/复用/恢复回归，pnpm typecheck、git diff --check。真实研究资产只读使用明确weather/physical输入路径，禁止读取独立标签。主库迁移由主代理在接受后应用，不执行模型/网络/浏览器/部署。

**Evidence:** [T07C-E1](<ACCEPTANCE.md>)，代码837a675，73项定向PG及真实空间24次存储重放、typecheck通过，024已应用本机主库。

### [x] T10 — 实现每小时检查、活跃地点和共享发布生命周期

**Dependencies:** T07, T07B, T07C, T08, T08A, T10P, T02B
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 调度/串行队列、内容语义复用、时态投影、风险和原子发布相互约束，采用gpt-6.1-sol/xhigh。
**Requirements:** [I03/I06/I08/I09/I14](<REQUIREMENTS.md>)，设计§6。
**Scope:** src/server/journal调度/复用/发布服务，受保护调度入口、地点访问登记，获准的运行配置样例，相关时间/并发测试。用户已选Railway Hobby，包含该目标的容器打包、持久磁盘、按需唤醒和定时触发配置/运维说明；具体路径/触发接口遵循ARCHITECTURE的T10P与发布内容适用性合同。允许为纯时间投影提取现有photography/sunset投影函数，保持物理计算及已冻结参数。
**Dependency clarification:** 数值参数通过现有正式入口动态读取，T09最终数值冻结移至T15集成前置，本卡不复制参数。T10需先完成必要纯时间投影提取并向主代理冻结相关领域源码，再继续其独立运行文件；T09在这些共享计算依赖冻结后才打开独立标签，避免评价期源码漂移。
**Time refresh:** 按ARCHITECTURE的同天气时间失效合同实现持久去重请求和可信CAS刷新。实际领取时重新评估并保存新不可变证据，普通读取不重复目标、不推进天气检查时钟；已完成旧目标不能承接新时间需求。存储扩展与迁移025归本卡，须兼容现有备份、恢复及旧调用者。
**Preparation findings:** 23省会配置含台北，既有大陆地点归一化须补明确适用的固定地点解析与正常读取/搜索衔接。天气加载需按最终空间计划核算字段/地点加权额度，并确认模型更新元数据与共享缓存。T07B提供跨小时保留相同天气生成的CAS接口；调度须证明23地点长队列在小时检查持续期间得到公平推进。上述路径在派发前落实精确所有权。
**Behavior:** 首访启动首期。普通地点每次访问续三天，过期暂停，再访恢复，常用地点持续。每小时检查证据/模型/时段，实质变化出新期，其他复用正文并更新天气检查时间。知识撤回/风险/配置版本变化执行相应失效。检查通过候选经T07原子发布，失败后台有界恢复。天气改变但摄影判断及旧文字仍有效时复用已发布正文，原期次保持不可变；读取视图使用同一最新事实/风险/时间投影，复用检查及来源映射可追溯。
**Boundaries:** 重复触发、跨实例、超时退出、租约抢占和迟到结果保持一致。调度入口鉴权。期内状态随北京时间更新，旧期仅在同日且来源/窗口/风险仍适用时保留。新增风险立即影响推荐，无有效旧期返回基础版。避免访问量直接放大模型调用。
**Acceptance:**
- A1. 首访、小时检查、三天边界/续期/暂停/恢复、常用地点、相同天气及天气变化后有效正文复用、判断/数字失效后出新期均可验证。
- A2. 两类时间正确，风险/知识撤回/窗口失效/跨日和失败恢复改变实际读取结果。
- A3. 多实例去重、重试恢复、原子切换、旧任务拒绝及调度鉴权通过。目标设施运行方式与预算有实测依据。
**Verification:** L3。A1/A2注入时钟的生命周期定向测试。A3隔离数据库多worker故障/并发测试和可用目标设施触发检查、pnpm typecheck。复用T07未变存储证据，配置变更或组合边界补验证。

**Evidence:** T10-E1，复用T10-R1分批运行证据并完成T08A联合reader 7项、typecheck及最终身份核对。025已由主代理应用本机主库。最终集成镜像、真实吞吐与资源容量由T15完成。

### [x] T11 — 将SSR、API与前端状态统一到发布期次

**Dependencies:** T10
**Worker:** spec-worker-sol-high
**Routing rationale:** 多读取入口、账户差异、跨日和原位刷新涉及状态一致性，采用gpt-6.1-sol/high。
**Requirements:** [I03/I08/I09/I10/I14](<REQUIREMENTS.md>)，设计§5/6/7。
**Scope:** src/app/page.tsx、src/app/api/briefing入口、src/server/briefing-service读取适配、src/components/briefing-client/controller.ts、prototype-frontend/index.tsx与相应状态/SSR测试。不改报纸视觉排版，交给T12。
**Integration contract:** 使用ARCHITECTURE的“T11共享读取与旧Briefing兼容”。严格公开journal与兼容data来自同一reader内部models，主代理添加reader内部返回字段。worker拥有新增公开schema/适配器与对应测试、src/domain/schemas/index.ts中胶片两枚举nullable扩展及film-illustration.ts空值处理；不改变生成/天气取数和T10生命周期。
**Behavior:** SSR/API从同一共享读取服务获得同地点/日期/期次，游客与登录用户一致。公共读取不触发用户私有模型生成。首次准备保留天气，生成失败读取有效旧期或基础版。统一期内窗口投影，切换新期向所有阅读出口提交同一快照，保留阅读锚点、详情身份、选时与物件状态。
**Boundaries:** 空地点、非法地点、整体天气失败、无数据库、部分缺失、失效期、跨日、切地点和迟到请求可区分。取消旧请求及代次校验保留。旧schema调用方与showcase样例显式适配。当前账户、计划宿主和用户模型设置继续有效。
**Acceptance:**
- A1. 正常SSR/API及客户端取得相同共享期次，游客/登录结果一致，首期/旧期/基础版/失败入口闭合。
- A2. 期内时态及新版切换一致，迟到/跨日/切地点不污染，阅读与计划编辑上下文保留。
- A3. 安全转义、无脚本有效内容、既有调用方和账户隔离保持可验证。
**Verification:** L2。A1 briefing-entrypoints/service、home-advice-ssr定向检查。A2 briefing-client与状态保存测试。A3 SSR/静态输出转义检查和pnpm typecheck。实际物件交互由T12覆盖，复用本卡数据证据。

**Evidence:** T11-E1，共享SSR/API/客户端schema与原子状态、无脚本导航登记、失败重试/30秒读取恢复通过。9suite151项及后续60/58项分批证据复用，最终typecheck，主代理1项PG背景状态集成通过。T12接管真实物件阅读/详情锚点及视觉。

### [x] T11B — 保持共享读取可使用服务端地点缓存

**Dependencies:** T11
**Worker:** spec-worker-luna-max
**Routing rationale:** 单一客户端请求选项与状态回归边界明确，拟用gpt-6-luna/max。当前Agent工具不支持指定该profile/model/effort，用户已明确允许主代理直接实现并记录能力缺口。无实现worker并发。
**Requirements:** [I03/I08/I09/I10/I14](<REQUIREMENTS.md>)，设计§5/6/7，ARCHITECTURE的T11共享读取缓存合同。
**Origin:** 真实开发服务确认客户端`fetchBriefing`的`cache: "no-store"`产生禁止缓存请求头，使Next 16开发模式跳过地点Data Cache读取；同一地点每次轮询重新进入provider，4秒上游超时最终表现为`LOCATION_UNAVAILABLE`。普通请求对照可在第二次读取命中同一缓存键且不调用上游。T11-E1和已接受下游保持原状态，本卡独立验收新增缓存行为，不恢复T15。
**Scope:** 仅`src/components/briefing-client/controller.ts`与`tests/unit/shared-briefing-client.test.ts`中的直接回归；API禁缓存响应由现有`tests/contracts/briefing-entrypoints.test.ts`复验。保留四个地点诊断日志文件的既有未提交修改，共享流程文档归主代理。
**Behavior:** 移除共享及兼容Briefing客户端GET的`cache: "no-store"`，保留请求signal、严格响应schema和地点/日期校验。GET /api/briefing仍返回`Cache-Control: no-store`；访问登记POST继续`no-store`。30秒读取超时、代次与取消、5秒有界准备轮询、分钟/窗口刷新、真实导航登记及迟到/跨日/切地点保护均不变。
**Boundaries:** 不改provider、缓存键、24小时有效期、4秒超时或界面。不得用关闭API响应禁缓存、延长上游超时或伪造地点结果替代修复。
**Acceptance:**
- A1. 默认客户端读取不传`cache: "no-store"`，兼容与共享读取仍使用原signal及响应校验；API响应仍禁止浏览器HTTP缓存。
- A2. 现有客户端轮询、取消、代次、地点登记、跨日与兼容读取回归保持，通过定向测试证明未改变状态行为。
- A3. 在`NEXT_PRIVATE_DEBUG_CACHE=1`的真实开发服务中，以普通客户端默认请求连续读取同一地点，第二次出现相同地点缓存键的`FileSystemCache: get ... true`且没有新的`geocoding-cache-load`或`geocoding-upstream-result`；响应禁缓存头保持。
**Verification:** L1/L2。直接客户端及入口定向测试、受改文件ESLint、pnpm typecheck、git diff --check；主代理执行真实连续请求和缓存日志核验。该证据只覆盖Next开发模式，不宣称生产缓存命中或部署验证。原E1未受改共享读取/schema证据复用，无浏览器视觉矩阵、构建、模型调用或数据库迁移。

**Evidence:** [T11-E2](<ACCEPTANCE.md>)，客户端30/30、API禁缓存、真实同键缓存命中、ESLint/typecheck及恢复网页HTTP200通过。入口套件另两项未改SSR“胶片建议”断言失败保留，T15未启动。

### [x] T12 — 完成三栏报纸、时间轴、手册和详情桌面交互

**Dependencies:** T11
**Worker:** spec-worker-astra-high
**Routing rationale:** 既有物件材质/过渡与新信息层级、阅读状态及完整文本同时受约束，采用gpt-6-astra/high。
**Requirements:** [I03/I04/I10/I14](<REQUIREMENTS.md>)，设计§7与DESIGN_REFERENCE共享日刊段。
**Scope:** prototype-frontend的template/adapter/runtime/sources-view/必要peer-objects、src/app/globals.css、直接相关content展示格式与桌面测试。既有showcase人工数据兼容。共享流程记录由主代理更新。
**Pagination:** 固定纸幅与三题材导航保持，完整short按栏目/段落续排真实纸叶，极长单段按完整句或自然排版连续承接，保留全部原文；不得用新规则短段替换或用入口提示占位。详见ARCHITECTURE手册篇幅合同。
**Behavior:** 报头/地点/日期/期次/头条导语置上，跨栏时间轴居中，下为今日光线/拍摄提案/晚霞观察三栏。题材、时间段和晚霞经既有详情层阅读完整依据。手册独立可读完整短段、时机/用光/取景/操作/胶片/备选，长文走书外详情。保留暖白纸宋体折痕、两次折报入袋、取物和翻叶，原位期次更新恢复打开状态/阅读锚点。
**Boundaries:** 十类桌面状态为未选地点、首期准备、正常发布、无机会、部分缺失、后台更新、有效旧期、基础版、整体天气失败、跨日。文字不截句/裁切/缩字，状态清楚。键盘、焦点恢复、减少动效和无脚本有有效内容/操作。模型和规则正文、图注、详情与静态出口执行文案语义红线。
**Acceptance:**
- A1. 信息层级、三栏/时间轴/手册/详情及完整依据符合确认设计，折报/入袋/翻叶的物件关系成立。
- A2. 点击、键盘、焦点、选时与更新后阅读状态可验证，全部出口引用同一期同一机会/时间语义。
- A3. 十类状态、减少动效与无脚本清楚可读，短全文无溢出/截句及违规免责声明，来源许可与实际缺失保留。
**Verification:** L2视觉交互。A1/A2定向桌面浏览器验收，复用并按差异更新interpretation-v10/handbook-overlay/peer-objects/home-advice检查。A3状态样例与真实整期人工阅读、静态/无脚本和文案语义检查、prototype-adapter/sources-view测试及pnpm typecheck。仅wide项目。覆盖不同布局后停止截图，不扩展窄屏。

**Evidence:** T12-E1，14拥有文件与9只读依赖身份核验，53项定向单元测试、23个不同桌面用例分批通过，最终typecheck。主代理审阅历史报纸/手册及已知晚霞详情截图，实体续页保留全部短段。

### [x] T13 — 交付天气查询和模型分析可调用能力

**Dependencies:** T02, T02B, T04, T05, T08
**Worker:** spec-worker-sol-medium
**Routing rationale:** 已冻结证据/模型接口后的适配入口较明确，采用gpt-6.1-sol/medium。
**Requirements:** [I11/I14](<REQUIREMENTS.md>)，设计§8，spec§13.5。
**Scope:** 新增src/server/capabilities天气/分析服务与src/app/api/capabilities/weather/route.ts、analysis/route.ts、必要输入schema及契约测试。天气共享装配入口由T02B提供参数化低层合同，生产采样使用loadPlaceWeatherEvidence实时导入的版本化默认参数，地点复用正常resolveLocation，不占用T10调度/地理模块。
**Dependency clarification:** T09校准不改变已接受的天气/模型接口，本卡按实际导入参数执行并返回版本，无复制或固定校准值。原T09整卡前置调整为T15最终集成时复核采用参数一致性，避免将数值冻结误作路由实现前置。T10后续台北解析补齐时由T15覆盖正常入口。
**Behavior:** 天气输入解析地点/日期/时段，返回实际覆盖与证据/来源/时效/分歧/缺项。分析调用同一套确定性模型与明确now，返回分项、依据、适用范围与版本。普通业务调用和未来工具适配共享入口。
**Boundaries:** 非法地点、反向/越界时间范围、超出真实预报覆盖、部分缺项、源失败、取消与重复只读请求有稳定状态。旧自由文本参数不足返回缺项，由调用者补充。固定provider和服务器安全边界保留。无授权私人资料参与。
**Acceptance:**
- A1. 正常API/服务调用完成天气与分析能力，结果与同输入主业务模型一致。
- A2. 覆盖不足与非法/缺项参数返回可检查结果，真实来源与时效无虚构。
- A3. 可取消、限额与错误输出遵守既有服务器边界，调用文档由主代理按实际接口更新。
**Verification:** L2。A1正常路由/服务契约与同输入一致性测试。A2范围/缺项/源故障定向用例。A3固定端点/错误泄漏检查与pnpm typecheck。复用T02真实字段证据。

**Evidence:** [T13-E1](<ACCEPTANCE.md>)，代码0c4b863，33项实际路由/服务契约及T08A联合typecheck通过。最终参数/台北组合在T15复核。

### [x] T14 — 交付本机与账户计划结构化读写能力

**Dependencies:** T01
**Worker:** spec-worker-sol-high
**Routing rationale:** 本机/账户双存储、版本冲突、上传中编辑与所有者隔离涉及持久一致性，采用gpt-6.1-sol/high。
**Requirements:** [I12/I14](<REQUIREMENTS.md>)，设计§8，spec§13.5。
**Scope:** src/domain/planner操作合同、src/components/shooting-planner/storage.ts与新增本机能力适配，正式index.tsx及必要runtime.js/runtime.d.ts接入、src/server/workspace/planner服务、相应API能力路由及必要宿主接入，现有计划存储/契约测试，新增018_planner_operations.sql。精确操作/CAS/回执/导入映射遵循ARCHITECTURE中T01合同。与T11/T12共享宿主文件时串行或主代理集成。
**Behavior:** 读取本机快照或已上传账户计划，返回稳定ID、正文和版本。结构化创建/修改接收基础版本、操作UUID与具体变更，复用本机保存和显式账户同步，返回本机/上传保存状态或冲突结果。保留旧自由文本与图片引用，缺结构化地点/时间/意图明确返回缺项，调用者可补充。
**Boundaries:** 本机操作由当前浏览器执行，服务端核验账户/图片所有者，未上传数据不被后台访问。重试同操作、迟到响应、上传中继续编辑、多窗口/账户版本冲突、离线、存储失败、会话撤销和账户删除保持一致。既有自动保存/手工导入/冲突副本行为保留，写失败不能误报保存。
**Acceptance:**
- A1. 正常业务入口支持两类计划读取、创建、修改与上传后身份/图片衔接，旧计划原文保留。
- A2. 缺项、重复/迟到/上传中编辑/冲突与保存失败返回稳定可检查状态，无丢失覆盖。
- A3. 未登录/跨账户/图片越权/会话撤销拒绝访问。本机游客及账户分区和现有编辑保存入口可用。
**Verification:** L3。A1/A2 shooting-planner-storage与新操作契约定向测试。A3使用独立测试库的shooting-planner账户/图片隔离、删除重放检查，pnpm typecheck。若宿主/编辑同步有实质变化，补对应桌面与中文组合输入边界检查。操作系统候选窗的既有待验状态单独保留。纯能力适配无需全套视觉复查。

**Evidence:** [T14-E1](<ACCEPTANCE.md>)，主代理审查、定向行为证据及交汇类型检查通过。

### [x] T10A — 记录生成与发布分支，建立真实失败回放基线

**Dependencies:** T08A, T10
**Worker:** spec-worker-sol-high
**Routing rationale:** 运行环境现用 gpt-6.2-sol/high。失败跨生成、调度和存储，需保存真实分支及相应尝试身份。
**Requirements:** [I06/I09/I14](<REQUIREMENTS.md>)，[首期修复合同](<../../../ARCHITECTURE.md#首期生成与发布修复合同>)。
**Scope:** 拥有期刊生成审计、scheduler失败分支、store尝试事件、worker/status入口及直接测试。复用已有记录，必要表变更归本卡。输入为检查/领取/模型调用/候选/发布事件，输出为重启后仍能查询的同一条任务时间线及脱敏回放基线。
**Behavior:** 用地点、北京时间日期、目标、job、attempt、fence及可用的候选/期次摘要关联记录；区分模型返回、分析校验、纠错、编辑、超时、撤销、租约过期、失去目标、适用性拒绝、候选保存和发布提交。记录具体问题位置、目标变更维度和适用性原因。按调用目的记录信封字节、时限、耗时、可得输入/输出tokens；超时无回执时用量为未知。
**Boundaries:** 常规运行日志只写受控原因和关联字段；原提示、模型原件及文案片段留在受限审计。旧任务没有记录的分支标为未知。基线取现有原件，保存原版本、别名和摘要。
**Acceptance:**

- A1. 正常worker路径可区分生成失败、保存后拒发、取消/过期与发布成功；重启后可按同一任务查到最后完成的一步和原因，重试能与前次区分。
- A2. 有现存原件的真实失败可离线重放并定位。清单逐例标记 `quantity-path`、`quantity-display-precision`、`analysis-knowledge-scope`、`analysis-fact-scope`、`quantity-range`、`defensive-disclaimer`、`free-physical-claim` 的覆盖；原件缺失项列明，另以定向用例覆盖。两份v2候选的原记录及历史去向分别保留。

**Verification:** L2。A1用隔离库走含失败与重启的实际分支并回读事件。A2核对原件摘要、离线诊断、已有耗时/用量与缺失项。两项均可零模型调用验证。

**Evidence:** [T10A-E1](<ACCEPTANCE.md#t10a-e1--持久诊断与真实失败回放>)，`934c646`。19项隔离数据库契约、39项定向单测及类型检查通过。21次历史尝试中的29份真实返回完成摘要核对，七类问题已重放。026仅在隔离库应用。

### [x] T08B — 由程序提供按机会和时段可选的证据引用

**Dependencies:** T10A, T08A, T06B
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 运行环境现用 gpt-6.2-sol/xhigh。需统一模型可选择的事实与实际校验、证据迁移和旧审计身份。
**Requirements:** [I05/I06/I14](<REQUIREMENTS.md>)，[首期修复合同](<../../../ARCHITECTURE.md#首期生成与发布修复合同>)。
**Scope:** 拥有generation的数量协议、模型输入/输出schema、证据投影、别名、验证规则、分析提示和相关回放。入口为正常分析调用，输出为本次输入限定的选择项、解析后的数量断言、证明及原始生成记录。
**Behavior:** 从校验器共用的解析和作用域规则产生可读短引用，按机会、窗口、晚霞分别给出合法事实、证据组、知识键、数量和显示方式。峰值方位存在时分别给起点和终点；合法单位、原值或可证精度、可用显示模式由程序绑定。模型选择依据并解释摄影意义。以共享字典及索引避免重复，保留全时段、全空间方向、风险、分歧、缺项和全部窗口取舍。
**Boundaries:** 保留v12数量、范围、文案及物理断言语义，未知不产生数值选项。新协议显式版本化；历史wire、绑定、提示及摘要按原版本读取。完整输入含schema和指令，沿用256 KiB上限。
**Acceptance:**

- A1. 正常生成输入能选对峰值方位两个端点和给定单位下可表达的精度；越权/未知引用、错误时段、无依据的精确值仍被拒绝。机会、晚霞和窗口各自仅接受适用的事实、证据和知识。
- A2. 同一证据上的新选择可追溯到原值、统计、来源及支持时段；保留完整覆盖、旧审计摘要及读者所见理由。生产采样和既有209点完整空间样本的实际信封均符合预算。

**Verification:** L2。A1用T10A基线的真实输出与定向正反例核对原问题、可选项及实际解析。A2核对完整样本的对象覆盖、信封字节、原摘要及生成/读取定向测试，执行相关类型检查。

**Evidence:** [T08B-E1](<ACCEPTANCE.md#t08b-e1--按范围限定的可选引用>)，`df653f5`。真实生产证据的正常生成图使用模型替身验证三个样本，最大245789字节；两份完整209点样本通过，旧摘要保持。429项定向测试和类型检查通过。

### [x] T08C — 只纠正失败块，并为整期编辑保留预算

**Dependencies:** T08B, T10A
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 运行环境现用 gpt-6.2-sol/xhigh。修订合并、跨块语义与多阶段截止时间需共同成立。
**Requirements:** [I05/I06/I14](<REQUIREMENTS.md>)，[首期修复合同](<../../../ARCHITECTURE.md#首期生成与发布修复合同>)。
**Scope:** 拥有generation图、service、纠错schema/提示、受限审计及模型调用的截止时间和校验失败回执。已解析但未通过整体结构校验的模型响应可经内部回执供分块诊断，继续保持调用的严格输出合同。输入为原输出、分块诊断、合法引用和剩余时间，输出为修订、合并产物、全量检查和分阶段计量。
**Behavior:** 一次收集可独立判定的问题，给出稳定块ID、字段、原片段、原因和当前合法选择。精度问题附原值/可证精度，文案问题定位违规句或缺乏支持的物理断言。一次共享纠错只返回失败块；编辑阶段同样按失败栏目修订。合并后重跑整期校验。不可解析且无法定位块的输出走明确的格式失败分支，记录耗用及结果，保留既有有界恢复能力。
**Boundaries:** 校验修订所属草稿摘要和块ID，拒绝越界、重复或遗漏的替换。保留完整首轮输入与原件、修订及合并摘要。单次生成尝试仍最多三次调用、一次共享纠错、整期1800000ms；站点当前单次600000ms、gpt-6-luna/max为基线。按实测分配分析/纠错/编辑时限，预留编辑时间；延长超时、减采样或降低模型档位均不能替代修复。
**Acceptance:**

- A1. 同一草稿含多个可独立判定的错误时，一次反馈呈现全部对应位置。修订只改变失败块，其余块内容与摘要相同。合并后对跨块引用、覆盖、数量、时效及全部读者文案复验；违规合并产物无发布候选。
- A2. 首轮分析失败后可在一次局部修订和一次编辑内产出严格合格候选；编辑单独出错时也能使用尚余的一次修订。两阶段争用纠错、模型超时、整期余量不足均有可查终态。
- A3. 对同份真实来源草稿比较旧整份重写与新局部请求的输入字节和所需输出范围；记录分阶段预算依据。T15另取真实运行的耗时和可得用量校核该分配。

**Verification:** L2。A1用T10A归档响应、文案正反例及篡改修订离线回放。A2走正常图的定向模型替身与可控时钟检查。A3比较完整序列化信封、调用次数和有效截止时间，做相关类型检查；替身耗时单独标记。

**Evidence:** [T08C-E1](<ACCEPTANCE.md#t08c-e1--局部修订与分阶段截止时间>)，`7bff956`。真实来源fence 54/66只改各一个块，纠错信封缩到24203/22171字节。定向单测、隔离契约与类型检查通过。

### [x] T10B — 在新租约下复核并接管已保存候选

**Dependencies:** T08C, T10A, T07C
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 运行环境现用 gpt-6.2-sol/xhigh。跨租约重启、旧版内容重验、审计不可变及原子发布必须共同验证。
**Requirements:** [I06/I08/I09/I14](<REQUIREMENTS.md>)，[首期修复合同](<../../../ARCHITECTURE.md#首期生成与发布修复合同>)。
**Scope:** 拥有store候选/审计/发布操作、generation/store和scheduler领取至提交路径、相应持久化兼容、reader的审计还原入口及隔离库回归。输入为新租约和已保存的候选/分析，输出为可追溯的复核记录、幂等发布回执或拒绝原因。
**Behavior:** 在首次模型派发前查找同地点同日、有完整持久化正文和审计的可恢复候选，覆盖候选已保存待验及已ready两处中断。核对原始摘要和来源，再按当前协议兼容规则、文案、版本、知识权限及最新天气/时态全量复验。仅新租约可生成接管记录并提交；保留源候选、原生成时间和旧fence，续租覆盖至提交完成。已提交但回执丢失时返回同一期。
**Boundaries:** 不复活旧worker或被撤销的发布权。旧版本通过标记不能代替当前复验。已跨日、旧目标被取代且未通过当前目标授权、无法重建证据、摘要失配或不适用均记录原因。确需重生成时只排最新有效目标，沿用去重/退避。已保存候选可使用有界的专用恢复租约，现有最多四次模型生成尝试的上限继续独立生效。
**Acceptance:**

- A1. 候选已保存或已ready后中断，重启领取新租约可完成复验和发布；恢复期间新增模型派发数为零、同一期次只有一条发布记录，来源与新旧租约均可核查。
- A2. 两worker争抢、旧worker迟到、提交后回执丢失和发布前较长复核均守住发布权与幂等。两份历史v2候选分别记录当前规则复验及当日适用性结论；复验所需原件缺失时保留具体缺失项和拒绝原因，原件不改、历史期次不补发。

**Verification:** L3。A1在隔离PostgreSQL走正常领取/保存/接管/发布，核对派发计数和edition唯一性。A2对竞态、中断点、摘要损坏及旧格式做定向集成检查；历史原件只读复核。T15再取得实际worker进程中断并重启的证据。

**Evidence:** [T10B-E1](<ACCEPTANCE.md#t10b-e1--新租约接管已保存候选>)，`5c45071`。四套隔离库111/111通过，已保存待验和已就绪两处均可零新派发恢复且各出刊一次。旧候选只读重验，027仅应用隔离库。

### [x] T10C — 天气或窗口更新时按最新目标复核在途成果

**Dependencies:** T10B, T10
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 运行环境现用 gpt-6.2-sol/xhigh。并行天气检查、时间投影和事务内发布资格涉及多次目标变化。
**Requirements:** [I06/I08/I09/I14](<REQUIREMENTS.md>)，[首期修复合同](<../../../ARCHITECTURE.md#首期生成与发布修复合同>)。
**Scope:** 拥有scheduler检查和发布、reader适用性、store当前目标与授权交接、持久化数量证明还原及相应并发测试。数量证明只在可信读取边界恢复原字段顺序，要求与原数据结构及原摘要均相符。输入为原生成快照、最新天气检查/投影和权限，输出为最新目标上的复核与事务回执，或有原因的拒绝及后继任务。
**Behavior:** 小时天气检查照常执行。同日普通天气变化或窗口推进合并到最新目标，允许仍有复用价值的在途工作完成。风险立即更新当前推荐。用最新确定性判断及证据重验原数量、事实/知识、时间文案和风险；适用时由当前目标获得发布权并以事务内快照复核提交。不适用时保留理由，由最新目标有界重生成。跨日、配置撤销/变更、知识撤回等硬失效立即停止旧调用，拒绝迟到结果。
**Boundaries:** 原生成依据和原显示值不可改写。保留大对象同输入计算复用规则、单槽公平轮转、活跃期、旧期/基础版回退及读者端新鲜性。首期与后续期执行相同质量门槛。
**Acceptance:**

- A1. 首期在途经历多次普通天气更新或时间推进，原文仍适用时可绑定最新目标发布一次；旧任务无权直接发布，最新检查与原生成来源均可追溯。
- A2. 引用数值变化、推荐窗口过期或新风险使建议失效时，保存具体拒绝原因并去重安排最新目标；跨日、配置或知识撤回立即失效。候选复核后至事务提交间再次换目标时不能提交过期结果。
- A3. 同输入只更新抓取时钟可复用，读者不看到失效推荐，已有有效期或基础版按现有约定展示；重复检查和轮询不产生额外生成风暴。

**Verification:** L3。A1/A2用隔离数据库、可控时钟和双连接走天气检查、生成、一次或多次目标替换和发布竞态，核对最终事务回执及拒绝原因。A3复用并补齐相关reader/调度定向检查，执行相关类型检查。

**Evidence:** [T10C-E1](<ACCEPTANCE.md#t10c-e1--按最新目标复核与交接>)，`d87b165`。七套定向测试196/196，通过多次更新、交接、拒发及读取一致性，新增模型调用为0。

### [x] T08D — 将实际修订的可写范围写入输出结构

**Dependencies:** T08C, T10C
**Worker:** spec-worker-sol-high
**Routing rationale:** 原拟用spec-worker-sol-high / gpt-6.2-sol/high，但配置的worker不可用；按用户指令不派发worker，由主对话完成实现和验收。改动限定于单次修订的结构、原稿绑定及真实响应离线回放。
**Requirements:** [I06/I14](<REQUIREMENTS.md>)，T08C A1/A2，T15 A5/A6。
**Scope:** 模型修订输出结构、提示、调用到合并路径、审计兼容和相关定向测试。主代理补本轮真实草稿暴露的数量字面和两类推迟判断文案门槛，采用既有规则及正反例。
**Behavior:** 从本次失败块生成严格的对象字段，逐一要求替换且不接受额外字段。块身份、原稿摘要及删除分支由程序基于已诊断的原稿绑定。服务保存直接输出及合并摘要，并对完整稿件重新执行严格校验。分析和编辑继续共享一次修订额度。
**Boundaries:** 原v8请求、响应和摘要保留。没有额外外部调用、放宽校验、修改站点预算或变更调度和公开UI。当前测试只离线复现；按用户2026-11-20指令，不继续T15真实调用，A5/A6保留待验。
**Acceptance:**

- A1. 基于同一真实失败请求，模型输出结构只能表示实际六个可修订块；拒绝额外晚霞、缺失、篡改内部身份和错原稿修订。整期重验及其他通过块摘要保持。
- A2. 分析和编辑入口都使用本次动态输出结构，旧请求和响应审计仍可读。原模型多返晚霞的拒绝审计保持未通过。修订新增的自由数字，以及两个将天气判断推回临近时段或现场的句尾，分别有定向验证。

**Verification:** L2。逐项比较真实fence 4笼统结构和新失败块约束，用现存真实原件离线回放，增加最小的分析/编辑正反例并做类型检查。

**Evidence:** [T08D-E1](<ACCEPTANCE.md#t08d-e1--失败块动态修订结构>)。真实fence 4六种离线变体均在动态Schema边界拒绝，1025项定向测试、48项隔离PostgreSQL合同、58项最终回归、ESLint及typecheck通过。真实模型/天气调用为0，不继续T15。

### [ ] T15 — 完成阶段集成、真实运行与交付证据

**Dependencies:** T09, T12, T13, T14, T10C, T08D
**Worker:** spec-worker-sol-high
**Routing rationale:** 运行环境现用 gpt-6.2-sol/high。跨服务整期一致性、真实环境和证据适用性需要系统性集成判断。
**Requirements:** [I01–I14](<REQUIREMENTS.md>)，设计§9/10，阶段闭环。
**Scope:** 只读集成验收及必要的阶段集成测试文件，输出逐需求证据/差异给主代理。功能缺陷按原卡重开并分配新worker。主代理管理状态、架构、部署说明和交接。
**Behavior:** 对已集成文件状态从真实地点/天气和获准公共模型运行完整生成/检查/共享读取路径，验证公共任务设施与故障恢复、桌面同一期和四项能力正常入口。检查观测报告可复现性。复用适用的T02–T14证据，只补组合边界/目标环境缺口。
**Boundaries:** 无外部部署/付费授权时完成可用环境验证并明确待验项和解除条件。中国地域模型表现、大陆直连暂缓和历史服务证据保留实际范围。缺证据不能标阶段完成。集成验收不写本机主业务库，允许在隔离库完整执行生成、发布、访问、恢复与能力验证。模型调用沿用已授权站点配置和有界任务预算，总用量上限按用户选择保持未设。
**Acceptance:**
- A1. 真实证据→模型/AI→发布→游客/登录读取、每小时/活跃期/复用/故障恢复在可用目标环境有证据，适用性完整。
- A2. 已接受视觉/语义证据适用于集成版本，跨出口结论、期内状态、风险与文案红线成立。
- A3. 四项能力实际可调用，计划持久冲突/所有者/安全以及共享调度的组合边界通过。
- A4. I01–I14逐项有有效证据，观测报告/参数/来源可复查，运行合同、剩余问题和交接建议齐全。
- A5. 在隔离业务库从真实地点当日尚无期次开始，经正常访问、后台领取、真实天气和站点公共模型、当前分析/编辑/文案复核及原子提交生成首期。核对 `journal_editions` 的ID、期号和摘要与正常 `GET /api/briefing` 返回的 `journal.status=published`、`journal.edition` 一致；桌面报纸及手册出现可与该期正文核对的内容。记录分阶段耗时/用量、预算余量、实际模型/提示/校验版本。
- A6. 在有效候选已持久化、尚未发布时中断真实worker进程，再经正常调度重启/领取。在同一地点日核对旧/新租约、候选摘要、当前复核及发布回执。恢复前后比较实际模型派发计数，增量为零，最终只提交一期；重复唤醒及旧worker迟到均不能重复发布。

**Verification:** L3阶段集成。A1真实链路及目标调度/持久设施定向核验。A2复用T12未变视觉证据、补集成变化。A3能力入口集成/故障测试。A4覆盖矩阵人工审查。A5保留同一轮关联的任务审计、数据库回执、正常API响应及一次桌面阅读核对。A6独立留存进程中断点、重启前后派发计数、新租约和唯一edition；可复用来源可核查的真实候选，区分两项证据。基础版、离线回放、手工入库、直接调用发布函数或模型替身均不足以满足A5/A6。构建仅在实际集成/Serverless打包风险要求时执行，记录理由。阶段正式验收和归档由主代理按用户确认完成。

**T15 integration evidence:** T12-E1对应提交85e2393，53项单元与23不同桌面用例及历史整期展示可复用。T08历史获准整期属于旧prompt-v1离线重验结果，修复后当前版本真实生成/发布仍需本卡验证。派发须满足全部依赖和当前执行授权，使用最终参数和实际导入身份。

**T15 runtime measurements:** 最终整合镜像需一次build/smoke，复用T10原生CLI/权限/锁证据并验证Next、独立worker、socket/cron与最终打包入口。记录生产61点、23地点的天气计量、实际生成耗时与稳定发布窗口，测量61点证据/小时投影的数据库保留容量，所有实测与推算各注明输入。既有209点存储和单例15.41分钟耗时只能作为相应样本证据。核对目标运行所需Open-Meteo额度、Railway资源/磁盘及当前官方价格，提出具体可执行资源方案交主代理。核实既有Next启动提示在该目标路径的适用性并报告，若需改依赖或功能先报主代理重开原卡。外部资源开通及实际部署等待明确授权，本卡先完成授权内全部可用环境验证。

**Disposition:** 2026-11-20用户指定以当前代码为基线，归档旧流程并转入生成架构改进。T15 保持未勾选。A1–A4 仅保留原卡实际取得的证据和缺口，A5 真实首期、A6 真实进程接管尚未达成。后继 02-journal-block-pipeline 的 T09 承接原卡逐项证据对照及缺口，包括 A5/A6；本次交接不执行真实任务。
