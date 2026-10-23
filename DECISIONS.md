# 正式应用决策记录

## 2026-10-22 — 建立独立生产工作流

- 依据当前requirement/spec建立全新T01–T12，历史原型任务继续封存，原型运行文件保持独立。
- 按规格的四个实施步骤设置A/B/C/D阶段，并由主agent在阶段通过后本地Git提交；不把本地提交视为push/公开部署授权。
- 继续规格指定Next/React/TypeScript/Zod/Motion/SunCalc1.9.0与Serverless。版本由T01按官方registry核实锁定，不预先虚构命令已可用。
- 补齐spec摘要中的公开嵌套类型，保留其时间、单位、缺失、风险和来源语义；T02将其固定到Zod/TS契约。
- 将实际部署/许可/联系信息/大陆访问的外部门禁与本地可验收实现分开，T12只做发布准备；尚未确认的外部条件不能记为通过。微信仍属第二阶段。

## 2026-10-22 — T01 可复现工具链

- 官方registry与peer交集固定Next16.4.2、React19.3.1、pnpm11.26.0、Node24；SunCalc1.9.0保持规格。完整版本在package/lock。
- Next插件peer上限9，暂固定ESLint9.39.4并记录停止支持限制，不强升不兼容10。关闭Next agentRules自动写入，以保持仓库指令由主agent维护。
- `.npmrc`仅设置下载超时/并发，代理按用户要求作为临时命令环境；不把本机代理写入仓库。Next构建和首页不需要外部字体/气象网络。

## 2026-10-23 — T04 纳入已核实的97强雷暴码

- T04发现Open-Meteo当前官方表含97（强雷暴），主agent独立查阅确认；原T02已知码表未含97。
- 在架构/任务先明确后，授权T04最小修正WeatherCodeSchema和回归测试，T06风险集合纳入95/96/97/99。未知码继续missing，不把强雷暴漏为常规推荐。
- 这是既定雷暴风险语义的兼容修正，不增加用户功能或外部查询范围；尚未发布，schemaVersion仍1、规则初版仍photo-rules-v0.1。来源：https://open-meteo.com/en/docs 。

## 2026-10-23 — T05 补齐可读写平台缓存边界

- worker在编码前指出Next公开unstable_cache不能让loader读取旧值，无法单独满足MET条件请求与共享429冷却。主agent独立查阅Next和Vercel官方文档确认，并先修订架构/任务。
- 采用可替换SharedSourceStore内部边界，以官方@vercel/functions getCache实现Vercel Runtime Cache get/set；领域和业务不绑定平台。仅实现本地适配，不开通、部署或调用平台服务，实际套餐/计费确认留到发布前。
- 未配置/不可用时明确降级，GFS/CAMS可直接取并警告，MET禁用以免违背缓存头；不采用私有Next API、进程Map或本机文件冒充共享持久状态。缓存get/set不等于全局原子限流，驱逐/冷请求/多区域配额保证必须另验。
- 这落实规格已授权的“部署平台共享缓存及不可用时显式降级”，不增加业务数据库或付费开通。Vercel Runtime Cache实际使用按官方规则计费，尚未确认用户套餐/预算，不默认启用。

## 2026-10-23 — T05 SDK共享性显式验收前提

- 锁定SDK公开getCache可能在缺运行上下文时退回内存，没有公开后端探测/onError接口。主agent独立读其导出/实现确认。
- 只在明确opt-in、正式平台环境/项目及部署者已完成真实跨实例验收的配置前提下调用；本地默认关闭，不能把VERCEL变量或进程内往返测试当共享性证据。
- 实际共享与SDK吞错/日志验证仍阻断发布。适配器代码和业务契约测试可在本地验收，但不等于平台接通；不读取私有SDK context或私有注入变量。


## 2026-10-23 — T11 隔离浏览器测试运行目录

- 复核时发现同仓既有开发服务持有.next/dev锁，换端口仍冲突；保留该服务，采用Next公开distDir及typescript.tsconfigPath隔离测试生成物，弃用私有内部开关或停他人服务。
- 仅Playwright自管服务器显式设置HIKARI_E2E_DIST=1，输出.next-e2e；正常生产目录和数据模式保持原契约。独立tsconfig避免Next自动添加测试类型路径到根配置；所有生成输出忽略。
- 依据：https://nextjs.org/docs/app/api-reference/config/next-config-js/distDir 、https://nextjs.org/docs/app/api-reference/config/next-config-js/typescript 。


## 2026-10-23 — V01以实际原型补正视觉验收

- 用户明确要求在当前会话定位并直接修复，修好再回填过程文档。本次主agent直接实现，仅安排只读explorer核对差异；不按旧工作流先改卡后派发实施worker。
- 实际对照证明：复用素材、阶段插值测试和截图存在不足以证明视觉/动作忠实。恢复原型的构图、注册画布、书脊连接、翻页双面及纸单承托，以新增浏览器几何断言和逐帧审查补正T09/T10旧判断。
- 保留真实内容的自然增高和展开依据，不把原型固定文案/固定高度移植为生产数据契约。跳转以同步测量的稳定阅读区为目标，测量不触发旧题材回写，防止历史导航被覆盖。
- 为避免本地开发浮钮遮挡表盘按钮，使用公开Next devIndicators=false；不改变生产数据模式或服务接口。过程、失败与最终证据见 [V01](docs/verification/V01-visual-drift.md)。
