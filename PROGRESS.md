# 正式应用进度

## Completed

- T01：正式Next应用骨架与可复现工具链已验收；无地点首页不显示假天气。主agent独立安装/typecheck/lint/test(2)/E2E(3)/build全过，详见 [T01证据](docs/verification/T01.md)。

- T02：公开Zod/TS契约、北京时间24格与SunCalc1.9.0适配已验收；双时区各40/40，详见 [T02证据](docs/verification/T02.md)。

- T03：大陆城市/区县搜索、ID解析、固定上游边界和24h缓存已验收；101/101测试，真实查询记录见 [T03证据](docs/verification/T03.md)。
- T04：三源Zod适配、小时归一化/回退/分歧、逐源风险输入与97强雷暴码验收；174/174测试，见 [T04证据](docs/verification/T04.md)。
- T05：共享读写缓存适配、时效/条件请求/冷却、受控加载及显式非生产fixture验收；209/209测试，见 [T05证据](docs/verification/T05.md)。
- T06：纯规则光照/逐源风险/三题材窗口/五级晚霞及中文文案验收；331/331测试，见 [T06证据](docs/verification/T06.md)。
- T07：同一简报服务、动态SSR/API、完整可读文档及未来摘要复用验收；369/369测试、显式fixture浏览器9/9，见 [T07证据](docs/verification/T07.md)。
- T08：地点/小时/题材/URL/刷新/竞态验收；382/382测试、显式fixture浏览器21/21，见 [T08证据](docs/verification/T08.md)。
- T09：报刊、写实皮包/仪表/表盘、黄手册静态完整阅读验收；382/382测试、fixture浏览器30/30，见 [T09证据](docs/verification/T09.md)。
- T10：完整可逆物件时间轴及运行中简化/减少动效焦点修复验收；385/385测试、fixture浏览器42/42，见 [T10证据](docs/verification/T10.md)。

- T11：全链路回归、风险503修复、浏览器输出隔离与六地真实来源证据已验收；主agent独立389/389、fixture浏览器45/45、typecheck/lint/build通过，见 [T11证据](docs/verification/T11.md)。

- V01：按用户要求在主会话直接修复原型视觉漂移及动作/交互边界，之后回填文档；最终389/389、fixture浏览器48/48、typecheck/lint/build及本地start通过，见 [纠偏证据](docs/verification/V01-visual-drift.md)。

- V02：原型界面直接接入与旧前端归档已验收；独立390项单元/契约、39项浏览器、typecheck/lint/build、本地start及上海live smoke通过，见 [V02证据](docs/verification/V02-prototype-frontend.md)。

## Current State

- T17（V10第4步，待主agent验收 / unaccepted）：完成B12/C1/C2及C3未排名最高级清理；晚霞五级/unknown共用纯词表，风险文字共表，日落时段已有正式户外风险优先于到位提示；小时提醒按结构化code去重并保留其他风险，空气释义仅weather.reference。评分/阈值/筛选/schema/RULES_VERSION未改，原532一致性文件未改。精修前全套1284项1278过/6个后续A2/A3红（冻雨I01@05/@09、冻雨tone@5/@9、硬光人像推荐、日落后人像L），build通过，文案快照逐行审读后定向更新。主审纠正将晨昏跨界句收短，最终wording38+temporal31=69/69、810/810印刷预算、typecheck/lint/diff-check通过；对照T16有99字段变短（62处light49→34字、37处opportunity37→22字），原62个超预算全部消除，非文案规则输出全部相同。精修后仅clear@05宽/窄/减少动效DOM3/3（实际印出完整光线句、六纸面无溢出/页脚交叠），未重复full/build或135矩阵，其余T16证据复用；未测实源。精确命令、初次失败、边界与逐项证据见`/tmp/hikari-v10-step4-handoff.md`、红项`/tmp/hikari-v10-step4-failure-ids-final.log`、最终对照`/tmp/hikari-v10-step4-output-comparison-final.json`。配置spec-worker-sol-high/gpt-6.1-sol/high，独立runtime元数据未提供；Node24.3.0/pnpm11.26.0，无环境/依赖/迁移变更，未commit/push/deploy；他人既有改动保留。

- T16（V10第3步，待主agent验收 / unaccepted）：完成B9/B10时态与夜间建议；日落>=now回看模型条件，三题材夜间机会/光线/调整/较高感负片及未来危险、6级阵风优先，历史白天窗口保留。纯文案上下文按[max(start,now),end)消费已有solar位置，分清晨/余晖/跨地平线与晨间蓝调；已知蓝调结束点不被小时中点提前覆盖。评分/切片/筛选/阈值/schema/RULES_VERSION未改，原532只为B10调用补显式上下文、断言未改。新增temporal31/31；最终全套1246项1197过/49后续失败（I09/B12=42、I01/A2=2、B12=1、A2=2、A3=2），typecheck/lint/build/diff-check exit0。显式fixture全套206过/4既有desktop-only跳过，其中135新DOM矩阵全过；末次收束前后45完整Briefing比较仅missing-code@21三题材when变短，补该项三视口3/3，其余成功检查复用，无新增截图。精确命令/初次失败/逐项证据见`/tmp/hikari-v10-step3-handoff.md`，完整红项`/tmp/hikari-v10-step3-failure-ids-final.log`。配置spec-worker-sol-high/gpt-6.1-sol/high，独立runtime元数据未提供；Node24.3.0/pnpm11.26.0，无环境/依赖/迁移变更，未commit/push/deploy；他人既有改动保留。


- T15（V10第2步，待主agent验收 / unaccepted）：完成B1/B2/B4/B5/B7/B8/B11/B13/B15的解释修正；实际雨证据备伞、雪/冻雨/雷雨及备用源风险保留、强雨去重、独立阵风最大值、各题材精确端点及最佳连续小时、AQI实际时段提示。补单小时雪、雪↔雨、降水缺口与备用源柔光冲突回归。评分/风险数值阈值/RULES_VERSION/schema不变；保留532项原不变量正文和15场景输入。最终相关4套284/284通过（含本步新增44项），最终全套1215项1149过/66个后续失败：I09=42、I06=15、I01/A2=2、B9/B10/B12各1、A2两项、A3两项；完整ID见`/tmp/hikari-v10-step2-failure-ids-final.log`。B5题材行按真实必需字段点名缺项，when改“暂时排不出”；最终typecheck/lint/build/diff-check exit0，精确命令/失败修复见`/tmp/hikari-v10-step2-handoff.md`。
- T15浏览器证据（待验收）：显式fixture全套首轮120项94过/22失败/4个既有桌面专属跳过；15新wide因测试误将610纸壳当598纸面失败，另1旧地点503、6旧来源入口/SSR夹具准备失败。保留原断言，仅修新高度假设、设备关闭后走现有paper来源入口、缺气温fixture信封及refresh应用；定向54/54通过（新15场景@09×三项目45项，旧地点3项，旧来源6项），无新增跳过。正文/页脚不交叠、六页面内无滚动、完整建议均实测；后续补查只改变非矩阵混合雪/缺口或非09逐小时句，已测矩阵纸面与完整建议内容不变，按主agent要求复用54项证据；最后B5改动missing-code短行另以三项目DOM复核3/3通过，最后源码另经284相关项/typecheck/lint/build复验。配置spec-worker-sol-high/gpt-6.1-sol/high，独立runtime元数据未提供；Node24.3.0/pnpm11.26.0，未改环境/依赖/迁移，未commit/push/deploy，既有无关改动保留。

- T14（V10第1步，待主agent验收）：完成B3/B6/B14/B16/B17及B5 dataNote；仅levels/verdict/advice、index时态传参与相关测试/快照，评分/版本/schema不变。最终typecheck/lint/diff-check exit0；5套定向901项777过/124个既有后续失败（exit1），T14新增69全过、旧三套300全过；一致性较T13修复50、无新增失败。剩余完整ID、逐项证据和精确命令见`/tmp/hikari-v10-step1-handoff.md`及`/tmp/hikari-v10-step1-consistency-final-failure-ids.log`。
- T14验证边界：阵风最后纯文字精修前全套1168项1042过/126失败（124一致性+2项HEAD409fc27独立副本复现的SSR陈旧断言），build exit0；精修后按主agent指令仅复跑类型/lint和上述定向，未重复全套/build。快照先逐行审读再定向-u，无一致性断言修改/skip/todo；未跑浏览器/真实来源。日志`/tmp/hikari-v10-step1-*.log`；Node24.3.0/pnpm11.26.0，配置spec-worker-sol-high/gpt-6.1-sol/high，独立runtime元数据未提供。未改环境/依赖/迁移，未commit/push/deploy，既有无关改动保留。

- T13（V10第0步，待主agent验收）：仅提取共用解释测试助手并新增15场景×05/09/21时矩阵（450项）、2项文本范围检查及80项B1–B17/A2/A3定向回归；新套件532项中174项预期失败、358项通过，exit 1。矩阵失败I01=4/I02=3/I03=6/I04=3/I05=3/I06=15/I07=3/I08=26/I09=45（I10标题长度45/45通过），具体场景失败66项；未skip/todo或加入阵风≥6推荐断言。全部失败ID见`/tmp/hikari-v10-step0-failure-ids.log`，完整断言/代表句见`/tmp/hikari-v10-step0-consistency.log`。`pnpm exec vitest run tests/unit/interpret.test.ts tests/unit/photography.test.ts tests/unit/prototype-adapter.test.ts` 298/298通过（exit 0）；`pnpm typecheck`、`pnpm lint`、`pnpm build`、`git diff --check`最终均exit 0，对应`/tmp/hikari-v10-step0-{legacy,typecheck,lint,build,diff-check}.log`。初次typecheck因测试marker不属于film枚举exit 2，已改为合法值的字段路径检查；初版A3测试错误假设有日落边界切片，已改成显式日落后10分钟太阳位置评分；B11显式重叠advice隔离后续A3筛选变化，保持端点和非原地修改断言。全量test/浏览器未跑（新红基线为刻意失败，生产代码未改）；仅人工fixture，不验证真实天气。配置spec-worker-sol-high / gpt-6.1-sol / high，独立runtime元数据未提供；Node v24.3.0 / pnpm 11.26.0，未改产品源码、快照、规则版本/接口/环境/依赖，未commit/push/deploy，用户及主agent既有改动保留。
- V08E已由主agent验收：手册六字段保持完整短原文，126/126段通过，状态/空时段/概览/页脚统一；未结束风险优先，完整事实保留详情。worker定向294/294、typecheck、8文件lint、手册E2E9/9（0跳过）通过，主agent复验5项关键回归并查看7张实际代表帧；失败和纠正见[V08证据](docs/verification/V08-devices-plain-language.md)。
- V08F已验收：新的spec-worker-sol-medium / gpt-6.1-sol / medium专用worker补齐既有扫描，最终169/169（0跳过）、3测试文件lint与diff检查通过；只读核对实况证据与快照，复用A–E检查，未重开浏览器。主agent完成文档、最终验收与本地提交。
- V07 第二阶段第二处复核点：V08A–V08D 已由主 agent 验收。四件器材、每小时2–3句、四种详情和八列24小时表共用解释层；原始逐字段数据与太阳备注进入出处。主 agent 最终 typecheck/lint/build、553/553、fixture浏览器60/60（0跳过）与UTC定向166/166通过；首次浏览器地点搜索503的失败记录保留。两地×三视口的24种详情和6张表实时检查通过，3200已以Ctrl-C关闭；见 [V08证据](docs/verification/V08-devices-plain-language.md)。
- 两轮截图均已由用户确认继续；V08A–V08F全部验收，T12保持原状态。已重新读取`~/.codex/AGENTS.md`，E采用L2定向验证，F采用L1审查；A–D已成功检查与截图复用，不重复全量套件/build。V08A、V08B、V08A纠正、V08C、V08D均使用全新干净上下文专用worker并串行，配置spec-worker-sol-high / gpt-6.1-sol / high；工具未提供独立运行model/effort元数据。D最终交接遇额度中断，主agent独立完成全部验收。Astra medium已有用户授权，本检查点未派发。

- V02已验收：在 `codex/prototype-frontend` 直接移植原型DOM/CSS/native动作并接正式Briefing，旧34文件归档与 `d461c6a` 完全匹配；主agent独立390/390、fixture E2E39/39、typecheck/lint/build和生产start宽窄smoke通过。上海live SSR200/partial、浏览器上游请求0；详见 [V02](docs/verification/V02-prototype-frontend.md)。
- 阶段A `74fb806`、B `66563a2`、C `b160457`及T11 `34be525`为既有检查点；V01旧前端基线为 `d461c6a`，现已归档。阶段D尚缺T12，不能称发布准备或上线完成。
- V02首worker额度中断后，以新干净上下文同ID/Sol-high接续，并增加只读生命周期审查；无Astra派发/递归委派，运行model/thinking metadata不可观察。失败与纠正保存在V02证据。
- T11六地live记录属于历史验证；本次仅额外核对上海生产模式页面，GFS/CAMS可用、MET缺身份禁用，缓存降级，状态partial。没有将该点扩展为全国覆盖或气象准确率证据。
- 原型仍独立未改；正式界面直接移植后接入自己的Briefing与请求控制器，旧T09/T10/V01验收不替代本次新套件和原型实图对照。
- 用户3项无关修改保留：.gitignore首行和两处原型.DS_Store；无push/deploy。

## Known Issues

- ESLint9受Next插件peer范围约束，registry已提示停止支持；待兼容升级。详情见T01证据。
- MET缺真实项目联系信息时禁用；免费API用途、素材发布权、部署共享缓存/配额和大陆访问仍待外部核验。
- 本地fixture/浏览器测试不验证全国覆盖、许可、气象准确率或真实设备。
- Runtime Cache的真实共享、SDK静默回退/日志、驱逐/跨区域配额及套餐预算仍为发布阻断项。
- 正式public物件/纹理从原型逐字节复制，仅本地评审；约11MB装饰PNG仍待发布前核实/替换及加载体积优化。

## Next Recommended Task

- V07第二阶段当前请求已完成。T12保持未启动，后续按用户新的任务安排。

## V03 completed

- 用户授权的文案清理已验收：正式展示及生成文本同步清理，来源/时间/状态/风险和预览标识保留。主agent独立typecheck/lint/build、391/391与显式fixture浏览器39/39通过，宽窄截图审查和默认live页面200；见[证据](docs/verification/V03-copy.md)。配置spec-worker-sol-medium / gpt-6.1-sol / medium，实际runtime metadata未提供。无push/deploy，T12未启动。

## V04 completed

- 用户指定的报纸首屏及双折修复已由主会话直接完成，随后回填文档；只读 explorer 提供折轴/背面/load/resize审查。当前桌面风险长地名样例完整入屏，自然正文与折面无空档交接，两折独立缓动、居中并可逆，load/跨断点保持文字与阶段。完整摘要通过详情及无脚本 SSR 保留。
- 最终 typecheck/lint/build、392/392 单元/契约、显式 fixture E2E45/45（0跳过）及本地生产 start smoke 通过；失败纠正、截图及范围见 [V04](docs/verification/V04-newspaper-fold.md)。服务/数据/依赖未变，T12仍未启动，未 push/deploy。

## V05 历史验证（纸内滚动已由用户否定并撤销）

- 主会话直接修复手册先上移再回落：桌面外框/书脊固定，长文在页内原生滚动，翻动正反面与纸单承托保留阅读位置。两种桌面视口的15个关键点正反几何误差小于1px，手机/减少动效及既有交互通过。最终392/392、显式fixture E2E48/48、typecheck/lint/build通过；修后回填见 [V05](docs/verification/V05-manual-turn.md)。无数据/服务/环境变更，未push/deploy。

## V06 completed

- 主会话按用户纠正移除纸内滚动/展开及副本scrollTop同步，手册只印完整短段落，长建议通过物件外详情完整阅读；无脚本三题材正文补齐。V05纸内滚动不再是有效验收标准，固定书脊和连续翻页保留。
- 最终typecheck/lint/build、393/393和显式fixture E2E51/51（0跳过）通过；六页纸边界、正反关键点、长详情/还焦、手机/减少动效和禁用JavaScript的实际页面验证见 [V06](docs/verification/V06-printed-manual.md)。无服务/数据/环境/依赖变更，未push/deploy。

## V07 第一阶段 completed（用户已认可，第二阶段现已完成）

- 解释层、白话文字和报纸重排完成；typecheck/lint/build、445/445 与显式 fixture E2E 51/51 通过，上海和乌鲁木齐实况桌面/手机/减少动效截图审查。见 [V07](docs/verification/V07-plain-language.md)。
- 第二阶段V08A–V08F已验收，两轮用户截图复核均完成；服务/依赖/环境保持现状，T12仍未启动。

## V07 第二阶段：第一处截图复核点

- V08A/V08B完成：解释层补太阳位置/器材小字/逐时短句，器材屏幕与读数区直接消费同一解释。512/512与54/54（0跳过）由主agent复验；两地18组桌面/手机/减少动效实际截图已逐张审查，3200已停止。
- 用户已确认第一轮截图并要求继续；V08C已验收，V08D执行中，V08E–V08F继续保留未完成状态。实现、失败复现、纠正及精确命令见 [V08](docs/verification/V08-devices-plain-language.md)。

- V08C已验收：四种专属详情和24格走势、白话异常及出处切换归焦；主agent159/159及8张宽窄详情审查，worker546/546、57/57（0跳过）、typecheck/lint/build通过。V08D准备实施。

## V07 第二阶段：第二处截图复核点

- V08D已验收：解释层新增小时标记；八列24小时表支持更多白话、文字风险和题材好时段，手机固定时列、键盘横滑；完整技术表和太阳原始备注迁入出处，无脚本保留一份完整小时表。
- 主agent独立553/553、UTC166/166、typecheck/lint/build通过。fixture E2E首次59/60，宽屏地点搜索503；保存trace后无代码变更复跑60/60，0跳过，44.1秒。已过小时文字对比度5.69:1，手机横滑时首列x保持40px。
- 北京时间09:46:42–09:47:19采集两地×三视口实际预报，24个器材详情及6张表的内容/语义/几何检查通过，主agent查看读数、走势和表格截图。第二轮截图待用户过目；3200已Ctrl-C停止。V08E–V08F尚待实施，数据获取/规则/环境/依赖保持现状。

## V07 第二阶段 completed

- V08A–V08F全部验收：器材屏幕/逐时白话、四种相关详情、八列24小时表与集中技术出处、三题材完整短原文手册，以及统一的数据说明/概览/页脚。两轮截图均获用户确认，固定纸面和物件动作保留。
- 收尾遵守重新读取后的`~/.codex/AGENTS.md`：E定向294/294、typecheck、改动文件lint及手册浏览器9/9（0跳过）通过，F只补既有扫描后169/169通过；主agent复验5项关键回归、审读快照与代表帧。七组样例126/126段原文、两地三视口18组手册/36纸边界通过。未重复全量测试/build或已通过的A–D截图。失败/纠正、精确命令和配置见[V08证据](docs/verification/V08-devices-plain-language.md)。
- 主agent已补齐两条DECISIONS及数据目录§7/7a，临时统计脚本已删，3100/3200已关闭。无新环境/依赖/服务/摄影规则变更；本地提交只含本次接受范围，用户3项无关改动保留。

## V09 in progress

用户要求重新生成素材并重做手册外形/翻页，内页文字不改，修复街拍右页缩放。配置专用spec-worker-sol-high / gpt-6.1-sol / high，实际运行元数据若无则不推断。主agent生成素材、维护契约和独立验收；原有.gitignore与两处prototype .DS_Store修改保留。

用户随后明确要求不用独立worker，已立即中断；worker未产生文件修改，V09全部由主对话完成。

## V09 completed

主对话完成新生图与深蓝实体手册、封壳持续渲染和双面翻页、街拍副本统一尺寸及纸单显露时机；内页内容不改。相关unit23/23、typecheck/相关lint、固定纸面正反与长文详情通过，最后宽窄/减少动效交接6/6通过。已查看关闭/展开/转页/街拍及纸单截图。完整命令、首次失败与修正见 [V09](docs/verification/V09-manual.md)。未跑无关全套或build，无push/deploy；本地范围提交，保留用户原有3项改动。

V09用户复核左页跳变后再次修正：旧实现粗滚动跨过终点会直接替换尚倾斜的纸页；主对话加入逐帧追随及翻动幅度上限，落平才交接，纸单同步延后可见。1440×1000/1366×900两次落页纸面及子元素误差<1px、大步滚动和正反60位置定向3/3通过（36.2秒）；查看落平截图，内页内容未改。见V09验证补记。

V09底边再次修正：把层叠纸边从被裁切/切换的spread迁移至book-shell独立左右paper-stack；桌面去除spread/book-block重复阴影，保持纸单运行逻辑不变。主对话逐张查看开封/人像/街拍三组底边前后截图，纸层持续存在。定向3/3通过（14.6秒），详见V09验证补记。

## 来源说明阅读页 completed（2026-10-25）

重排本次简报、缺失提示、来源状态与参考信息，区分生成/获取/发布时间，完整诊断与技术字段按需展开，保留原始24小时数据。adapter 25/25、三视口定向浏览器3/3、typecheck、定向lint和diff检查通过；主会话审查桌面及手机截图。浏览器使用键盘来源入口，既有宽屏页脚鼠标遮挡未修复；详见[验证记录](docs/verification/sources-reading.md)。未跑全套/build，未push/deploy。

## 来源数据表与依据详情 completed（2026-10-25）

主对话按既定方案完成五阶段改进：16 字段/五组、异常模型、表格和完整单项依据、同容器导航及返回、手机布局/无脚本附录。桌面概览为语义比较表，手机按来源卡片；修复真实鼠标页脚入口被场景遮挡。31/31 定向单元、typecheck、定向 lint/diff 通过；三视口异常与无脚本 6/6、来源回归修正后 6/6，最终表结构/固定表头与关闭栏定向 3/3。实际命令、失败和验证复用范围见 [记录](docs/verification/sources-tables.md)。不声称全套/build/真实上游验证。五阶段分别本地提交，无 worker、push 或部署；原有三项无关修改保留。


## V10 in progress（2026-10-26）

用户授权按V10过程逐步执行；T13–T19对应第0–6步，每步新的干净上下文worker且串行。T13–T17已验收，下一步T18；用户已确认执行A1–A3、A4甲，旧解释规则文档保持删除并明确废弃。配置第0–5步spec-worker-sol-high / gpt-6.1-sol / high，文档步Sol/medium；运行元数据未提供时不推断。既有.gitignore、两处prototype .DS_Store、解释规则文档删除保持原状。T12不启动，无push/deploy。

T13主agent已审读测试范围并独立复验830项：新532中174预期失败/358通过，旧298全部通过；无skip/todo。下一步T14修复数据分档与缺失表达，评分版本继续v0.1。

T14已验收：69/69新边界由主agent复验，原532一致性剩124（修50，无新增失败）。最后相关901项777过；typecheck/lint/diff过，全套/build的时间范围及两项既有陈旧contract断言见V10记录。下一步T15修复结论/风险与实际15场景纸面验证。

T15已验收：最终1149/1215过，66均属后续B9/B10/B12/A；原532断言与15场景未放宽，44新增及21契约由主agent独立65/65。类型/lint/build/diff过；E2E首轮失败及修正后54/54、B5补查3/3见V10记录。下一步T16处理时态/夜间，规则仍v0.1。一次性唤醒已消费并删除，不重复安排。

T16已验收：时态、整段晨昏/当前剩余与夜间危险/灯光/胶片一致，主agent独立31/31。最终1246项1197过/49后续B12/A2/A3；类型/lint/build/diff过，完整E2E206过/4旧desktop-only跳过，新135 DOM过，最后缺码@21补3/3。下一步T17统一用语，规则仍v0.1。

T17已验收：43个B12红项消除，精修前全套1284项1278过/6 A2/A3待第5步，build通过。主agent最终38/38；最终类型/lint/diff和69相关过。transition缩至22字，810印刷字段全符合预算、99字段变短，clear@05三视口3/3实际完整印出。下一步T18按已确认A1–A3/A4甲升v0.2。
