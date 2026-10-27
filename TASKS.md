# AI 完整交付任务

每项由全新专属worker串行实现；主代理独立审查后勾选并提交。保留无关修改，禁止降低需求。依赖：T01→T02→T03→T04→T05→T06→T07。部署、付费、微信发送不在本次授权内；缺真实环境的验收保持未完成。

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

### [ ] T03 — 共用RAG与受限简报生成
**Dependencies:** T02
**Worker:** spec-worker-sol-high
**Routing rationale:** 天气事实、语义约束和私有模型调用需跨模块一致。
**Scope:** knowledge corpus/index/import/update/withdraw; advice generation service+API; versioned quality examples; not UI。
**Acceptance:**
- 原创有授权摄影知识覆盖题材/用光/构图/视角/胶片，适用过滤、引用、修订撤回及质量集可验证。
- 三题材同源短/全文、天气快照与版本元数据；模型只改文本，事实/风险/未知/引用/长度/免责红线校验，局部回退不损坏原简报。
- 私人结果隔离，无Key明确回退；为Agent暴露共用检索与生成接口。
**Verification:** focused knowledge/advice factual/semantic regression tests; typecheck; diff check; real model when configured.

### [ ] T04 — Agent协作、反馈记忆与私人地点库
**Dependencies:** T03
**Worker:** spec-worker-sol-high
**Routing rationale:** 有界工具执行、所有者授权、并发写入与派生记忆撤回互相关联。
**Scope:** plan agent conversations/tools APIs; shared target-facts and provider future-date adaptation for weather tool; feedback and library services/APIs/tests。
**Acceptance:**
- 真实兼容工具轮次，读取选区/图片/图上批注，检索共用知识与私有记忆地点；显式apply走统一操作，主动/锁定内容待采纳；持久对话、差异、撤销与冲突。
- 反馈→候选→采纳→实际后续检索；纠正删除撤回派生内容；观察/推断分开。
- 地点/机位候选及手动录入、采纳、搜索、修改、显式合并、删除和计划复用，未知坐标不猜造。
**Verification:** targeted tool authorization/concurrency/feedback/library DB tests; typecheck; diff check.

### [ ] T05 — 真实目标时段与持久自动评估
**Dependencies:** T04
**Worker:** spec-worker-sol-high
**Routing rationale:** 跨日天气、持久租约、配置撤销和迟到结果涉及复杂时间与状态一致性。
**Scope:** reuse target-facts; queue/scheduler/worker/internal jobs; assessments/notifications APIs; plan/config schedule lifecycle hooks。
**Acceptance:**
- 按实际计划地点/日期/跨日窗口取数；风险/未知/时效真实保存，不改今日标签。
- 独立worker及鉴权Cron入口，跨实例原子领取/租约/3次重试/错过/取消/补充任务；Key删后新调用重试迟到结果被拒。
- 原子评估与唯一未读提醒，计划列表详情可取；手动复核不冒充自动执行；不改计划正文。
**Verification:** real DB/process queue persistence, duplicate/cancel/reschedule/key-revoke/cross-midnight tests; typecheck; diff check.

### [ ] T06 — 策划编辑器与报纸手册接入
**Dependencies:** T05
**Worker:** spec-worker-sol-high
**Routing rationale:** 完整编辑交互、图片几何与现有物件UI集成需保持跨组件状态。
**Scope:** /planner UI, workspace client components/styles; homepage notebook entry; AI advice projections into newspaper/manual/detail; tests。
**Acceptance:**
- 注册登录配置与分能力状态可用；无Key手动图文和历史完整可达。
- 新建/搜索/保存/状态/删除，固定分区自由布局/排序，图旁文字/画线/矩形及键盘触摸替代，上传失败保留编辑；历史恢复与冲突解决。
- 桌面双侧和手机切换保留上下文，Agent选区/建议采纳/差异撤销；通知/评估/反馈/库全闭环可达。
- 同一AI短版/全文接入真实报纸/手册/详情且保留事实，旧响应不覆盖；无脚本可读，手册页不内部滚动。
**Verification:** relevant client tests, typecheck/build, targeted interactive wide/narrow/reduced-motion flows; diff check.

### [ ] T07 — 联合验收、文档及阶段收尾
**Dependencies:** T06
**Worker:** spec-worker-sol-high
**Routing rationale:** 覆盖安全与完整闭环，需要跨模块审查和缺陷修复。
**Scope:** necessary integration fixes, known blocking film types and sunset fixtures, docs/current/spec status, full acceptance evidence。
**Acceptance:**
- 规格13.8逐项证据如实记录；相关类型和旧回归阻塞已处理；可重复本地完整链路覆盖。
- 实际用户模型文本/图片/工具及关闭网页自动执行在环境可用时验证；未取得证据的真实平台/大陆验收明确保留，不能勾完目标或声称全验收。
- 架构/环境/迁移/备份/worker说明与源码一致，文案红线通过语义检查，无敏感资料入Git。
**Verification:** relevant aggregate tests + typecheck/lint/build; real chain evidence as available; workflow validator; git diff --check.
