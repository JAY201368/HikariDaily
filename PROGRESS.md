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

## Current State

- 阶段A `74fb806`、B `66563a2`、C `b160457`已提交；T01–T11已验收。T11检查点为`34be525`；之后按用户最新指令完成V01展示层纠偏。阶段D尚缺T12，不能称发布准备或上线完成。
- T11首worker因usage limit中断，新干净上下文同ID复核与聚焦纠正完成；原型和他人服务未被改动。所有worker仅本ID，配置Sol/high或medium；无Astra派发，运行metadata未知。详细失败/纠正记录保留在T11证据。
- 北京/上海/广州/成都/乌鲁木齐/海淀原始live记录已核对：API与SSR均200，24格完整，GFS/CAMS可用、MET禁用，状态partial；本轮复核没有重新请求上游。
- 用户截图再次指出皮包下遗留文档面板；已从默认DOM移除，选时回到表盘、明细回到弹窗、说明回到器材本体，简化模式保留静态器材。最终389/389与48/48通过，详见V01后续补正。
- 历史T09/T10功能/截图验收没有充分验证视觉忠实度；本次以实际原型对照、器材注册与连接/承托几何补齐，不能把旧验收当作无漂移的证据。
- 用户3项无关修改保留：.gitignore首行和两处原型.DS_Store；无push/deploy。

## Known Issues

- ESLint9受Next插件peer范围约束，registry已提示停止支持；待兼容升级。详情见T01证据。
- MET缺真实项目联系信息时禁用；免费API用途、素材发布权、部署共享缓存/配额和大陆访问仍待外部核验。
- 本地fixture/浏览器测试不验证全国覆盖、许可、气象准确率或真实设备。
- Runtime Cache的真实共享、SDK静默回退/日志、驱逐/跨区域配额及套餐预算仍为发布阻断项。
- 正式public物件/纹理从原型逐字节复制，仅本地评审；约11MB装饰PNG懒加载，发布前须核实/替换及优化。

## Next Recommended Task

- T12仍未启动；本次仅完成用户指定的界面、动作与交互纠偏，没有继续发布准备。
