# T09 评价协议 v4（校准期修订）

初始v1于2026-11-17、任何模型调参及独立逐例标签读取前写入；v2–v4在校准期按下文理由修订，独立标签始终封存。主代理拥有公共合同及最终接受。本协议的执行状态和文件摘要由新增运行产物记录，不改 T03 冻结文件。

## 样本、隔离与时间

全部64站点日、84冻结合格区间进入清单；校准为OLUOL/OLDLR，独立为ESENS/LEEER。评价以区间为单位、站点日等权，bootstrap以站点日重采样（2000次、seed=20261117）。报告未加权计数和站点日聚类95%区间。语义未知、模型未知、共同支持不足各自计数，不用删除困难样本改变总分母。原始来源、许可、影像筛选、GFS/CAMS可得性及标注方法复用T03 [RESULTS](RESULTS.md)、[RUBRIC](RUBRIC.md)、[SOURCES](SOURCES.md)。

模型先采用SunCalc海平面日落前65分钟至后50分钟，确认包含全部原Astral相机高度[-60,+45]窗；5分钟几何积分、全部12压力层和全部实际209点不缩减。共同评价只取双方实际输出与冻结可判区间的交集，列出秒数/帧/段/站点日。几何积分细度不称为气象预报细度。新物理模型使用正常assessPhysicalSunset入口，输出全序列和完整输入身份；缓存只节约重复几何计算。

预报仅使用T03冻结真实提前起报输入，不使用观测校正天气。标签只参与统计与校准选参；AI分析输入不包含标签、影像、观测误差或独立结果。独立标签读取器须先验证参数冻结文件及其协议/代码/参数摘要。独立评价后不改参数；若发现方法或算法缺陷，先报主代理，另存无效结果及修复身份，不复用该独立集作为新训练资料。

## 观测量与模型投影

模型等级1–5对应观测强度0–4。区间发生为最高完整支持frame等级>=2，强弱为最高frame等级减1；它是区间内模型峰值对已观测强弱的对照，不将整窗均值/局部层最高值混为一谈。仅共同支持覆盖整个冻结区间且完整支持frame存在时给确定等级；其余为模型未知，并提供已知下界。完整生产overall与window结果另存，不以评价投影冒称生产整体聚合。

发生报告TP/FP/FN/TN、误报率FP/(FP+TN)、漏报率FN/(TP+FN)、precision、recall、balanced accuracy、模型覆盖率和含未知的保守正确率。强弱报告MAE、signed error、逐级混淆矩阵；标签覆盖仅0/1/2，3/4未覆盖，不给高强度已验证结论。存在下界/删失时保存原标记。

方向用确认云体方位角集合与预测着色cell方位角并集的1°离散IoU；同时报告有非空预测时圆周中心角偏差。空预测对正例IoU=0，不能从角度误差分母中静默隐藏漏报。范围将预测azimuth/elevation sectors经同一真实OCam标定、方向修正及有效mask投影到264×256像素，在观测同一image-area分母计算预测比例、绝对面积比例误差及与观测region mask的像素IoU。不把全天空立体角比例与相机像素比例直接相减。

方向/范围的主比较在observedPeakUtc所在完整支持frame；另报区间峰值的预测方向范围（预先指定的次要结果）。时间报告预测着色支持对代表性正证据帧的召回/对负区间的着色分钟比例、预测最高frame中心到observedPeakUtc的分钟偏差。后者为审阅代表证据时刻偏差，不能称完整事件峰值误差。完整onset/peak/end删失，不计算无标签真值的起止误差。

## 基线适配

生产sunset.ts、sunset-input.ts保持冻结。研究副本逐字提取现有assessFrame核心数学并保存原文件SHA；原16点/三代表云高/最大值聚合/固定分级不改。研究扩展只暴露单帧及候选方向/高度，用完整115分钟5分钟序列替代生产五帧以比较全部84区间；另保留原五时刻输出。GFS真实低中高云/能见度用原nativeCell空间插值及原3h输出支持保持；不伪装ECMWF、不伪造fetchedAt。

缺小时降水时雨衰减系数是[0.15,1]的区间未知，分别计算上下界和等级区间；只有上下界同级/同发生时给确定预测。报告乐观/悲观端点敏感性，而不写入虚构雨量。真实多小时累计为0时，非负降水的任意子小时也为0，可在其完整统计支持内证明rain factor=1；非零累计不能均摊。生产源新鲜度/ECMWF固定边界不适用于2026下载的2022 GFS，研究副本明确绕开来源接入门槛，保留真实时间来源，不改生产基线。

原核心重叠数学用合成完整ECMWF合法输入与生产正常入口进行等值回归。研究方向/范围属于新增可解释投影，非生产原来已有的输出，单列版本与差异。

## 选参、冻结、AI

先运行全部校准输入的原始物理模型。几何、Rayleigh、云光学和气溶胶剖面常数没有直接光度/光学厚度真值，保持工程值并记录不可辨识性。仅预登记搜索brightnessReference={0.04,0.08,0.16}、opportunityCellScore={0.05,0.10,0.15}、首等级阈值={0.001,0.003,0.01,0.03,0.06,0.10}、第二阈值/首阈值比例={2,4}。第三/四阈值不低于原0.16/0.28，且保持递增；未覆盖等级不声称校准。缓存每层三波段radiance，brightness变化严格调用同一radianceScore/同一cell聚合公式，所选配置用正常入口复算核对。

主损失=站点日等权balanced error+0.1×站点日等权序数MAE；模型未知不能作为负例。若候选覆盖率不同，先选覆盖最多的候选，再最小主损失。并列先取接近原参数的对数距离，再按预登记网格顺序。保存全候选结果、选择依据、参数完整对象、代码/输入/协议摘要及时间。

融合只校准可由天空标签支持的物理权重/上限。预登记physicalDeterministicWeight={0.6,0.8,1.0}、physicalMaximumDelta={0.2,0.4,0.8}；始终物理权重>0.5。用正常analyzeJournalEvidence对[evaluation/ai-cohort.json](evaluation/ai-cohort.json)预登记16站点日子样本（calibration/independent各8，每站每月最早cohort日期，保留原顺序）调用；不把该子样本结果外推为全量融合验证。对校准组按清单顺序调用，缓存实际AI分析后重跑纯fuseJournalAnalysis，不逐候选调用编辑。每例最多两次正常分析尝试、无编辑，遵循正常服务单任务最多3calls/1800000ms及当前站点超时，实际成功/失败/提示/用量未知均记录；不因标签挑例。物理等级融合按正常服务整窗overall，评价同一观测支持的整窗已目击强弱下界，误差改善只能在对应可计算分母报告。若该目标无支持或AI失败，保持原融合参数并明确无实证更优项。

题材摄影目标阈值及imageDeterministicWeight/imageMaximumDelta没有对应偏好/构图质量标签，保持原值与未校准身份，不能把霞色发生标签挪作人像/街拍偏好真值。物理融合选参后连同物理参数冻结；随后独立输入按同一AI调用协议执行，不选择或修改模型。记录实际请求/观测模型、effort、运行器、提示、配置版本、代码/参数与各调用审计。独立结果只用于报告。

## 验证与交付

运行新增清单/冻结/泄漏检查；完整实际评估；用独立统计实现重算摘要；人工核对校准和独立的典型正/负/误例原图与输出。复用T03已接受22项数据检查、全量哈希及导出验证，不重下数据。选中参数调用链、模型/融合定向回归及typecheck，git diff --check。不开浏览器、不跑无关全套/build。缺陷先报主代理再改任务边界。

摄影目标及image参数对校准AI子样本8例逐项审查目标、风险、缺失与时段；没有题材真值时保留未校准状态，记录支持/拒绝调整依据。逐参数区分样本选取、物理固定和工程初值。强弱是已目击代表值/下界，生产overall的全时空加权结果另列；不以最高cell替代整体。

2026-11-17主代理确认必要补取原GFS逐小时累计差；相同run原产品含0..lead累积。新增hourly-precipitation产物独立保存，不改T03导出。优先使用真实同run同nativeCell相邻累积差，只有补取失败才保留区间未知。首次调参前补充：主损失并列时先以相机投影面积MAE比较opportunityCellScore（仅可观测正例），再用原参数距离与网格顺序；完整空间/时间支持仍为前置。

## 校准集内修订 v2（独立标签仍封存）

v1的cell={.05,.10,.15}在cal代表正帧均给出空范围，暴露阈值网格与当前radiance尺度不匹配。保留v1协议、108候选和实际结果。固定v1已选brightness=.16和等级阈值，不再重选；cell扩展为{.0005,.001,.003,.01,.03,.05,.10,.15}，只用cal标签。

cell专属目标为0.5×站点日等权正例(1-代表证据帧pixelIoU)+0.5×站点日等权负例时间加权预测可见面积比例。正例用observedPeakUtc所在frame、冻结region mask和相同camera有效mask；负例没有代表峰值，用整个冻结区间全部重叠frame、同camera有效mask的预测面积按秒加权。语义未知、无region或未知frame各自报告，未知不补零。并列取接近原.15的对数距离，再按固定网格顺序。空范围若仍最优，照实保留，不以非空为目标。该修订由v1校准诊断触发，不使用独立结果，主代理2026-11-17同意。

## 协议v3：参数语义硬约束

校准正常入口复现OLUOL-2022-05-02阴性和06-02阳性：整体3级标题“有可拍云层”，但extent空且activeMinutes=0。主代理2026-11-17确认这是内部语义矛盾，采用参数合法域约束opportunityCellScore<=levelThresholds[0]；优先于v2面积损失。保留v1 brightness/levels，在原8候选中仅比较满足约束者（.0005/.001），使用v2同一正负面积目标与平手规则。v1/v2完整保存；仅使用校准标签，独立标签仍封存。全部校准正常入口复算frame/overall等级、范围、activeMinutes、窗口及读者标题；部分支持若产生等级但无完整着色cell，报告缺失而不将空范围当确定零面积。最终保留面积和误报代价。

## 融合可辨识性补充（首次实际成功AI调用前）

正常AI只给整窗overall等级，整窗无负例且已目击强度为下界。预登记网格输出单边缺口mean(max(0, observedStrength+1-fusedPhysicalScore))、改变量、触顶、unknown及风险约束，并列出全候选。该单边指标可被统一提高等级降低，权重最优尚不可识别。主代理2026-11-17决定默认physical weight=.8/delta=.4保留工程值及未校准身份；image权重与上限同样按8个校准摄影案例审查保留。独立子样本报告同一指标。AI总16任务及cal8/ind8样本清单保持。T06B将正常生成及站点模型输入预算统一为256KiB，输出256KiB/3calls/30min与站点600s超时保持；原138057-byte零调用失败单独留存。

## 基线投影与共同支持修订 v4（独立标签仍封存）

原基线没有方向/面积输出。新增研究投影固定为baseline-angular-interpolation-v1：逐原16个采样点×3个代表云高暴露原quality贡献，原openness、cloudSuitability、localAir、colorWindow和整帧最强三聚合均保持；每个与新模型相同30°×4高度cell用立体角中点视线与各固定云高球面交点定位receiver，再在原16点扇形凸包内对该层离散quality作有界空间插值。凸包外、任一必要层无支持、未知小时雨量或云场时cell保持unknown。cell分数使用三层原贡献的最强三聚合，着色阈值固定原.15，不读取标签选阈值。cell中心代表bin是研究积分近似，原生产frame等级另存不变。

全视野保留已知着色面积下界及未知面积上界。基线/新模型方向和面积对照仅使用双方已知cell与同OCam有效mask的交集，同时保留新模型完整视野结果；记录共同像素、未知面积、完整truth在共同mask内的比例。正例共同mask中没有任何真实着色像素时，方向/IoU记为共同视野无正证据支持，不能记为1。未知几何frame/cell不作确定零面积。时间共同支持使用双方已知时间段的实际交集，等长但错开的支持不会计为共同秒数。

v1 tie-break实际在默认参数对数距离前比较正例面积MAE；该补充已写在首次cal运行前的协议附段，原grid记录的protocol SHA与保存v1快照相同（9e4395fc…）。主规则文字的先后顺序曾保留原表述，现明确以实际grid选择规则为准。去掉面积tie后同一grid仍选index97，相同brightness/cell/levels；[tie-break-audit.json](evaluation/tie-break-audit.json)保存完整核对。

## AI执行版本恢复

T08A（8f68f4b）经主代理接受后，使用独立ai-v3系列执行同一16日清单，prompts-v3/validator-v3/summary-v2，保留原ai的2日4calls/331139tokens及首次128KiB零调用失败。先单独执行OLUOL-2022-04-02；成功才继续校准队列，连续两次invalid-analysis先暂停并检查具体issues。输入摘要保留12540条真实series，不裁点/层/时段。参数及cal/ind划分不变。

## 正常参数验证与历史研究重建

正常physical-sunset-parameter-validation-v2对所有参数调用者拒绝cell>firstThreshold。历史v1/v2的旧组合仅作研究scoring投影，不再送入新的正常验证器。原几何缓存及原实际入口身份保留；fresh重建用geometry-domain-parameters.json（cell=.03<=first=.03）计算同一完整光路和逐层radiance，再由projectPhysical以明确历史scoring参数复算。光路函数不读取cell/等级阈值，cal首例与旧缓存逐层radiance/支持等值验证另存；新旧源文件、验证版本和实际参数分别进入产物身份，不能把旧执行写成新入口执行。

## AI执行版本恢复 ai-v4

T08A-E2代码1f03ab7及记录22d4aa5经主代理接受；prompt/validator-v4修正数量类型化、中文数词、总时长/剩余时长及纠错短别名，原审计仍保留完整定位。独立ai-v4保存当前源码/提示摘要，原固定16例清单、参数、luna/max及600秒/次预算保持。仅启动OLUOL-2022-04-02首例，最多两次正常分析，完成后由主代理核对再决定后续七例。原ai/ai-v3的六次真实调用530414tokens及全部失败原件保留。

ai-v4首例启动时的清单原件保存为[evaluation/ai-v4/series-pre-invocation.json](evaluation/ai-v4/series-pre-invocation.json)，SHA256为ae1ff15c0fdce0a97fb6867d740876fe19db5cee384f280f0814912e65514a4c。启动后核对正常evidence.ts，发现清单summaryVersion漏写evidence，现将活动清单字段改为实际journal-evidence-summary-v2，并保存原件路径/摘要及改正原因；不改原源码、请求、响应或旧清单身份。

最终冻结时将活动AI系列记录的全部sourceSha256键及本地TypeScript import/re-export依赖闭包纳入sourceFiles；同时封存研究脚本、完整物理模块及package/lock文件。系列已记录源码须与实际当前源码相同，活动指针与系列清单须相同；未来独立入口逐项验证这些文件。该闭包包含事实构造、确定性摄影模型、数量校验和提示依赖，按最终冻结时的实际文件状态封存；不能把首例启动后补充的冻结覆盖追认成首例启动前已记录的126文件摘要。当前只做源码覆盖预检和定向回归，不执行冻结、不读取独立标签。

ai-v4首例OLUOL-2022-04-02实际两次调用后invalid-analysis，总821432ms、196220tokens（input152958/output43262），累计历史8calls/726634tokens。原实际失败、全响应及用量保留；[正常校验离线复验](evaluation/OLUOL-2022-04-02-ai-v4-analysis-validation-issues.json)和[数量诊断](evaluation/OLUOL-2022-04-02-ai-v4-analysis-diagnostics.json)均零提供方调用。response0的后置字段“约24.1公里能见度”被解析为unknown，但同窗原值24134.87522m支持该近似值；response1“不足两分钟”被前分句“物理等级”污染为level/min，实际同窗1.86675min支持小于2。两条唯一校验问题均归类实现误报，不能把原失败状态改为成功。analysisChecks.passed=false与基础回退正文checks.passed=true分别记录。主代理已接受诊断并重开T08A；此处暂停后续调用和独立读取，待统一解析与具体重验合同交接。

## ai-v5零调用重验与剩余校准

T08A-E3代码98de52e、记录89f921a已接受，提示保持journal-prompts-v4，校验改为journal-validator-v5。对原ai-v4首例两条响应按原先后顺序完整离线校验，均无问题，固定选择最早的response0；原raw alias响应digest为ed0670d486a772d4d8bc18a13c8480963e082a2c4f714313f31a61c97eaf8356，decoded分析digest为c4c68fbd604d8a24224a10328865fed6c18ee6ee0883cc08d878d855d036f312。两者本来不同：生产审计的digest绑定原raw响应，output保存别名展开后的分析，重验分别核验两条关系。

[ai-v5首例引用清单](evaluation/ai-v5/OLUOL-2022-04-02.json)显式kind=revalidated-reference、newProviderCalls=0，另存原件SHA、原run identity、response index/raw/decoded摘要、原supportIndex/knowledge/配置/提示/输入及新源码摘要。原ai-v4清单、gzip、失败和2calls/196220tokens保持。fusion_sensitivity通过校验新资产、原清单、原资产、原响应及context后消费该实际分析，并按原run identity去重用量；单例审查单列1/8 partial报告，不冒充完整校准网格。

T10纯时间投影b9fc770接受后，主代理放行原顺序剩余七校准日。调用启动清单SHA为662b758866d1749d4f7996b73f3535ce592bafb6957c48741bf9261090ed166f，68源码原件逐SHA核对后保存于研究缓存T09/calibration-source-snapshots/该摘要。run_ai改为generation/service直接import，保留正常分析逻辑，避开barrel中未调用的store实现；原运行身份不改。正常模型违反合同的失败计入分母并继续清单，不重试至成功；可证实实现误报则保留响应并停受影响调用交主代理修正。所有新增调用仍保持每例最多两次正常分析、原参数与16日清单。

## 独立执行快照

主代理批准最终参数冻结后在研究缓存建立内容寻址执行root。快照保存实际源码闭包、显式动态加载的model/supervisor.py、全部研究脚本、tsconfig/package/lock、参数/协议/研究清单、依赖副本及天气/图像缓存。标签只按原字节复制，不在构建器中解释；独立读取器随后只从完成的快照执行。依赖链接须留在快照内部，复制结果与复制前依赖摘要一致。启动器校验源码、输入及外部解释器/CLI摘要，拒绝新增未冻结源码；固定cwd、tsx加载器、Python依赖路径与supervisor，保留必要代理/认证环境。dotenv和认证不复制，记录获准路径/摘要与脱敏配置，公共配置版本和知识摘要在每次模型调用前后核验，变化即停止。

构建器及启动器为execution_snapshot.py，外部公共状态为snapshot_external.ts。当前只完成基础设施与定向回归，最终快照及参数冻结尚未执行；独立逐例标签仍封存。校准启动源码与最终独立执行源码分开保存，不能将后续研究适配改动追认成旧运行代码。

## ai-v5第二校准日的混合失败

OLDLR-2022-04-02在原两次分析上限内失败，799252ms、195272tokens；当前历史合计10calls/921906tokens，重验引用不另计。原件SHA为f90ddd253ed1c4e508b859b9d2b8948dbffa2773b62d57f6e52514068385f0ec。逐响应正常校验、原句解析、同窗类型化数量和引用范围分别见[复验](evaluation/OLDLR-2022-04-02-ai-v5-analysis-validation-issues.json)、[原始诊断](evaluation/OLDLR-2022-04-02-ai-v5-analysis-diagnostics.json)和[13项语义分类](evaluation/OLDLR-2022-04-02-ai-v5-classification.json)，均无新提供方调用。

原两响应都含真实模型违规：response0将69.88326076821345天空比例×分钟误写成约70分钟满足着色条件，实际activeMinutes为80；response1引用错误时段light:2及其他窗口ID，必须继续拒绝。同时发现有依据的14分钟近似被标unknown、同分句多字段绑定、共享3档及短波字段表达的实现缺口；显式sunset引用的全局数量支持另交主代理落实。原失败保持，未确立可用的通过响应，不重新取样。主代理要求停止后六例，待T08A统一修正；独立标签与最终冻结继续封存。

## validator-v6与一次网络技术恢复（调用前登记）

T08A-E4代码e335d1d/记录96c7264已接受，提示仍v4，校验为v6。原OLUOL两响应都通过，仍选response0；OLDLR原两响应分别只剩70分钟量纲错误，以及两处light:2/一处跨窗口引用，保持failed-reference、checked两份、selected与analysis为null。compact重验层引用原gzip中的确切prompt/input/supportIndex/knowledge/config，绑定既有normal模型缓存SHA与重建photography摘要，均无新增调用。旧series、失败、计量保持原样。

ai-v6随后六个校准日各一次正常调用均返回SITE_MODEL_UNAVAILABLE，未返回execution/用量；原件与六次未知用量保留，不能作为模型质量评价完成证据。用户明确确认“之前网络有波动，现在修复了”。当前登录状态、代理/TLS及catalog已检查；主代理获准的一次独立低量probe经同一luna/max、固定工具禁用supervisor成功，11.771s、887input/15output=902tokens，单列技术诊断，不属于16日cohort。原六次精确CLI退出码和远端接受/用量未保留，不补造。

主代理据用户网络恢复确认，明确批准一次统一技术恢复series ai-v6-recovery：前两校准日只引用原OLUOL有效响应与原OLDLR真实失败；后六日严格按原顺序各一个新恢复run。每run仍最多两次正常analysis/一次correction/现有600秒单次及1800000ms总时限；真实模型违规计失败且不重试至成功，再次环境失败立即保存原件和安全诊断并暂停后续受影响调用。此授权针对网络技术失败，不扩大模型质量失败的取样机会。

恢复run通过正常生成入口，prompt/schema/完整输入/参数/luna/max保持同协议；研究透明wrapper调用原supervisor，保留原工具禁用、OS锁、独立auth及派发授权边界，只增加逐次phase/exit/HTTP错误类别/可得usage记录。raw stdout/stderr仅0700私有缓存目录下0600文件，工具和研究摘要不输出原文。恢复启动前封存源码及执行摘要。原技术失败、独立probe、统一恢复、真实语义失败与离线重验分别报告，按原runIdentity去重；未知用量使总量保持null，另报已知小计。独立标签仍未打开，最终冻结与执行快照尚未创建。

## 恢复首例的实际结果与停止点

ai-v6-recovery启动清单SHA893aba5eff603434e8bfbcd1015d55ba74a6b75cc02a10f51e515ce27b15efd8。OLUOL-2022-05-02两次正常analysis均完成、CLI退出0、派发/工具禁用预检通过，累计199012tokens、774970ms，原件SHAbeb1e082728f81467003f28318ef1ed2ce7cbf184e8a14bdb86b381b37ee4c50保持invalid-analysis。完整输入推理通路恢复已有直接证据。

第二响应唯一残余为“整体与局部峰值分开看：模型均为3级…”被解析成unknown/3/level，实际overall和peak都为3。第一响应的低层最大云量、80%水平直射、7°太阳高度及整体模型等级也有对应程序支持；显式面积时间61分钟的单位绑定另交主代理决策，实际积分为61.19886258天空比例×分钟、activeMinutes为75，二者不替换。[正常复验](evaluation/OLUOL-2022-05-02-ai-v6-recovery-analysis-validation-issues.json)、[原句与支持诊断](evaluation/OLUOL-2022-05-02-ai-v6-recovery-analysis-diagnostics.json)和[7项分类](evaluation/OLUOL-2022-05-02-ai-v6-recovery-classification.json)均零新增调用。

主代理要求暂停后五例，重新评估数量表达协议；本例仅对原两响应离线重验，不再取样。当前已知用量小计1121820tokens（含单列技术probe902），另六次原网络失败用量未知，总tokens为null。参数未冻结，独立标签未读取。

## 独立研究基础设施完成点

Node的assertFrozenParameters已接入独立执行root门禁，与Python读取器共同核对内容寻址manifest/参数freeze、cwd及实际模块root。公共配置与知识的before/after guard已接入模型回调，合同由新系列的externalRuntimeContract路径/摘要声明；后置拒绝先保存spent result/error和可得执行元数据，原始程序失败另存，不把公共输入变化当模型质量结果。最终freeze还要求公共合同摘要和全部案例有效validator版本一致，并封存failed-reference的原manifest。

本轮仅通过约45KB的临时合成数据，运行真实freeze构建、snapshot构建、Node/Python执行和重复/漂移拒绝；实际数据、原始模型/标签/参数均未改动，没有模型/天气调用，也没有最终freeze或完整大snapshot。结构化数量协议的正式legacy重验、剩余五个恢复案例和实际独立评价由主代理后续放行。

## ai-v7结构化数量协议与最终执行（调用前登记）

T08A-E5的prompt-v5/validator-v7与严格v2 wire已接受；T09-R2基础设施亦已接受。主代理授权继续完整T09：原OLUOL April ai-v4、OLDLR April ai-v5、OLUOL May ai-v6-recovery分别通过可信legacy-v4离线入口完整重验，两份OLUOL固定取最早通过index0，OLDLR真实量纲/错窗错误保持failed-reference。May原件对应已批准的8条span解释（response0七条、response1一条）；全部绑定原artifact/输入/理由/位置、完整数量覆盖及真实模型事实，其他原件不用这些修正规则。原失败和提示/用量不改，离线重验不记新调用。

新ai-v7系列封存当前完整执行源码闭包、正式v5/v7、协议、参数和externalRuntimeContract路径/摘要；T11仅film.type/sensitivity的nullable变更以schema SHA93d2389613deb68e1d73c60acc3a8f99a52a0dda6e1489ea69ede4f782dd6ff1纳入。剩余五个校准技术恢复run按原顺序，各最多两次分析/一次纠错/600秒单次时限。真实语义失败保留并继续其他案例，不重抽；环境、配置或知识变化立即保存诊断并暂停队列。校准8例完成后保留不可辨识融合工程值，统一冻结协议/全部参数/源码；构建APFS clone独立执行根，之后仅在该根读取独立标签和运行固定8例AI及全量物理/基线对照。独立结果只作报告，不反向调参。算术重算入口同样在标签读取前验证完整freeze及快照根。

## ai-v8明确单位元数据后的剩余执行（调用前登记）

ai-v7a实际启动清单和原协议快照保持。OLDLR May与OLUOL June各在正常两次分析内失败：solarAltitude引用的display.unit均为“°”，validator-v7要求canonical deg；原quantityProtocol只提供native unit泛指，quantity-unit纠错也未给expectedUnit。四次真实调用415422tokens、全部原件/失败/实际指导保留，不重抽。主代理要求完成在途June后暂停，后三例未启动。

T08A-E6补齐全部selector的canonical单位映射和quantity-unit纠错的准确位置、expectedUnit与allowedUnits，经主代理接受prompt-v6/validator-v7。新ai-v8封存当前70接受依赖及研究完整闭包，公共状态和外部资源重新核对。前五个已完成案例逐字引用ai-v7a有效清单（2个legacy有效、3个失败），保存源清单摘要，保持原prompt/失败/用量；只有OLDLR June、OLUOL July、OLDLR July按原顺序新增一次有界run。独立8例统一使用v6/v7。已运行与未运行的分母、实际提示版本、单位字符串与实质数值/作用域错误分开报告。累计已知小计1537242tokens含技术probe902，另六次未知用量令整体total=null。参数、样本和搜索网格不因单位指导改版调整；完成校准后冻结并在APFS clone执行根开启独立标签。

## 最终执行系列ai-v9-frozen

ai-v8剩余三例均已按原序完成：OLDLR June保留精度/数组未选端点失败，OLUOL July保留首轮精度失败与第二轮600秒超时及未知用量，OLDLR July在两次正常分析内成功。该超时可证实为本地调用计时器到期，未取得区分远端长尾和网络中断的证据；不重抽本例。主代理放行零推理崩溃回收和同独立auth目录刷新后继续下一未运行案例，同类本地超时今后沿相同流程记录并继续，新故障类别/认证或配置变化仍暂停。

快照前检查发现Python -I诊断wrapper动态导入supervisor时可能写入未封存__pycache__。主代理批准仅显式关闭wrapper与catalog helper的字节码写入，并用真实wrapper加载真实supervisor的零推理合成回归核对；严格快照清单守卫不放宽。ai-v8原series、协议和八例结果保持原字节。ai-v9-frozen逐份携带八例manifest路径/SHA、原series、真实prompt/validator与原始run身份；两份有效legacy和所有原失败不冒称为v6新调用。最终统一源码闭包包括此执行修正及报告/输出核对/零推理恢复入口，物理/摄影/融合数值、prompt-v6及validator-v7不变。完成校准汇总后封存全部参数/协议/源码并构建APFS clone；独立标签仅在该完成根开启，结果只报告、不调参。
