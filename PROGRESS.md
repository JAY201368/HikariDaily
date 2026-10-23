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

- V07 第二阶段第一处复核点：V08A/V08B 已由主 agent 验收。四件器材、每小时2–3句和读屏标签共用后端解释；两处实况短句问题及记录卡底部边界已纠正。主 agent 独立512/512、显式fixture浏览器54/54（0跳过），worker typecheck/lint/build通过。两地18组实际截图已审查，3200已停止；见 [V08证据](docs/verification/V08-devices-plain-language.md)。
- 第一轮器材截图等待用户过目，确认后派发V08C；第二轮明细表复核尚未进行。V08C–V08F未实施，T12保持原状态。本轮3名全新干净上下文worker按V08A→V08B→V08A纠正串行，均配置spec-worker-sol-high / gpt-6.1-sol / high；工具未提供独立运行model/effort元数据。Astra medium已有用户授权，本检查点未派发。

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

- V08C：依赖V08A/V08B均已验收；等待计划要求的第一轮器材截图复核，确认后继续四种详情和24格走势。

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

## V07 第一阶段 completed（用户已认可，第二阶段执行中）

- 解释层、白话文字和报纸重排完成；typecheck/lint/build、445/445 与显式 fixture E2E 51/51 通过，上海和乌鲁木齐实况桌面/手机/减少动效截图审查。见 [V07](docs/verification/V07-plain-language.md)。
- 第二阶段按 V08A–V08F 执行；V08A/V08B已验收，已到第一处截图复核点。服务/依赖/环境保持现状，T12 仍未启动。

## V07 第二阶段：第一处截图复核点

- V08A/V08B完成：解释层补太阳位置/器材小字/逐时短句，器材屏幕与读数区直接消费同一解释。512/512与54/54（0跳过）由主agent复验；两地18组桌面/手机/减少动效实际截图已逐张审查，3200已停止。
- 当前等待用户按计划过目第一轮截图；V08C–V08F继续保留未完成状态。实现、失败复现、纠正及精确命令见 [V08](docs/verification/V08-devices-plain-language.md)。
