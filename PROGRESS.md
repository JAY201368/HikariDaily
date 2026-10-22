# 正式应用进度

## Completed

- T01：正式Next应用骨架与可复现工具链已验收；无地点首页不显示假天气。主agent独立安装/typecheck/lint/test(2)/E2E(3)/build全过，详见 [T01证据](docs/verification/T01.md)。

- T02：公开Zod/TS契约、北京时间24格与SunCalc1.9.0适配已验收；双时区各40/40，详见 [T02证据](docs/verification/T02.md)。

- T03：大陆城市/区县搜索、ID解析、固定上游边界和24h缓存已验收；101/101测试，真实查询记录见 [T03证据](docs/verification/T03.md)。
- T04：三源Zod适配、小时归一化/回退/分歧、逐源风险输入与97强雷暴码验收；174/174测试，见 [T04证据](docs/verification/T04.md)。

## Current State

- 2026-10-23：阶段A已验收，准备本地Git检查点；进入阶段B。已有正式工具链、领域/时间/太阳、地点API和多源适配；尚无聚合缓存、摄影规则、完整简报服务或物件界面。
- T01–T04均使用独立全新worker，现已结束并退役。主agent负责权威文档、独立验收和提交。
- 用户无关.gitignore首行及两处.DS_Store保留不提交；代理仅用于命令环境。

## Known Issues

- ESLint9受Next插件peer范围约束，registry已提示停止支持；待兼容升级。详情见T01证据。
- MET缺真实项目联系信息时禁用；免费API用途、素材发布权、部署共享缓存/配额和大陆访问仍待外部核验。
- 本地fixture/浏览器测试不验证全国覆盖、许可、气象准确率或真实设备。

## Next Recommended Task

- T05，依赖T04已验收；建立共享源缓存、时效和受控并行加载。T06也已依赖就绪，按顺序在T05后派发。
