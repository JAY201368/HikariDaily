# 当前架构

产品目标见[需求](../requirement.md)，SSR、HTTP 与公开数据契约以[后端能力规格](BACKEND_API_AND_CAPABILITIES.md)为准。本页说明源码边界与持久化不变量。

共享后台在北京时间 08:00 和 14:00 检查天气。日刊 V3 把确定性图表与模型文章分别存储和呈现，读取与出刊共用同一份证据。生成设计见[V3 设计](JOURNAL_PIPELINE_V3_DESIGN.md)，开放事项见[当前状态](CURRENT.md)。

## 数据流

```text
真实地点访问 → 持久访问登记/72小时续期 → 独立后台唤醒（00:00–07:59 空白首访仅拉确定性天气数据版）
每日两刊检查（08:00 晨刊 / 14:00 午刊） → 共享天气分区/配额/验证回执 → 天文与确定性模型
  → 同档适用性检查（跨档 14:00 必出午刊） → 复用同档有效期次或排入公共生成队列
  → V3：前置封闭真值卡 / 纯结构定盘融合 / 4 篇专栏并行撰稿 / 单次总编统稿直改 / 029/030 断点存储 → 头版准入原子发布（缺章支持同档轻量补印）
SSR /api/briefing → 同一共享reader → 当前正文/风险/确定性实时时间投影（期次间不重跑 AI）
  → 公开双轨 journal（journal-content-v2，含晨刊/午刊 slot 与 data-only 纯数据态）与同源 Briefing v2 兼容数据
  → 左文右图老报纸 / 随身仪表 / 杂志专栏手册 / 纯数据详情；独立账户与计划宿主
```

SSR 与 HTTP 读取都直接调用共享服务。真实页面导航登记访问，预取、API 轮询和聚焦读取不续期。天气与公共生成由持久队列和独立 worker 处理，游客与登录用户读取相同期次。

22 节点简报图与 7 节点取数图由显式兼容调用保留，3 节点地点搜索图继续服务地点搜索。见[兼容简报与地点搜索图](backend-graph.md)。

## 定位源码

| 职责 | 入口 |
| --- | --- |
| 动态 SSR、参数和页面状态 | [src/app/page.tsx](../src/app/page.tsx)、[API](../src/app/api/) |
| 旧简报兼容图、独立职责节点、错误信封和能力注入 | [graph.ts](../src/server/briefing-service/graph.ts)、[nodes](../src/server/briefing-service/nodes/)、[contracts.ts](../src/server/briefing-service/contracts.ts) |
| 共享读取、兼容投影与真实导航登记 | [briefing-service](../src/server/briefing-service/)、[公开schema](../src/shared/journal-read.ts) |
| 公共模型、生成、存储、调度与当前投影 | [journal](../src/server/journal/) |
| 地点搜索图、查询及候选结果校验 | [location-service](../src/server/location-service/) |
| GFS / MET / CAMS / IFS 观测点对照与兼容云场 / 地点固定端点与输入校验 | [providers](../src/server/providers/) |
| 取数图、单源用例、传输超时、缓存决策和存储边界 | [source-loader](../src/server/source-loader/)、[cache](../src/server/cache/) |
| Zod 契约和类型、北京时间、标准化与太阳 | [domain](../src/domain/) |
| 上下文校验、光线、风险、小时组装、单题材建议及晚霞 | [photography](../src/domain/photography/)；原 `analyzePhotography` 保留为纯函数组合入口 |
| 白话解释、时态、分档及胶片内容 | [content](../src/content/)、[interpret](../src/content/interpret/) |
| URL/记忆、刷新、跨日及迟到请求控制 | [controller.ts](../src/components/briefing-client/controller.ts) |
| React 宿主、Briefing 映射、原生物件动作与出处表 | [prototype-frontend](../src/components/prototype-frontend/) |
| 拍摄计划本、独立纸页编辑器、本机保存与账户同步 | [shooting-planner](../src/components/shooting-planner/)、[文档契约](../src/domain/planner/)、[私有服务](../src/server/workspace/planner/) |
| 天气、分析与计划能力 | [服务端天气与分析](../src/server/capabilities/)、[浏览器计划桥](../src/components/shooting-planner/capabilities.ts) |
| 正式全局样式 | [globals.css](../src/app/globals.css) |

前端来自原型移植后的独立实现：React 管理宿主与请求状态，原生 runtime 管理物件子树、动作与销毁；adapter 安全生成文本与详情，sources-view 组织来源表和单项依据。正式应用不加载 `prototype/data.js`、`solar.js` 或原型全局变量。

## 当前实现语义

- `src/server/` 是 server-only 网络边界；固定主机和参数，不接收任意 URL。`domain` / `content` 通过显式输入计算，不自行请求网络或读取系统时钟。前端消费结果，不另算一套摄影结论。
- 公开共享读取为shared-journal-read-v1，正文journal-content-v2，天气weather-evidence-v1。Briefing v2保留兼容仪表/旧调用与显式样例，旧photo-rules-v0.3/ecmwf-spatial-2026-10仍用于兼容及冻结研究基线。正常日刊消费自建物理模型、机会模型和受约束融合，已冻结的参数和独立评价见[T09 研究结果](../research/interpretation/T09-RESULTS.md)。
- 产品日固定为北京时间24格，按绝对时刻对齐来源。Open-Meteo 前一小时累计与 MET 后一小时累计分别处理；缺失为 null，来源、时间、单位、冲突、旧值和备用值保留。
- 逐源风险在主值选择后仍保留。正常主推/等待/记录由同一photography窗口与融合选择产生，期内时间由共享reader投影。旧[窗口实现](../src/domain/photography/windows.ts)仅用于兼容图与研究基线。
- 预报、天文计算与经验推断分开；AQI 不换算能见度，光线解释不伪装测光值，晚霞五级不表示概率。未知独立于最低等级。
- 正常晚霞模型使用GFS垂直云场、CAMS气溶胶及实际支持字段进行球面几何、太阳/观察双路径、多层遮挡与消光计算，保留完整时间序列、范围和整体/局部峰值。生产采样与研究209点采样按各自实际参数记录，缺失保持未知。旧ECMWF16点模型作为独立对照基线保留。

## 缓存与故障

共享日刊与天气／分析能力共用 `loadPlaceWeatherEvidence`。PostgreSQL 持久分区分别保存来源字段、元数据校验、请求租约及加权额度。MET 的坐标级 HTTP 校验与当日／次日逐时留存分开，已经结束的预报小时保留原值和获取时刻。共享刊天气适用上限为同一产品日内实际获取后 12 小时，上游缓存故障复用仍受 3 小时约束。独立的补查记录各自保留来源校验回执，304、复用及时间投影不改写原下载时钟。见[来源说明](data-sources.md)和[天气运行合同](../src/server/providers/weather-evidence/README.md)。

兼容简报仍有独立的 `SharedSourceStore` 与 `SunsetSourceStore` 适配。地点通过 Next Data Cache。兼容天气缓存支持 PostgreSQL 或经显式启用的 Vercel 适配器，跨实例 Vercel 行为待验证。旧入口的 15 分钟／1 小时重验证、6 秒聚合预算及 IFS 16 点仅适用于该路径。见[兼容取数图](backend-graph.md)。

未选地点不发起简报读取。部分来源失败保留可用数据；整体不可用时仍可保留太阳计算。客户端使用分钟与窗口边界刷新、有界准备轮询、跨日与请求代次保护。人工样例由显式设置选择。

## 公共生成与私人账户

`src/components/account/` 提供全局账户与模型设置，`src/components/shared/` 提供模态锁与手册纸页手势。服务由 `src/server/workspace/` 承接。

公共日刊使用journal/model站点配置和公共知识，与账户模型配置分离。账户私有建议保留显式API和既有配对校验，正常主页自动私有生成已经移除。以下账户传输/能力约束继续适用于显式私人调用。

独立 worker 一次领取一个期次，天气检查跨进程间隔至少 60 秒，可在模型运行期间继续取数。等待队列保留公平顺序，配置故障等待活动版本修复，普通故障使用 1／5／15 分钟的有界重试。详见[日刊运行合同](../src/server/journal/runtime/README.md)。

日刊后台先按天气证据、模型和公共知识生成封闭真值卡。定盘调用只返回评分、偏好窗口和内部立意。引擎冻结融合结果后把诊断数据转成编辑简报，交给头版和风光、人像、街拍三篇专栏作者。总编读取同一份简报，使用独立的审校指令，一次统稿只改事实、风险或时段冲突的词句。结构、长度、安全文本和知识引用由代码校验。正常一期共调用六次。HTTP 默认四路并发，Codex 串行，断点沿用首次领取时的十分钟截止时间和全期三次技术重试预算。[生成引擎](../src/server/journal/generation/v3/)

迁移 030 让原有断点表同时容纳 V2 和 V3 记录。迁移 031 把补印任务绑定到来源期次。发布事务核对租约、目标、配置和知识版本，通过后写入不可变期次并切换日 head。头版通过即可出刊，缺章登记在 `pendingGenres`。同档补印使用原冻结规划。读端对旧正文提供当日数据版，并在有效档期登记刷新。[生成与存储](../src/server/journal/generation/store.ts) · [读端](../src/server/journal/reader/)

`callSiteModel` 按活动档案选择 HTTP 或 Codex，在派发时检查版本并返回用量回执。HTTP 支持 SSE 和三种输出模式。Codex 经监督进程隔离工具与认证。回执区分等待时间、派发状态和已报告用量。[模型接口说明](../src/server/journal/model/README.md)

命名档案保存提供方设置和密钥，站点单例保存活动档案修订和单调递增的活动版本。CLI 通过档案修订与活动版本比较后提交，派发和发布继续检查活动版本。迁移 028 在同一事务内重包旧启用 HTTP 密钥、验证新绑定并移除单例密文，旧活动版本保持原值。更新 worker 前使用含旧密钥的密钥环运行迁移。命令与密钥轮转见[站点模型操作说明](../src/server/journal/model/README.md#operator-entry-point)。

公共日刊的知识检索分为候选端口与本地权威库。默认 SQL 适配器沿用公开摄影语料和条件关键词排序，后台按题材和窗口回读并核验候选。版本化快照随现有分析对象保存范围、正文摘要、语料世代与检索策略。整期生成复用准备时的快照，读端只调用本地权威校验。旧分析通过已存选择和计算摘要校验，发布事务继续锁定当前来源。补充刷新发现计算输入变化时使用现有权威刷新事务。见[公共知识源与导入](../src/content/knowledge/README.md)。

- Authing 托管邮箱验证码、Better Auth OIDC 会话与本地 UUID 所有者隔离保护账户。模型 Key 由独立密钥环 AES-GCM 加密，更新或删除使旧调用失效。
- 模型传输固定公共 HTTPS、DNS 解析和实际连接地址，验证 TLS 主机并禁止重定向。天气仍通过固定 provider 获取。
- 显式私人建议接口生成七类摄影叙述，核对账户、配置、快照与配对hash。公共SSR和客户端仅读取共享日刊，账户变化不替换公共正文。
- PostgreSQL 保存账户、模型配置、限流、公共摄影知识和可选来源缓存。迁移005、013、015、017建立当前使用的表；旧数据库中的历史资料保留。
- AI 建议预算为一次调用、60秒、24 KiB 输入，能力检测保留独立文本、图像和工具探测。精确服务契约见[服务说明](../src/server/workspace/README.md)。

## 拍摄计划本

`ShootingPlanner` 位于账户提供者内，拥有独立于天气 HTML 子树的稳定宿主。纸页模板和编辑状态位于 ShadowRoot，正式纸张样式从 `public/planner/planner.css` 加载。背包入口和阅读层通过 `peer-objects` 与手册、订阅单协调取放。天气刷新只向计划本传递新的可收录快照。

`domain/planner` 定义版本为1的文档契约，分页结果由编辑器按固定纸幅计算。IndexedDB 保存本机原稿、账户缓存、原图、批注草稿和阅读位置。账户同步由该账户的显式选择开启，导入使用来源身份去重。本机原稿持续保留，账户缓存与资源按账户 ID 分区。

`/api/workspace/planner` 读写整个文档快照，写入使用基础版本与操作 UUID。客户端先保存本机，再上传引用图片，最后提交快照。未确认的请求保留操作身份，迟到响应只确认对应版本。多窗口写入通过本机时钟检测，账户写入通过数据库版本检测，合并保留双方不同内容。

迁移016建立 `planner_notebooks` 和 `planner_images`。图片服务当前使用 PostgreSQL bytea，独立适配器可按部署环境更换。原图以 SHA-256 寻址，引用实例独立保存批注、裁剪与旋转。图片上传校验类型、字节、尺寸与摘要，每张限 15 MiB、4000 万像素。读写均核对会话账户及请求预期账户，响应禁止缓存，账户删除级联清理。回收夹与撤销使用到的原图继续保留。

报纸选时仪表与手册可将当前地点、日期时段、建议正文和来源收进已有或新建计划。引用保存快照，匹配地点与日期的新内容由用户主动更新。天气、天文计算和摄影推断分别标识。

本机能力桥绑定当前计划宿主并在关闭时撤销，账户能力通过服务端核验所有者。迁移 018 与 IndexedDB v2 保存操作回执；结构化更新保留自由文本、稳定身份与缺项，重复操作按原身份返回，冲突按版本处理。天气与分析能力共享刊用计算且独立于生成。详见[后端能力规格](BACKEND_API_AND_CAPABILITIES.md)。

## 持久备份与恢复

迁移 030–034 分别覆盖 V3 断点、单章补印、跨实例天气节流、MET 全天留存及数据版校验回执。备份 v5 保留独立检查、队列公平状态、尝试诊断与复用审计。恢复至隔离空库时，旧模型任务失去执行权，旧待刷新请求归档为已消费，经当前权威及租约重新登记后才执行新工作。精确存储契约见[期刊持久化说明](../src/server/journal/store/README.md)，实际环境见[常驻托管指南](PUBLIC_DEMO_HOSTING.md)。
