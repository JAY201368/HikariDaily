# 当前架构

本页描述当前源码的模块关系及本阶段目标合同；产品目标见 [需求](../requirement.md)，详细约定见 [规格](../spec.md)。依赖版本由 [package.json](../package.json) 与锁文件决定。

已有共享后台、SSR/API 读取、桌面呈现及独立评价来自[摄影解释层与共享日刊设计](INTERPRETATION_DESIGN.md)。下文数据流描述当前实现与阶段 06 目标合同。阶段 03 已归档 V2 流水线，阶段 04 已完成每日两刊（08:00 晨刊 / 14:00 午刊）切换，阶段 05 已完成图形化时间轴/罗盘/热力矩阵与双栏详情重构并归档；阶段 06（`06-editorial-v3-architecture`）正在将日刊协议与呈现升级为 V3 双轨分治、4 篇成篇撰稿、单次总编统稿直改与独立准入架构。[V3 目标设计](JOURNAL_PIPELINE_V3_DESIGN.md) · [V2 现行设计](JOURNAL_PIPELINE_V2_DESIGN.md) · [阶段入口](workflow/current.md)

## 数据流

```text
真实地点访问 → 持久访问登记/72小时续期 → 独立后台唤醒（00:00–07:59 空白首访仅拉确定性天气数据版）
每日两刊检查（08:00 晨刊 / 14:00 午刊） → 共享天气分区/配额/验证回执 → 天文与确定性模型
  → 同档适用性检查（跨档 14:00 必出午刊） → 复用同档有效期次或排入公共生成队列
  → 阶段 06 目标 V3：前置封闭真值卡 / 纯结构定盘融合 / 4 篇专栏并行撰稿 / 单次总编统稿直改 / 迁移 029 断点 → 头版准入原子发布（缺章支持同档轻量补印）
SSR /api/briefing → 同一共享reader → 当前正文/风险/确定性实时时间投影（期次间不重跑 AI）
  → 公开双轨 journal（journal-content-v2，含晨刊/午刊 slot 与 data-only 纯数据态）与同源 Briefing v2 兼容数据
  → 左文右图老报纸 / 随身仪表 / 杂志专栏手册 / 纯数据详情 / 展示页；独立账户与计划宿主
```

SSR直接调用共享读取适配器，HTTP读取不调用天气或模型。真实document导航登记访问，预取、API轮询和聚焦读取不续期。公共生成使用站点配置和持久队列，游客与登录用户读取相同期次，实际正文生成时间与天气检查时间分开保存。

旧22节点简报图保留在显式createBriefingService兼容工厂，7节点取数图和3节点地点搜索图继续供明确旧调用与对应来源/地点服务使用。旧图职责见[后端节点图](backend-graph.md)，正常日刊入口由journal模块承接。网络、时钟、取消和定时器通过依赖管理，确定性领域模块保持纯计算。

## 定位源码

| 职责 | 入口 |
| --- | --- |
| 动态 SSR、参数和页面状态 | [src/app/page.tsx](../src/app/page.tsx)、[API](../src/app/api/) |
| 旧简报兼容图、独立职责节点、错误信封和能力注入 | [graph.ts](../src/server/briefing-service/graph.ts)、[nodes](../src/server/briefing-service/nodes/)、[contracts.ts](../src/server/briefing-service/contracts.ts) |
| 共享读取、兼容投影与真实导航登记 | [briefing-service](../src/server/briefing-service/)、[公开schema](../src/shared/journal-read.ts) |
| 公共模型、生成、存储、调度与当前投影 | [journal](../src/server/journal/) |
| 地点搜索图、查询及候选结果校验 | [location-service](../src/server/location-service/) |
| GFS / MET / CAMS / ECMWF空间云场 / 地点固定端点与输入校验 | [providers](../src/server/providers/) |
| 取数图、单源用例、传输超时、缓存决策和存储边界 | [source-loader](../src/server/source-loader/)、[cache](../src/server/cache/) |
| Zod 契约和类型、北京时间、标准化与太阳 | [domain](../src/domain/) |
| 上下文校验、光线、风险、小时组装、单题材建议及晚霞 | [photography](../src/domain/photography/)；原 `analyzePhotography` 保留为纯函数组合入口 |
| 白话解释、时态、分档及胶片内容 | [content](../src/content/)、[interpret](../src/content/interpret/) |
| URL/记忆、刷新、跨日及迟到请求控制 | [controller.ts](../src/components/briefing-client/controller.ts) |
| React 宿主、Briefing 映射、原生物件动作与出处表 | [prototype-frontend](../src/components/prototype-frontend/) |
| 拍摄计划本、独立纸页编辑器、本机保存与账户同步 | [shooting-planner](../src/components/shooting-planner/)、[文档契约](../src/domain/planner/)、[私有服务](../src/server/workspace/planner/) |
| 正式全局样式 | [globals.css](../src/app/globals.css) |

前端来自原型移植后的独立实现：React 管理宿主与请求状态，原生 runtime 管理物件子树、动作与销毁；adapter 安全生成文本与详情，sources-view 组织来源表和单项依据。正式应用不加载 `prototype/data.js`、`solar.js` 或原型全局变量。

## 当前实现语义

- `src/server/` 是 server-only 网络边界；固定主机和参数，不接收任意 URL。`domain` / `content` 通过显式输入计算，不自行请求网络或读取系统时钟。前端消费结果，不另算一套摄影结论。
- 公开共享读取为shared-journal-read-v1，正文journal-content-v1，天气weather-evidence-v1。Briefing v2保留兼容仪表/旧调用与显式样例，旧photo-rules-v0.3/ecmwf-spatial-2026-10仍用于兼容及冻结研究基线。正常日刊消费自建物理模型、机会模型和受约束融合，参数及独立评价已由T09冻结，结果见research/interpretation/T09-RESULTS.md。
- 产品日固定为北京时间24格，按绝对时刻对齐来源。Open-Meteo 前一小时累计与 MET 后一小时累计分别处理；缺失为 null，来源、时间、单位、冲突、旧值和备用值保留。
- 逐源风险在主值选择后仍保留。正常主推/等待/记录由同一photography窗口与融合选择产生，期内时间由共享reader投影。旧[窗口实现](../src/domain/photography/windows.ts)仅用于兼容图与研究基线。
- 预报、天文计算与经验推断分开；AQI 不换算能见度，光线解释不伪装测光值，晚霞五级不表示概率。未知独立于最低等级。
- 正常晚霞模型使用GFS垂直云场、CAMS气溶胶及实际支持字段进行球面几何、太阳/观察双路径、多层遮挡与消光计算，保留完整时间序列、范围和整体/局部峰值。生产采样与研究209点采样按各自实际参数记录，缺失保持未知。旧ECMWF16点模型作为独立对照基线保留。

## 缓存与故障

共享日刊使用T02B持久分区缓存、来源元数据验证、租约和加权额度，T07C压缩证据对象与独立小时检查投影。实际获取时间保持，来源过期按字段失效，后台恢复与正文复用遵循后续T10合同。以下传统缓存描述适用于旧来源加载入口。

地点使用 Next Data Cache；逐时气象使用可替换的 `SharedSourceStore`，晚霞空间源使用独立的 `SunsetSourceStore` 与记录schema。PostgreSQL适配器将两类记录写入已迁移的 `source_cache_entries` 表，本机共用同一数据库的进程可复用。Vercel适配器隔离在单个模块，只有显式配置及运维验证声明满足时才创建 SDK 客户端；两种记录共用项目命名空间，通过各自key隔离。默认无源缓存；本地可显式选择 `HIKARI_SOURCE_CACHE=postgres`，Vercel仍需独立运行时验证。未配置或读取失败时，GFS/CAMS/ECMWF空间源可直接请求并标明降级，MET 关闭；`shared-configured` 只是适配器已配置的事实。

地点24小时、逐时源15分钟、晚霞空间源1小时重验证；晚霞失败冷却15分钟。失败旧值最多保留原始获取时间起3小时且覆盖目标日。缓存命中或304不刷新 `fetchedAt`。单源4秒、聚合6秒，四路并行，单次请求不立即重试；`createSourceLoader` 管理整个取数图的6秒预算，各源节点保留原有降级和故障隔离。遵守 Expires 和 Retry-After。16点空间请求按16个地点的API额度计算，不视为一个免费调用。真实共享、配额和 SDK 回退的限制见 [CURRENT](CURRENT.md)，精确实现说明见 [来源技术细节](data-sources.md)。

未选地点不生成天气；部分来源失败保留其他内容；整体天气不可用保留太阳计算并返回明确故障。共享客户端可见时按分钟和窗口边界读取，首期有界短轮询，跨日/取消/代次保护与30秒读取超时保持。旧fixture客户端仍支持15分钟刷新。

## AI 摄影建议与账户

`src/components/account/` 提供全局账户与模型设置，`src/components/shared/` 提供模态锁与手册纸页手势。服务由 `src/server/workspace/` 承接。

公共日刊使用journal/model站点配置和公共知识，与账户模型配置分离。账户私有建议保留显式API和既有配对校验，正常主页自动私有生成已经移除。以下账户传输/能力约束继续适用于显式私人调用。

阶段 06（`06-editorial-v3-architecture`）目标合同以 [V3 双轨分治与成篇撰稿架构设计](JOURNAL_PIPELINE_V3_DESIGN.md) 为准：公开正文 Clean Cutover 升级为 `journal-content-v2`（`mode: 'ai' | 'data-only'`），退役 `createFoundation` 伪文章模板与 V2 31 栏多轮互审；由前置封闭真值卡、1 次纯结构定盘融合、4 篇完整专栏（头版《今日总编手记》+ 三题材外拍专栏）并行撰稿与 1 次总编全刊统稿直改组成固定有界流水线；支持头版准入即出刊与 `pendingGenres` 单章同档补印，老报纸、外拍手册、纯数据详情与 `/showcase` 统一采用新版版式。切换完成前现行代码状态见下文阶段 03 V2 记录。

阶段 03 的现行 V2 生成以冻结的天气证据、摄影与晚霞模型、公共知识快照构建精简简报。一次综合分析映射回确定性融合，冻结编辑规划。总览、风光、人像、街拍共用字节稳定的前缀，输出按栏目键组织的自然正文。程序绑定事实和来源，以结构、安全文本和权限作硬校验。组内与跨组主线审各最多三轮，增量复审只覆盖本轮变动，跨组复审仅由总览和三题材建议的变动触发。最终 AI 文稿须完成同版适用审查。HTTP 编辑以总览组响应头、首个流事件或 3 秒等待为释放其余组的信号。展示分析理由采用独立的文字修订与增量复核，目标、窗口与晚霞理由耗尽后使用确定性依据。冻结融合和已有栏目保持原身份。硬校验与语义审查共用每栏两次返修，第二次可按档案使用同源升级模型。核心栏耗尽阻断出刊，整期最多三项边缘手册模板降级，模板只执行硬校验。[V2 数据流与契约](JOURNAL_PIPELINE_V2_DESIGN.md)

T01 扩展固定 HTTPS 传输为 SSE，默认空闲 60 秒、单次总超时 180 秒，保留固定 DNS/TLS、禁止重定向和版本撤权。SSE 原始流最多 8 MiB，单行、单事件、原始审计前缀和拼装正文各最多 256 KiB。非流式原始响应体最多 256 KiB。命名档案可配置阶段推理参数、并发和同源升级，HTTP 默认期内并发四，Codex 每认证串行。整体从首次领取起最多 900 秒，技术重试全期共享三次。

迁移 029 提供 `journal_v2_runs` 与 `journal_v2_items`，以租约 fence、活动配置与知识权威保护短事务，保存分析、逐栏版本、审查和累计耗用。重领继续原截止并复用合格进度。全部核验后，由原后台发布事务检查最新目标并提交不可变期次与 head。T06 切换调度、简化读端适用性并清理旧数量、修订和 99 块协议，历史旧协议期次走基础版和 V2 刷新。正常后台在切换前沿用现行整期协议。[存储与切换边界](JOURNAL_PIPELINE_V2_DESIGN.md#6-轻量块级-checkpoint-持久化与恢复前置落地) · [阶段 02 交接](workflow/archive/02-journal-block-pipeline/HANDOFF.md)

阶段 02/T04 的 `callSiteModel` 提供单次调用、版本授权和安全回执，按活动档案选择 Codex 或 HTTP 的三种输出模式。可信调用方可接收有界原件，`generateStructured` 继续为原整期链路执行严格 JSON 和完整 Schema。审查请求写入键为空。HTTP 复用安全 HTTPS 连接；Codex 继续经监督进程隔离工具与认证，回执区分等待、派发和用量状态。批调度和持久去重由后续协调与账本处理。[模型接口说明](../src/server/journal/model/README.md)

阶段 02/T03 由命名档案保存提供方设置和密钥，站点单例保存活动档案修订和单调递增的活动版本。CLI 通过档案修订与活动版本比较后提交，派发和发布继续检查活动版本。迁移 028 在同一事务内重包旧启用 HTTP 密钥、验证新绑定并移除单例密文，旧活动版本保持原值。更新 worker 前使用含旧密钥的密钥环运行迁移。命令与密钥轮转见[站点模型操作说明](../src/server/journal/model/README.md#operator-entry-point)。

阶段 02/T02 将公共日刊的知识检索分为候选端口与本地权威库。默认 SQL 适配器沿用公开摄影语料和条件关键词排序，后台按题材和窗口回读并核验候选。版本化快照随现有分析对象保存范围、正文摘要、语料世代与检索策略。整期生成复用准备时的快照，读端只调用本地权威校验。旧分析通过已存选择和计算摘要校验，发布事务继续锁定当前来源。补充刷新发现计算输入变化时使用现有权威刷新事务。详见[公共知识检索合同](JOURNAL_BLOCK_PIPELINE.md#4-可替换的公共知识检索)。

- Authing 托管邮箱验证码、Better Auth 1.7.25 OIDC 会话与本地 UUID 所有者隔离保护账户。模型 Key 由独立密钥环 AES-GCM 加密，更新或删除使旧调用失效。
- 模型传输固定公共 HTTPS、DNS 解析和实际连接地址，验证 TLS 主机并禁止重定向。天气仍通过固定 provider 获取。
- 显式私人建议接口生成七类摄影叙述，核对账户、配置、快照与配对hash。公共SSR和客户端仅读取共享日刊，账户变化不替换公共正文。
- PostgreSQL 保存账户、模型配置、限流、公共摄影知识和可选来源缓存。迁移005、013、015、017建立当前使用的表；旧数据库中的历史资料保留。
- AI 建议预算为一次调用、60秒、24 KiB 输入，能力检测保留独立文本、图像和工具探测。精确服务契约见[服务说明](../src/server/workspace/README.md)。

## 拍摄计划本

`ShootingPlanner` 位于账户提供者内，拥有独立于天气 HTML 子树的稳定宿主。纸页模板和编辑状态位于 ShadowRoot，正式纸张样式从 `public/planner/planner.css` 加载。背包入口和阅读层通过 `peer-objects` 与手册、订阅单协调取放。天气刷新只向计划本传递新的可收录快照。

`domain/planner` 定义版本为1的文档契约，分页结果由编辑器按固定纸幅计算。IndexedDB 保存本机原稿、账户缓存、原图、批注草稿和阅读位置。账户同步由该账户的显式选择开启，导入使用来源身份去重。本机原稿持续保留，账户缓存与资源按账户 ID 分区。

`/api/workspace/planner` 读写整个文档快照，写入使用基础版本与操作 UUID。客户端先保存本机，再上传引用图片，最后提交快照。未确认的请求保留操作身份，迟到响应只确认对应版本。多窗口写入通过本机时钟检测，账户写入通过数据库版本检测，合并保留双方不同内容。

迁移016建立 `planner_notebooks` 和 `planner_images`。图片服务当前使用 PostgreSQL bytea，独立适配器可按部署环境更换。原图以 SHA-256 寻址，引用实例独立保存批注、裁剪与旋转。图片上传校验类型、字节、尺寸与摘要，每张限15 MB、4000万像素。读写均核对会话账户及请求预期账户，响应禁止缓存，账户删除级联清理。回收夹与撤销使用到的原图继续保留。

报纸选时仪表与手册可将当前地点、日期时段、建议正文和来源收进已有或新建计划。引用保存快照，匹配地点与日期的新内容由用户主动更新。天气、天文计算和摄影推断分别标识。

## 解释层与共享日刊阶段目标合同

下文保留阶段 01 的模块与实施合同。阶段 03 的生成、审查、预算和读端适用性以 [V2 设计](JOURNAL_PIPELINE_V2_DESIGN.md)为准。

以下按 01 阶段任务号记载基线合同及其演进，旧版整期调用预算和配置形态仅适用于对应协议版本。各卡完成状态和遗留的实际运行证据见[归档交接](workflow/archive/01-interpretation-shared-journal/HANDOFF.md)。

| 边界 | 目标合同与归属 |
| --- | --- |
| 证据加载 | 沿用固定server-only provider/source-loader。T02扩展实际垂直云场、高度、AOD和适用辐射。证据ID关联来源/模型/起报/有效/获取时间、网格/单位/粒度/派生，缺失保持null/unknown。共同上游关系显式记录。缓存按字段、适配版本和源隔离 |
| 领域分析 | domain/photography接收显式证据、太阳、目标和now，输出光线/机会/时段/晚霞的结构化分项、覆盖、版本及依据。T04/T05负责纯模型，T09固定有案例依据的参数。spec§6.2风险资格贯穿所有出口 |
| AI与编辑 | src/server/journal为拟定公共生成模块，复用真实LangGraph、知识检索与安全传输。T08用同一证据版本生成分析、执行融合、编辑短/全文、校验候选。生成与修正预算有界，物理/风险/事实边界由程序执行 |
| 公共配置 | T06独立站点配置与配置版本，默认接入用户指定Codex订阅gpt-6-luna/max并支持切换。HTTP适配器沿用HTTPS、DNS/连接校验，订阅适配器按T01核实的运行环境与授权机制落实，两类配置均执行撤销校验。公共提示只含公共天气/模型/摄影知识。账户Key与私人计划/图片继续按所有者授权，站点配置不借用访问者凭证 |
| 持久发布 | T07拟用独立journal存储适配器，复用PostgreSQL连接边界。记录地点活跃、任务/租约、证据/配置版本、候选/不可变期刊、发布指针。地点/日期/期次去重，原子校验与指针切换，旧任务拒绝覆盖，失败可恢复。确切表结构和恢复合同经T01落实 |
| 调度/复用 | T10按北京时间每小时检查，普通地点访问续三天，常用地点持续。实质变化触发整期生成，有效分析/正文复用但生成/检查时间分开。首访自动准备。知识撤回、风险、配置、跨日与来源时效参与失效检查。无有效期采用确定性基础版 |
| 阅读入口 | T11接入SSR/API同一共享读取服务。公共主页同地点/日期/期次对游客与登录用户一致。期内状态使用公共时间投影，T12报纸/手册/时间轴/详情一致切换，保留稳定机会标识、锚点、打开状态与独立计划编辑宿主 |
| 能力入口 | T13在src/server/capabilities及对应API暴露天气查询/模型分析。T14为本机与账户计划提供读取/创建/修改。浏览器执行本机操作，服务器验证上传计划/图片所有者。操作包含基础版本与重试ID，复用已有保存/同步/冲突机制，旧文本保留并报告缺项 |
| 观测评估 | T03准备Eye2Sky/GFS带许可、时间与输入摘要的清单/标注。T09校准与独立评估分离，保留基线适配、误报/漏报/强弱/方向/范围/时段及参数。报告实际地域与输入近似 |

### 首期生成与发布修复合同

2026-11-19登记的首期修复合同已落地至T08D。当前采用prompt-v9 / validator-v15及patch-v2局部修订，候选绑定生成尝试的租约。T10A至T10C的变更和T15已发生的真实验收各自留证；T15真实闭环尚未完成。

- **证据与分析。** 程序从同一套规则产生按机会、窗口和晚霞限定的可选引用，绑定标量或区间端点、原值/可证精度、合法单位和显示方式。模型选择依据并写出摄影判断。完整证据用共享索引表达；原生时空覆盖、风险、未知及原始引用证明可追溯。入站选择仍经严格校验。
- **纠错与预算。** 首轮尽量收集可独立诊断的问题，反馈原片段、稳定位置和合法选择。修订绑定草稿摘要，只替换失败块，保留原文、修订及合并结果，合并后执行全部事实、语义和文案检查。单次生成尝试最多三次外部调用、分析和编辑共享一次修订、总时限30分钟。按真实阶段耗时、信封大小及可得用量分配截止时间，给编辑预留时间。
- **生成依据与发布权。** 原快照与生成时间不可变，当前发布目标随小时检查与时间投影推进。同日普通天气更新先推进最新目标，允许仍有复用价值的在途工作完成；若原有任务的发布权已失效，仅可保留可稽核成果。最新目标单独取得有效租约，按当前证据检查原断言、推荐资格、时态、风险和全部文案，在提交事务内再次核对目标、权限和当前投影。失效时去重安排最新目标。新增风险立即影响推荐；跨日、权限撤回和配置变更立即终止旧调用。
- **候选接管。** 领取工作后先查已保存的正文和分析。新租约复核源候选与审计摘要、版本兼容、最新适用性，记录源job/fence、原生成时间、最新检查及复核结果。发布结果可按操作身份重读；原件、旧租约、旧校验记录各自保留。续租覆盖保存、复核直到原子提交。历史v2候选可只读重验，跨日期、来源不完整或当前复核失败的原件仅留档。
- **观测。** 持久事件关联地点日、目标、尝试、租约代次、候选和期次，分别记录调用失败、语义拒绝、目标变化的具体维度、适用性理由、接管及发布终态；只记录实际取得的模型用量。受限原件供离线回放，普通运维日志保留受控原因与定位。

T10A已实现尝试级诊断。迁移026为 `journal_attempts` 增加有界事件列。带该列的v5备份保留诊断，旧备份读取时该列为空。运维可用 `scripts/journal-worker-status.ts --job <uuid>` 读取尝试进度及终态，原始提示、模型回复和租约令牌保留在受限来源。T10A-E1覆盖隔离库，启用新worker前需要迁移026。

T08B已接入提示v7、校验v13及分析wire v3。机会、窗口和晚霞在共享索引中选取各自可用的事实、证据、知识及定量选项。选择成功后统一编译为原有规范化数量证明，读取端可按原值和支持范围重验。历史v2 wire保留归档读取；生产和209点信封证据见T08B-E1。

T08C已接入提示v8和校验v14。首次分析继续用wire v3，分析与编辑各自的修订合同只接受绑定原稿摘要且覆盖全部失败块的替换。受限审计区分首次响应、格式拒绝原件、修订和合并摘要。以历史编辑耗时为基线预留270000ms，模型请求实际截止仍同时受站点单次和整期限制。见T08C-E1。

T10B已接入同一生成目标内的候选接管。新租约可复核旧fence的待验或就绪候选，再在不可变成功审计中绑定原候选、分析摘要、原生成时间和最新检查证明。发布事务复核后可按操作ID重读同一期回执。迁移027允许四次模型尝试之外专用于已保存候选的租约；该租约不能派发模型，恢复受活跃日、权限、证据、重验和租约约束。见T10B-E1。

T10C已分离在途生成与当前发布权。普通同日且授权兼容的检查可保留正在生成或已保存的旧工作，最新目标通过独立租约复查并在同一事务绑定成果和提交期次。正文读取从原生成依据重验，而绑定回执指向实际发布检查。JSONB读出时仅在原模型重建的结构和摘要均匹配后恢复数量证明原序。见T10C-E1。

T15真实回执确认通用修订数组能通过结构检查同时夹带健康块。T08D已接入prompt-v9 / validator-v15及patch-v2：按本次失败块产生严格的命名字段且禁止额外字段，固定每个替换的身份及原稿绑定，再执行现有合并和全量校验。内部`id/windowId`由程序恢复，修订文案不接受自由数字或把判断推回临近时段、现场的句尾。历史失败与原模型响应保留，证据见T08D-E1。

### 实施前需要落实的精确合同

T01报告须覆盖以下内容，主代理将接受的具体值写入本页和相关卡。未解决的依赖保留等待状态。

- 新schema版本及兼容策略，天气证据、模型分项、机会/窗口、AI判断/融合、期刊和能力错误的字段与稳定身份。现有Briefing、SSR、API、showcase和旧存储的读取路径。
- 新气象字段的真实来源、原生/派生方法与覆盖。前台6秒聚合等现有预算与后台增强加载预算分别落实。
- 期刊任务状态迁移、唯一键、租约/重试、原子发布条件、配置/知识撤销及恢复/备份处理，目标Serverless触发机制、鉴权和运行时限制。
- 公共模型提供方与确切调用/时长/输入/用量预算，实际授权范围。公共配置载入/更新/撤销入口。
- 常用地点维护来源、三天活跃边界、触发新期的判断变化定义，以及模型/融合校准参数的版本化入口。
- 天气/模型路由与真实日期覆盖。计划结构化操作集合、浏览器/服务器入口、版本/重试/冲突结果与旧自由文本缺项表示。
- Eye2Sky站点/日期抽样与标注尺度、质量筛选/校准/独立划分、历史GFS提前量与基线输入适配。样本量由实际数据和评估需求落实。

新增UI的产品设计沿用INTERPRETATION_DESIGN§7与DESIGN_REFERENCE。任何超出这些共识的重大界面变化先获得用户设计确认，工程合同完善不替代该确认。

### T01已接受的证据与实施合同（2026-11-16）

#### 天气证据与旧调用方

T02已新增`src/domain/schemas/evidence.ts`、类型导出和`loadWeatherEvidence`入口，保留Briefing schemaVersion="2"供现有SSR/API/客户端/showcase使用。增强证据版本为`weather-evidence-v1`，旧缓存独立读取，增强记录使用新的schema与键前缀。

| 对象 | 冻结的字段与语义 |
| --- | --- |
| WeatherEvidence | schemaVersion、id、target、requestedRange、actualCoverage、samplingPlan、series、comparisons、failures。target复用SourceTarget。时间范围采用绝对ISO时刻，半开区间。actualCoverage记录实际覆盖，缺口保留 |
| SamplingPlan | id、version、points（稳定id/经纬度）、pressureLevelsHpa。调用方提供空间点，provider不得固定旧16点方案 |
| EvidenceSeries | id、sourceId、provider、dataset、model、upstreamLineage、field、pressureHpa、unit、rawUnit、pointId、grid、issuedAt、runIdentity、fetchedAt、checkedAt、nativeStepSeconds、outputStepSeconds、temporalSemantics、derivation、samples |
| grid | requested、responseReference、nativeResolutionDegrees、nativeCell、selection（land/nearest/sea）、nativeCellStatus（verified/unavailable）。未核实nativeCell为null，保留响应参考坐标 |
| runIdentity | exact-run、latest-composite或unavailable。exact-run由明确run参数绑定，普通组合预报issuedAt=null，不能用获取时间或独立latest元数据补齐 |
| derivation | status为native/derived/unresolved，method可空，inputFields与references保留原始来源。原生粒度与API输出粒度分开记录 |
| sample | validTime、validRange、value、state（ok/missing/stale）、reasonCode。前一小时均值区间为[t−1h,t)，瞬时validRange可空，null保持缺失 |
| comparisons | 独立关联参与比较的证据ID、字段/点/时段及差异，来源共同上游可查。分歧可与旧值状态共存 |
| failures | 来源、字段/点/范围、稳定错误码及可读具体原因。单源失败保留其余证据，缺失不制造零值 |

`loadWeatherEvidence({target,range,samplingPlan,run,signal,deadline})`为独立服务端固定provider入口。run采用指定起报或最新组合的显式联合类型。id为规范化内容摘要，包含适配版本、目标、模型/运行、采样、时轴、值与出处，获取时间不单独制造新的分析身份。cache key包含endpoint profile、字段/单位、模型/起报策略、采样、日期范围、时区和适配版本。

后台初始预算采用单HTTP请求15秒、单次装配60秒、同源并发2。调用方deadline可收紧，取消传播，任务重试由持久调度处理。前台现有4秒/6秒预算继续适用于旧按请求路径。每小时检查先比较源版本/有效缓存，再决定取数，避免23省会按小时重复下载整套空间场超出天气源限额。

T01于南昌28.68/115.86核验GFS压力云/高度、四项辐射及CAMS AOD。单起报2026-11-16T00:00的实际非空层为1000/925/850/700/600/500/400/300/250/200/150/100 hPa，初始增强配置采用这12层。其余9个已请求层全空。单起报序列从UTC00开始，按绝对时刻对齐北京时间，未覆盖时段为空。位势高度单位m、海平面基准，地下压力层单独标记。

GFS总短波、水平直射、散射、法向直射分别命名，保留前一小时均值。官方散射原生/派生章节冲突，T02核定实际provider实现并保存来源，核定前derivation.status=unresolved。CAMS AOD为550nm整柱无量纲量，原始单位空串只对此字段映射标准单位1。原生3小时与API小时输出、约0.4°分辨率分别保留。源共同上游与ECMWF压力云的湿度推算明确记录。[GFS](https://open-meteo.com/en/docs/gfs-api) [CAMS](https://open-meteo.com/en/docs/air-quality-api) [单起报](https://open-meteo.com/en/docs/single-runs-api) [更新元数据](https://open-meteo.com/en/docs/model-updates)

#### 计划操作、身份与幂等

T14保留notebook version=1及整个notebook的账户revision。本机clock用于CAS，editId和attempt保持上传中继续编辑的身份。新增`Plan.context`为可选且可空对象，包含`place:{placeId}|null`、`timeRange:{start,end}|null`、`intent:{genre,goal}|null`。原location/date/genre/intent/schedule文本保留。旧全量PUT遗漏context时保留当前同ID已保存context，显式null表示清除。

结构化写入为`planner-operation-v1`，字段为operationId(UUID)、baseVersion(local/clock或account/revision)、operation。操作包含`plan.create`（完整Plan）与`plan.update`（planId、patch）。patch只接受已有可编辑字段和context，id/createdAt/copiedFrom保持身份语义。列表整体替换受同一CAS约束，子项ID唯一性、文档大小及图片所有权校验贯穿写入。

读取返回稳定计划ID、当前内容、版本、缺项和identityLinks。缺结构化地点/有效范围/拍摄意图返回missingFields的具体路径/原因，调用参数可补充查询上下文，写回走明确操作。创建/修改返回operationId、appliedVersion、planId、status(saved-local/saved-account/replayed)、syncStatus(local-only/pending/synced)、currentVersion、missingFields和identityLinks。原始应用版本与当前版本分离，重放结果不覆盖新正文。

账户新增`018_planner_operations.sql`，回执唯一键(owner_id,operation_id)，随所有者删除。事务依次锁定账户并检查删除状态、查询回执/请求摘要、锁notebook并比较revision、执行纯操作和图片所有权检查、更新revision并插入回执。相同操作ID/请求摘要返回原结果，摘要不同返回OPERATION_ID_REUSED。旧全量PUT经过同一回执服务并保持旧响应形状。A→B→重试A必须幂等。

本机升级IndexedDB增加回执store，旧notebooks/assets/settings及已有记录保留。readwrite事务同时检查账户墓碑、clock与回执，写文档和回执。绑定现有活动PlannerStorage写队列并flush成功后才报告saved，禁止另造竞争storage实例。账户清除同时清除其回执。游客导入沿用现有复制与copiedFrom，能力返回旧/新计划ID映射与图片关系。

服务路由固定为`GET|POST /api/workspace/planner/capabilities`，复用requireAccount、X-Planner-Owner、同源写检查和withOwnerLock。GET读取账户计划（可按planId筛选），POST提交结构化操作。本机入口位于`src/components/shooting-planner/capabilities.ts`，从正式ShootingPlanner宿主注册当前session/runtime并返回清理函数，提供可导入的活动能力获取函数。读取/修改先通过runtime保存当前编辑和批注，再经同一session执行，完成后同步runtime快照并保留阅读状态。卸载/账户变化使旧能力失效。

错误保留PLANNER_CONFLICT、IMAGES_PENDING、ACCOUNT_CHANGED，新增OPERATION_ID_REUSED、PLAN_NOT_FOUND、PLAN_ID_EXISTS、LOCAL_VERSION_CONFLICT、LOCAL_SAVE_FAILED、INVALID_OPERATION。实际错误结果需稳定且可检查。T14拥有planner域、storage/capabilities、index.tsx及必要runtime.js/runtime.d.ts、workspace/planner服务/路由、上述API、迁移018和定向计划测试。共享类型、天气模块和prototype-frontend由其他任务负责。

#### 公共推理与调度初始合同

站点推理配置为可切换联合类型codex-subscription/openai-compatible，含独立version/enabled/model/credentialRef，订阅含effort/runtimeRef，HTTP适配含endpoint。默认Codex订阅gpt-6-luna/max，站点总用量上限null。统一generateStructured接收configVersion/requestId/purpose/promptVersion/input/outputSchema/signal/deadline，返回output、requested/observed model与effort、runtimeVersion、usage、finishedAt。runtime未报告字段保持null。

T01确认本机Codex 0.165.0使用ChatGPT登录，缓存列出luna/max。正式自动化认证要求可信私有runner、安全保存刷新后的认证及同一认证串行运行。T06需实际验证配置隔离、工具/文件权限、JSONL结构输出、取消、撤销和认证持久化。初始单次180秒、每期分析/编辑/至多一次修正、输入128KiB/输出256KiB作为可调运行起点，依据真实max运行修正。公开API不接受任意prompt或exec。部署运行器需可执行对应CLI并安全持久回写认证。[非交互执行](https://learn.chatgpt.com/docs/non-interactive-mode) [自动化认证](https://learn.chatgpt.com/docs/auth/ci-cd-auth)

新持久表使用journal_*及site_inference_configs，独立于主库遗留jobs/receipts。T06使用迁移019建立站点配置，T07使用020建立期刊存储，基于PostgreSQL合同可先本地隔离库实现，目标托管设施的真实验证仍为待验。检查去重键placeId/localDate/checkHour，生成去重包括证据/模型/融合/知识/提示/配置版本。租约含token/expiry/fencing，网络在短事务外执行，保存和发布再次检查fencing及有效版本。原子发布不可变edition并切换地点/日head。

T07B补充每小时检查与长生成衔接。day分别保存最新检查证据和当前生成目标证据，生成候选/审计始终绑定原目标不可变证据。completeCheck保持现有默认失效行为，新增仅可信调度使用的retainGeneration可选参数，包含预期generationVersion、targetIdentity、evidenceId及完整versions，且只能与generation=null并用。在day/job锁内核对当前目标CAS、配置/知识有效性，并以实际天气规范化内容重新计算身份比较，只有排除fetchedAt/checkedAt后天气完全相同才可保留目标。天气数值、样本状态、风险输入、缺失、来源/起报、范围或采样改变一律不能保留，不能只信任传入weather.id。T10另外检查时段与正文语义适用性。保留时最新检查/投影与weatherCheckedAt正常前进，原生成job/fence及证据不改；生成租约和发布以当前目标证据指针验证。新实质目标仍原子作废旧任务。读取同时返回最新检查与生成目标身份，供T10作决定。迁移022兼容已有任务和期刊，新备份版本保留两类证据关系并兼容v1/v2恢复，恢复仍隔离全部任务、检查当前配置/知识，禁止恢复旧任务执行权。

任务状态queued→leased→generating→validating→ready→published，错误进入retry_wait/failed/superseded。初始失败退避1/5/15分钟，遵守更长Retry-After，后续小时检查可建立新尝试。每次真实网页访问续rolling72h，后台/健康检查不续期，pinned地点持续。新风险先更新推荐资格，读取时投影时间/风险，正文在随后整期更新。

用户2026-11-17选择Railway Hobby作为目标。按需服务承载Next.js与受保护后台入口，持久磁盘保存独立Codex认证，PostgreSQL保存期刊与任务。平台定时任务触发每小时检查，首访可唤醒服务并发起后台准备，重试从持久任务恢复。T10在派发前落实具体唤醒、任务排空、冷启动重试和连接关闭合同，每个地点/生成阶段分任务。使用磁盘的服务单副本，重新部署存在短暂停机，租约与恢复覆盖中断。实际磁盘flock/原子写及Linux原生CLI由T10/T15目标环境验证。[定时任务](https://docs.railway.com/cron-jobs) [持久磁盘](https://docs.railway.com/volumes/reference)

Railway按出站流量检测空闲，通常最后流量后5–10分钟休眠，HTTP或同项目私网请求唤醒。数据库连接/遥测需允许空闲，首个唤醒请求可能502，触发端采用有界重试。Hobby每月最低5美元含等额用量，超额按实际资源计费。当前仅确认部署目标，资源开通、数据迁移和公开上线按用户授权执行，目标成本以实测负载记录。[按需服务](https://docs.railway.com/deployments/serverless) [套餐与用量](https://docs.railway.com/pricing/plans)

#### 观测实施方案与仍待核实的数据

T03采用64站点日初始候选，校准OLUOL/OLDLR在2022年4–7月每月2/9/16/23日，独立ESENS/LEEER每月5/12/19/26日。先冻结候选及扩充顺序，再按影像质量筛选，正负/等级不足继续按预定顺序扩充。每例日落前60分钟至后45分钟，保存UTC原始时间、有效标定、曝光切换、mask、缺帧/遮挡。标签包含可观测/排除理由、发生、0–4强弱、方向/高度范围、可见面积比例、起止/峰值、标注者/置信/证据帧/规则版本。

影像CC BY-SA 3.0，气象/云高仪CDLA Sharing 1.0。本地数据使用仓库外可恢复目录并保留清单/摘要，按Range读取所需内容，T03落实实际体积及可重试下载。历史GFS从原始0.25°产品配对，记录run/forecastStep/validTime/availableAt与发布可用性证据、URL/ETag/SHA256/GRIB层/裁剪/插值/单位转换。起报至少早于日落12小时只是选择规则，历史公开时间证据仍需补齐。缺历史AOD另寻可追溯资料，完整输入评估保留为本阶段目标。T03调查实际许可/访问/体积后执行免费数据获取，新的付费数据访问需授权。[Eye2Sky许可](https://eye2sky.de/data/license/) [说明](https://eye2sky.de/data/data_description/index.html) [历史GFS](https://gdex.ucar.edu/datasets/d084001/)

### T02/T14已接入状态

天气增强入口为source-loader导出的loadWeatherEvidence/createWeatherEvidenceLoader和显式loadSources(target,options)。公开证据schema weather-evidence-v1，适配版本open-meteo-evidence-v2。当前实际GFS请求gfs_seamless，原生子模型粒度未绑定时为null，区别T01调查使用的gfs_global。公开结构的temporalSemantics保留前一小时均值/累计/最大值/概率和MET后一小时累计，比较按真实区间对齐。压力原生格点仍未知，响应参考坐标经过位置/批量归属验证。真实响应及摘要见tests/fixtures/weather-evidence-live。

计划能力正式导出getActivePlannerCapabilities，绑定当前ShootingPlanner会话并在离开时撤销。结构化update自动推进updatedAt，context.intent.genre为三题材枚举或null。旧数据读取容许历史子ID重复，结构操作校验所写计划。账户旧PUT紧凑回执使用请求摘要/版本/context补全映射重建原始响应，本机回执使用SHA256。迁移018与IndexedDB v2已落实，本机工作库已应用018。

### T04光线与机会模型接口合同

T04使用domain/photography/evidence-types、sampling、light、opportunities、windows、analysis及content/interpret/evidence模块，从photography/index导出analyzeEvidencePhotography。输入包含evidence、solar、now、pointId、可选goals和可选EvidencePhotographyParameters，默认参数与parameterVersion独立导出。输入为目标地点单日，半开结束可到次日00，跨日分析由能力层按日组合。pointId对应实际目标坐标，太阳输入与目标日期/地点一致。参数有限性与范围校验明确。

输出统一模型/参数/输入身份、覆盖/分项/风险/未知/近似、稳定机会ID和原始窗口、剩余窗口、候选/主推/等待/已过投影及完整天文范围。now变化只投影时间，不重新命名同一机会。风险复用assessSourceRisks与excludesOutdoor，新主推资格函数同时用于旧窗口，防止备用来源的冻雨/阵风绕过资格约束。摄影机会参数经T09八案例取舍审阅后保留未校准工程身份，增强光线实际消费垂直云场、辐射和AOD并保留缺项。

T03工程可评估覆盖门槛为每个split的正式可观测区间至少覆盖2个正例站点日与2个负例站点日，两split合计至少2个非零强弱等级。完成冻结64候选后按预定顺序补充，初始与追加队列分开报告，说明追加原因与停止规则，保留实际分母/置信区间。该门槛保证指标可计算，观测未覆盖等级继续明确记录。影像已目击可判发生，后段缺失/欠曝时不能把未见当整窗负例。+45分钟为采样范围，分项保存可观测覆盖，尾段缺口不抹去已有效的强弱/方向证据。

T04已接入analyzeEvidencePhotography、projectEvidenceWindows、readingsAt、qualifyEvidenceWindow与createEvidenceInterpretation，10类目标共享风险/窗口。顶层eligibility供晚霞/融合直接复用。phase包含明确twilight阶段，辐射约束限定同源/模型/起报/区间，低云少不单独否定高云条件下的漫射。

### T02A历史原始区间合同

T03实测2022 GFS辐射为3/6小时均值，降水含3/6小时累计。新增interval-mean/interval-sum，validTime表示区间终点，validRange记录真实起止，单位/数值完整保留。输出步长和统计区间分别记录，区间部分相交时只裁剪coverage，不缩放观测值。模型可按同源同run同区间辐射均值判断该时段倾向，weatherCoverage保留原范围。长累计不均摊为小时量，也不直接套小时风险/分歧阈值。缺小时降水时风险资格未知，已有雷暴/风等风险继续阻断。通用区间比较仅相同范围/单位/物理量，未标定阈值可记录未知。旧hourly/instant兼容。

### T06站点配置与调用实施边界

站点配置由仅服务端的运维入口维护，新增scripts/journal-model-config.ts支持读取遮罩状态、按baseVersion更新、禁用。public网页和账户配置接口不获得站点写权限。默认配置Codex订阅gpt-6-luna/max由运维显式初始化，数据库未配置时返回明确未配置状态。T06拥有迁移019_site_inference_configs.sql，T07迁移号调整为020，避免持久配置依赖倒置。

site_inference_configs采用单站点记录与单调version、enabled、provider、model、版本化安全配置及加密HTTP凭证。更新/禁用在事务内检查baseVersion；禁用保留版本墓碑。HTTP凭证绑定独立站点身份与版本，不借用账户记录。Codex可执行程序和认证运行目录使用服务端可信runtimeRef映射，公共输入不能设置命令、目录或环境变量。runtimeRef可配置无凭据HTTP回环proxyUrl，订阅CLI仅接收该受信HTTPS_PROXY及实测所需代理变量；当前本机系统代理为127.0.0.1:7890，运行器使用现有代理配置。HTTP兼容适配与账户TLS端点校验继续独立执行。读取视图只返回配置状态、版本、提供方、模型和允许公开的能力状态，认证目录和凭证不返回。独立服务函数提供事务内有效版本断言，供T07发布与T08生成复用。

T06在网络/进程启动前及返回后检查配置版本，跨进程撤销通过数据库重新检查保证旧结果不能发布。同进程取消追踪使用独立站点命名空间；任务deadline、取消与输出上限覆盖排队和进程终止。单次调用预算180秒为初始值，真实max运行后可据耗时调整，站点总量上限保持null。T08持有每期至多分析/编辑/一次修正的预算。

Codex以隔离工作目录和受控环境运行，输入仅为经过schema限定的公共证据。关闭工作区/个人指令、技能、扩展、MCP与不需要的工具，认证刷新持久化及同一运行凭证的串行锁由受信运行器负责。配置开关本身仅作为配置证据，T06须实际验证注入输入无法读取外部文件、启动命令、调用网络工具或修改文件。若当前CLI缺少可证明的隔离边界，先报告准确能力缺口并实现受控运行器方案后继续真实调用验收。系统路径与密钥不得进入模型上下文、日志或公开返回。[官方配置](https://learn.chatgpt.com/docs/config-file/config-reference)

### T05新晚霞模型与基线边界

现有src/domain/photography/sunset.ts的assessSunsetOpportunity、sunset-input.ts及ecmwf-spatial-2026-10作为冻结评估基线保留。T05新增sunset-physics/模块及独立assessPhysicalSunset入口，从photography/index导出。新入口接受WeatherEvidence、同目标太阳计算、显式now、目标pointId和完整版本化参数，输出schema/model/parameter/input身份、评价范围、完整时间序列、逐方向/层分项、整体与局部峰值、五档或unknown、有效窗口、风险资格、出处、缺项和近似。T08/T13使用新入口，T09分别调用新入口与冻结基线，旧Briefing在T11接入前仍可使用旧入口。基线的GFS历史适配须记录模式/字段/时序差别，不能把GFS输入标成真实ECMWF观测证据。

新采样计划通过独立createPhysicalSunsetSamplingPlan返回T02 SamplingPlan，显式版本、点ID和压力层。几何/空间参数、采样间隔与消光参数进入完整配置并可供T09校准。物理时间积分可细于天气步长，输出同时保留原天气支持区间与所用空间插值/近似，不宣称形成更细气象预报。空间支持之外及缺失层/路径保留unknown。主推/等待资格复用T04/T02A的qualifyEvidenceWindow，缺小时降水不能从长累计推断小时风险。

2026-11-16再次核实，Sunsetbot理论与操作原文可通过无www域名读取，章节一包括球面/抛物线几何、路径消光积分、瑞利波长依赖和气溶胶指数垂直分布，章节四包括截面、云边界与前后序列检验。公式以图片保存，T05须查看相关原图并在方法注释标注公式、单位与自建近似。主代理本机临时参考位于/tmp/hikari-sunsetbot-yi.html及yi/si.txt，原始网页出处为正式引用来源。[理论篇](https://sunsetbot.top/halo/posts/2026/huo-shao-yun-yu-bao-jiao-cheng-zhang-jie-yi/) [操作篇](https://sunsetbot.top/halo/posts/2026/huo-shao-yun-yu-bao-jiao-cheng-zhang-jie-si/)

### T03实际可观测范围与定量单位

64个初始站点日已全部采集，148个冻结补充候选完成目录/原帧质量预筛。实际缺口集中在曝光转换和日落后尾部。校准32例最长连续可观测区间中位52分钟，独立32例中位42分钟。整窗阴性不足时，不能把完整[-60,+45]阴性作为所有分项的必要条件。原全窗发生/强弱/起止标签继续按实际可观测性判定。

T03在模型评估前冻结全部连续可判区间及其筛选规则，按区间形成intervalLabels，包含实际起止、0或1–4强弱、方向/范围、依据帧及未覆盖部分。全部合格区间进入T09对应统计，按站点日分组并报告分母，帧不能当作独立站点日。太阳本体和无云天空色带不计着色云。可评估区间需覆盖实际日落后数据。区间选择以影像质量和固定规则确定，不能使用模型输出。全窗缺阴性时全窗混淆表保持不可计算，区间误报/漏报及分项评价使用双方同一实际覆盖。T09仍交付所有可计算的完整定量对照及准确未知范围。

### T07持久存储实施接口

迁移020建立journal_*表。地点记录保存已解析SourceTarget、pinned、lastVisitedAt和activeUntil，真实访问按max(旧activeUntil, now+72h)续期，调度读取不续期。placeId/北京时间日期的状态记录保存当前检查序号、最新有效证据身份、所需生成版本和发布指针，检查记录以placeId/localDate/checkHour唯一。

任务领取使用短事务、租约token、到期时刻及单调fencing。租约内每次状态转换、候选保存和发布都检查同一租约与最新目标版本。过期租约可被新worker领取，旧token失效，heartbeat不能复活已被领取的租约。check/generate任务共享queued/leased/retry_wait/failed/superseded及租约规则；check成功以completed结束，generate经过generating/validating/ready后published。retry_wait保存可再领取时刻与结构化失败原因，默认一次初始尝试加三次1/5/15分钟重试，尊重更长Retry-After。耗尽后保留failed及尝试历史，后续小时检查可按T10恢复策略显式重启或创建新目标，不能在同次执行中无限重试。网络/模型运行在事务外。进程退出后的leased/generating/validating/ready任务可恢复，completed/published/superseded为终态。

候选与期刊存储使用公共内容快照和显式版本元数据，含证据/模型/参数/融合/知识/提示/站点配置版本、生成时间、天气检查时间、验证状态、调用用量。T07定义持久封装与JSON边界，正文精确类型及生成校验归T08，并通过同一存储入口传入。封装不接收ownerId、账户凭据或私人计划/图片，模型配置只存version与非秘密元数据。证据与正文按内容摘要校验，不可变期刊禁止原地更新。

publish在同一事务锁定地点日状态与任务，校验当前fencing/租约/目标生成版本、同目标证据及候选验证通过，再调用T06 assertSiteConfigVersion与既有assertKnowledgeActive。校验通过后插入不可变edition并切换head，重复相同发布操作返回原期次，冲突内容拒绝。旧检查完成不能回退最新上下文，晚到生成不能覆盖较新生成目标。内容复用只推进weatherCheckedAt及检查记录，contentGeneratedAt/publishedAt保留真实时刻。读取服务可分别取得已发布内容与最新风险/时间投影依据。

无数据库时返回显式storage-unavailable供T11基础版路径使用。T07验证仅在隔离测试库应用/重复应用迁移、并发/崩溃/重试/撤销/恢复并保留既有账户与计划。恢复校验面向隔离恢复目标，站点配置、知识与所有权撤销状态以当前有效状态为准，备份中的状态不能绕过发布和账户删除约束。

### T04A北京时间太阳事件修正

主代理通过正式calculateSolarEvents复现，德国53.14N/8.22E的2022-04-02T18:03:38Z日落属于北京时间4/3，但函数仅取北京时间4/3中午对应的当地太阳周期，将日落错误置null。T04A改为在相邻太阳周期中按目标北京时间日选择实际事件，并按同一晨/昏周期组成完整天文范围。日内可先日落后日出，各组内部时序保持有效；跨午夜范围只要实际相交即保留原范围。Briefing校验据此接纳完整范围。T03观测采样的Astral相机海拔日落与SunCalc海平面日落是不同方法，差异记录到评估适配，不能改动原时间或绕过正式入口。

T04A同时复现53.14N/166.5W在北京时间2022-04-03相交两组晨光。SolarEvents向后兼容新增可选occurrences，分别保存sunrise/sunset瞬时数组及morningBlue/morningGolden/eveningGolden/eveningBlue完整范围数组，按实际时刻排序去重。瞬时归目标日，范围按相交保留。兼容单字段优先使用本日日出/日落所在周期，多个同类日内事件取最早并在notes指出，全部实际事件保留在occurrences。旧记录缺occurrences时消费者回退单字段。T04新分析阶段/范围使用完整列表，T05同样消费全部适用日落周期。

### T06已接入接口与运行条件

generateStructured采用Zod outputSchema，返回结构化output与requested/observed、runtimeVersion、usage、耗时、结束时间及隔离摘要。CLI0.165.0真实受控luna/max已验证，未报告的模型/effort保持null。固定Python supervisor持有并向CLI继承POSIX flock，认证直接刷新到受限持久run目录。正常退出、失败、下次启动均在锁内恢复并原子提升认证；外部登录冲突保留两份，通过运维recover-runtime显式处理。固定无工具catalog、提示预检、版本验证和实际工具事件拒绝形成调用边界。部署携带supervisor.py、Python3.9+及可靠持久锁/原子写目录。019的assertSiteConfigVersion在发布事务内持SHARE锁，与配置CAS更新互斥。单调用初始180s可运维调整，站点总量上限null，每期调用数量归T08。

### T10空间取数与配额核算

当前生产采样计划为61点/12压力层，T09研究评价使用209点完整历史输入，采样覆盖分别记录。T10按最终计划核算23常用地点及活跃地点的真实加权用量，按上游实际更新身份共享缓存和合并取数。每小时检查必须保留，天气来源尚无新版本时复用仍有效原场并重新投影时段。Open-Meteo官方2026-11-17页面规定免费600次/分、5000次/小时、10000次/日及300000次/月，超过10变量按变量数加权，不能按HTTP批次数计量。T10/T15使用最终变量、地点、请求日期和缓存实测确认用量与失败恢复；若完整需求超出免费额度，向用户提交实际方案与费用，保留完整采样需求。[官方额度与计量](https://open-meteo.com/en/pricing)

T10准备核查已取得ncep_gfs013、ncep_gfs025、ecmwf_ifs及cams_global的官方meta.json，实际返回初始化、修改、可用时间与更新间隔。前三者间隔21600秒，CAMS为43200秒。这些元数据用于判断缓存是否需要刷新，天气响应未报告的逐字段run身份仍保持latest-composite。免费与付费元数据应对应各自端点，分布式更新后按官方建议等待10分钟再取对应场；元数据失败保留失败状态并遵守已有缓存过期规则。不得用meta.json的3600秒输出分辨率替代CAMS原生三小时步长。[元数据合同](https://open-meteo.com/en/docs/model-updates)

常用地点当前按23省会含台北合同实施。既有geocoding归一化只接受大陆行政区及Asia/Shanghai、Asia/Urumqi，T10须显式补台北地点的固定来源解析和正常ID读取/搜索衔接，保留实际上游行政信息及产品Asia/Shanghai时间。名单配置变更需要幂等同步pinned状态，移除固定地点后仍遵守其真实访问活跃期。

### T05已接入接口

assessPhysicalSunset输出physical-sunset-v1结构，完整参数控制期望压力层，缺层以unknown进入双路径。createPhysicalSunsetSamplingPlan默认61点，完整结果包含weatherSupport/columnSupport、逐帧方向/层光路、overall/peak、真实evaluationRanges及风险窗口。createPhysicalSunsetInterpretation按剩余帧投影等级、方向与等待资格。T08仅向AI发送可追溯摘要，完整约6MB物理记录由T07持久保存。当前采用physical-sunset-parameters-t09-v3，SunCalc日落前65分钟/后50分钟、5分钟几何积分覆盖实际观察窗。brightnessReference=.16、前两阈值.001/.004、cell=.001来自校准；上两档.16/.28及几何光学保留工程量。逐参数身份和独立结果见research/interpretation/T09-RESULTS.md。

### T07已接入接口

createJournalStore接收显式时钟及服务端严格body/analysis/projection schema，底层使用workspace PostgreSQL边界。020已应用本机主库。visit/setPinned、enqueueCurrentCheck/claim/heartbeat、completeCheck、requireGeneration、transition/saveCandidate/validateCandidate/publish以及read/getEvidence组成持久生命周期。小时检查序号为hour+1，迟到旧小时无法覆盖新小时。完整证据/物理模型独立存储，正常读取只取正文和紧凑风险/时间投影。失败4次后需显式restartFailed开启带历史的retry cycle。exportJournalBackup/restoreJournalBackup仅处理journal表，隔离恢复依据当前配置/知识验证head，全部旧任务superseded。

### T08整期合同与生成边界

T08在journal/generation/定义独立版本化JournalContent及生成结果schema，通过服务端严格schema适配T07。现有Briefing v2兼容由T11集成，T08不修改已有入口。整期正文覆盖头条/导语、今日光线、全部三题材的机会与完整建议、统一时段、晚霞、各题材手册的时机/用光/取景/操作/胶片/备选及可读依据。短段和全文分别生成完整内容，禁止用截句制造短段。所有段落用稳定机会/窗口/事实/知识ID关联同一融合结果。

真实LangGraph节点负责证据与纯模型、公共知识筛选、AI分析、程序融合、整期编辑、事实/语义检查和候选封装。知识沿用当前公共来源/适用性及撤回机制，公共上下文不读账户资料。完整天气/物理记录保存在分析证据，模型输入为覆盖全部时间段及关键字段/方向/整体与峰值/缺失的可追溯摘要，满足T06单次128KiB边界；摘要保留支持ID与原时段/粒度，不能因压缩遗漏风险或把unknown变成确定结论。

AI分析提出有引用和理由的结构化判断，确定性函数执行分类型权重、调整上限及风险资格。初始融合参数须完整版本化并显式uncalibrated，物理判断确定性权重严格大于0.5，画面价值/构图/机会取舍可给AI更高权重，T09完成案例与9组参数对照，缺少整窗阴性及画面价值标签，物理.8/.4与画面.35/1.25保留uncalibrated工程身份。事实数值、太阳时刻、实际窗口范围、来源、缺失和风险资格保持证据约束，未知物理分项不可由AI填为已知。编辑仅消费融合后的统一结果，主推荐限定未结束且符合资格的窗口。

每次生成至多分析、编辑及一次修正共三次外部调用；错误格式/语义共享这一修正额度，修正后重新执行全部发布检查。超时/取消/配置或知识失效及预算超限返回稳定失败和可用确定性基础版，未通过候选不能提交passed状态。传给store的可发布正文、版本、用量、生成时刻必须来自本次真实链路。store的最终验证及publish由调用方按租约执行，网络调用保留在事务外。T08同时交付无模型/失败时覆盖全部栏目且具真实证据/未知状态的基础版。

### T06A失败执行记录

T08复现输出校验错误会丢失provider已返回用量，T06A在SiteModelError增加可选execution，字段对齐成功StructuredResult去除output的安全执行元数据。保留实际取得的requested/observed/runtimeVersion/usage/durationMs/finishedAt/configVersion/requestId/purpose/promptVersion/isolation，未取得保持null。正文、原响应、提示、路径和凭据不附于错误。撤销/取消优先级和原code/currentVersion保持，T08以同一字段记录成功和失败尝试，无额外模型重试。

### T07A生成分析持久合同

completeCheck保留生成前完整确定性证据。生成后AI分析、融合理由、公开提示/摘要、检查及执行记录使用独立不可变generation analysis产物。021新增存储及候选/期次绑定，保持020与存量数据兼容。createJournalStore可选generationAnalysisSchema，配置后saveCandidate第四参必须通过该schema；未配置旧调用方继续工作，旧期次摘要为null。产物在候选同事务内保存，绑定job/fence/evidence和内容摘要，相同写入幂等，冲突拒绝。publish固定generationAnalysisDigest，普通read只返回摘要，可信getGenerationAnalysis(digest)读取完整产物。

产物继续执行公共JSON与敏感信息边界。T08定义严格JournalGenerationAuditSchema，以evidenceIdentity引用已有天气/纯模型，不重复完整物理数组。备份新格式保留产物与所有摘要引用，恢复同时支持v1旧备份与新格式，校验内容及job/fence/evidence/候选/期次关系，维持隔离恢复、当前权限和旧任务superseded规则。事务失败不得留下孤立候选或不匹配的发布绑定。

生成失败也须保留已发生的调用记录。T07A提供可信saveGenerationAnalysis(lease, analysis)，在有效generate租约下保存一次不可变失败产物，candidateDigest为null，不创建候选。同fence已存在候选或不同产物时拒绝，失败产物不能就地升级为成功；重试用新fence保存独立记录。T08在返回基础版前保存失败审计，T10随后执行retry/failed转换。恢复按job与对应历史attempt的fence/evidence验证失败产物，不能要求历史fence等于job最新fence。可信analyzeJournalEvidence失败也保留安全调用审计供T09记录，不携带无效原输出或秘密。

T08真实整期分析先后触及180s与300s上限，provider未返回用量，保持unknown并返回基础版。主代理用同一luna/max运行器诊断，最小输入11.449s成功；第二轮原始109240bytes输入用最小输出schema14.562s成功，实际44501input/77output tokens，认证/网络/大输入传输可用。当前本机站点配置version3、timeout600000ms，整期最多三次调用、共享一次修正、总时限1800000ms。T08压缩重复稳定ID、时序及支持集合，保留完整可逆来源绑定，以降低复杂分析的阅读与输出负担。模型/effort及站点总量上限null保持用户选择。后续T10按实测长任务耗时处理租约、后台执行及小时调度。

T08窗口融合以已受物理权重约束的rankingScore为首排序，分数相同时使用已验证且符合资格的AI preferredWindowIds，再按开始时刻/ID稳定排序。偏好不能越过更高分、风险阻断、已结束或过短窗口。新融合结果保存windowDecisions及对应tradeoff理由，全文依据引用同一窗口取舍。旧审计的新字段保持可选且不默认物化，避免读取时改变已持久内容摘要。离线新程序重验真实分析须保留原始模型响应/提示与实际调用版本，另记重验身份。

T08终稿采用版本化、可追溯的确定性转换，清除面向模型的制作指令尾句，按对应太阳计算范围将黄金时段与实际光色区分，将来源故障码转换为具体中文状态。原始模型响应、提示、用量及变更记录保留在审计。journal-fusion-v2-uncalibrated承载窗口偏好/取舍衔接，数值初始参数不变；已有ready候选不可同fence覆写，重验后的新结果通过requireGeneration开启新目标和fence，保留实际AI调用版本与当前程序版本的区别。

### T09观测评价协议边界

全部84冻结可观测区间进入结果与未知分母，统计按站点日等权并聚类。模型计算先覆盖Astral观测窗，再按实际共同支持裁剪。区间代表强度以完整支持的frame结果对照已目击序数，原标签的下界/删失保留；生产overall仍保留完整时空加权结论并单独报告，局部峰值不能替代整体。方向/范围通过实际OCam及mask投影到同一可见视野，几何和统计分母保持可核查。

旧算法研究副本保留核心数学和真实GFS来源。先核实相邻预报文件是否允许取得或同起点累计差分派生真实小时降水；既有3小时抽样不能视为原产品不存在逐小时资料的证据。确实无法取得时用rain factor区间报告确定分类及乐观/悲观敏感性，保持缺项未知。评价协议与有限参数搜索在校准前记录，参数/程序冻结并校验摘要后才读取独立逐例标签。冻结记录区分观测选取参数、物理固定量和工程初值，无标签高等级及画面美学权重不得宣称统计校准；摄影目标/取舍以明确案例审查记录选择依据。

AI融合使用预登记16站点日子样本，校准与独立各8例，每站每月按冻结cohort最早日期选择。首次调用前保存精确ID、顺序与摘要，选择不读取标签。正常analyzeJournalEvidence每例最多两次分析尝试，保留完整真实调用审计与失败；缓存响应用于有限融合网格，无需重复编辑整期。全部64站点日/84区间仍进行物理与基线评价，AI结果另列真实支持分母及不确定性。若校准子样本完全没有可计算融合支持，冻结前提交原因并解决评价合同，不能将无支持视为参数对照完成。校准8例同时逐项审查摄影目标、风险、缺项、时段和画面取舍，保存参数保留或调整的具体依据及未校准状态。

T09首例完整209点/12层/24frame的实际分析信封为138057bytes，原128KiB预算在任何provider调用前拒绝（calls=0）。T06B按实测将站点模型与整期生成的输入上限统一调整为256KiB，按实际UTF-8完整信封计量，保留全部采样与摘要内容。输出上限256KiB、三次调用/一次修正、整期1800000ms及当前站点600000ms单次超时保持。原始预算失败审计保留，修复后的真实调用由T09继续验证。

T09校准协议保留逐次修订证据。v1发生/序数目标选取brightness与等级阈值；v2根据校准代表正帧全部空范围的诊断扩展cell阈值，独立目标为正例代表帧像素IoU损失与负例全可判区间时间加权预测面积比例的等权和，站点日等权、未知另计。v2最优仍出现overall有色等级但activeMinutes=0及空范围，与正常读者“有可拍云层”标题矛盾。v3增加参数合法域opportunityCellScore<=levelThresholds[0]，在已选brightness/levels及候选cell网格内按同一面积目标择优，保留面积/误报代价。校准全量正常入口须检查frame、overall、窗口、范围和读者结论一致；部分支持下的未知方向不能表示为确定零范围。全部修订在独立逐例标签读取之前完成，旧结果不得覆盖。

T08A针对T09完整空间真实分析补齐摘要合同。观察者本地证据与远点空间统计采用可区分的支持组，模型提供的本地事实必须能用实际本地series引用，不能因同字段的远点被同组展开而误判越界。支持组进一步按有效时间向量和实际physical.evidenceIds区分physical/context，机会组的全部成员必须适用该机会窗口。保留全部空间时段/字段/层及原始series映射；校验仍拒绝真实错点、错时段、不相关引用和免责声明。数值支持统一读取同机会/时段的程序事实，包括程序已输出的明确单位换算与精度表述，不接受任意数字或仅凭其它地点存在该值就认定支持。新提示/校验版本与历史审计分开，旧sN引用必须使用原supportIndex解释，禁止以新分组序号重解释历史响应。原真实失败保持原状态，离线复验单独记录原因，正常新版完整空间调用由T09补证。

T08A采用prompt/validator v3，并保留旧版本解析。分析与生成审计新增可选analysisChecks={version,passed,issues}，表示最后实际执行的分析语义检查，issues只含稳定代码/受控定位。原checks继续表示基础版/正文检查，因此失败分析与可用基础版可分别记录false/true。未执行语义检查不填成功，旧审计未包含该字段时解析保持缺省，不能新增默认值改变已存摘要。原始修正提示、输出与尝试继续保留。


### T02B持久天气分区与验证合同

T10P核查确认23常用地点的整套空间场不能按每小时全量重复请求。新增T02B实现独立天气基础设施，采样点与层仍由可信调用者提供，不依赖T09最终数值。保留loadWeatherEvidence原签名，新增loadWeatherEvidenceWithValidation返回{evidence,validation}，并由source-loader/index导出。新生产分区包含所有采样点的压力云量/位势高度与CAMS AOD，观察点的其余GFS、CAMS污染物、ECMWF及MET字段。低层旧入口仍需支持原完整字段请求，分区模式通过服务端显式策略选择并进入缓存身份，HTTP调用者不得覆盖。

GFS空间压力组依赖ncep_gfs025元数据，观察点GFS组保守依赖ncep_gfs013/ncep_gfs025/ncep_gefs025/ncep_gefs05，CAMS依赖cams_global，ECMWF依赖ecmwf_ifs。每组保存实际已消费的初始化/修改/可用时间组合身份，成功验证相同身份时复用原场，新身份可用时间加10分钟后刷新对应组。元数据只作缓存更新提示，普通响应仍为latest-composite/issuedAt=null，原生分辨率/步长保持真实字段证据。成功元数据验证有效期90分钟，最迟在已消费可用时间+更新间隔+70分钟或实际覆盖结束时强制取数，以较早者为准。元数据或取数失败进入原获取时间起最多3小时的失败旧值规则，保留具体失败和Retry-After。

每个分区/请求身份使用PostgreSQL持久取数租约及fence。跨进程同一请求合并，过期租约可接管，迟到写入拒绝。网络在事务外，取消/超时释放或自然过期。按实际请求的locations×max(1,fields/10×max(1,days/14))事务预留用量，账户额度桶由端点账户档位划分，跨分/小时/日/月同时核对。请求派发前可撤销预留，已交给传输层的请求包括失败/超时均计入保守实际消耗；Retry-After及配额不足返回稳定状态且不发请求。额度按配置可切换，免费默认600/分、5000/时、10000/日、300000/月，customer端点及密钥仅服务器配置，未获授权不启用付费服务。无持久配额/租约设施时增强生产入口明确不可用，旧4秒/6秒简报路径保持现有行为。

validation为严格服务端回执，包含checkedAt、整体method（metadata/fetch/cache/failed）、weatherContentIdentity、逐分区sourceValidations及observedSeriesClocks。分区记录来源/分区、检查方法/时间、元数据身份及有效期、实际获取时间、稳定失败码；series时钟以稳定series ID关联。内容身份由实际WeatherEvidence去除顶层id与series fetchedAt/checkedAt重新计算，其他内容全部参与。保留原fetchedAt，新检查不得制造重新获取事实。回执排除密钥、认证URL、原错误文本。T07C在存储边界复用并校验该回执schema，T10传入实际结果。

迁移023_weather_evidence_runtime.sql由T02B独占。该卡实现source-loader/evidence-service及相关provider/cache/配额模块，旧cache schema和键隔离兼容；T10负责地点解析及最终采样策略，T13消费T10共同的可信生产天气装配接口。天气服务自身不选择地点名单、不调模型、不启用后台或部署。

### T07C证据对象复用与小时检查合同

T10P发现每小时completeCheck重复保存完整weather和analysis.models.evidence。新增T07C采用固定weather/analysis两类不可变压缩对象、证据清单和独立检查投影。journal_artifact_objects以规范化未压缩存储表示的摘要寻址，kind/codec/压缩与解压长度均保存；异步gzip和业务校验在事务外完成，读取核对长度、摘要、schema和原逻辑证据摘要。新对象使用canonical-json-gzip-v1，同摘要插入需核对既有内容，未知codec或损坏内容拒绝。journal_evidence支持原inline-v1和新objects-v1互斥表示，既有行及原id=digest({weather,analysis,projection})不重写。getEvidence恢复与原入口完全相同的对象。

可选服务端analysisStorageCodec只由generation/persistence.ts注册，固定替换analysis.models.evidence为外部weather对象引用。encode前验证深度内容相同，decode后通过原JournalAnalysisSchema及逻辑摘要。默认泛型store继续完整analysis存储。此codec不改变候选、生成审计或证据逻辑摘要，generation/store.ts仅增加注册，不侵入分析/提示合同。

completeCheck新增可选reuseContext={computationInputs,verification}，原调用方行为保持，未记录该上下文的旧证据不参与计算复用。computationInputs为严格服务端结构，包含weatherContentIdentity、solar、observerPointId、goals、模型版本、实际完整photography/sunset/fusion参数、promptVersion、siteConfigVersion、knowledgeReferences及knowledgeContentDigest；排除投影时刻now，其余影响分析的值必须传入，默认参数先展开。store重新计算computationIdentity，核对实际weather内容身份及当前配置/知识断言。原assessedAt/inputHash保留，不能称为当前时刻重新计算的完整模型。

新增completeReusedCheck(lease,{expectedLatest:{evidenceId,checkSequence},evidenceId,weather,projection,computationInputs,verification,retainGeneration?})，按day→job锁顺序核对当前最新检查CAS、租约/fence/小时、同地点同日证据、实际天气内容及计算输入身份。校验通过仅写新check的projection/computationIdentity/verification及verificationDigest，推进latest_check_sequence/weatherCheckedAt，复用旧evidenceId。实际字段值/状态/缺失/来源/范围/采样/失败或参数/知识变化均拒绝。retainGeneration继续T07B完整CAS。新completeReusedCheck省略retainGeneration时明确失效当前生成目标，即使evidenceId相同；旧completeCheck保留原有相同ID条件。复用接口必须显式通过目标保留授权。

read().latest新增checkSequence，并读取最新已完成check的projection，旧check空列回退原evidence.projection。验证回执复用已接受T02B的WeatherValidationSchema（含metadataValidations），在journal写入/恢复边界再次严格校验；保存实际series时钟变化，必须能与原normalized weather重建该次相同内容的获取结果。新check与证据、地点、日期、序号绑定。T10负责重新投影时段/风险及正文适用性，生成仍绑定原证据和原assessedAt。

迁移024_journal_artifact_reuse.sql由T07C独占。backup-v4只导出每个对象一次，明确二进制编码及长度；v1/v2/v3按各自原列清单/摘要规则继续导入。v4额外验证对象引用/解压/schema/原逻辑摘要、检查记录关系及最新投影来源，重算外层checksum不能绕过。恢复继续隔离所有旧任务、清空实时生成目标、推进fence，按当前配置/知识决定head，原候选及审计绑定保留。对象不可自动清理，保留策略由目标容量实测后在T15明确。


### T10P运行宿主与调度合同

目标采用Railway Hobby单副本应用服务、持久卷和短定时服务。应用PID1监督Next进程与独立journal worker，HTTP只登记/唤醒，模型调用在独立worker执行。卷保存独立Codex认证及Unix唤醒socket，认证目录0700/认证文件0600，实际刷新写回同一持久卷；同认证全局一个生成槽，检查队列独立有界执行。应用无待执行工作时可按平台机制睡眠，定时服务每5分钟查询PG，只在新小时、到期重试、过期租约或待执行工作存在时调用受保护tick，关闭连接并退出。POST /api/internal/journal/tick使用服务器Bearer密钥、常量时间比较与有界正文。POST /api/journal/visit只接收placeId，正常网页真实访问登记rolling72h；查询、轮询、预取和cron均不续期。重试沿用1/5/15分钟及每cycle最多4次，认证错误等待修复，禁止无限自动重启失败cycle。

生成按地点轮转，每轮最多一次尝试。每地点只保留最新待生成目标，目标替换保留首次待服务时间及轮转次序，退避不会长期占槽。实际领取前核对最新检查和适用窗口，当前日/活跃地点之外的未完成任务退出。现行T10实现在天气内容改变时撤销旧目标并取消在途调用。T10C按上文首期修复合同处理普通更新；T07B/T07C同天气、同计算依据的大对象复用仍独立核对。生成使用原证据的assessedAt，发布及读取另按当前风险/窗口/知识/配置核验，过期的正文时态不能作为当前建议继续展示。有效旧期可复用，否则显示完整基础版与实际准备/更新状态。

现有T08整期两次分析+编辑实测15.41分钟，单槽23地点一轮约5.91小时，每天四轮约23.62小时，尚未计入取消/失败/检查/停机。每期30分钟预算时一轮11.5小时。错峰来源或风险改变可产生更多目标。公平轮转只证明执行机会，及时出刊还需实际吞吐与足够长的证据稳定窗口。需求未给定每6小时每地点全部出刊时限，不由实现制造该承诺；T10/T15须记录排队年龄、最长成功间隔、取消占槽与有效吞吐，实测所有23地点最终被服务，负载持续超容量时提交具体资源/模型选择。保持用户指定luna/max与现有单认证，不自行新增账号或降低模型档位。

Taipei正常地点入口增加精确支持GeoNames1668341、25.05306/121.52639、PPLC、TW、admin1_id7280291、Asia/Taipei及台北/臺北/Taipei检索，保留上游地理事实，产品日界仍Asia/Shanghai。其他范围沿现有合同，地点缓存版本随归一化调整。T10拥有src/server/providers/geocoding必要修改和地点回归。

T10拥有新增src/server/journal/runtime、scheduler、reader、places模块，internal/journal/tick与journal/visit路由、必要store公平调度扩展、scripts/journal-worker与cron/容器监督入口、Dockerfile/运行配置样例及部署说明。实际公网部署/资源开通需用户授权，本地容器/进程/持久卷/短定时唤醒可先验证。依赖锁或package scripts只按实际打包需要修改。T07C接受后再改store，T08A接受后再接生成。

T02B同时拥有src/server/source-loader/place-evidence.ts，提供可信loadPlaceWeatherEvidence({location,range,signal,deadline})，location为已解析SourceTarget，采用当前正常createPhysicalSunsetSamplingPlan及默认版本化参数、pointId=observer、latest-composite和固定生产分区，返回{evidence,checkedAt,availability,validation}。availability由真实coverage/failures推导。该helper读取实际参数，无HTTP覆盖。T10/T13共享此入口，从而T13无需等待调度实现。

T13固定POST /api/capabilities/weather与POST /api/capabilities/analysis。输入严格{placeId,localDate,range?}，range为绝对ISO起止且必须在该北京时间日期内，省略时完整当天。跨日返回稳定输入错误及需拆分的日期，反向/空/越界范围拒绝。resolveLocation走正常地点解析，分析使用同一prepareJournalModels、明确服务器now和对应太阳计算，输出实际支持/缺失/版本。公开输入不得覆写模型参数、源、端点或时钟，不接受自由prompt或账户资料。重复只读请求共享天气基础设施，取消传播，配额/源失败转为稳定输出。


T08A真实v3补证发现程序数量的同义表述与窗口计算尚不完整。数值校验的权威来源应为绑定同一机会/窗口的类型化程序值（字段、单位、支持区间、原生统计、数量或比例），窗口时间以真实range/remainingRange计算。支持有依据的单位转换、精度舍入和严格上/下界比较，明确总时长与剩余时长，常用中文数词与阿拉伯数字使用同一核对规则。计算时长未带精确标记时按表达单位精度核对舍入，例如1.86675分钟可写“两分钟”或“仅两分钟”；“恰好两分钟”等精确表述要求实际等值，严格不等式仍按真实值核对。18%水平直射比例、13.8135分钟写不足14分钟、25.4411分钟写约25分钟均有可计算依据；不能因此接受错时段/错字段/错点或无关数字。原真实响应和失败保持，仅新增离线重验。新校验版本及实际提示变更分别记录。

实际模型修正提示须与同次输入的ID表示一致。内部校验保留完整受控定位，送入模型的correction显式映射其机会/窗口/事实/支持ID为同次promptAliases短别名，不能仅转换整个字符串而遗留嵌入hash。采用可测试的结构化定位或受控编码，拒绝未知定位时仍保留稳定错误码。历史提示/别名/审计不重写，新版本修正输入可追溯。


T02B已实现loadWeatherEvidenceWithValidation与place-evidence接口，采用独立023表。WeatherValidation增加按model去重的metadataValidations，保存实际metadata方法/checkedAt/identity/有效期/retry/error及当次chargedUnits；天气成功也保留metadata失败，缓存回执当次费用为零。metadata日/月免计量，分钟/小时保守各1，天气实际派发跨周期时同事务转移预留并复核当前桶。生产CAMS AOD与观察点污染分别请求，12层同时全刷为3.4P+3.7单位，正常更新日量为11.6P+12.8/地点。23地点61点计划约16569.2/日、497076/30日，209点约56055.6/日、1681668/30日，错峰局地GFS/失败/额外修订及其它活跃地点另计。先前T10P合并CAMS估算保留调查身份，实际部署使用本实现计量。

### T10发布内容适用性与读取投影

小时检查分别决定确定性计算是否可复用、现有生成目标是否可保留、已发布正文是否仍适用。前两项使用T07B/T07C的实际天气及完整计算输入身份。已发布正文额外通过摄影判断与语义检查，不能仅因天气身份改变就认定必须重新编辑，也不能仅因天气身份相同就沿用过时推荐。

天气改变时先计算完整确定性模型。已发布分析复用采用版本化的显式判断结构，比较同地点同日的天文范围、各时段光质/反差/通透/变化状态、机会目标/等级/原始窗口、资格/风险/缺项、晚霞整体/峰值/时间/方向/范围及模型实际公开分项。结构字段来自现有模型结果，保留数值的现有精度，禁止另设未经验证的百分比变化阈值。原始天气、纯传输时钟、输入摘要及深层计算中间量独立保留，比较时不把这些身份当作摄影判断。模型、完整参数、知识内容/权限、提示与配置变化需重新生成。

正文复用还须满足旧AI每个机会/窗口/事实引用可在最新证据中唯一解析，原引用组按原supportIndex解释。引用迁移仅在相同来源/模型/点位/字段/层/单位/原生统计与实际支持范围的唯一对应间进行，重建映射需留存原引用与当前引用，不可直接套用新版sN编号。复用的AI理由重新执行当前数值/物理/风险/引用校验，正文重新执行栏目/知识/文案检查，再用当前确定性结果执行融合。任何无法证明的对应、失效数字或判断变化返回稳定失效原因，生成新目标。复用检查不产生新的模型调用或内容生成时间。

时钟前进通过纯投影重算status、remainingRange、short、主推/等待/记录及晚霞剩余等级/范围，保留原始窗口ID、模型assessedAt及inputHash。读取结果另带projectedAt与latest check身份。AI原始偏好仅在仍符合资格的窗口中参与融合，已结束窗口保留历史取舍并退出当前推荐。分析理由中的剩余时长、现在/接下来等时态以及正文中的当前行动须在读取时检查，引用范围或全局推荐状态已改变且无法继续成立时整期转为完整基础版并请求更新。原审计、原期次正文及生成时间保持不可变，读取视图以明确的当前投影合成事实和状态，不能覆写原期次或伪造新一期。

同一期的报纸、手册、时间轴、详情和无脚本输出消费同一读取视图，统一使用当前事实/风险/窗口投影。正文仍适用时保留原完整短段/全文；不适用时所有出口统一使用完整基础版及实际更新状态，旧期可作为当天记录。新增风险/数据过期/撤回在读取和发布边界均生效。实时读取只投影已有证据，不启动天气或模型网络调用；请求后台工作通过持久去重的目标登记完成。

同天气的时间失效必须形成可执行的新目标。读取只登记按原期次/目标、失效窗口或判断事件去重的刷新请求；后台在真正领取刷新工作时以当前服务器时刻调用正常prepareJournalModels，保存新的不可变分析与证据，再创建绑定该证据的新生成身份。不得用纯投影伪造原assessedAt，也不得重复返回已完成的旧targetGeneration。新增可信存储操作须以最新check序号、证据及当前生成目标作CAS，核对相同实际天气、完整计算输入、权限与活跃日，原子保存证据/替换目标/消费请求；天气检查回执及weatherCheckedAt保持真实检查时刻。计算复用为可选路径，时间失效刷新可重新计算。

同一刷新事件在等待、执行和有界重试期间合并，保留原等待年龄；普通读取和时钟逐分钟前进不能不断替换在途目标。生成继续绑定其已保存assessedAt，发布前按真正当前时刻校验。仅因时间流逝而在发布时失效的结果保存原审计并计为本次失败，遵守现有有界重试与公平轮转，耗尽后等待下一小时检查或新的实质事件，读取不重启失败cycle。现行T10在天气变化时一并撤销目标和调用。T10C实施后，普通天气变化与权限硬失效分别按首期修复合同处理，最新风险立即生效。测试须覆盖同小时刷新、排队后重新评估、重复读去重、已完成旧目标不复用、迟到刷新CAS失败及长调用过期的有界恢复。

T10原验收范围包括天气数值改变但上述判断及原文字仍有效的正文复用、实际判断或原数值断言改变后的新目标、同天气跨窗口边界的状态更新与过时文案失效、发布过程中天气改变的取消、读取/发布撤销竞态及所有出口绑定同一期。T07C的大对象复用仍严格要求相同天气和计算输入，正文适用性检查不能绕过该条件。

T08A-E2已采用prompt/validator v4。修正模型输入为{code,location,resolved}短别名定位，审计prompts[].correctionIssues可选保存原语义错误串；旧审计解析不新增字段，原摘要保持。成功分析清除已处理问题后再进入编辑。原始v3实际失败保留，后续v4调用单独计量。

T07C已接入压缩对象、完整计算输入、独立检查投影/回执与backup-v4，024已应用本机主库。正文适用性和实时投影由T10接入。T13使用既有稳定入口与实际导入参数，可独立于T09数值冻结实现，T15以最终采用参数复核正常调用一致性。

T08A数值短语解析统一采用一次NFKC规范化后的分句规则，所有字段查找/数字单位/比较词/时间识别使用同一坐标与分句范围。数量短语支持“能见度约24.1公里”和“约24.1公里能见度”两种字段次序；同分句显式字段与单位不匹配仍拒绝，分句之间不继承字段，时长只绑定本机会range/remainingRange。用字段次序、中文/ASCII/全角标点、阿拉伯/中文数词、精确/近似/界限的组合回归验证规则，而非按实际失败句单独打补丁。prompt v4保持实际身份，修正validator升级v5并保留全部历史版本。

T09在T08A validator-v5接受后，先对已冻结ai-v4首例按原响应先后顺序执行全量离线校验，选最早通过的实际响应作为研究重验分析，禁止重新取样替代此例。实际prompt保持v4，原artifact/调用失败/2calls与196220tokens不变。另存带原件摘要、response索引/摘要、原supportIndex、原配置/提示/输入及新validator源码摘要的revalidation产物；显式区分原运行结果、重验结果和新增provider calls=0。有效分析可进入纯融合，但原生产审计不改成成功。

同一16日AI清单保持既有最多两次分析预算和原顺序，真实模型违反合同的失败计入分母，禁止重试至成功。T09原独立调用协议冻结为prompt-v6/validator-v7，已发生v4调用保存实际版本，通过有明确原件身份的离线重验进入有效分析。生成成功率按实际提示/校验版本分层，融合统计记录每例分析来源。调用用量按原始运行身份去重汇总，离线产物引用原调用不能再次计为新调用。独立评价前固定统一的新协议、参数与完整执行代码，独立结果只作报告。

T13已接入src/server/capabilities服务及两条POST路由，版本photography-weather-capability-v1/photography-analysis-capability-v1。成功/错误使用data/error，输入上限复用16KiB流式readJson；日期范围错误返回splitDateRange起止北京时间日期，半开结束不多计一天。分析响应将完整天气仅放在models.evidence，附实际availability/validation和模型/参数版本。服务工厂的时钟/loader注入只属可信服务器，HTTP不能覆盖。公开读取不登记访问、不调用LLM，完整调用类型见模块README。

T10同样按已接受接口动态读取正式参数，其运行逻辑不依赖T09具体选定的数值。T09整卡前置移至T15，所有观测和最终参数要求仍保留。T10先提交必要纯时间投影提取及等值证据给主代理审查，相关领域源码随即冻结；T09封存完整计算依赖后才开启独立标签。T10其余调度/reader/runtime文件与T09研究独立。代码提取保持原物理数值/原assessedAt/hash，发现算法差异先处理并保留原研究执行身份。


T10纯时间投影提取已作为b9fc770检查点冻结，完整计算六时刻产物前后等值。photography/time-projection与sunset-physics/time-projection复用原状态逻辑，原assessedAt/hash保持。无题材机会的非时间终态保留原genres判断，避免产物附加的来源失败消息改变原局部unknown判断。T10其余运行实现继续独立。

T09为避免并行运行实现改变评价源码，将实际研究入口改为直接service导入，封存完整实际依赖闭包及动态supervisor.py、研究脚本/配置/参数与依赖副本到内容寻址缓存快照。启动校验全部摘要和解释器/CLI身份，输入资产按封存摘要读取，独立标签开启及后续评价仅在该快照运行。认证和代理保持外部受控配置，公开站点配置版本与知识摘要在调用前后核验，变化即停止；不复制凭证。原ai-v4调用身份与ai-v5有效重验/新调用身份分别保存。

台北解析保留固定可信GeoNames来源记录中的Asia/Taipei及行政/feature事实；既有Location.timezone继续表示产品日界Asia/Shanghai，正常ID与台北/臺北/Taipei检索使用同一归一化入口，无新增公共Location字段。


### T08A组合数量与显式事实作用域

OLDLR ai-v5暴露独立数量短语间的字段扩散和显式sunset引用的数值支持断链。validator-v6保持prompt-v4与AIAnalysisSchema，字段/数量/单位/修饰/谓词使用同一规范化span，按局部句法建立绑定关系。字段各自带值时独立，不沿“与/和/及”传播所有权；“均/都/同为”显式共享谓词为每个字段分别生成同值claim，每个claim均须成立。“分别”只在字段/值数目相等且顺序唯一时配对，未配对多字段/多值保持歧义拒绝。数量后的独立定性描述不影响已有绑定，直接相邻的冲突字段继续拒绝，不能依单位相容程度猜选字段。领域/来源修饰作为受控词元处理，短波属于总短波字段、档属于等级单位，语法组合独立于词典。

AI理由的数量支持来自合法显式factIds及其factor.factIds。重叠评价范围内显式sunset引用可提供真实全局overallLevel/peakLevel类型化值，本窗口总/剩余时长仍取本窗口，不取得全部天气数值。明确本窗/本时段限定不得把全局等级或峰值转为局部值。sunset自身保留原全局数量范围、峰值角度/气压/时刻。着色持续时间绑定overall.activeMinutes，面积加权积分绑定overall.colouredAreaMinutes，保留colouredAreaTime类型及skyFraction积分权重。比例无量纲，旧文显式“面积时间／面积加权时间”字段后的分钟可作为该量的显示简写；不得转为activeDuration。新输出显示“天空比例·分钟”。全局持续时间与当前窗口duration分别验证，原错light/window引用、无支持数量及文案违规继续拒绝。

新增校验版本保留v1–v5与所有旧审计摘要。OLDLR原两响应应分别保留70分钟量纲混淆及三处错窗引用，修正后仍为失败，仅新增独立离线重验。合理80分钟着色持续表达、两个各自值和共享等级需有正向证据，整体3/峰值4时“均3”须拒绝。定向语法组合、完整引用作用域、旧原件及正常209点一次纠错全图共同验收。

### T08A结构化数量表达与历史兼容

T08B实施前的新生成采用journal-prompts-v6、journal-validator-v12与严格的journal-ai-analysis-v2 wire。每段理由由1至2个理由块组成，每块包含0至3个typed quantity引用及8至120字的自然摄影解释。模型继续提交完整机会等级建议、factors、全部窗口取舍和晚霞判断。数量块通过有限selector选择合法fact/support、字段、范围与统计，提交单位、精度及精确/约数/上下界显示请求；程序解析真实值，核验阈值，渲染带范围、完整字段和单位的事实句，再接摄影因果解释。自由解释中的数量表达按新协议拒绝，明确的摄影动作词组可保留。未知、风险、来源、地表状态、绝对分项、引用及文案校验继续适用。最终理由长度上限为机会/晚霞600字、取舍400字，超限执行既有有界修正，不截句或删掉依据。

完整原始模型与summary的数值证据继续提供。selector复用已有support/time/component/window/frame/extent索引，增加有限字段与必要派生值说明，禁止展开全部12540个series的数量目录。实际205835/206353字节的完整209点原输入必须在改版后验证256KiB信封预算及一次纠错。结构化字段直接读取；只存在于确定性程序理由中的数量可通过版本化、有限模板解码取得，保持原显示精度区间，模板变化须有检查。直射比例核对同来源、同起报与同区间的直射和散射，太阳高度与天空仰角、整体与峰值、总与剩余时长分别保持类型。

存储继续提供现有reason字符串给fusion与全文展示，同时保存版本化数量绑定、原数值断言、渲染证明与原支持快照。实际短别名wire、解码结果和渲染结果分别留存摘要，outputs.digest维持实际wire摘要语义。旧审计可选字段保持缺省，不改原摘要。生产生成入口只接受新wire，历史schema可读取与重验。validateAIAnalysis按显式协议分支，新协议直接核对typed绑定与reason渲染一致性，不能把程序生成的理由重新交给自由数值语言解析。

数量绑定保存来源/模型/点位/字段/层/统计/区间/推导公式的语义身份，以及原支持成员、原值或精度区间、状态、起报与显示请求的快照证明。T10引用迁移通过共享纯函数将旧绑定唯一映射到当前证据，验证原断言与原显示值仍成立，保留原理由和生成时间。剩余时长以固定窗口及remaining计算语义绑定，动态剩余范围进入当前支持核验；已通过typed校验的数值句由该校验判断时效，自由解释与编辑正文继续检查“现在”等时态。不得把原理由重新渲染成变化后的值，再沿用原AI判断。歧义、失效数字、统计变化与既有判断失效均请求正常新一期。T08A拥有纯函数和schema，T10拥有reader接入及相关定向用例。

已发生v4响应采用冻结原件集合的legacy-v4离线绑定重验。人工复核的span绑定须匹配原artifact/输入/理由摘要、原文片段和准确数量位置，仍执行真实字段、值、精度、范围及引用核验，全部数量片段须覆盖。此入口仅供可信离线研究重验，普通生产调用不可提交手工绑定。原提示、原响应、实际失败和用量不可改写，另存绑定清单及代码身份，新增调用为零。按照原响应顺序选择最早全量通过者，真实错窗、错数量及文案违规继续失败。兼容证据与新prompt-v5实际生成证据分别报告。


T10来源在同小时内过期时通过独立天气检查处理。025增加check_revision，旧记录及旧备份按revision0解释，原sequence/回执/摘要不变。hourly revision0仍每小时唯一；supplemental按已完成check与来源过期事件持久去重，有未完成检查时合并，读取不得重启耗尽的失败cycle。新sequence为每地点日唯一不复用标识，正常新增检查单调增加，实际检查顺序以(check_hour,check_revision)判定。晚到旧小时/backfill可记录为superseded，不能覆盖较新的目标或证据。每次独立检查有真实checkedAt/回执，backup-v5验证revision排序与各指针，兼容v1–v4。

T10读取的最终快照边界在同事务复核目标、配置及知识权限，撤回或配置变化返回完整基础版。不可通过archivedEdition返回撤回知识或失效正文，公开当天记录仅保留经过安全审查的内容或元数据。公共模型未配置/禁用时继续正常天气与确定性模型检查、发布基础版读取依据，禁止创建生成任务或调用LLM；恢复有效配置后再触发整期生成。此基础版证据可没有LLM计算复用身份，读取必须使用其真实天气/模型与时钟。


T09在validator-v6恢复校准时，后六例均出现SITE_MODEL_UNAVAILABLE，CLI已启动但未保存响应/用量及远端受理证据，原记录保留。用户随后确认当时网络波动已修复；相同独立认证/代理/luna-max的小量诊断成功，887输入/15输出共902tokens单列技术用量。六例统一各允许一次新的有界技术恢复run，按原顺序、每run至多两次分析/一次纠错及既有时限。实际模型语义失败继续计失败，不再重取样；再次环境失败保存安全诊断并暂停后续调用。新recovery系列在调用前封协议与实际源身份，前两例引用原有效/真实失败记录。报告分别保存网络期技术失败、统一恢复、真实模型违规、零调用重验和所有去重用量，未知计量保持unknown。


## T11共享读取与旧Briefing兼容

正常SSR与GET /api/briefing统一调用共享日刊读取适配器。API保留data/error，新增可选journal，版本shared-journal-read-v1。journal公开同一reader快照的正文、时间/风险投影、当前有效期元数据、已记录期元数据、投影时间、真实天气检查和正文生成时间、状态及具体失效原因。只有有效edition关联正文，recordedEdition始终仅为元数据。完整空间模型、生成审计、内部唤醒/刷新标识及凭据不进入公开返回。

reader内部返回同一已完成适用性、来源过期及权威检查的ModelArtifact。读取适配器以它构造Briefing v2兼容data，观察点字段仅使用真实可表达的时刻/区间统计，缺项保持missing，太阳来自同一计算。不得另跑旧天气图拼接共享期次，也不得为满足旧schema编造数值。公开journal如需观察点证据与太阳数据，采用严格schema的紧凑投影。旧createBriefingService工厂保留为明确legacy/fixture入口，showcase样例显式识别。

正常主页删除loadHomeAdvice及客户端自动私有增强。账户、设置与计划继续独立挂载，显式账户建议API保持既有授权和隔离。首次document导航由HomePage识别真实导航请求（Sec-Fetch-Mode=navigate或Sec-Fetch-Dest=document，排除purpose/sec-purpose/next-router-prefetch及RSC预取），调用既有registerJournalVisit和wake后共享read。SSR用独立initialVisitRegistered prop将本次成功登记交客户端，水合跳过重复POST；未登记成功的客户端首次进入或切地点调用POST /api/journal/visit一次。API GET轮询、聚焦、预取和跨日刷新不续活跃期；首访登记后读取准备态。无脚本用户通过原生重新读取日刊链接取得后台已完成内容。准备期有界短轮询，其他状态按分钟及窗口边界刷新，后台隐藏页面暂停轮询。代次、取消与地点/日期校验阻止迟到结果覆盖，跨日清空旧日正文再取得新日快照。

T11B（验收证据T11-E2）限定共享日刊GET的客户端请求不得设置`cache: "no-store"`，避免其禁止缓存请求头在Next开发模式绕过服务端地点Data Cache并反复调用上游。GET /api/briefing响应继续发送`Cache-Control: no-store`，浏览器HTTP缓存语义不变。访问登记POST继续禁止缓存；上游固定provider的缓存选项、24小时地点缓存和4秒超时均不在该修正中改变。该开发模式证据不能外推为生产缓存验证。

无数据库返回明确storage-unavailable及503，整体天气失败与部分缺失、首次准备、有效旧期和基础版分开表示。无证据首访以当前地点天文和明确未知构造准备基础版。T12通过同一journal对象驱动报纸、手册、时间轴与详情，原位切换保留稳定ID的阅读锚点、详情、选时与ObjectSnapshot，独立计划编辑宿主保持挂载。

Briefing v2兼容投影对无依据的旧sunsetOpportunity置信指标保留unknown/null，正式晚霞展示取journal物理/融合结论。GenreAdvice.film.type与sensitivity增加null表示完整胶片建议未指定独立枚举，保留现有有效枚举；胶片插图与旧显示调用者须处理未知，完整胶片正文保持journal原文。T11最小修改上述schema与film-illustration空值处理，T12保证所有正式出口采用新日刊内容。

journal.modelDetails采用严格紧凑schema，从同一内部models投影摄影模型身份/参数身份/输入身份/状态/依据/近似，以及晚霞方法、公开确定性参数、身份、完整逐帧和逐方向摘要。逐帧保留range/at/state/score/level/coverageFraction/extent/peak/qualification/blockers/unknowns/reasons，方向保留azimuthRange/score/coverageFraction/solidAngleSr；引用、近似与缺失保持。完整cells/layers空间网格和内部生成审计不进入HTTP。T12据此展示晚霞时间变化和模型依据，禁止截断帧序列或另行计算替换。

客户端地点登记分别记录pending/succeeded/failed，10秒超时与非2xx/网络失败保留可重试状态。普通轮询和聚焦只读取，用户明确点击重试时才重试本次失败登记；成功后不重复登记。日刊GET读取30秒超时，忽略取消的迟到传输也通过竞态结束等待，代次与地点/日期校验继续阻止污染。

journal.backgroundUpdating独立于正文status，表示当前reader已观察到活跃后台任务或本次去重刷新请求。有效旧正文可保持published并同时backgroundUpdating=true，供页面保留期次/两时间并提示后台检查或更新。无任务的published为false，首次未登记准备和TARGET_CHANGED读取为true，存储不可用为false；不公开任务内部身份。


### 结构化单位提示补齐

T09首个prompt-v5真实案例两次输出solarAltitude单位“°”，validator按canonical deg拒绝。输入合同对component/sunset仅公布字段名，未公布内部映射的单位，纠错只有quantity-unit和位置。此失败保留为原协议实际结果。T08A补齐每类数量路径的明确canonical单位及允许转换单位，元数据与现有实际解析/转换来源共享，模型可以直接按合同选择。单位错误的纠错反馈在准确短别名位置给出适用单位信息，避免依赖猜测内部命名。新提示升级prompt-v6，数值、精度、界限、来源和时段验证保持；历史wire、审计、失败及计量原样保存。研究只对尚未调用案例使用新提示，已运行失败不重抽。

E6单位转换表从quantities.ts现有内联表提取为唯一常量，quantityUnitOptions与convertedQuantity共用。仅quantity-unit纠错增加expectedUnit与allowedUnits可选信息，通过QuantityUnitError结构从编译传至service及aliases精确短别名定位；持久correctionIssues仍为原字符串，历史审计缺省及摘要保持。


### 手册短段的可变篇幅承载

公开内容short允许较长正文，既有printedText替换为入口提示不能满足独立阅读。固定纸幅和三题材导航保持，T12按完整栏目与段落续排更多真实纸叶，正常短篇尽量维持题材对开；三题材入口定位各题材起始对开，箭头和滚轮沿纸叶顺序翻动。单个短段超页时按完整句连续承接，保留全部文字和标点，无句界长文本按自然排版连续承接。不以规则重写替换原short，不裁切/缩字/省略；full仍由书外详情承载。阅读恢复绑定题材、稳定内容标识与叶内位置，更新后的页数变化不能清除打开状态。既有三对开测试按真实内容容量更新，不把历史固定页数当作产品上限。


### 共享文案校验

公共生成与读取复验、账户建议共用hasDefensiveDisclaimer。按单句/相邻分句的有界语义关系拒绝现场转交判断、泛化免责、模型能力否定、观测确认否定及无具体事实的降预期。具体缺项、来源分歧/时效、风险、预报/计算/推断类型，以及局部/整体、量纲和光质区别保留。已确认的原免责声明必须使分析或正文校验失败，不能自动删去尾句并把原响应变成成功。当前validator-v12、prompt-v6，旧版本审计及摘要保持。T09冻结的原v7调用及后续零调用文案重验分别保存。
