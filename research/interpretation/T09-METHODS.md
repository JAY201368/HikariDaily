# T09 方法与实际执行说明

本文记录实际执行和结果解释。冻结前协议、参数和执行源码原件以[T09-PROTOCOL.md](T09-PROTOCOL.md)、[parameter-freeze.json](evaluation/parameter-freeze.json)及内容寻址执行根中的snapshot-manifest.json为准。本文的事后说明不改写这些原件。

## 数据、观察支持与统计分母

模型输入为德国西北部OLUOL、OLDLR、ESENS、LEEER四站2022年4至7月的64站点日，校准与独立各32日。全部84个T03冻结合格观察区间进入区间评价，两个划分各42区间。校准区间覆盖32个站点日，独立区间覆盖30个站点日；LEEER-2022-06-05、ESENS-2022-06-26没有合格区间，仍在32日整窗报告中保留语义未知，未作模型阴性。详见[分母核对](evaluation/coverage-reconciliation.json)。校准区间40个标签已知、2个未知；独立区间33个已知、9个未知。输入清单、标签、图像和几何的T03冻结文件保持原字节。

等级1–5对应观察强度0–4。强度标签只有0/1/2，3/4没有覆盖。区间指标比较完整支持frame中的预测峰值与已观察代表强度；生产overall按完整时空聚合，二者分别保存。整窗两个划分均为18个已目击正例、14个未知、0个完整阴性，已目击强弱保留下界性质。完整事件onset/peak/end删失，时间指标只比较已审阅代表证据时刻，未计算无真值的事件起止误差。

站点日宏平均先在同一站点日分别平均阴性误报和阳性漏报，再在对应类别的站点日间等权，最后计算1−(macroFPR+macroFNR)/2。pooled interval BA另列。独立物理两者恰好同为0.82142857，基线分别为0.55158730和0.55451128；[统计层级核对](evaluation/statistic-level-audit.json)保存逐项重算。bootstrap按站点日重采样2000次，seed=20261117。

方向/范围的主比较在双方已知cell与同一OCam有效mask的交集，保留共同像素、相机像素、truth覆盖率、未知面积上下界及新模型完整视野结果。独立平均共同相机视野约12.84%，正例truth被共同域覆盖约33.08%。独立共同域面积MAE物理0.5709、基线0.3762，范围误差变差照实报告；发生或方向改善不抵消该结果。中心角未定义的案例和分母独立计数。原始相机图像复核及典型误例见[独立图像审查](evaluation/independent-manual-review-selection.json)；agent复核不称为独立人工标注，不改冻结标签。

## 真实GFS基线适配与物理参数

研究副本逐字保留生产sunset.ts数值核、原16点、三代表云高、消光开度、最强三聚合和固定等级，正常重叠输入有等值回归。原五帧输出保留；研究扩展仅暴露完整115分钟的5分钟序列和新增角域投影。来源实际为冻结GFS，原起报、下载时间分别保留，不加ECMWF身份。原生云量/能见度的空间插值与3小时气象支持不称为5分钟预报。

186个同run原始APCP产品给出0..lead累计，相同原生格点相邻累计相减产生305个真实小时量；保留两端Range/idx/GRIB统计区间/SHA/Last-Modified。kg/m²按液态水转mm，量化误差内负差才允许置零；当前样本没有该修正。补充量单独用于基线，原WeatherEvidence的小时降水和天气码缺项不补造。原T03导出和长累计保持原样。

baseline-angular-interpolation-v1仅在原16点扇形凸包内插值原候选quality，按同一视线中点与相机mask投影，凸包外或必要层/降水未知保留unknown。它是研究新增方向/范围输出，原生产数值frame和等级未改。

全部209点、12压力层、完整时间窗参加新物理模型。SunCalc日落前65至后50分钟覆盖原Astral相机高度[-60,+45]观察窗。仅使用42校准区间选择brightnessReference、前两档levelThresholds和opportunityCellScore；范围阈值还执行cellThreshold<=firstLevelThreshold的语义约束。几何、Rayleigh、光学、气溶胶剖面及上两档阈值保持工程值，逐项身份见[参数分类](evaluation/parameter-classification.json)。所选配置已在32校准日正常assessPhysicalSunset入口复算，全序列分数/范围/活动分钟/窗口/标题无已记录矛盾。独立评价不调参，复用已适用的几何/全量物理证据。

## 摄影与融合的可辨识性

8个固定校准摄影日每例保留13组敏感性设置。随后对17项配置逐项审查：16个数值参数及1个版本标识；不是17个参数均完成了网格搜索。每项保留理由及每例画面、风险、缺项和窗口取舍见[摄影案例审查](evaluation/photography-case-review.json)，原始版本另存photography-case-review-v1-raw.json。现有真值为天空着色，题材成功/构图偏好标签为零，因此摄影数值参数继续保留工程值及未校准身份。8例窗口风险资格均为unknown，等级不能覆盖缺失的天气风险事实。

融合网格用已保存真实分析重放纯fuseJournalAnalysis，不为每组权重重调模型。校准8例有3份有效分析（2份legacy、1份真实v6）和5份失败；下界可比6例含foundation回退，实际有效AI且下界可比只有2例。独立8例有1份有效分析、7份失败；下界可比4例中实际有效AI有1例。两个划分全部9组物理权重/上限组合的物理delta均为0。此处有效分析采用冻结v7接收口径，后续人工文案审查另列。单边下界缺口没有双向最优辨识力，物理weight=.8/delta=.4、画面weight=.35/delta=1.25保留工程值。

## AI原件、版本与调用计量

正常可信入口为analyzeJournalEvidence，请求gpt-6-luna/max、站点配置v3；provider回报的observed model/effort保持null，运行器为codex-cli0.165.0。固定清单calibration/independent各8日，每站每月最早cohort日期，原顺序不变；每例最多两次正常analysis/一次纠错，单次600秒、任务1800000ms，无编辑调用。

ai、ai-v3、ai-v4、ai-v5、ai-v6、ai-v6-recovery、ai-v7a、ai-v8原件、实际失败与提示/校验版本均保持。T08A可信legacy入口逐份绑定原artifact/输入/理由/span/数量覆盖：OLUOL April ai-v4与May recovery均选原序index0，OLDLR April真实70分钟量纲及错窗引用继续失败。May八条批准span解释仅用于对应原件。原失败状态不因有效重验被改写；重验引用不记新调用。

v7a两例“°”与canonical deg不匹配，实际提示/纠错缺乏完整单位指导，单列协议指引问题；v6后的精度、数组未选端点错误另列。OLUOL July保留首轮精度问题与第二轮600秒超时；独立ESENS June首轮漫射解释矛盾后纠错超时，LEEER July首轮超时且无返回正文。三次均记录本地600秒时限、可得执行信息及私有诊断，远端长尾或网络原因未判定。原六次网络期未知用量与三次超时共9次未知，整体totalTokens=null。42次原始cohort调用去重已知3173802tokens，技术probe902tokens单列，合计已知3174704tokens。

实际wire、别名解码output及完整rendered分析分别绑定digest/decodedDigest/renderedDigest。verify_ai_outputs.ts核对三层原件并重验被接受的分析，trusted legacy按专用绑定验证。失败分析不借foundation正文checks通过升级为AI成功。公共配置/全部公共知识与合同文件在每次模型调用前后核验，后置拒绝先保存已耗调用及可得用量。

程序接收与产品文案人工审查分别记录。全部3份校准有效分析和1份独立成功分析的86个理由字段已全文审查；两份legacy通过，OLDLR July与ESENS May各有一处防御性免责。封存v8守卫识别前者、漏检后者；v9对这两份已见原件均拒绝，两份legacy保持通过。原v7成功状态和原文保持原件，人工失败与补充守卫结论见[成功分析文案审查](evaluation/successful-analysis-public-copy-qa.json)。局部峰值与整体评价的必要范围区别保留。补充v9首轮的已读数量元数据纠正见[回放工具说明](evaluation/guard-v9-supplement-harness-errata.json)。

随后预先固定最后两例七月的全部实际响应，覆盖自动失败输出。ESENS July两响应共60个解释字段中有1处泛化降低预期免责，v9漏检；原数量范围/精度错误保持。最初人工误判通过的v1保存，主审更正见[v3完整覆盖记录](evaluation/unseen-july-prose-qa-v3.json)。其余5处局部/整体、量纲、光质区别保留。LEEER July没有返回正文，在v10封存后核对为0响应/0字段，文案验证为未评价；E7最终v12已由主代理接受：新预固定人工构造未见12/12通过、0新增调用；先前v10的31/36与v11的31/32失败保留为开发证据。实际v12新模型正文覆盖0，真实原件与构造语料范围分开。版本与证据见[最终守卫清单](evaluation/guard-supplements/final-v12/verification-manifest.json)和[人工构造结果](evaluation/guard-supplements/final-v12/main-heldout-prose-v12-result.json)。

## 最终冻结、快照与重跑

ai-v9-frozen逐字携带8个已完成校准清单，记录各自原series、实际prompt/validator、原run与SHA；并非8例均由v6新调用。最终157个源文件包括计算/事实/提示闭包、动态supervisor.py、研究程序、tsconfig/package/lock及报告/恢复入口；107个研究文件被参数freeze显式封存。诊断wrapper和catalog helper在Python-I导入supervisor前显式关闭字节码写入，真实wrapper零推理回归证明0CLI/0pycache，快照清单守卫保持严格。

[执行根回执](evaluation/execution-snapshot-receipt.json)记录APFS clone的精确root/manifest/freeze身份：逻辑3796498814bytes、74800文件、1482内部链接。认证内容留在外部，auth文件内容不作哈希锁；dotenv/解释器/CLI按已登记资源核验。Node固定快照内tsx和cwd，Python固定快照依赖路径；独立标签入口先核对freeze/源码/内容寻址root。独立统计、算术重算、固定8例AI、16例输出原件核验、9组独立融合重放和报告生成均从该根完成。独立原运行1成功、5分析失败、2超时。最终数值、QA口径和分母见[T09-RESULTS.md](T09-RESULTS.md)，[原生成报告](T09-RESULTS.generated.md)保持原字节。[导出回执](evaluation/final-snapshot-export.json)记录8份独立manifest、8份原gzip资产及25个结果/执行文件逐份SHA核对。

以下为本次固定根的离线重算/核对入口，不新增AI调用：

```sh
TASK_PYTHON=/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python
TASK_SNAPSHOT_ROOT=/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/T09/execution-snapshots/ed26ba863173d05f56144c3bc992ef0c45457cb2a4c66a716f32c9841e7bce94
"$TASK_PYTHON" "$TASK_SNAPSHOT_ROOT/scripts/interpretation-evaluation/execution_snapshot.py" run "$TASK_SNAPSHOT_ROOT" python scripts/interpretation-evaluation/evaluate_models.py independent
"$TASK_PYTHON" "$TASK_SNAPSHOT_ROOT/scripts/interpretation-evaluation/execution_snapshot.py" run "$TASK_SNAPSHOT_ROOT" python scripts/interpretation-evaluation/recheck_metrics.py independent
"$TASK_PYTHON" "$TASK_SNAPSHOT_ROOT/scripts/interpretation-evaluation/execution_snapshot.py" run "$TASK_SNAPSHOT_ROOT" node scripts/interpretation-evaluation/verify_ai_outputs.ts all
"$TASK_PYTHON" "$TASK_SNAPSHOT_ROOT/scripts/interpretation-evaluation/execution_snapshot.py" run "$TASK_SNAPSHOT_ROOT" node scripts/interpretation-evaluation/fusion_sensitivity.ts independent
"$TASK_PYTHON" "$TASK_SNAPSHOT_ROOT/scripts/interpretation-evaluation/execution_snapshot.py" run "$TASK_SNAPSHOT_ROOT" python scripts/interpretation-evaluation/report_evaluation.py
```

最后两例七月原响应的独立文案补验使用预先固定的[完整响应清单](evaluation/unseen-july-response-selection.json)及另行封存的[v9源码副本](evaluation/guard-v9-source-overlay.json)。全部wire解释字段逐份审查，原自动失败响应也在清单中；数量或结构无法重建的响应保留对应错误，文案检查照常进行。该入口只读原始数据，不调用provider：

```sh
TSX_DISABLE_CACHE=1 node --conditions=react-server --import tsx scripts/interpretation-evaluation/replay_unseen_prose.ts research/interpretation/evaluation/unseen-july-response-selection.json
```

ESENS-July两份响应共60字段已完成首轮补验。主审更正其中1处泛化降低预期的尾句为免责，封存v9漏检；原人工QA v1和更正v2分别保留于[七月文案审查](evaluation/unseen-july-prose-qa.json)。其余5处局部/整体、量纲与光质区别保留。LEEER-July正文在新守卫封存前保持未读，原v7生成照常完成。

同类本地600秒超时保留原案例失败/未知用量后，使用冻结的recover_runtime.ts作零推理崩溃回收与authenticated catalog核验，再继续下一个原序案例。新故障类别、认证/配置漂移或恢复失败暂停；不重抽已失败案例。

冻结批量运行器遇到非invalid-analysis失败会保存原件并自动暂停。ESENS-June第二轮发生同类600秒超时，先按该分支暂停，再执行获准的零推理恢复。此前补充发出的stopAfterCurrent信号只设置自然结束标志，没有中断调用。后续通过已有only参数逐例按原序继续，每例检查所需恢复后再启动下一例；冻结源码、案例顺序、调用上限与已完成结果保持。具体调度、一次运行器尾部分支误读的纠正和恢复记录见[独立队列控制](evaluation/independent-queue-control.json)。

历史数据准备/校准入口为hourly_precipitation.py、run_models.ts、project_models.ts、calibrate_models.py、calibrate_extent.py和verify_consistency.ts；已有缓存、全量物理/影像/来源证据复用，未重下T03数据。方法与许可来源继续保留于[SOURCES.md](SOURCES.md)、[RESULTS.md](RESULTS.md)和T03回执。验证采用直接相关研究/物理回归、隔离类型检查、真实wrapper回归和快照执行，不跑全套/build/浏览器；精确命令、结果与文件身份在执行证据中记录。
