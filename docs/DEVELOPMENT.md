# 正式网页开发交接

2026-10-22。用户确认视觉原型开发完毕；当时完成过程文档归档与仓库整理，正式应用尚未初始化；T01 骨架进展见下方命令节。

## 当前已有

- [需求基线](../requirement.md)和[实现规格草案](../spec.md)，原文保持不变。
- [可运行视觉原型](../prototype/index.html)及[最终视觉基线](DESIGN_REFERENCE.md)。中文刊名为「逐光日刊」，英文项目名为HikariDaily。
- 原型的本地素材、检查脚本、固定夹具和历史证据。最后的链接间距／仪器读数修正未补跑浏览器套件，由用户人工复核；本次不新增自动视觉验收声明。
- [原型档案](archive/visual-prototype/README.md)：T01–T07（含T06A）的任务、架构、决策、交接及旧规则，已退出根目录活动工作流。

交接时尚无正式应用；T01 已建立 `src/app/`、package/lockfile 和测试工具链，已通过主 agent 验收。首页只显示未选地点及真实开发状态，已有T02领域/时间/太阳、T03地点API和T04多源适配；尚无完整简报服务或部署配置。历史原型检查结果只能说明对应版本的本地演示行为。

## 继承边界

正式网页继承物件造型、信息层次与连续交互，不把原型当作数据服务或生产领域模型。原型继续独立留在`prototype/`；正式应用按`spec.md`组织自己的领域类型、服务端适配器、计算规则和界面。

以下内容需要在正式实现中重新建立：地点搜索、当天北京时间与跨日处理、24小时归一化、多源回退／冲突、缓存时效、太阳计算适配层、确定性摄影规则、真实异常状态与来源说明。原型的固定上海坐标、手工天气／PM10、固定文案和单日太阳求根不能替代这些能力。

原型尾声的订阅单只提供视觉参考。第一阶段不因此引入微信身份、订阅数据库、消息发送或定时任务。公开素材权利和数据服务许可仍按实现规格核实。

## 正式开发起步顺序

沿用`spec.md`第10节，不在整理阶段新增技术选型或安装依赖：

1. 建立正式架构与依赖明确的任务计划，覆盖规格中的接口、时间语义、失败状态、来源边界和验收；创建新的活动ARCHITECTURE／TASKS／PROGRESS／DECISIONS／PROMPT_TEMPLATE，不复用已完成的原型任务。
2. 初始化Next.js App Router、React、TypeScript及pnpm工具链，核实并锁定相互兼容版本；建立可复现的运行、类型检查、测试和构建命令。
3. 建立领域类型、固定测试样例、地点查询与太阳计算；核实候选来源许可、覆盖和小时字段。MET Norway的实际联系信息不能伪造。
4. 完成服务端多源获取、归一化、缓存、光照／晚霞规则和三题材建议，先形成真实内容的可读闭环。
5. 将内容接入已确定的物件体验，保留手机、静态阅读、键盘与异常状态，再完成部署环境和实际访问验证。

微信订阅号继续作为第二阶段。新任务的具体编号、分工和验收在正式计划中定义；这份交接说明不宣称上述步骤已开工或通过。


## 正式应用命令（T01）

环境要求 Node.js `>=24.3.0 <25`、pnpm `11.26.0`（`packageManager` 固定）；本次实际环境为 Node v24.3.0 / pnpm 11.26.0，macOS。`.nvmrc` 固定 24.3.0，部署阶段再核对平台支持的 Node 24 LTS。`.npmrc` 固定官方 registry，启用 engine-strict，并将下载超时设为 180 秒、并发设为 8（本环境首次安装大型包超时后的调整）；直接依赖均使用精确版本，传递依赖由 lockfile 固定。`pnpm-workspace.yaml` 仅允许 sharp 与 unrs-resolver 的安装构建；运行脚本时检查依赖一致性并在不一致时报错，不自动联网安装。pnpm 首次安装为 Motion 14.6.0 及其三个同版依赖生成了精确版本的 minimumReleaseAgeExclude，保留于配置中供审查。

| 命令 | 行为 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 按锁文件安装；不升级依赖 |
| `pnpm exec playwright install chromium` | 首次安装 E2E 所需浏览器（需要联网） |
| `pnpm dev` | Next 开发服务器，默认 localhost:3000，Ctrl-C 停止 |
| `pnpm typecheck` | 先生成 Next 路由类型，再执行 strict TypeScript；不要求先 build |
| `pnpm lint` | ESLint Next core-web-vitals / TypeScript，警告也视为失败 |
| `pnpm test` | Vitest Node 环境，tests/unit 与 tests/contracts，不含 E2E |
| `pnpm test:e2e` | Playwright Chromium：1440×1000、390×844 触摸、390×844 减少动效；自动启停 3100 端口开发服务器 |
| `pnpm build` | Next 生产构建；不依赖上游天气或第三方字体网络 |
| `pnpm start` | 运行已有生产构建，默认 localhost:3000，Ctrl-C 停止 |

### 固定直接依赖与核对依据

2026-10-22 从 `https://registry.npmjs.org` 实际查询版本、engines 和 peerDependencies，而非仅依据网站页面版本。Next 16.4.2 支持 React ^19.0.0、Node >=20.9.0；Motion 14.6.0 支持 React ^19.0.0；Vitest 5.0.5 支持 Node ^24.0.0 和 Vite ^8.0.0；Playwright 1.64.1 要求 Node >=20。当前选定环境满足这些交集。

- 运行：Next **16.4.2**，React / React DOM **19.3.1**，Zod **4.6.7**，Motion **14.6.0**，SunCalc **1.9.0**，server-only **0.0.1**。
- 开发：TypeScript **5.9.3**，ESLint **9.39.4**，eslint-config-next **16.4.2**，Vitest **5.0.5**，Vite **8.3.5**，@playwright/test **1.64.1**。
- 类型：@types/node **24.19.2**，@types/react / @types/react-dom **19.3.0**，@types/suncalc **1.9.2**。
- 兼容性限制：registry 对 ESLint 9.39.4 给出停止支持提示；Next 16.4.2 自带的 react/import/jsx-a11y 插件 peer 目前最高支持 9，因此暂固定该兼容版本，没有强行采用 ESLint 10。后续须随 Next 插件兼容进展升级。
- 参考：[Next 安装与手动配置](https://nextjs.org/docs/app/getting-started/installation)、[Vitest 安装](https://vitest.dev/guide/)、[Playwright 安装](https://playwright.dev/docs/intro)。

基础环境不需要 `.env`；[.env.example](../.env.example) 仅解释当前状态，T05 再定义服务端来源配置。不引入 NEXT_PUBLIC 凭证、数据库或 Cron。应用独立于 `prototype/`，不读取其固定夹具或 globals。Next 的 agentRules 自动写入已关闭，避免 dev 改写仓库权威 AGENTS.md。测试输出目录与 tsbuildinfo 被忽略，浏览器下载在本机缓存中。

T01 测试只证明工具链、无地点首页和本机 Chromium 基础阅读；不证明真实气象服务、来源许可、全国覆盖、最终物件体验、真实手机或大陆部署访问。具体执行结果记录于 [PROGRESS.md](../PROGRESS.md)。
