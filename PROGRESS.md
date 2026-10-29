# AI 实施进度

## Completed

- T01（a26d907/f8dd90b）：账户/session、持久基础与加密可撤销模型配置、安全原子派发。独立96/96回归，定向ESLint/diff通过。
- T02（5dfed50）：无Key图文计划/批注/历史、CAS/幂等、选择性撤销与私有图片生命周期。独立57/57通过。
- T03（568a0da）：30条原创许可知识、版本/撤回/检索、同源短全文受限生成与回退。独立59/59通过；真实模型未验。
- T04a（1ad79a7）：私人坐标、实际目标日/跨日来源事实、覆盖/失败/风险区分。独立86/86通过。
- T04b（d948617）：反馈→候选→采纳→私人检索、地点机位合并/复用与来源删除；独立空白Postgres迁移+计划/私人库57/57通过，worker146/146。
- T04：工具Agent、图片/选区、实际计划写入/提案采纳、有效对话历史、来源撤回与过期/并发隔离。独立Agent+库54/54，最后单位修正后Agent27/27通过；worker串行相关170/170通过。定向ESLint/diff通过。
- T05（5f6c351）：持久租约/心跳/重试/错过/取消、独立worker与鉴权Cron，自动与补充任务、Key撤销和迟到提交隔离；真实目标事实、风险优先结论与唯一未读提醒原子保存。公共/私人必要特征检索修正。worker聚合212/212、最终租约26/26；主代理独立测试库四类147/147，定向ESLint/diff/workflow通过，迁移001–012验证通过。
- T06a：/planner账户/模型设置、无Key手动图文/清单、六栏目自由布局与三类批注、历史恢复/选择性撤销；保存与恢复冲突、在途编辑、原图重试和跨账户代次隔离已实现。主代理独立状态14/14、真实Postgres宽屏主流程1/1；worker三端及并发4通过/2跳过重复项，宽窄目视检查、定向ESLint/diff通过。
- T05r：最终证据锁后的代次/租约/取消检查、完成更新行数及异步写入后取消回滚已修正。主代理独立真实Postgres32/32（含6项实际锁等待回归）、定向ESLint/diff通过；worker typecheck仅3处基线错误。
- T06b：Agent/选区/授权/采纳/撤销与并发、评估/任务/未读、反馈候选与私人记忆地点机位的完整管理界面，历史游标及计划列表未读数已实现。定向真实Postgres+状态82/82；宽屏实际服务桥接完整协作1/1、窄屏与减少动效上下文2/2、上传/版本冲突/等待开页输入1/1、既有宽屏手动流程1/1分别通过。定向ESLint/diff/workflow通过；typecheck仅3处基线错误。

- T06：报纸/手册/详情/静态及无脚本同源AI与摄影策划簿物件入口已实现；账户配置/请求代次与配对快照隔离、SSR初始尝试复用。93/93定向单元/契约；实际服务/真实Postgres/显式模型桥接宽屏1/1、窄屏/减少动效2/2分别通过，宽窄物件目视检查通过。定向ESLint/diff/workflow通过；typecheck仅基线3错误。

## Current State

- T01–T06（含T05r）、T08a持久草稿／显式版本及T08用户手绘分页界面已接受。现有实现为背包取用、双页／单页策划簿、案尾辅助功能、模态Agent本与直接图片操作；用户新增九项纠正已拆为T09／T10，当前视觉目标重新开放。T07真实模型／目标运行环境验收仍未完成，不勾完完整外部目标。
- 尚未收到真实环境就绪通知。当前验收仅使用临时真实PostgreSQL及明确模型/来源注入，模型地址/名称/Key通过账户设置加密保存，数据库/加密参数放私有.env。
- T06b首个Sol/high专属worker在服务用量限制处中断；中断遗留待初始化代理后，两次新分派仍thread limit reached，主代理依技能不可用例外继续同一任务并完成审查/验证，未假称使用专属worker。主代理模型设置未改变；后续仍优先尝试全新专属上下文。
- T06全新Sol/high分派再次返回agent thread limit reached；主代理按同一不可用例外继续T06并完成审查与定向验收，未改变主代理模型或假称worker已运行。
- T07全新Sol/high分派仍返回agent thread limit reached；主代理继续同一任务的集成修复、文档与验收，不改变已授权范围。

## Known Issues

- 真实用户模型文本/图像/工具及人工质量、目标部署调度和大陆访问缺证，不能声明完整外部验收。
- 既有胶片3处类型错误已修复；旧晚霞样例已迁移到独立空间云场，生产算法与阈值未更改。
- 已提供pnpm test:workspace：显式独立test库、拒绝缺失／非测试库、不读取.env、串行执行；保留生产KNOWLEDGE_CHANGED及租约检查。
- T06b调试中的失败均已定位处理：SQL测试参数uuid/text推导、控件嵌套标签包含保存值、未等待计划打开/搜索完成的测试时序、来源纠正实际删除派生记录而非保留原名撤回项。失败记录与截图未入Git。最终只复跑受影响用例，没有重复已通过截图或宽窄完整矩阵。

- T06初次浏览器测试暴露测试子进程分段解码UTF-8导致中文受损，客户端配对hash正确拒绝；桥接改为Buffer拼合后解码，三端流程通过。仅显式测试注入，不是生产或外部模型证据。

## T07 本地验收证据

- 显式临时真实PostgreSQL执行`pnpm test:workspace`完整套件1739/1739、0跳过；随后新增知识修订独立对比／连续增版回退与状态503回归，建议／首页／SSR定向84/84通过。既有文案清理后的解释／时态／措辞／投影／生命周期274/274通过。
- 全项目typecheck、ESLint与生产build已通过；最后文案／CLI／回归调整另跑定向ESLint及最终build；追加逐题材知识覆盖状态显示后，首页／SSR23/23、typecheck和定向ESLint通过。三端首页与既有策划完整浏览器证据沿用相应阶段，不重复已成功截图。
- 当前文档已说明001–012迁移、原创知识导入、账户配置、worker／鉴权Cron、数据保留、备份隔离与删除恢复，并按spec13.8逐项链接证据。真实模型人工质量、目标持久宿主调度、备份恢复和大陆终端可达性未验。

## Next Recommended Task

- T08a／T08／T09／T10已接受；剩余T07真实用户模型、后台目标宿主与大陆访问验收。尚未收到用户私有环境就绪通知；不使用其他用户或平台凭证替代，不启动未授权发布／付费／微信。

## 2026-10-28 交互纠正与授权

- 登录／模型配置属于全局，入口移到主页面顶栏。策划簿必须在主页如手册一样打开，内容嵌入书页；Agent等工具以内嵌拍纸本收起侧边，取用时展开，保留全部既有数据与协作能力。
- 用户明确允许高要求界面设计使用Astra，T08配置spec-worker-astra-medium / gpt-6-astra / medium；这是用户直接授权，不是从视觉复杂性推断升级，主代理模型不变。运行是否可用以实际分派结果记录。
- T08 Astra/medium专属上下文已创建，但在开始实施前返回服务用量限制，没有代码产出；主代理继续任务，已新建Sol/high实施上下文继续同一任务，明确区分配置与实际执行。
- 上次T08分派已启动，但主任务在用量限制处中断；该次只留下任务与架构文档改动，尚无T08界面实现或视觉验收证据。

- T08实施前方案已由主代理核对通过：保留首页实体封面，native dialog内封皮绕书脊开合，暖白目录／编辑纸页和侧边可取用拍纸本；纸上线条输入、分层操作、保存／冲突留在页内，窄屏目录折叠及单页切换，减少动效直接打开。实际渲染仍待验证，不把方案当成界面交付。


## T08 界面草稿（2026-10-28，unaccepted／待用户设计确认）

- 实施上下文配置为 `spec-worker-sol-high / gpt-6.1-sol / high`；本上下文已产出实现。没有独立运行时模型ID回传，不将配置名冒充运行时测量。此前Astra/medium仅创建后遇用量限制，无实施产出。未再分派、提交、推送或修改任务验收勾选。
- 主代理已先核对物件方案：绿织纹封壳绕书脊展开、目录页与可增长编辑页、默认收起的打孔拍纸本；桌面并置，手机单面切换。已实现顶栏唯一账户／配置provider，设置明确作用于报纸／手册／Agent／评估，旧`/planner`转到`/?notebook=open`。
- React书本宿主位于会重建的天气物件HTML之外。合书／收回只隐藏已挂载编辑器和协作面板；原图File及重试身份、在途保存与后续输入、选区、对话、滚动和beforeunload保护保留。书页保留目录、字段、六栏目、保存／属性冲突；拍纸本保留Agent／评估／反馈／私人库／版本选区和全局提醒。
- 身份变更清理旧私有代次；同owner重查不卸载编辑器。配置读取保留最高已知版本，更新／移除经无敏感载荷同页事件及跨页签存储信号使旧AI失效。初始账户读取不发变更事件，普通计划保存改用独立records信号，不触发报刊重付费生成。账户请求串行门控常驻provider；每次打开重建敏感表单，关闭后不保留密码／Key，迟到配置只同步未编辑的地址／模型字段。原生modal共享页面滚动锁，忽略重开前排队的close事件，拍纸本开合明确转移焦点。

### 旧草稿的验证命令与结果（不验收最新设计）

浏览器环境仅使用临时真实PostgreSQL `postgresql://jay@127.0.0.1:55439/hikari_ai_test`，`HIKARI_DATABASE_URL`与`HIKARI_TEST_DATABASE_URL`完全相等，临时随机32字节凭证环；显式 `HIKARI_SOURCE_MODE=fixture`、`NODE_OPTIONS=--import=./tests/fixtures/briefing-browser-preload.mjs`、`HIKARI_APP_ORIGIN=http://localhost:3100`。没有读取或使用用户模型凭证。`planner-model-bridge.ts`仅在隔离测试子进程注入实际建议／Agent／评估服务的模型和事实；返回模型元数据为`explicit-injected-planner-test`，不代表真实外部质量。

- `pnpm exec vitest run tests/unit/home-advice.test.ts tests/unit/planner-editor-state.test.ts tests/unit/planner-collaboration-state.test.ts tests/contracts/home-advice-ssr.test.ts --fileParallelism=false`：4文件、43/43通过，含SSR初始尝试复用、账户／配置／快照迟到隔离、保存和协作状态。
- `pnpm exec playwright test --config playwright.planner.config.ts tests/e2e/notebook-embedded.spec.ts tests/e2e/planner-collaboration.spec.ts --project wide --grep 'global account,|account operation|real services:' --workers 1`：3/3通过，含完整Agent→采纳／撤销→评估→反馈→私人记忆／地点／机位闭环，及新书本、串行账户、迟到session边界。
- `pnpm exec playwright test --config playwright.planner.config.ts tests/e2e/notebook-embedded.spec.ts --project wide --project narrow --project reduced-motion --workers 1`：三端主流程及宽屏账户并发共4项通过，4项为窄屏重复账户时序用例跳过；新增延迟配置用例最初1项因测试期望地址未包含服务端规范化`/chat/completions`而失败。随后按下项只复查受影响用例，未把该次命令记为全通过。
- `pnpm exec playwright test --config playwright.planner.config.ts tests/e2e/home-advice.spec.ts tests/e2e/notebook-embedded.spec.ts --project wide --project narrow --project reduced-motion --grep 'same real advice|delayed global configuration' --workers 1`：最终4项通过、2项为窄屏重复配置时序用例跳过。包括三端报纸／固定印刷手册与书本开合、普通保存不再生成、同页移除Key立即回退，以及延迟配置保留新输入。三端完整天气＋已登录长用户名顶栏横向尺寸检查通过。
- 既有宽屏`planner-editor.spec.ts`无Key图文／点线框／原图重试／重开／历史恢复撤销／改密／删除完整流程、保存并发／真实CAS冲突／跨账户隔离，以及`planner-collaboration.spec.ts`私人记录上传／版本差异／等待打开时输入，共3项通过；完整协作流程最终复查结果见上方3/3。没有重复1739项后端全套。
- `pnpm typecheck`：通过。
- `pnpm exec eslint src/components/planner src/components/prototype-frontend/index.tsx src/components/prototype-frontend/notebook.ts src/app/planner/page.tsx tests/e2e/notebook-embedded.spec.ts tests/e2e/planner-editor.spec.ts tests/e2e/planner-collaboration.spec.ts tests/e2e/home-advice.spec.ts tests/unit/home-advice.test.ts vitest.config.ts --max-warnings=0`：通过。
- `HIKARI_E2E_DIST=1 pnpm build`：通过，生产编译／类型检查及17个静态页面成功；构建包装移除测试专用`NODE_OPTIONS`与`HIKARI_SOURCE_MODE`，输出隔离在`.next-e2e`，未停止其他Next进程。
- `git diff --check`：通过；修改产品文案与展示出口经语义复查，无新增或残留防御性免责声明。

### 实际视觉与限制

- 代表图稳定保存于`/tmp/hikari-t08-visual/`，未进入Git；已通过的图不重复拍摄。主代理已核对首页实体、空白／已有图文书页、展开／收起拍纸本、手机单面、全局设置、保存中和冲突。首次封皮动画中的截图不作完成态证据；具体发现并修正了目录分页半截、保存中误标重试、长用户名顶栏超宽和收放焦点／滚动问题。
- 旧草稿受影响图：`narrow-blank-book-tucked-pad.png`、`narrow-saving-book.png`、`wide-saving-book.png`；完整顶栏图为`narrow-populated-topbar.png`与`reduced-motion-populated-topbar.png`。曾完成主代理目视核对，但用户未接受，新反馈明确否定了连接式拍纸本、旧表单和导航；这些图不构成新要求的验收证据。
- 调试失败还包括测试URL正则遗漏已有genre参数、未展开坐标控件、焦点断言放在填写之后、同一批React关闭／重开未重建密码表单；均已修正并以相关用例通过复查。一次运行中修改源码触发Fast Refresh使旧资源guard失效，冻结源码后的独立完整协作复查通过，不把该次失败计作通过。
- 旧草稿没有服务端契约、数据库迁移、天气算法／来源、胶片资产或原型更改。新增主动保存版本要求已拆出T08a，必须同步草稿、Agent、来源、图片与评估依据契约，不能继续声称新目标无后端影响。实际外部模型质量、目标宿主关闭页面自动执行、备份恢复、大陆可达性与公开素材权利仍沿用T07未验边界；未部署、未开通付费服务。

## 用户设计确认门槛（2026-10-28）

- 已读取新提交68d741a的AGENTS.md。用户要求与本人确认视觉及交互；已有T08草稿不视为用户同意，暂停新增设计实施／任务勾选及实现提交。
- 用户已明确八项纠正：独立拍纸本、左栏抽取中央活页、图上方四图标、直接拖动缩放批注、主动保存完整版本、生图材质／参考拍纸本、纸面书写控件、替代平铺选项卡。已记录在当前需求和设计文档；用户对旧草稿的否定不能被旧验证抵消。
- 已应用imagegen技能生成深绿皮革活页夹及参考式棕色顶部装订拍纸本的透明材质预览并展示。用户已确认一张活页代表一份完整拍摄计划，并认可两张预览的材质方向；用户随后同意独立拍纸本专注Agent，评估／反馈／资料／历史回到计划位置，整体交互确认见DESIGN_REFERENCE。材质原图已入项目，T08a全新Sol/high上下文开始实现保存语义，尚未完成验收。
- Sol/high上下文在完成草稿和验证记录后返回服务用量限制，未交付最终消息；当前代码及验证记录保留，主代理继续不依赖设计选择的审查与独立验证。

- 主代理独立验证：`vitest`首页／简报控制器／编辑／协作／SSR定向56/56通过；冻结现有草稿后真实临时PostgreSQL与显式模型注入的`notebook-embedded.spec.ts --project=wide --workers=1`三项3/3通过（13.9s／1.2s／2.2s，21.9s总计）。不新增视觉设计、不重复截图，继续等待用户设计选择，未提交实现或标记接受。

## T08a — 连续草稿与主动保存完整版本（已接受）

配置派工：`spec-worker-sol-high / gpt-6.1-sol / high`；无法观察实际运行模型／推理元数据。仅实施T08a行为，保留已有T08界面草稿；未改布局／CSS／材质／天气／胶片／账户provider，未提交、推送或部署。

- 新增`014_plan_drafts.sql`、`drafts.ts`及`plans/drafts`、`[id]/draft`、`[id]/commit`端点。v0是合法空白身份；连续编辑只推进工作草稿，首次明确保存为v1，完整内容无变化时不增版，暂存／提交分别保留CAS及幂等身份。临时反向时间可恢复，最终提交才校验时间业务规则。
- Agent捕获不可变真实草稿／原图快照，授权内操作与采纳均入草稿，属性级合并后续人工输入；冲突逐项选择`current|proposal`并绑定草稿代次，拒绝漏项、重复／未知目标和过期选择。版本贡献仅归属最终净叶差异，覆盖／撤销会移除旧Agent归属，工作贡献不再累计每轮暂存历史。
- 历史恢复／选择性撤销与私人地点复用均入草稿，复用必须提供实际`baseDraftVersion`。保存头被兼容PATCH更新时，从旧真实revision读取`baseContent`；新设备同样看到冲突，未明确合并的stash／commit被拒，非冲突字段三方合并。恢复的既有自动评估启用意图可在删除Key后手动保存。
- 草稿与快照有独立私有图片引用；GC／删除／旧资料触发函数均保护有效引用，计划／账户删除级联。草稿候选引用真实快照，数组下标转换为稳定ID；重排不撤回原块文字依据，原块纠正／删除永久撤回来源及派生资料，清除Agent副本和旧receipt。
- EditorStore分开saved／serverDraft／localDraft、冻结暂存／提交及恢复身份；自动计时仅暂存，显式Save才commit。保存期间后续输入、断线／刷新、同目标冲突保留。普通records信号包含草稿变化，不触发账户配置／付费建议失效。评估始终使用保存头，v0明确显示“保存一个版本后可评估”，暂存不推进generation或取消后台任务。

### 实际验证

仅使用临时库`postgresql://jay@127.0.0.1:55439/hikari_ai_test`；没有读取`.env`、用户数据库或用户模型Key。模型为定向测试显式注入，非真实外部质量证据。

- `HIKARI_TEST_DATABASE_URL=postgresql://jay@127.0.0.1:55439/hikari_ai_test HIKARI_DATABASE_URL=postgresql://jay@127.0.0.1:55439/hikari_ai_test pnpm exec vitest run tests/contracts/workspace-drafts.test.ts tests/contracts/workspace-plans.test.ts tests/contracts/workspace-agent.test.ts tests/contracts/workspace-library.test.ts tests/contracts/workspace-assessments.test.ts tests/contracts/workspace-assessment-pagination.test.ts tests/unit/planner-editor-state.test.ts tests/unit/planner-collaboration-state.test.ts --fileParallelism=false`：最近一轮聚合8文件165/165通过。含真实鉴权API handler的创建／暂存／CAS冲突／主动保存／401旅程，非浏览器或实际HTTP宿主验收。
- `HIKARI_TEST_DATABASE_URL=postgresql://jay@127.0.0.1:55439/hikari_ai_test node --import tsx /tmp/hikari-t08a-migration-check.mjs`：通过。在隔离schema依次执行001–014，验证旧v1／内容／原图引用回填、旧revision不变、旧待采纳Agent按真实revision回填来源明确的独立快照与原图引用、账户删除级联及延迟约束，事务回滚schema；脚本留在临时目录，未加入仓库。
- `pnpm exec eslint src/domain/workspace/{plans,agent,library,assessments}.ts src/server/workspace/{drafts,plans,plan-operations,plan-routes,agent,library,assets,private-records,assessment-lifecycle,assessments}.ts src/components/planner/{editor-state,api}.ts src/components/planner/{workspace,agent-panel,history,library-panel,panel-shared,assessment-panel,feedback-panel}.tsx tests/contracts/workspace-{drafts,agent,library}.test.ts tests/unit/planner-editor-state.test.ts src/app/api/workspace/plans/drafts/route.ts 'src/app/api/workspace/plans/[id]/draft/route.ts' 'src/app/api/workspace/plans/[id]/commit/route.ts' --max-warnings=0`：通过。
- `pnpm typecheck`、`git diff --check`：通过。相关新增产品文案及出口经语义检查，无防御性免责声明。追加成功解决冲突后的Agent状态清理检查：`HIKARI_TEST_DATABASE_URL=postgresql://jay@127.0.0.1:55439/hikari_ai_test HIKARI_DATABASE_URL=postgresql://jay@127.0.0.1:55439/hikari_ai_test pnpm exec vitest run tests/contracts/workspace-drafts.test.ts --fileParallelism=false`16/16通过，随后该服务及专项ESLint/diff通过。
- 初轮5文件为119通过／14失败，并有账户级联FK清理失败；发现数组证据索引兼容和新引用FK问题，同时旧Agent／复用测试仍期待隐式增版。已修正实现与对应契约期望。随后2文件曾58通过／2个旧历史期望失败、状态测试曾1个自身提交被误判保存头冲突；均经修正后纳入上述最终165项通过。早期lint的未用导入／依赖／prefer-const失败已清除。一条手工同步临时库已执行迁移的辅助命令因函数已存在失败；最终迁移证据为上述从001开始的独立回滚schema成功检查。

未运行浏览器、截图、构建、真实外部模型或部署验证；新物件视觉和实际交互由T08／主代理继续验收。TASKS勾选保持主代理所有；本节不代表接受。

T08a最终冻结补充：主代理审查的“自动暂存A在途→输入B→发起协作→后来输入C”已修正。`stash()`捕获调用时快照并串行flush，返回该快照的确认代次；Agent／复用／历史使用该checkpoint而非随后变化的全局状态，后输入不会混入本轮。新增延迟暂存专项。最终追加命令`HIKARI_TEST_DATABASE_URL=postgresql://jay@127.0.0.1:55439/hikari_ai_test HIKARI_DATABASE_URL=postgresql://jay@127.0.0.1:55439/hikari_ai_test pnpm exec vitest run tests/contracts/workspace-drafts.test.ts tests/unit/planner-editor-state.test.ts --fileParallelism=false`：2文件38/38通过；受影响服务／组件／测试ESLint、最终`pnpm typecheck`及`git diff --check`通过。新增测试曾因deferred泛型的never[]推断导致typecheck失败，已改用mock实际返回类型并复查通过。上述隔离迁移脚本在增加旧Agent回填后再次通过。

主代理独立复跑同两文件38/38通过（2.58s），检查了新鉴权入口、草稿／版本边界、Agent采纳与来源／资产生命周期，并提出保存头漂移、净贡献、资料复用CAS、稳定来源路径、发送时快照问题，均修正后有定向覆盖；T08a接受。T08视觉仍未接受。后续T08拟全新Astra/medium，基于用户授权与旧Sol界面被用户否定的实际证据；运行是否可用以分派结果为准。

## T08 手绘图纠正与当前执行

- 新Astra/medium上下文实际产出部分物件／直接批注代码后遇用量限制，未通过验收。用户随后手绘图及三项澄清纠正了单长纸／并置布局：中央真书页、电脑双页／手机单页、左右翻页；机位先查看另行复用；拍纸本上层毛玻璃模态，背景簿不可操作，Agent对话上下翻页，右侧只为对话设置；评估／定时触发／反馈在案尾。全部已写入当前需求、视觉与分页契约。
- Astra草稿保留不接受，按技能不可用／更换上下文规则交给全新Sol/high继续同一T08；不升级Astra/high处理配额问题。安全镜像/tmp/hikari-t08-render不含私有.env，测试只使用临时真实Postgres及显式fixture，旧成功截图不复用为新分页验收。

## T08 Sol/high 分页实现（2026-10-29已接受）

配置派工为 `spec-worker-sol-high / gpt-6.1-sol / high`；无法观察实际运行模型／推理元数据。仅继续T08，保留并改造Astra未验草稿，未递归委派、未改EditorStore／领域／服务端／迁移、未提交／推送／部署。依赖T08a的显式版本、持久草稿、checkpoint/CAS及保存版评估契约保持。

- 中央书本使用主代理新增的真实双页材质，电脑相邻双页、手机单页；字段、六栏目、稳定块／清单事项及评估、定时设置、反馈、私人资料、历史进入同一原生CSS列排版流。实际DOM尺寸与scrollWidth派生页数；正文和长说明跨页，不按字数截断、不纸内滚动。原编辑／请求／File控制器持续挂载，分页不写回layout.y、不生成版本。
- 新增`pagination.ts`、`paged-paper.tsx`及`paper-writing.tsx`：纯文本可编辑节点持续挂载，IME组合中也同步工作草稿、组合期间不重写活动DOM；启用plaintext-only并显式纯文本粘贴／拖放。阅读锚及选区保存稳定目标和文本offset；宽度变化、翻页、拍纸本开合保留文本、选区与阅读位置。显式翻页与跟随新输入的caret分开，已可见按钮获得焦点时不再重定位以免吞掉pointer click。
- 左侧策划案与机位册独立搜索／滚动，机位点击在中央资料书页查看，只有明确复用动作写入草稿。独立Agent本在毛玻璃native modal上层打开，书本inert；时间顺序对话和长回答上下分页，右侧仅对话选区／模式／授权设置。收回恢复原文字选区／焦点／页；开场封面遮挡期间正文inert，减少动效立即可用。
- 保留并修正直接图上点／线／框、拖动／缩放及键盘／触摸控制；四图标、大于可见图标的命中区域、共享夹紧位移、仿射缩放、零尺寸／空旧批注／退化线、Escape／cancel／lost capture边界。图像与覆盖批注为页内完整单元，长图旁说明另外续页；原文件／来源／许可及失败重试身份保留。原生file输入继续保存真实File，外观改为纸面墨字取图。
- 首页正式物件入口使用真实闭合封面，收在既有天气背包中；无地点时同样提供真实背包取用，删除旧独立营销块／CSS封面入口。没有改天气、摄影手册计算或动效控制合同。全局账户仍共用原provider。
- 旧`planner-editor`／`notebook-embedded`／协作主流程断言改为新模态、分页锚、主动保存版本与纯文本节点，去除手填批注坐标、旧平铺工具tabs及隐式增版预期。保留独特的提交中后输入、真实草稿CAS、历史／删除、账户串行及迟到配置覆盖；`home-advice`的入口／保存名称也同步新UI（该文件本轮未重跑）。

实际验证（均本地，非外部模型或部署证据）：

- `pnpm exec vitest run tests/unit/planner-pagination-geometry.test.ts tests/unit/planner-editor-state.test.ts tests/unit/planner-collaboration-state.test.ts`：3文件32/32通过，含页数／奇数双页、显示矩形、共享边界夹紧、仿射缩放及退化旧数据。
- `pnpm typecheck`通过；受影响planner组件、分页／几何、正式首页物件模块及新旧定向测试的`pnpm exec eslint … --max-warnings=0`通过；`git diff --check`通过。这些静态检查在最后的IME同步、准确性文案和测试选择器收尾之前执行；冻结后由主代理最终复查，不冒充最终构建已跑。
- 每次先`python3 /tmp/hikari-t08-sync.py`；浏览器统一`node /tmp/hikari-t08-run-check.mjs exec playwright test --config playwright.planner.config.ts … --workers=1`，镜像不含.env，仅临时真实Postgres及明确weather/model fixture。启动曾因镜像symlink引起pnpm结构校验／Turbopack root失败；仅镜像关闭verifyDepsBeforeRun并使用Webpack，主代理已将修正封装在wrapper，仓库依赖／Next配置未改、未安装依赖。
- `… tests/e2e/notebook-paged.spec.ts --workers=1`曾三端3/3通过；最后收尾后wide单独通过，随后`… tests/e2e/notebook-paged.spec.ts --project=narrow --project=reduced-motion --workers=1`为2/2通过（31.1s）。覆盖长中文真实跨列rect、自动增页不增版、组合输入、模态／inert／上下页／无模型、机位查看与显式复用、原图失败同请求重试与逐字节读取、点线框／触摸拖线／键盘缩放、长反馈、合书重开。最后wide又加入组合尚未结束时工作草稿已跟踪输入、文字中间选区开pad输入后原target/offset/page恢复断言并通过。
- `… tests/e2e/planner-collaboration.spec.ts --project=wide --grep 'real services:' --workers=1`：完整1/1通过（33.7s，含启动48.3s）。真实服务桥接＋显式注入模型／天气，覆盖4轮长回答、授权直接修改及待采纳入草稿不增版、显式保存、历史撤销、后来人工输入、案尾调度／手动评估／通知已读、反馈照片提取／候选采纳／纠正撤回、私人地点合并、机位编辑／新计划复用v0／撤回删除、无Key历史和手动反馈。
- `… tests/e2e/planner-editor.spec.ts tests/e2e/notebook-embedded.spec.ts --project=wide --workers=1`初轮6例中4通过：独特账户串行／迟到会话、迟到配置、显式历史恢复、提交中后输入／真实草稿CAS通过。两处失败分别是测试仍期待返回按钮而实际正确恢复原标题输入焦点、weather fixture未固定日期；修正测试后只重跑受影响用例。
- 最终`… tests/e2e/notebook-paged.spec.ts tests/e2e/notebook-embedded.spec.ts tests/e2e/planner-editor.spec.ts --project=wide --grep 'global topbar|generated planning|measured book|explicit whole' --workers=1`：4/4通过（42.4s），包含IME最新断言、原选区／焦点、真实天气背包入口、显式版本与草稿恢复。未重跑全部旧UI矩阵／无关后端套件。

目视检查完成态：`/tmp/hikari-t08-loose-leaf/`内`home-weather-bag-wide.png`（既有背包中的真实封面）、`wide-satchel-entry-v2.png`（无地点）、`blank-book-wide.png`、`conflict-book-wide.png`、`paged-{wide,narrow,reduced-motion}.png`、`pad-{wide,narrow,reduced-motion}.png`及`pad-configured-reply-wide.png`。已纠正旧单长纸、封面未退场截图、参数区零高度、对话文字压装订／红边、巨大模态底板、file方框、低对比页码／关闭动作及已保存后仍声称等待保存。旧失败截图不充当新方案通过证据。最后已查看真实bag、空白案、冲突案、双页／单页及已配置长回答／参数页；产品新增文案无防御性免责尾句。

worker冻结时全部Playwright webServer已退出；临时数据库由主代理持有。worker未运行生产build或真实外部模型／目标宿主／部署／大陆验收；未增加迁移／公共API。

### 主代理最终验收

- 在不含.env的安全镜像独立执行`node /tmp/hikari-t08-run-check.mjs exec playwright test tests/e2e/notebook-paged.spec.ts --config playwright.planner.config.ts --project wide --workers=1`：1/1通过，25.4s，含最后IME及选区恢复断言；随后同镜像`vitest run tests/unit/planner-pagination-geometry.test.ts --fileParallelism=false`：4/4通过。
- 最终24个修改／新增TS文件执行定向ESLint，0警告；`node /tmp/hikari-t08-run-build.mjs`隔离生产Webpack构建通过：编译6.6s、TypeScript4.9s、18静态页及构建追踪成功。构建没有fixture preload、模型凭证或用户数据库环境，没有读取私有.env。`git diff --check`通过。
- 独立核对真实天气背包入口、空白案、图文案、冲突、宽／窄页、窄屏收回动作、上层已配置长回答与参数纸片；完成态物件、文字边界、页码／关闭动作和工具归属符合手绘及澄清。已纠正的失败截图不作为通过证据，不重复已充分核对的状态。T08接受；T07外部验收保持未完成。

## T09／T10 用户九项纠正（2026-10-29）

- T09已修空态假页、实体纸沓／滚轮浏览、Agent正面、唯一全局设置入口、索引抽出、真实叶片与纸页wheel、整案未读；T10已解除手册／纸单对整页滚动的依赖，并按最新箭头将物件收进内仓，直接发光点击，无取出纸签。两项均通过下述新证据接受，不以T08旧截图／检查代替。
- 两项只读审计已定位：空态挂载案尾造成多页；提醒错误使用账户通知页长度；手册／单据由runtime滚动进度和goGenre初始化隐式打开。后续保留真实节点／常驻控制器、草稿／原图／选区和刷新快照。

## T09 实施结果（2026-10-29，已接受）

配置 `spec-worker-sol-high / gpt-6.1-sol / high`；实际运行模型／推理元数据不可观察。仅T09，依赖已接受T08/T08a；没有委派、提交、修改业务Store／领域／服务端／迁移或T10物件运行时。

- 空态只投影一逻辑提示页，不显示分页导航；案尾和资料控制器仍挂载，目录portal及未提交表单／File不随投影销毁。两组纸档案有独立搜索、实体层边、顶部文件、滚轮／键盘／触摸范围浏览，点击／Enter明确打开；按ID去重保留全部批次，超过50自动续取、失败保留已载档案并可重试。索引抽出、Agent原比例完整正面及唯一全局账户入口已实现。
- 唯一live分栏流保持挂载。显式箭头／纸窗wheel创建临时inert、aria-hidden、去ID／name的真实前后面快照，复制原生value／checked／selected；桌面绕中缝rotateY、单页／拍纸本采用对应轴，实际backface与面内阴影。减少动效立即完成，锚点／排版不启动动画；关闭、改资源、尺寸／内容失效及卸载清理。纸沓监听用稳定回调保留burst惯性状态，横向主导／Ctrl／编辑／IME／拖拽／原生滚动受保护，window/document无翻页wheel监听。
- 提醒按当前owner+plan过滤并使用既有AssessmentList整案SQL计数；无案明确账户收件箱。NotificationPanel按owner+plan重建分页／错误状态，父级计数也带plan身份；计数失败显示具体不可读原因。同机位／同提醒每次明确打开均重新定位，单页转资料页的锚点监听持续存在。

实际验证（先 `python3 /tmp/hikari-t08-sync.py`；镜像无dotenv，仅独立test PostgreSQL、临时加密环及明确weather/model fixture）：

- `node /tmp/hikari-t08-run-check.mjs exec vitest run tests/unit/planner-paper-interactions.test.ts tests/unit/planner-pagination-geometry.test.ts`：2文件7/7通过（归一化与惯性、前后面映射、跨批去重）。
- `node /tmp/hikari-t08-run-check.mjs exec playwright test --config playwright.planner.config.ts tests/e2e/planner-paper.spec.ts tests/e2e/notebook-embedded.spec.ts --workers=1 --grep 'paper empty state|independent paper stacks|delayed global configuration'`：最终5通过／4跳过，43.5s；纸面wide/narrow/reduced全跑，重复数据分页／账户时序仅wide。覆盖立即编辑后真3D中途正反叶片、反向、PageDown／wheel／惯性／外部／横向／编辑／IME／Ctrl／拖拽、合书清理及live节点身份；55计划＋55机位跨批、失败重试、实际可视详情；55单案提醒＋别案3条、offset50跨案重置、迟到旧案返回、已读刷新及计数失败；同提醒→同机位→同提醒定位。
- `node /tmp/hikari-t08-run-check.mjs exec playwright test --config playwright.planner.config.ts tests/e2e/notebook-paged.spec.ts tests/e2e/notebook-embedded.spec.ts --workers=1 --project=wide --grep 'measured book|global topbar|delayed global configuration'`：原长文／IME Range／模态／原图同身份重试／图片手势和全局账户2项通过；延迟配置旧测试因已移除簿内入口、顶栏初始boot保护失败。已改为boot完成后从全局失效事件触发真实延迟配置请求，纳入上一条最终通过。旧多文件测试改为独立搜索后明确打开，旧案尾精确文案改为整案计数标签；未重跑完整协作矩阵。
- 修复过程中的失败未算通过：初轮新增纸面E2E为4失败／2跳过（测试误用旋转后包围盒核对原图比例、关闭details仍有DOM条目的旧断言）；加强实际client rect后还发现机位锚点监听重绑导致定位失败，修正后单独wide数据场景1/1通过。中途截图后overlay存在断言曾失败，定位caret-color／3D flatten并修正。首次定向lint曾报effect内同步setState、依赖及ref编译规则问题，全部已消除。
- 最终 `node /tmp/hikari-t08-run-check.mjs exec tsc --noEmit` 与受影响5个既有planner TS/TSX、3个新helper及相关测试的定向 `eslint … --max-warnings=0` 无错误／警告；`git diff --check`通过。没有运行生产build或无关后端全套。
- 目视查看 `/tmp/hikari-t09-review/archive-stacks-wide.png`、`empty-narrow.png`、`mid-turn-wide.png`／`mid-turn-narrow.png`；初次截图曾暴露caret-color误触发取消与leaf filter压平3D，两者已修正，最终截图后仍验证overlay存在及matrix3d／双面／inert／ID清理。未增加产品防御性免责文案，新增提示及展示出口已复核。

Playwright管理的webServer已退出；`lsof -nP -iTCP:3100 -sTCP:LISTEN`无监听（exit 1为无结果）。临时数据库由主代理持有，没有停止其他服务。没有公共契约／迁移／新依赖影响；仅本地显式fixture证据，未声明外部模型、用户环境或部署验收。worker冻结后移交主代理，独立接受结果如下。

### 主代理独立接受

- 安全镜像独立运行相同两个helper文件：7/7通过；`node /tmp/hikari-t08-run-check.mjs exec playwright test --config playwright.planner.config.ts tests/e2e/planner-paper.spec.ts --project=wide --workers=1`：2/2通过，31.8s。只在镜像移除重复截图调用，保留全部交互、实际几何与正反面断言；正式测试源码未改。服务随Playwright退出。
- 已核对`archive-stacks-wide`、`empty-narrow`、最终`mid-turn-wide/narrow`；纸堆与完整pad可辨、空态无假分页、真实叶片内容和翻向正确。静态复审及只读状态审查发现的惯性监听重绑、机位与重复提醒定位、旧计数展示均已修正并纳入定向回归。新增产品文案无防御性免责声明；`git diff --check`通过。接受T09，继续T10。

## T10 开始实施（2026-10-29）

- 已证依赖：T09本地提交`9d97034`，工作区干净。新专属上下文配置`spec-worker-sol-high / gpt-6.1-sol / high`；背包同级协调、原节点、刷新快照和模式切换为跨模块状态任务，按当前卡首次使用Sol/high。实现串行，T09 worker不复用于T10；主代理负责独立验收与提交。
- T10首个Sol/high上下文在实现与定向回归后遇服务用量限制，未冻结交付。当前代码及已取得证据保留；根代理发现窄屏倒翻的旧页下层需修正，历史无地点卸载回归及最终检查尚未确认。新专属Sol/high上下文只续完同一T10并验收；服务限制不作为Astra升级依据，不缩减交付。
- 用户随后否定包外悬挂与“取出”纸签，并用箭头明确包内空位；此前slots-final画面不再作为布局接受证据。已更新T10当前设计与验收：左内仓策划簿、右后手册、前沿订阅单、折报左移；物件本身发光／点击，无可见取出标签。保留已完成的窄屏倒翻与状态修正，在同一T10内落实新布局后再整体接受。

## T10 实施结果（2026-10-29，已接受）

接续同一T10，配置 `spec-worker-sol-high / gpt-6.1-sol / high`；实际运行模型／推理元数据不可观察。依赖已接受T09 `9d97034`；保留前worker实现与主代理文档修改，没有委派、提交或勾选任务。范围为正式物件runtime、同级协调、常驻策划簿host、收纳布局与相关测试；未修改T09分页／业务Store、领域／服务端／迁移、prototype或用户环境文件。

- 手册、策划簿、原订阅预览单按明确点击／键盘／触摸取用，同级协调只保留一个对象；继续滚动不打开手册或单据。完整执行docked→extracting→travelling→opening→reading及反向收回，取消／快速切换／Escape释放遮挡和滚动锁，恢复相应入口焦点。减少动效保留同一点击语义，无地点保留手动策划。
- 真实手册与原表单移动至阅读层，不另建内容／输入副本。ObjectSnapshot位于HTML重建边界外，保存题材、表单／预览、阅读与返回位置；协调器以handler身份区分运行时代次，旧await完成不能误认新节点已打开。刷新不重播抽取，身份／AI失效由新权威内容替换；独立策划簿不因天气子树销毁而丢失上下文，旧入口被替换后返回新同级入口。
- 最新箭头布局为左仓策划簿、右后夹层手册、前沿单据、折报左移。彻底删除notebook-pull-label及手册／纸单可见纸签；封面／纸面露出区直接命中，焦点／悬停映射原物件发光。策划簿标题完整露出，docked命中裁形排除折报遮住部分，抽取解除裁形恢复完整封面；真实mid/front层遮挡下部。允许收纳自然叠放，以露出区域及仪表读数实际命中验收，不再以完整包围盒互不相交将物件挤到包外。
- 窄屏倒翻期间底层保留旧页，目标叶以左侧书脊rotateY(-180→0)从旧页前方落下，结束才安装新live页；动画期间原生scroll不回写旧题材。加入2400px透视，保留原生横滑、局部paper wheel、610px完整印刷页与外层阅读滚动。真实正反面、宽屏翻叶及减少动效语义沿用；打印显式保留六页与原单据，无脚本仍有完整线性正文。策划簿host在非reading阶段停用目录抽出动画，reading才恢复T09原keyframes，避免动效在隐藏阶段消耗。

实际验证均先以 `python3 /tmp/hikari-t08-sync.py` 同步无dotenv镜像；以下子命令均通过 `node /tmp/hikari-t08-run-check.mjs exec …` 运行，使用独立test PostgreSQL、临时加密环、明确weather/model fixture，不连接真实模型：

- `vitest run tests/unit/peer-objects.test.ts`：4/4通过，覆盖旧open完成后的新mount、待关闭时改意图、快速切换合并、错误后的协调恢复。
- `playwright test --config playwright.planner.config.ts tests/e2e/peer-objects.spec.ts --project wide --project narrow --workers=1 --grep 'reverse handbook leaf|physical source'`：3通过／1重复物理场景跳过，22.4s；首帧实际可见旧页命中、结束新页命中与URL、正反叶面、清袋口及收回时导航隐藏。更早 `--grep 'reverse handbook leaf|refresh during motion'` 首轮3通过／1失败：宽屏静止半页inert使测试hit被跳过；测试同一任务临时解除hit排除再立即恢复后通过。窄屏首次修图仍发现正角度让纸叶落在旧页后，已改负角度并重新核对。
- `playwright test --config playwright.planner.config.ts tests/e2e/prototype-frontend.spec.ts --project wide --project narrow --project reduced-motion --workers=1 --grep 'runtime mode switches|manual stays anchored|genre buttons'`：8通过／1失败，57.0s。mode与局部wheel三端全部通过；narrow原生横滑测试在history倒翻尚未完成时触摸，改为等实际leaf隐藏再执行真实CDP触摸。随后 `playwright test --config playwright.planner.config.ts tests/e2e/prototype-frontend.spec.ts tests/e2e/home-advice.spec.ts --project narrow --workers=1 --grep 'genre buttons|printed advice stays|same real advice'`：原生横滑／历史与长手册全文两项通过；home保存检查失败，单独诊断见下。
- `playwright test --config playwright.planner.config.ts tests/e2e/peer-objects.spec.ts --workers=1 --grep 'peer objects use explicit'`：三端3/3通过，42.3s，覆盖真实节点身份、表单与预览刷新保留、策划簿刷新后原入口焦点、同级快速切换、子详情和减少动效。最终封面露出裁形后，用例点击点改到可见封面；窄屏最终三物件真实触摸及home最终取用另行通过，未重复整矩阵。
- `playwright test --config playwright.planner.config.ts tests/e2e/peer-objects.spec.ts --workers=1 --grep 'peer covers occupy'`：最终三端3/3通过，21.2s；露出封面／纸面实际elementFromPoint、全部仪表LCD中心命中、原mid/front图片对应下部像素alpha及前后层级、焦点发光，narrow另以真实touchscreen.tap逐一取用／收回／恢复焦点。新布局首轮3失败分别为focus-visible测试输入方式、窄屏手册底部越出夹层、reduce前缘使用pseudo而非隐藏DOM的rect；已调整真实位置／focus发光及测试对应前缘几何。上提策划簿后只替换失败布局代表图，其余成功状态不重拍。
- `playwright test --config playwright.planner.config.ts tests/e2e/peer-objects.spec.ts tests/e2e/prototype-frontend.spec.ts --project wide --workers=1 --grep 'physical source|refresh during motion|no-script reading'`：3/3通过，28.4s；包含动画中刷新／最新意图、返回位置、print全部原内容、无地点手动策划、历史卸载再重建不自动取用，以及无脚本六页／表单和三题材完整建议。
- `playwright test --config playwright.planner.config.ts tests/e2e/home-advice.spec.ts --project narrow --workers=1`：最终1/1通过，23.2s（测试体15.6s），同源AI建议／三题材完整详情／打印、保存v1、拍纸本、删除Key后的旧内容清理、原计划重开完整通过。初轮5s保存v1断言失败；诊断轮未放宽该断言且已通过，记录PUT draft 200／3431ms／draftVersion2、POST commit 200／771ms／saved v1／draftVersion3。诊断轮其后90s超时实际卡在封面被折报遮住的几何中心，trace明确bag-scene拦截；最终只把点击点改为真实露出封面，原保存断言及业务检查均保留，没有改Store。该次超时造成fixture清理未运行，经主代理授权精确清理username `home_narrow_mvsyhdfy`及既有账户级联、独占知识源 `planner-e2e-c01f0691-3e13-4739-b125-a651cd13fd7c`／version1；核对唯一账户、唯一原始知识文件版本后执行，accounts/sources/versions/chunks残留均0，未清其他测试记录。
- `playwright test --config playwright.planner.config.ts tests/e2e/peer-objects.spec.ts --project wide --workers=1 --grep 'planner directory extraction'`：最终1/1通过，13.3s；真实已登录目录在travelling/opening无动画，reading后原动画currentTime<200ms。初轮未登录而无目录节点失败，改用独立合成账户并在finally删除；没有伪造目录或修改T09内部。

最终 `node /tmp/hikari-t08-run-check.mjs exec tsc --noEmit` 返回0；`node /tmp/hikari-t08-run-check.mjs exec eslint src/components/prototype-frontend/runtime.ts src/components/prototype-frontend/peer-objects.ts src/components/prototype-frontend/index.tsx src/components/prototype-frontend/notebook.ts src/components/planner/notebook.tsx tests/e2e/peer-objects.spec.ts tests/e2e/prototype-frontend.spec.ts tests/e2e/home-advice.spec.ts tests/unit/peer-objects.test.ts --max-warnings=0` 返回0／无警告；`git diff --check`通过。Playwright管理的webServer已退出，`lsof -nP -iTCP:3100 -sTCP:LISTEN`无监听（exit1为无结果）；未停止其他服务，独立数据库仍由主代理持有。当前分支`codex/prototype-frontend`、HEAD `b483719`，源代码冻结。未运行全套后端／完整T09矩阵或生产build；主代理独立构建及接受仍待完成，不以本地fixture证据声明真实外部模型／部署／大陆验收。

目视核对并交主代理独立复核的最终图仅 `/tmp/hikari-t10-review/slots-in-bag-title-wide.png`、`slots-in-bag-title-narrow.png`、`mid-reverse-narrow-fixed.png`；此前包外纸签／标题受遮挡布局及错误倒翻图不作为接受证据。产品新增文案与展示出口已语义复核，无防御性免责声明。worker未自行勾选TASKS，最终由主代理在下方接受。

### T10 主代理复审后的阶段观察修复（已随T10接受）

- 主代理独立helper 4/4通过、wide peer spec 4通过／2失败，未接受T10。检查其两份trace确认：手册收回已从opening走到extracting／docked，轮询遗漏260ms travelling；目录测试观察到travelling后，下一次跨进程evaluate赶上opening并结束了它，之后只剩reading。证据支持测试短阶段观察竞态，未发现新的生产动作缺陷。
- 本轮仅修改 `tests/e2e/peer-objects.spec.ts` 与本节。局部 `stopAtPhase` 在动作前注册data-phase MutationObserver，在目标阶段的同步动画创建完成后、同一微任务内暂停真实动画，并保留其句柄；测试轮询的是已暂停的稳定记录，阶段与暂停不会跨两次浏览器调用。旅行→展开→阅读逐段注册后再释放前一动画；reading暂停真实目录CSS动画再核对起点。原返程导航隐藏、目录travelling/opening样式、reading动画名称／currentTime<200ms及最终焦点全部保留。物理正翻也在同次click回调暂停原叶片；未改生产时长、加入sleep或延长timeout。
- `python3 /tmp/hikari-t08-sync.py` 后执行 `node /tmp/hikari-t08-run-check.mjs exec playwright test --config playwright.planner.config.ts tests/e2e/peer-objects.spec.ts --project wide --workers=1 --grep 'physical source|planner directory extraction'`：2/2通过，20.4s；真实目录合成账户在finally删除。未重跑其余已过4例、三端矩阵、home或截图；没有重拍成功画面。
- `node /tmp/hikari-t08-run-check.mjs exec eslint tests/e2e/peer-objects.spec.ts --max-warnings=0` 返回0／无警告；`git diff --check`通过，`lsof -nP -iTCP:3100 -sTCP:LISTEN`无监听（exit1为无结果），自有服务已退出。仅测试观察代码变化，未重复生产typecheck／build。代码再次冻结，主代理独立构建及接受仍待完成。

### T10 主代理独立接受

- 安全镜像独立执行`node /tmp/hikari-t08-run-check.mjs exec vitest run tests/unit/peer-objects.test.ts --fileParallelism=false`：4/4通过。`… playwright test --config playwright.planner.config.ts tests/e2e/peer-objects.spec.ts --project=wide --workers=1`：4通过／2短阶段捕获失败；修正观察后，仅独立复跑`--grep 'physical source|planner directory extraction'`：2/2通过，18.0s。已通过场景不再扩测或重拍；源代码动作未因测试调整。
- `node /tmp/hikari-t08-run-build.mjs`：隔离生产Webpack构建通过，编译3.8s、TypeScript2.7s、18静态页及构建追踪成功。构建没有fixture preload、用户数据库、模型环境或私有.env。与浏览器服务串行执行，没有停止其他服务。
- 已独立目视最终包内宽／窄图和修后窄屏倒翻：三个槽位及原前缘遮挡正确，封面标题完整，无取出纸签，原读数与点击露出区可达；旧包外／标签及错误倒翻画面被明确排除。结合定向交互、代码与文案语义复审、最终diff和流程文档检查，接受T10。T07真实外部环境验收仍保持未完成，没有部署或推送。
