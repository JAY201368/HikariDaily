# AI 与策划簿实施架构

现有天气／物件架构见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；本文件定义新增实现的接口与交付边界。需求权威为 requirement.md R-10–R-16、E-06 与 spec.md 第13节。全部工作包均在本次实现范围，真实外部验收缺证不得标记完成。

## 技术与运行

- 沿用 Next Node runtime、React、Zod、LangGraph。新增 PostgreSQL（pg 精确锁版本）作唯一权威持久层，账户、模型配置、JSON业务记录、图片 bytea、会话、任务及提醒都在数据库；无需第三方身份、对象存储或向量平台。中国大陆可部署的 Node/Postgres 环境，无国外字体或身份服务依赖。真实大陆终端可达性仍需目标环境验收。
- 私有环境：HIKARI_DATABASE_URL、HIKARI_CREDENTIAL_KEYS（JSON key-id→base64 32字节，首项用于新加密，保留旧项供轮换）、HIKARI_APP_ORIGIN、HIKARI_JOB_SECRET。测试另用 HIKARI_TEST_DATABASE_URL，绝不对非测试库清空。
- 迁移显式执行且带版本与事务；应用缺少数据库配置时基础天气仍可读，私有功能返回明确503。数据库与加密密钥分开备份；应用删除立即清除活动数据，部署备份保留最长30天且不恢复已撤销资料到在线检索。发布／付费服务另需授权。
- 调度采用 PostgreSQL 持久任务队列，独立 Node worker 每30秒领取；同时提供鉴权 POST /api/internal/jobs 供任意大陆可达 Serverless Cron 调用。任务跨进程使用行锁、租约、幂等身份；部署 Cron 提供方未获授权前不代为开通。可接受延迟60秒，提前间隔用户选1–10080分钟，无自动启用默认值，最多3次重试、指数退避、出发后标记错过。

## 共用基础与安全

- src/server/workspace/ 下 db.ts 提供 Pool、query、transaction；同一事务始终同一客户端。accounts、sessions、model_configs、records(owner_id,kind,id,version,data)、assets、jobs、receipts、notifications 等以显式迁移建立；业务可增加专用表。每个私有查询先限定 owner_id。更新时锁账户行并检查基础版本，密钥撤销和结果提交使用相同锁顺序。
- 账户：用户名＋密码注册登录，scrypt 哈希，随机不透明 session token 仅存哈希，HttpOnly/SameSite cookie，生产 Secure；服务端限速、过期／撤销，密码更改／账户删除可用。普通天气不要求登录。写请求校验同源 Origin，严格体积限制，错误不含私人内容／上游响应／Key。所有响应 no-store。
- API envelope {data,error:{code,message,...}?}，未登录401、不可见404、版本冲突409（保留当前版本与待应用操作）、校验400/422、限流429、缺配置503；不返回凭证密文或原Key。账户配置 GET/PUT/DELETE /api/workspace/model；独立 POST probe 真实验证文本、图像与工具能力，分别记录状态。
- 模型客户端：OpenAI兼容 POST chat/completions；仅 HTTPS、443端口、无userinfo/query/hash，规范化路径。DNS全部地址必须公网，HTTPS lookup固定已验证IP且连接核对地址；拒绝私网／保留地址、映射IPv6和重定向，不转发Key。AES-256-GCM按账户及配置版本AAD加密；配置修改推进版本。调用前后及写入前复查版本，删除／修改中止本进程调用，其他进程通过版本拒绝迟到结果。凭证不进入消息／队列／日志。DNS与TLS准备完成后，发送HTTP头/正文之前必须通过异步dispatch授权回调：在所有者锁内重新检查配置版本并同步触发request.end，随后立即释放锁；不得持锁等待模型响应。跨进程撤销先提交后，旧请求不能发送。分能力probe必须保留鉴权/额度/限流等全局故障，不能把这些故障伪装成兼容性结果。
- 模型预算：简报每次最多1调用、60秒、24KB上下文；Agent每轮最多3调用、45秒、64KB文本、最多4张图且总8MB；评估每任务最多1调用、30秒、48KB。简报三题材合计输出最多8192 tokens，其余用途最多4096 tokens、响应256KB。记录非内容耗时／用量／状态，不声称可控制用户端点定价。

## 计划与资产契约

- 纯Zod结构放 src/domain/workspace/，客户端可导入，server-only放 src/server/workspace/。计划字段：id/title/genre/aesthetic/equipment/location(允许空坐标)/departureAt/shootStart/shootEnd/timezone=Asia/Shanghai/status/assessmentLeadMinutes/assessmentEnabled/blocks/version；草稿允许未知。固定sections：theme,time,equipment,styling,references,notes。
- block稳定id、section、type(text/image/checklist)、order、layout(x,y,width)、text/assetId、locked；annotation稳定id、assetId、type(note/line/rectangle)、normalized points、text。资产与注释独立，原图不变；支持JPG/PNG/WebP，解码验证、最多8MB、像素上限40MP，私有GET按所有者鉴权。历史引用保留资产；未引用上传24小时后回收。
- /api/workspace/plans GET/POST；/plans/[id] GET/PATCH/DELETE；/revisions GET/POST restore/undo；/assets POST，/assets/[id] GET/DELETE。所有写入带baseVersion、operationId，事务CAS＋receipt去重。用户和Agent共用applyPlanOperations，结构化set-field/upsert/remove/move block/annotation。restore生成新版本；undo仅逆转未被后来用户改动的字段，冲突保留双方。
- 计划删除级联版本、会话、图片引用、任务、提醒、候选和派生索引。账户删除清理所有私有资料。图片与版本存储事务协调，失败保留客户端编辑。

## 知识、建议与Agent

- 原创摄影知识条目带来源文件定位、CC BY 4.0授权、版本、更新时间、适用题材/光线/天气/器材、active状态。关键词排序前按适用条件过滤；支持导入/修订/撤回及独立样例，私人记忆与机位检索先按所有者。无适用知识说明覆盖，禁止伪造引用。
- 检索条件区分允许范围与必要特征：题材、季节、光线阶段及性质要求所有已采样值都在条目允许范围内，未知不满足具体条件；天气、器材与审美条件表示条目所需特征，须逐项在当前上下文中成立，其他独立特征不会排除该条目。例如雨量已知且能见度清晰仍可召回雨景知识，拥有50mm与其他器材仍满足50mm条目；缺少所需特征仍拒绝。
- /api/workspace/advice 接受地点ID，服务端取得确定性简报，返回事实快照hash＋三题材同源short/full及知识证据。模型仅写文本，不能写事实/分值/风险/时段；保留原有数值与规则对象。逐题材结构、引用、风险、缺失、数值／时间事实及禁止免责语义检查，失败返回该题材规则内容。无私有生成共享缓存。UI按地点/日期/快照/请求代次核对，报纸与手册均消费同一增强。
- 首页SSR将同一已加载事实交给enhanceBriefing一次，动态私有渲染；metadata.ownerId标识返回结果所属账户。GET /api/workspace/advice/context只读返回当前会话的ownerId/configVersion/enabled/reason，不包含凭证。客户端在加载及焦点/账户配置失效事件后重查上下文，生成后再次核对上下文、配对hash、日期及请求起始快照，原子替换API返回的base与增强；不能要求API新base的生成时间等于旧SSR快照。初始尝试及同快照已完成尝试只在当前页面内复用，刷新建议可明确重新生成，不持久缓存生成内容。
- /plans/[id]/agent GET恢复会话、POST单轮；selection含block/asset/annotation id及当前版本，mode=suggest/apply。只发送当前授权计划必要内容；图像以私有读取后data URL送模型，坐标批注和说明同时传入。使用实际Chat工具调用，允许知识/记忆/机位/天气检索、读取授权图片、提交结构化操作/候选；工具每次重新鉴权，不执行模型任意URL或SQL。主动扩展和locked内容仅建议，用户授权明确apply范围才写入。Agent scope同时支持字段、现有块/批注、允许新增的固定sections和图片ID；显式授权栏目可新增块，授权图片可新增批注，不能用“新ID不存在”把明确新增请求降成只能二次采纳。read_plan工具读取当前授权计划的完整目标内容，预览不冒充完整读取。运行中对话有到期/中断恢复边界；过期执行不得迟到提交。失败只持久化用户问题、净化错误和仍有权保存的合格提案，不保存被语义/文案拒绝的回复、撤销配置的迟到输出或已撤回来源的新副本。图片完成状态在成功执行模型调用后确认。对话、待采纳操作、差异、模型/证据/配置版本持久保存；错误与冲突保留建议。恢复模型上下文需提供有界的近期对话/提案以支持连续追问；每段先验证当前所有者及来源有效性，已撤回来源关联的整段历史不重新送入模型，历史天气不充当当前事实，不能通过清空所有历史把协作退化为无上下文单轮问答。

## 自动评估、反馈与机位

- 计划服务修改评估相关字段、正文或布局时维护generation；完成/取消/归档/删除/移除Key使旧代失效。自动评估启用意图与当前有效调度状态分开。无Key或条件缺失时仍允许编辑/恢复已有计划的全部手动内容，现有启用意图不会阻止时间/地点修改或历史恢复；新显式启用须校验先决条件，界面只依据真实任务状态显示已安排。due=departure-lead；已经有结果而仍在出发前的相关变化产生补充任务；若新的出发前预设触发点仍在未来，补充评估不得吞掉该自动任务，两种trigger分别幂等。重复检测而文本能力状态未变，不推进调度代次或额外调用评估。任务只持有owner/plan/generation/configVersion，不持有Key。领取/执行/提交三次复查，提交同时写assessment＋唯一notification，旧计划/配置/租约拒绝提交。
- 最终提交事务取得知识/私人证据锁之后，再检查取消信号、数据库墙钟租约及计划/配置代次，才写结果/提醒。等待任意异步证据锁期间发生的取消、超时或租约到期不得漏过最终边界；不能把事务刚开始时的检查视为提交时仍有效。
- 评估历史与任务列表按保存时间/ID倒序稳定分页，不把最近100条当作完整历史。GET /plans/[id]/assessments支持limit=1–100（默认100）、assessmentBeforeId和jobBeforeId（可选UUID），分别从同一所有者/计划中该记录之后继续读取；返回page={limit,nextAssessmentBeforeId,nextJobBeforeId}，没有后续时为null。游标指向不存在、其他所有者/计划或错误类型记录统一返回CURSOR_EXPIRED/409，客户端保留表单并提供刷新列表；不得用游标读取其他私人记录。已有返回字段保持兼容。
- 计划列表每条返回unreadAssessmentCount，按相同owner/plan统计未读提醒；列表直接显示未读评估数，详情和全局提醒共用已读状态。标记提醒或后台结果刷新后重新读取计数，不能只在已打开的计划内发现提醒。
- 评估列表返回当前configVersion（无配置为null），有效调度状态与该版本及计划代次绑定，独立于历史分页。模型配置/能力变化可只推进generation而不改变正文version；客户端只刷新同版本的代次元数据，保留草稿及冲突，不把同版本迟到内容覆盖到正文。
- target-facts服务使用SourceTarget显式日期；内部来源目标ID允许GeoNames或由精确坐标规范化摘要得到的`coords:<sha256>`，让私人机位坐标可直接取数；公共Location/地点搜索/今日Briefing入口继续仅接受GeoNames，禁止伪造GeoNames ID。SourceSnapshot内部目标契约相应扩展，不改变公开Briefing位置契约。天气缓存仅存来源事实，私有地点名称/机位描述不入共享缓存。事实服务逐北京时间日取数/normalize/solar/风险，跨日串接；固定provider请求真实目标日期及累计字段边界，超出覆盖保留null。事实服务区分可用/部分覆盖/明确超出覆盖/执行不可用；全部临时取数失败不得伪装成成功的“资料不足”，评估任务应记失败并按预算重试；已知关键风险优先于其他缺失。评估保存实际来源/获取时间/覆盖/规则/知识/配置版本、结论、理由、变化、调整建议，风险优先于未知；执行故障单独失败。手动复核走相同事实与提交边界。
- /plans/[id]/feedback 支持增改删，实际观察与模型推断分开；MemoryCandidate需用户采纳才进入私人记忆。纠正删除反馈同步撤回派生候选/记忆，后续检索不再命中；历史证据快照仅供历史。
- /api/workspace/library 支持memory/place/spot candidate、采纳、编辑、删除、检索、显式合并、复用到计划。place与spot分别记录，坐标/朝向未知为空，访问条件带核实时间。Agent从计划/反馈提候选，不自动采纳或猜坐标。系统知识/提示更新用独立质量集和版本对比，可切回旧版，不共享私有材料或在线改风险规则。

## 编辑体验与验收

主页面顶栏拥有全局账户入口，注册／登录、模型配置与三能力检测、改密／退出／删除均从此打开。共享WorkspaceAccountProvider提供唯一账户／配置状态源，账户切换使所有私人代次失效并清空旧图片／草稿，配置变化保留手动计划但停止旧AI。首页建议和内嵌策划簿立即接收同页的无敏感载荷失效通知，跨页签和重新聚焦仍以服务端会话／配置重新核对。初始SSR增强不能因共享账户初始化而再次收费；模型Key不进入浏览器存储或返回配置对象。

策划簿在首页内由深绿封面物件打开，书脊、封皮翻开和纸页形成真实编辑表面，不再导航到独立工作页、不使用iframe。旧/planner入口仅兼容重定向到首页打开策划簿。React工作区独立于会重建的PrototypeSheet，不把编辑器挂进imperative innerHTML树。书本合上、摄影简报刷新、辅助面板收放不卸载已打开的编辑上下文，不丢草稿、在途保存、待上传文件、选区、对话和滚动。

2026-10-28用户已同意设计：左侧选取活页、抽至中央编辑，一张活页代表一份完整拍摄计划；深绿皮面／黄铜环活页夹与参考图式棕色上装订拍纸本。拍纸本为独立Agent协作本，不连接策划簿；评估为计划审阅纸条、反馈在背面、私人资料在夹册资料袋、历史从版本印记打开。全部既有能力和上下文保留，身份表单仍在首页顶栏；原摄影手册继续固定纸面。控件、动效与宽窄状态见 [已确认设计](docs/DESIGN_REFERENCE.md#已确认的策划簿设计)。当前旧草稿尚须按此实现与验收。

### T08a 草稿与显式版本契约

- 用户连续编辑后主动保存整份计划为一个版本；编辑、排版、批注、Agent 采纳、资料复用及历史恢复不得隐式递增历史版本。可恢复草稿与已保存版本分开。上文 restore 立即生成新版本及 Agent 直接提交为当前旧实现，并非本次目标；目标为先进入草稿、明确保存时再建新版本，既有历史不抹除。
- 只移除客户端自动保存计时器不足以实现目标：Agent 当前从已保存版读取并提交、资料候选引用真实版本、图片只按已保存引用保活。后续实施必须同步修订草稿、Agent 输入／采纳、来源和资产生命周期契约，不能继续沿用 T08“不改服务端”的旧范围。
- 服务端持久工作草稿与历史版本分层。迁移新增`plan_drafts`（owner/plan唯一、base_version、独立draft_version、content、贡献来源、updated_at）、不可变`plan_draft_snapshots`（捕获内容／摘要／来源）、相应私有资产引用。`plans`保留计划身份与已保存头；允许version=0作为从未保存的身份，data为合法空白基线而非用户已保存内容。新建草稿不写revision、不调度评估；首次明确保存才建v1。既有版本迁移原样保留并回填工作草稿。
- 新增`POST /api/workspace/plans/drafts`创建稳定身份与工作草稿；`GET /plans/[id]/draft`返回已保存头、当前草稿、baseVersion、draftVersion及贡献来源；`PUT /plans/[id]/draft`用baseVersion/baseDraftVersion/operationId与完整content作CAS暂存，响应独立草稿代次，冲突返回当前工作副本。客户端只可声明人工修改，不能伪造Agent贡献。暂存／重新打开不增加历史版本或改变已保存调度。
- 新增`POST /plans/[id]/commit`用baseVersion/baseDraftVersion/operationId明确保存捕获的整份草稿；一个原子事务创建一个版本、建立图片引用并更新已保存评估代次。已保存内容完全相同则返回无新增revision的成功；v0即使内容空白也允许首次保存。失败／不确定结果沿用原请求身份重试，保存期间后来输入保留，冲突不可静默覆盖。既有create/PATCH可保留为明确提交的适配器，不供编辑、Agent、历史或复用隐式调用。
- Agent请求捕获服务端当前draftVersion及不可变快照，选择／scope依据该快照校验；工具读取真实草稿与图片。授权内修改及显式采纳都写工作草稿，不写历史版本；基于快照与当前草稿合并不重叠字段，冲突保留双方供明确选择。配置撤销、来源有效性、锁定内容采纳、所有者及操作幂等边界不弱化。保存版本记录人工／Agent混合贡献及真实来源，客户端不得伪造。
- 同属性并发时Agent保留conflicted turn、原提案及当前草稿，返回`DRAFT_CONFLICT`而不覆盖人工输入。采纳支持`resolutions:[{target,path,choice:"current"|"proposal"}]`逐项选择，以`baseDraftVersion`锁定用户审阅的当前内容；所有实际冲突明确选择后才应用，拒绝未知／重复路径，非重叠改动正常合并。选择后又有新输入则重新报冲突；配置、证据、锁定和幂等检查仍在最终事务执行。
- 历史restore/undo新增明确的工作草稿目标，基于当前草稿恢复／选择性撤销，再由用户保存；旧历史永不抹除。私人地点复用同样更新草稿。草稿快照是独立证据类型，候选／采纳／引用可追溯实际快照，不伪称来自plan revision；来源纠正／删除撤回派生资料。草稿、请求快照引用中的原图不得被无主图片回收，删除／跨所有者读取遵循同一权限与级联规则。
- 已保存版是自动及手动评估的明确依据，未保存草稿不能显示为已评估或被隐式保存。从未保存时评估入口说明“保存一个版本后可评估”，手动编辑与Agent继续可用；已有计划显示正在评估的已保存版本及未保存差异。
- 客户端EditorStore区分saved、serverDraft、localDraft及冻结的在途暂存／提交，暂存只推进draftVersion，显式save才推进version。恢复、重开、跨页签冲突、草稿与提交的未知结果均保留真实身份；刷新草稿列表不触发报刊付费生成。计划列表使用工作标题与未保存状态，不把v0标成已保存版本。
- 兼容明确提交API推进保存头而工作草稿仍基于旧版时，GET draft同时提供真实旧baseContent及保存头差异；新设备也必须三方合并，不能因没有本地恢复记录而默默覆盖。stash／commit拒绝未经处理的保存头漂移，PUT draft的resolutions逐项选择由服务端按真实旧版本重新核对，不相信客户端自报“已解决”。贡献来源按最终净差异的稳定叶目标压缩为最新可信写者，被撤销或后来人工覆盖的Agent改动不计入保存版贡献。

具体物件、纸页、控件层次与状态的视觉基线见 [docs/DESIGN_REFERENCE.md](docs/DESIGN_REFERENCE.md)。界面任务在功能验收之外需核对实际渲染；不能仅凭编辑流程和构建通过接受通用表单页面。
- 编辑器区分已保存快照、当前草稿与在途操作；保存串行且绑定owner/plan/baseVersion/operationId，保存期间的新输入不被回包覆盖。冲突保留草稿及服务器当前版本，显示差异供明确解决；不得整份静默覆盖。历史恢复和Agent采纳与同一草稿协调，保存失败不得推进“已保存”。
- 策划客户端提供同一共享上下文给编辑和协作侧：当前已保存计划/草稿、未保存状态、稳定选区ID、保存与外部结果整合、配置状态及刷新入口。外部修改基于旧版本时保留双方；主动切换窄屏面板不卸载任一侧。布局x/width为栏目宽度比例，y为栏目顶部的CSS像素偏移；宽屏保留自由摆放，窄屏按保存的阅读顺序重排并保留布局数据。
- 所有私有异步结果绑定账户代次和资源代次，退出/切换账户清空旧状态、图片与草稿；本地恢复草稿按账户与计划隔离，绝不存API Key。跨标签页通过无敏感载荷的状态变更通知及重新聚焦时会话/配置复核，使旧账户和旧配置结果失效。设置说明本次任务涉及的计划/选图/反馈会发送至所配置外部模型。

按L3验证账户/密钥/图片/删除/SSRF，L2验证计划/Agent/任务；使用独立真实Postgres临时库测持久/并发/隔离，模型/天气注入用于回归。用户实际配置后补真实文本/图片/工具质量复核，独立worker页面关闭触发验证和大陆实际终端验收分别记证，不把mock或本机成功写成部署完成。
