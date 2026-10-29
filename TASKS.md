# AI 完整交付任务

每项优先由全新专属worker串行实现；主代理审查后勾选并提交。2026-10-27曾遇agent thread limit reached；中断遗留待初始化会话并待在途任务结束后，T04新专属上下文分派成功，继续串行专属worker流程。若工具再次不可用，可按技能例外由已授权主代理直接实施并如实记录，不假称使用计划worker配置。保留无关修改，禁止降低需求。依赖：T01→T02→T03→T04a→T04b→T04→T05→T06a→T05r→T06b→T06→T08a→T08→T09→T10→T07。部署、付费、微信发送不在本次授权内；缺真实环境的验收保持未完成。

### [x] T01 — 账户、持久基础与可撤销模型配置
**Dependencies:** none
**Worker:** spec-worker-sol-high
**Routing rationale:** 身份、凭证、SSRF及并发撤销均为安全边界。独立复查复现跨进程DNS等待期间撤销后仍发送旧Key，重开同任务由全新Sol/high修正发送原子边界。
**Scope:** src/server/workspace 基础db/auth/model/transport，账户与model API，迁移、环境示例和脚本；不实现计划或UI。
**Acceptance:**
- PostgreSQL显式版本迁移、事务、所有者锁；注册/登录/登出/改密/删除及持久session，同源/限流/错误净化。
- 加密配置读取不回传Key，更新删除推进版本；真实文本/图像/工具分别probe，调用前后版本检查和取消。
- 公网HTTPS DNS pin、私网/编码/IPv6/重定向拒绝，有直接安全回归及真实数据库隔离/撤销验证。
**Verification:** focused workspace-foundation tests; relevant typecheck; git diff --check.

初次实现及验证于2026-10-27：账户/迁移/加密配置/安全传输已实现；专用真实Postgres及注入网络的83项定向测试通过，主代理独立复跑时82项通过（随后补1项由worker验证）；定向ESLint与diff检查通过。全局类型检查仍有3处既有胶片错误。真实用户模型及目标部署未验。

同日安全修正已独立接受：DNS/TLS后在所有者锁内验证并同步派发，外部进程撤销/更新后零发送，响应等待不占锁；probe保留全局故障。主代理独立复跑96/96定向测试通过，定向ESLint与diff检查通过。

### [x] T02 — 图文计划、批注、历史与统一写入
**Dependencies:** T01
**Worker:** spec-worker-sol-high
**Routing rationale:** 数据持久、权限、版本/撤销、资产引用与并发需要严格一致性。
**Scope:** src/domain/workspace plan contracts; plan/asset/revision service+API; migration additions; tests。不得实现Agent或UI。
**Acceptance:**
- 草稿到归档状态、查找/读写/删除、固定栏目自由布局、图文与三种批注持久保存且无Key可用。
- baseVersion/operationId原子CAS与去重，冲突保留输入；恢复新版本、安全撤销不覆盖后改字段。
- 图片真实解码/大小校验、私有读取、历史引用/孤儿回收、删除级联；跨账户被拒。
**Verification:** real Postgres plans/assets concurrency and restore tests; typecheck; diff check.

完成于2026-10-27：无Key计划/图文批注/历史、CAS去重与选择性撤销、真实图片解码和私有资源引用/删除已实现。主代理独立联测57/57通过，定向ESLint、冻结安装、diff检查通过；typecheck仍只有3处基线胶片错误。PostgreSQL15+，本地实测18；UI与模型未在此任务验收。

### [x] T03 — 共用RAG与受限简报生成
**Dependencies:** T02
**Worker:** spec-worker-sol-high
**Routing rationale:** 天气事实、语义约束和私有模型调用需跨模块一致。
**Scope:** knowledge corpus/index/import/update/withdraw; advice generation service+API; versioned quality examples; not UI。
**Acceptance:**
- 原创有授权摄影知识覆盖题材/用光/构图/视角/胶片，适用过滤、引用、修订撤回及质量集可验证。
- 三题材同源短/全文、天气快照与版本元数据；模型只改文本，事实/风险/未知/引用/长度/免责红线校验，局部回退不损坏原简报。
- 私人结果隔离，无Key明确回退；为Agent暴露共用检索与生成接口。
**Verification:** focused knowledge/advice factual/semantic regression tests; typecheck; diff check; real model when configured.

完成于2026-10-27：30条原创许可知识、版本导入/修订/撤回与条件检索、三题材同源短/全文、事实/语义/引用/时效/文案检查和局部回退已实现。主代理独立复跑59/59通过，worker相关聚合153/153，定向ESLint/diff通过；typecheck仅3处既有胶片错误。原始事实不改写、无生成共享缓存；真实用户模型与人工实模型质量尚未验收。

### [x] T04a — 计划实际日期与跨日天气事实
**Dependencies:** T03
**Worker:** spec-worker-sol-high
**Routing rationale:** 目标日期、累计字段边界和来源缺失需保持领域语义。
**Scope:** shared target-facts service and fixed provider future-date adaptation; no Agent/library/scheduler/UI。
**Acceptance:**
- 输入实际地点/拍摄起止，以北京时间逐日取数、归一化、太阳/光线/风险，跨午夜按半开区间组合。
- GFS/CAMS请求明确目标日及次日累计边界，MET保留实际覆盖，超出覆盖为null；不调用今日简报改标签。
- 暴露来源/获取时间/真实覆盖/分歧/旧值/未知及关键风险优先的事实契约，供Agent与评估共用。
**Verification:** target-facts and directly affected provider/source contract tests; typecheck; diff check.

完成于2026-10-27：内部坐标目标、显式日期/跨日事实、累计边界、真实来源覆盖和执行/缺失区分已实现。主代理独立目标+来源86/86通过，worker受影响聚合139/139及修正后目标13/13通过，定向ESLint/diff通过；typecheck仅3处基线胶片错误。未做真实网络、模型或UI验收。

### [x] T04b — 拍后反馈、可采纳记忆与私人地点库
**Dependencies:** T04a
**Worker:** spec-worker-sol-high
**Routing rationale:** 私有资料版本、来源依赖及删除撤回涉及数据一致性。
**Scope:** feedback/library contracts/services/APIs, candidate extraction and private retrieval; no conversational Agent/scheduler/UI。
**Acceptance:**
- 反馈记录实际执行、观察、评价和可选成片；模型候选与用户事实分开，采纳后才进入私人记忆检索。
- 完整候选/采纳/检索/纠正/撤回/删除闭环，来源纠正删除同时撤回派生资料、图片引用及敏感回执。
- 地点与机位分别支持候选/手动录入、搜索、修改、显式合并、删除及计划复用，未知坐标/朝向保持null，访问条件带核实时间。
- 统一所有者/版本/幂等/图片引用与配置撤销提交检查，为Agent提供可实际调用的检索服务。
**Verification:** real DB feedback-memory/library lifecycle, isolation, deletion and stale-generation tests; typecheck; diff check.

完成于2026-10-27：反馈/候选/采纳/私人检索与地点机位合并复用、来源撤回/图片与回执清理已实现，模型生成元数据和选图可追溯。worker真实Postgres聚合146/146通过；主代理新建空白测试库独立验证迁移及私人库+计划57/57通过，定向ESLint/diff通过。typecheck仍仅3处基线错误；实模型质量未验。

### [x] T04 — Agent协作与实际计划写入
**Dependencies:** T04b
**Worker:** spec-worker-sol-high
**Routing rationale:** 有界工具执行、图片理解、所有者授权及并发写入互相关联。
**Scope:** plan agent conversations/tools services/APIs and tests; reuse accepted facts/feedback/library, no scheduler/UI。
**Acceptance:**
- 真实兼容工具轮次，读取选区/图片/图上批注，实际检索共用知识与私人记忆地点及目标时段天气。
- 显式apply走统一操作，主动/锁定内容待采纳；持久对话、证据、差异与可撤销操作，冲突保留双方输入。
- 会话/工具/图片每次核对所有者，旧配置/旧计划/重复请求不覆盖或重复提交，不执行任意URL/SQL/跨用户工具。
**Verification:** targeted real DB tool authorization/concurrency/conversation/image-context/retrieval tests; typecheck; diff check.

完成于2026-10-27：真实有界工具Agent、选区/EXIF图像批注、RAG与私人检索、持续对话、权限范围新增/编辑、待采纳提案及统一事务已实现。worker串行聚合170/170通过；主代理独立Agent+私人库54/54，末次单位修正后Agent27/27通过。定向ESLint/diff通过，typecheck仅既有3错误。并行公共知识测试会互相撤回来源，T07需隔离测试状态；实模型仍未验。

### [x] T05 — 真实目标时段与持久自动评估
**Dependencies:** T04
**Worker:** spec-worker-sol-high
**Routing rationale:** 跨日天气、持久租约、配置撤销和迟到结果涉及复杂时间与状态一致性。
**Scope:** reuse target-facts; queue/scheduler/worker/internal jobs; assessments/notifications APIs; plan/config schedule lifecycle hooks。
**Acceptance:**
- 按实际计划地点/日期/跨日窗口取数；风险/未知/时效真实保存，不改今日标签。
- 共享知识及私人记忆按已知条件召回；天气/器材必要特征不被其他独立上下文特征排除，未知不满足具体条件。
- 独立worker及鉴权Cron入口，跨实例原子领取/租约/3次重试/错过/取消/补充任务；Key删后新调用重试迟到结果被拒。
- 原子评估与唯一未读提醒，计划列表详情可取；手动复核不冒充自动执行；不改计划正文。
**Verification:** real DB/process queue persistence, duplicate/cancel/reschedule/key-revoke/cross-midnight tests; typecheck; diff check.

完成于2026-10-28：持久租约/独立worker/鉴权Cron、代次与Key撤销、补充及未来自动任务、真实时段评估和原子唯一未读提醒已实现；条件检索修正已覆盖。主代理在独立测试库复跑评估/Agent/私人库/建议147/147通过，worker相关聚合212/212及最后租约26/26通过；迁移001–012、定向ESLint、diff及workflow检查通过。typecheck仍仅3处基线胶片错误；真实用户模型、部署Cron和大陆终端缺证。

### [x] T06a — 账户设置与图文策划编辑器
**Dependencies:** T05
**Worker:** spec-worker-sol-high
**Routing rationale:** 自动保存、图片几何和历史/并发编辑需要跨组件状态一致。
**Scope:** /planner shell, auth/model settings, manual editor/asset/annotation/history components/styles and tests; no Agent/feedback/library UI or newspaper projection。
**Acceptance:**
- 注册登录、配置更新删除及分能力检测可用；无Key可完整手动编辑与历史恢复，私有数据和草稿按账户隔离。
- 新建/搜索/自动及手动保存/状态/删除，固定分区自由布局/排序，图旁说明/画线/矩形和键盘触摸替代；失败保留草稿，保存成功后才显示已保存。
- 版本冲突保留待保存输入，历史恢复/选择性撤销可用；桌面/手机/减少动效下编辑清楚，保留挂载两侧所需上下文接口。
**Verification:** relevant client tests, typecheck and focused wide/narrow/reduced-motion manual editor interactions; diff check.

完成于2026-10-28：账户/模型设置、无Key手动图文策划、自由排版/点线框批注编辑、自动/手动保存与版本冲突/恢复/选择性撤销已实现。主代理独立状态14/14及真实Postgres宽屏主流程1/1通过；worker三端主流程与宽屏并发合计4通过、2跳过重复场景，宽窄目视检查通过。定向ESLint/diff通过；typecheck仍仅3处基线胶片错误。真实模型能力未验，后继T06b依赖T05r修正。

### [x] T05r — 评估等待证据锁后的最终取消与租约检查
**Dependencies:** T05
**Worker:** spec-worker-sol-high
**Routing rationale:** 主代理已复现取消信号在最终事务等待知识锁时到达，仍保存评估与提醒；修正涉及原子写入和租约安全边界。
**Scope:** assessments.ts最终提交边界、定向真实数据库回归及运行说明；不得改UI或其余任务。
**Acceptance:**
- 证据锁等待期间取消/超时或租约到期后，零评估与提醒写入；失败/取消状态仍按既有重试与代次策略保存。
- 最终所有者/计划/配置/证据边界保持原子，正常成功、重复执行及Key撤销回归不退化。
**Verification:** focused real PostgreSQL assessment lock-wait/cancellation/lease regression; relevant typecheck/ESLint; diff check.

完成于2026-10-28：所有证据锁之后复查代次/租约/取消，完成更新验证有效租约与影响行数，异步写入后检查取消以原子回滚。主代理独立测试库32/32通过，含6项实际知识锁/提醒表锁等待中的取消/超时/租约到期及新token接手；定向ESLint/diff通过。worker typecheck仍只有3处基线胶片错误，无本次新增诊断。

### [x] T06b — Agent、评估与反馈私人库界面闭环
**Dependencies:** T06a, T05r
**Worker:** spec-worker-sol-high
**Routing rationale:** 选区、Agent差异、并发人工草稿和后台结果状态需协同处理。
**Scope:** planner Agent/assessment/notification/feedback/library panels and integration; necessary owner-scoped assessment/job history cursor pagination and plan-list unread counts in service/route/domain and targeted tests; reuse accepted account/editor shell, no newspaper/manual projection。
**Acceptance:**
- 桌面编辑/Agent双侧、手机切换保持草稿/输入/选区/滚动；图片/批注选区可传递，建议采纳/差异/撤销/冲突可操作且不覆盖后改内容。
- 自动评估提前量由用户选择，缺配置或必需字段时明确关闭；任务/失败重试/错过/结果和未读提醒在列表详情可发现，手动复核标明触发方式。
- 评估/任务历史可继续翻页读取全部已保存记录，稳定游标与所有者/计划边界可验证，失效游标不丢表单。
- 反馈记录/成片/候选/采纳/纠正删除，私人记忆/地点/机位搜索、编辑、合并、复用、撤回删除完整可达。
**Verification:** focused client/concurrency tests and real API or explicit injected-model interactive planner flow; typecheck; diff check.

完成于2026-10-28：Agent/评估与全局及列表未读提醒/反馈/私人库完整界面、独立历史游标和同版本调度元数据刷新已实现。初始专属Sol/high用量中断后，新的分派因thread limit不可用，主代理按技能例外完成与审查。定向真实Postgres+状态82/82通过；实际服务桥接的宽屏完整协作流程、窄屏/减少动效保持上下文、记录上传/版本冲突/等待开页新输入及既有宽屏手动流程均分别通过。定向ESLint/diff与workflow通过；typecheck仅3处既有胶片错误。模型/天气为明确注入，真实外部质量和部署仍缺证。

### [x] T06 — 报纸手册AI接入与策划簿入口
**Dependencies:** T06b
**Worker:** spec-worker-sol-high
**Routing rationale:** 同源AI投影、异步迟到隔离和既有物件UI集成需要精确状态边界。
**Scope:** homepage notebook object/entry; AI advice projections into newspaper/manual/detail/static/no-script and client lifecycle; joint UI polish/tests。
**Acceptance:**
- 新增策划簿物件与清楚入口，延续摄影随身用品语言并保留原有报纸/背包/手册叙事。
- 同一AI短版/全文接入真实报纸/手册/详情，事实不变、旧账户/配置/地点/日期/快照/代次响应不能覆盖；无Key保持原规则体验。
- SSR/无脚本与简化阅读保留相同完整文本，手册印刷页不内部滚动、不截句、不缩字；已有初始AI结果不再次收费生成。
- 相关宽屏/窄屏/减少动效完整使用闭环可复查，产品文案无防御尾句。
**Verification:** projection/client tests, relevant typecheck/build, targeted newspaper/manual/planner entry interactions; diff check.

完成于2026-10-28：新增可进入真实/planner的纸质策划簿物件；同源AI短全文接入报纸、固定纸面手册、详情、静态及无脚本阅读，配对hash与账户/配置/地点/日期/快照/代次核对，SSR一次生成及页面内尝试复用已实现。定向单元/契约93/93；实际建议服务＋真实Postgres＋显式模型注入的宽屏1/1、窄屏/减少动效2/2分别通过，含纸面容量、无Key回退与真实策划入口。定向ESLint/diff/workflow通过；typecheck仍仅3处基线胶片错误。真实外部模型与部署未验。

### [x] T08a — 连续草稿与主动保存完整版本
**Dependencies:** T06
**Worker:** spec-worker-sol-high
**Routing rationale:** 草稿持久化、Agent快照／采纳、来源、图片引用、CAS与自动评估代次跨越服务端和客户端，需要一致性与权限审查。
**Scope:** 先在用户确认可见保存／恢复／评估交互后，定稿实施架构中的草稿／历史版本状态机、端点及迁移；再实现计划、Agent、资料复用和历史操作的统一显式保存语义及相应客户端集成。不修改天气、胶片或原型。
**Acceptance:**
- 用户于2026-10-28已同意整体设计，含连续草稿、首次主动保存为v1、恢复／采纳入草稿、自动评估使用已保存版；按ARCHITECTURE的T08a状态机实现，不再等待设计确认。
- 连续编辑、排版、批注、Agent采纳、资料复用及历史恢复均留在同一草稿；主动保存才原子创建一个完整版本，幂等重试不重复增版。新计划首次版本及无变化保存遵循已确认契约。
- 草稿可恢复、按所有者隔离，未保存图片有真实引用；计划／账户删除和图片清理不遗留或误删有效资源，临时暂存不得冒充历史版本。
- Agent使用本轮真实草稿快照，结果与后来人工输入按稳定目标合并，权限／锁定／配置撤销／来源有效性不弱化；混合贡献可追踪，未保存来源不伪造已保存版本。
- 自动评估使用已保存版，草稿与结果依据清楚区分；并发、保存失败／不确定结果、恢复、资料候选和评估失效均保持现有闭环，不通过隐式保存绕过。
**Verification:** targeted real-PostgreSQL plan/Agent/library/asset/assessment contracts, migration and ownership/concurrency/revocation cases as affected; EditorStore draft/save/recovery checks; focused actual-API explicit-save journey; relevant typecheck/lint and diff check. No unrelated full-suite reruns.

完成于2026-10-28：持久草稿／不可变来源快照与图片引用、主动完整版本提交、Agent／恢复／资料复用入草稿、并发差异逐项选择、保存头漂移与发送时快照、来源撤回与净贡献、保存版评估隔离已实现。worker真实Postgres八文件165/165；最后竞态修复后主代理独立两文件38/38通过。fresh001–014旧数据／图片／待采纳提案回填及账户级联检查、受影响ESLint／typecheck／diff通过。API证据为真实鉴权handler，不是浏览器／外部模型／部署；新物件界面仍由T08完成，不以旧草稿接受视觉。

### [x] T08 — 全局账户、策划案双页册与独立Agent拍纸本
**Dependencies:** T08a
**Worker:** spec-worker-sol-high
**Routing rationale:** 新Astra/medium上下文实际实施后遇用量上限，留下未验草稿；用户又提供手绘图并明确双页／单页分页、模态Agent本与工具归属。按最新已确认设计用全新Sol/high上下文继续同一T08，保留并适配已有直接批注草稿，不假称Astra完成或切换主代理模型。
**Scope:** global account/config provider and homepage topbar auth/settings; embedded loose-leaf planner and independent pad; direct image manipulation and paper writing controls; image-generated material assets with provenance; T08a draft/version integration; legacy /planner redirect; relevant tests/styles/current design/contracts docs. Draft/server changes belong to T08a; no provider/weather/film/prototype asset changes.
**Acceptance:**
- 用户2026-10-28手绘图及随后澄清为最新完整方案：中央电脑双页／手机单页、左右翻页，左侧策划案与机位册检索目录；机位先中央查看另行复用；Agent本在毛玻璃模态上层、正文上下翻页、右侧仅对话设置；评估／定时设置／反馈／历史在案尾。按docs/DESIGN_REFERENCE和ARCHITECTURE分页契约实现；旧单长纸／并置草稿不可直接接受。
- 主页顶栏直接登录／注册及进入全局模型设置，设置表明对报纸、手册、策划Agent和自动评估生效；不再要求进入策划簿才能配置。相同账户／配置为统一状态源，修改／移除／退出同页立即使旧AI失效；初始SSR不重复生成，跨账户不残留私人内容。
- 策划簿从背包取出并在首页翻开，左栏搜索／新建与独立滚动两组索引，中央完整策划案可自动续页，电脑双页／手机单页、左右翻页；字段／固定栏目／图文及案尾功能全部在可翻达纸页，不纸内滚动、不裁切正文，不另开页面或iframe。机位资料中央查看、另行复用。
- 拍纸本为独立Agent本，不连接策划簿，默认侧边收纳；点击后在上层毛玻璃模态中打开，背景簿不可操作。问题／回答按时间书写、自动续页和上下翻页；右侧仅对话设置。评估／定时设置／反馈／历史在案尾，私人库全能力保留，不用平铺工具标签。取出／收回、翻页、合书重开及简报更新保持输入、选区、对话、阅读位置、在途请求和原图重试。
- 图片上方四个小图标直接提供选取／点注／画线／方框；在图上绘制、拖动和缩放，不保留手动批注坐标表单，键盘与触摸均可调整。取消直线输入框和方形按钮外观，内容在纸上划定区域书写，焦点／可操作范围清楚。
- 保存、恢复、差异、撤销、图片／点线框、反馈采纳、任务未读等原闭环保留；旧/planner链接进入首页内嵌书本。登录／设置面板和书本的焦点／Escape／背景交互正确。
- 宽屏、窄屏触摸、减少动效下实际可编辑和取用拍纸本，不缩成微型或裁切控件；新增／修改文案无防御性免责声明。
- 首页入口、打开的空白／已有内容书页、保存／冲突状态与拍纸本收放的实际视觉延续现有纸张、字级、物件层次与控件语言；普通灰底表单、同质方框按钮和输入框不能代替书页设计。主代理对照当前视觉基线检查后才可勾选。
**Verification:** focused shared-account/stale-response and retained editing-context tests; actual API or explicit injected-model wide/narrow/reduced-motion book/account/pad interactions; representative rendered visual comparison of each distinct changed layout and state; relevant typecheck/build/lint; diff check. Preserve prior verified backend behavior without repeating unrelated suites.

完成于2026-10-29：按用户手绘与三项澄清完成背包实体入口、双页／单页真实续页、左侧双目录／机位查看及明确复用、案尾评估／定时／反馈／资料／历史、毛玻璃模态Agent本及上下分页／对话设置、纸面纯文本与IME／选区、直接图片操作。worker定向32/32；新分页三端、最后受影响窄屏／减少动效2/2、完整实际服务桥接wide1/1、账户／迟到配置／CAS及最终wide4/4通过。主代理独立新分页wide1/1（25.4s）、分页几何4/4、24个受影响TS文件ESLint、隔离生产build（编译／TypeScript／18静态页）及diff通过；实际入口、空白／图文／冲突、手机、模态已配置回答与参数均目视核对。只用无私有.env镜像、真实临时Postgres及明确模型／天气注入；外部模型、部署与大陆环境仍属T07未验，不据此勾完。

### [x] T09 — 纸质档案索引、空态与真实翻叶
**Dependencies:** T08
**Worker:** spec-worker-sol-high
**Routing rationale:** 用户明确纠正当前视觉验收，分栏内容快照翻叶、作用域滚轮、常驻表单和整案计数涉及跨组件状态，需要Sol/high。
**Scope:** planner空态／纸堆目录／Agent缩小正面／移除簿内账户配置／索引抽出／真实正反面翻页与纸内滚轮／整案未读；相应展示组件、样式及针对性检查。保留T08a和全部既有能力，不改鉴权、数据库、模型或原型。
**Acceptance:**
- 严格按docs/DESIGN_REFERENCE的2026-10-29九项纠正和ARCHITECTURE的T09契约；空态一逻辑页，无伪造模板／案尾页，错误如实可见。
- 两堆实体纸档案独立搜索和滚轮浏览，点击明确打开；跨50项自动续取、不丢记录、不保留上一组／下一组按钮；键盘／触摸可操作。索引从簿中抽出，Agent缩小正面可辨，簿内不含账户设置入口。
- 真正叶片front/back绕轴翻转，箭头／纸页wheel共用，正确正反页／遮挡／阴影；一次滚轮burst一翻，编辑／IME／拖拽／缩放／外部滚轮不被误接管，reduce直接完成。快照不可交互，清理及选择／输入／在途请求保持。
- 整案未读来自owner+plan完整计数，与提醒分页无关；50条以上、别案、已读切换、无案和迟到隔离正确。
**Verification:** focused wheel/stack/turn helpers; actual API wide/narrow/reduced empty/stack/page-wheel/3D-mid-turn/state retention and whole-plan unread checks; affected lint/typecheck; representative renders; diff check. Do not repeat unrelated backend suite.

完成于2026-10-29：空态一逻辑页、两个纸档案堆及跨50条自动续取、索引抽出、完整Agent正面、移除簿内设置、真正双面翻叶／局部滚轮和整案未读已接受。worker三端纸面与定向账户5通过／4重复场景跳过、原长文／IME／原图2项、tsc与定向lint通过。主代理独立helper7/7及wide纸面／55份档案与55条整案提醒2/2通过（31.8s），并核对宽窄中途叶片、纸堆及空态；diff通过。无服务端／迁移／新依赖，未以此宣称T10或T07完成。

### [x] T10 — 背包同级物件点击取出与展开
**Dependencies:** T09
**Worker:** spec-worker-sol-high
**Routing rationale:** 解除既有滚动旅程对手册与纸单的耦合，保留真实节点／数据刷新／回收动画和宽窄模式，需Sol/high跨模块实现。
**Scope:** formal prototype-frontend runtime/index/template/adapter及物件样式，手册／订阅单显式点击取用，策划簿移到空槽与同级协调、状态快照和相关测试。保留报纸折叠、仪表、AI同源建议、印刷规则、订阅预览，不触碰prototype/或后台业务。
**Acceptance:**
- 按ARCHITECTURE的T10契约，三个同级物件点击或键盘取出后展开，继续滚动不再开手册／订阅单；策划簿不挡手册和仪表读数／入口。
- 按最新箭头图塞入真实内仓：策划簿左、手册右后、订阅单前沿，折报左移；下半部受真实前缘遮挡，不挂包外。取消可见“取出”标签，物件本身hover/focus发光并可点击／触摸／键盘取用，命中区域贴合露出部分。
- 提清袋口、移到阅读层、展开、关闭反向回收完整，重复／切换／Escape／焦点与模态层正确，reduce同一点击语义立即可用。无地点仍可手动策划。
- 真实手册／纸单节点复用，题材／URL与开合分离；简报或AI刷新、模式切换不丢阅读状态及表单，身份失效不残留旧私有画面。
- 宽窄屏可读、手册纸内不滚／截句／缩字，详情全文／无脚本完整，订阅仍为现有预览。旧滚动阈值测试改为点击与不隐式打开的断言，不以过期截图接受。
**Verification:** targeted runtime/adapter checks, actual browser peer object extraction/return/paper wheel/refresh retention and no-scroll-open on wide/narrow/reduced, one long handbook content case; affected lint/typecheck/build as warranted; rendered object slots and motion comparison; diff check.

完成于2026-10-29：按最新箭头图完成包内槽位、真实前缘遮挡、无纸签与物件直接发光取用；三个对象共用取出／展开／反向回收，原节点／刷新快照、模态／焦点、局部翻叶及无脚本／打印保留。worker三端命中及触摸、mode／wheel、窄屏倒翻与长文、首页同源AI及保存v1、目录动效等定向检查通过，tsc／lint通过。主代理独立helper4/4；wide六例中4通过，两个短阶段捕获竞态修正后独立复跑2/2（18.0s）；最终隔离生产build通过（编译3.8s、TypeScript2.7s、18静态页）。最终包内宽窄与倒翻画面已目视，文案／diff通过。无公共API／迁移／新依赖，T07外部验收仍未完成。

### [ ] T07 — 联合验收、文档及阶段收尾
**Dependencies:** T10
**Worker:** spec-worker-sol-high
**Routing rationale:** 覆盖安全与完整闭环，需要跨模块审查和缺陷修复。
**Scope:** necessary integration fixes, known blocking film types and sunset fixtures, docs/current/spec status, full acceptance evidence。
**Acceptance:**
- 规格13.8逐项证据如实记录；相关类型和旧回归阻塞已处理；可重复本地完整链路覆盖。
- 实际用户模型文本/图片/工具及关闭网页自动执行在环境可用时验证；未取得证据的真实平台/大陆验收明确保留，不能勾完目标或声称全验收。
- 架构/环境/迁移/备份/worker说明与源码一致，文案红线通过语义检查，无敏感资料入Git。
**Verification:** relevant aggregate tests + typecheck/lint/build; real chain evidence as available; workflow validator; git diff --check.

T07本地阶段（2026-10-28）：胶片类型与空间晚霞样例、串行独立数据库命令、继承文案红线和现行文档已落实。完整真实Postgres套件1739/1739、0跳过；追加知识修订／回退及状态回归定向84/84，最终文案相关274/274；追加知识覆盖展示的首页／SSR23/23；typecheck／ESLint／build通过。真实模型及人工质量、目标宿主页面关闭自动执行、备份恢复与大陆访问尚未取得证据，T07保持未勾选，不声明完整外部验收。
