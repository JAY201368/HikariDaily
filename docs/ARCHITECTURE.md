# 当前架构

本页描述当前源码的模块关系，末节说明已接入的AI与私人策划边界；产品目标见 [需求](../requirement.md)，详细约定见 [规格](../spec.md)。依赖版本由 [package.json](../package.json) 与锁文件决定。

## 数据流

```text
页面 /api/briefing
  → 简报 LangGraph：参数校验 → 地点解析 → 北京时间目标日
  → 并行：取数 LangGraph（GFS / MET / CAMS / ECMWF）＋太阳计算
  → 装配时钟与跨日校验 → 逐时归一化
  → 并行：光线 / 风险 / 晚霞 → 小时组装
  → 并行：风光 / 人像 / 街拍建议 → 解释 → 摘要
  → 并行：出处 / 数据状态 → 组装 → 公开契约校验 → 错误信封
  → 同一份 Briefing
  → 报纸 / 选时仪表 / 三题材手册 / 数据与出处
```

SSR 直接调用简报服务，不请求自己的 HTTP API；SSR/API 均由同一个22节点主图执行。取数入口内部调用7节点取数图，live 分支四源并行，fixture 分支单独运行。`/api/locations` 使用独立3节点地点搜索图，依次校验查询、调用缓存provider和校验候选结果。完整职责映射、图状态与扩展方式见 [后端节点图](backend-graph.md)。

节点只读取所需状态并返回更新，I/O 客户端、时钟函数、取消控制器和定时器通过依赖或请求闭包管理。结论按每次请求的显式时间生成；公共主图没有持久 checkpointer、整份 Briefing 缓存或大模型调用；私有增强在主图之外执行。

## 定位源码

| 职责 | 入口 |
| --- | --- |
| 动态 SSR、参数和页面状态 | [src/app/page.tsx](../src/app/page.tsx)、[API](../src/app/api/) |
| 简报主图、独立职责节点、错误信封和能力注入 | [graph.ts](../src/server/briefing-service/graph.ts)、[nodes](../src/server/briefing-service/nodes/)、[contracts.ts](../src/server/briefing-service/contracts.ts) |
| 地点搜索图、查询及候选结果校验 | [location-service](../src/server/location-service/) |
| GFS / MET / CAMS / ECMWF空间云场 / 地点固定端点与输入校验 | [providers](../src/server/providers/) |
| 取数图、单源用例、传输超时、缓存决策和存储边界 | [source-loader](../src/server/source-loader/)、[cache](../src/server/cache/) |
| Zod 契约和类型、北京时间、标准化与太阳 | [domain](../src/domain/) |
| 上下文校验、光线、风险、小时组装、单题材建议及晚霞 | [photography](../src/domain/photography/)；原 `analyzePhotography` 保留为纯函数组合入口 |
| 白话解释、时态、分档及胶片内容 | [content](../src/content/)、[interpret](../src/content/interpret/) |
| URL/记忆、刷新、跨日及迟到请求控制 | [controller.ts](../src/components/briefing-client/controller.ts) |
| React 宿主、Briefing 映射、原生物件动作与出处表 | [prototype-frontend](../src/components/prototype-frontend/) |
| 正式全局样式 | [globals.css](../src/app/globals.css) |

前端来自原型移植后的独立实现：React 管理宿主与请求状态，原生 runtime 管理物件子树、动作与销毁；adapter 安全生成文本与详情，sources-view 组织来源表和单项依据。正式应用不加载 `prototype/data.js`、`solar.js` 或原型全局变量。

## 必须保持的语义

- `src/server/` 是 server-only 网络边界；固定主机和参数，不接收任意 URL。`domain` / `content` 通过显式输入计算，不自行请求网络或读取系统时钟。前端消费结果，不另算一套摄影结论。
- `Briefing` 当前 `schemaVersion="2"`，规则 `photo-rules-v0.3`；晚霞空间模型为 `ecmwf-spatial-2026-10`。精确公开结构由 [schemas](../src/domain/schemas/) 定义，包括服务端生成的 `interpretation`。调整版本和阈值时同步规格及有意义的回归证据。
- 产品日固定为北京时间24格，按绝对时刻对齐来源。Open-Meteo 前一小时累计与 MET 后一小时累计分别处理；缺失为 null，来源、时间、单位、冲突、旧值和备用值保留。
- 逐源风险在主值选择后仍保留；主推荐资格独立于评分。冻雨、强阵风、L=0 等资格与几何地平线切片契约见 [规格第6节](../spec.md#6-摄影计算与内容生成)，不能用高分覆盖。
- 预报、天文计算与经验推断分开；AQI 不换算能见度，光线解释不伪装测光值，晚霞五级不表示概率。未知独立于最低等级。
- 晚霞正式使用独立ECMWF IFS 9km空间云场：沿实际日落方位及左右25°，取本地与25–400km共16点，比较日落前后半小时的受光与遮挡。云层、本地能见度及降水均来自同一IFS源；GFS总云／降水仅用于分歧限级。空间源缺失时晚霞未知，不回退旧GFS单点评分。

## 缓存与故障

地点使用 Next Data Cache；逐时气象使用可替换的 `SharedSourceStore`，晚霞空间源使用独立的 `SunsetSourceStore` 与记录schema。PostgreSQL适配器将两类记录写入已迁移的 `source_cache_entries` 表，本机共用同一数据库的进程可复用。Vercel适配器隔离在单个模块，只有显式配置及运维验证声明满足时才创建 SDK 客户端；两种记录共用项目命名空间，通过各自key隔离。默认无源缓存；本地可显式选择 `HIKARI_SOURCE_CACHE=postgres`，Vercel仍需独立运行时验证。未配置或读取失败时，GFS/CAMS/ECMWF空间源可直接请求并标明降级，MET 关闭；`shared-configured` 只是适配器已配置的事实。

地点24小时、逐时源15分钟、晚霞空间源1小时重验证；晚霞失败冷却15分钟。失败旧值最多保留原始获取时间起3小时且覆盖目标日。缓存命中或304不刷新 `fetchedAt`。单源4秒、聚合6秒，四路并行，单次请求不立即重试；`createSourceLoader` 管理整个取数图的6秒预算，各源节点保留原有降级和故障隔离。遵守 Expires 和 Retry-After。16点空间请求按16个地点的API额度计算，不视为一个免费调用。真实共享、配额和 SDK 回退的限制见 [CURRENT](CURRENT.md)，精确实现说明见 [来源技术细节](data-sources.md)。

未选地点不生成天气；部分来源失败保留其他内容；整体天气不可用可保留太阳计算并返回明确故障。客户端中止旧请求并检查代次，按可见性、15分钟与北京时间跨日刷新。

## AI 建议与策划簿

公共三张图继续生成确定性事实，私有业务由`src/server/workspace/`承接，精确契约见[实施架构](../ARCHITECTURE.md)与[服务README](../src/server/workspace/README.md)。

```text
同一Briefing → 账户模型能力 → 公共知识条件检索 → 受约束叙述／局部回退
  → 同源短全文＋规则约束＋实际引用 → 报纸／手册／详情／静态及无脚本

首页双页／单页策划簿＋上层模态Agent本（T08已接入）←→ 统一计划应用服务 ←→ PostgreSQL计划／原图／版本
  ↕ 有界工具Agent：计划／图像批注／公共知识／私人资料／目标时段天气
  → 差异／待采纳提案 → CAS＋幂等＋证据重查 → 原子写入／撤销

持久队列 → 独立worker／鉴权Cron → 当前计划＋实际时段事实＋RAG＋当前配置
  → 租约／代次／取消重查 → 评估＋唯一未读提醒原子提交

拍后反馈 → 候选 → 用户采纳 → 私人记忆／地点／机位 → 后续实际引用
  → 纠正／撤回／删除同步清除派生检索材料
```

- 用户名密码、HttpOnly不透明会话及每个查询的owner过滤提供身份隔离；所有私有写入先锁账户，配置、业务版本和证据重查后提交。模型Key独立密钥环AES-GCM加密，原文不回传；更新／删除阻止旧派发与迟到提交。
- 模型只走公共HTTPS的专用传输：DNS解析、实际连接、TLS主机固定，不跟随重定向；天气继续使用固定provider。文本、图片、工具分别probe，普通function tool加本地严格校验，不依赖未验证的可选严格协议。
- 模型输出独立叙述，不替换Briefing、风险资格、分数、窗口或胶片类型。SSR共用同一base一次生成；客户端核对owner/config、请求起始快照、时间、配对hash与代次后原子安装API返回的新base和增强。页面内复用初始尝试，无私有生成持久缓存。
- 持久状态使用PostgreSQL15+，原图存`assets.bytes`。JSONB业务记录、原图、历史、任务、可选气象来源缓存和派生引用经001–014迁移建立，计划及账户删除级联并撤回相关回执／索引材料。
- Agent最多3次调用／45秒；建议1次／60秒；评估1次／30秒模型预算。工具由服务端显式列表约束；最终保存重查配置／计划／来源，断开和重试不得绕过权限。
- 独立worker每30秒检查；持久租约45秒、心跳10秒，最多3次尝试与30／60秒重试。任务取消、改期、错过及迟到明确保存；评估最后证据锁和异步写入后再检查租约／取消，旧进程不能写入。
- 无Key保留规则天气、手动图文编辑、所有历史。微信身份／通知仍后置；自动评估及应用内未读已独立实现。目标宿主、真实模型与大陆直连未验证，平台缓存及部署边界仍见[CURRENT](CURRENT.md)。
- 用户手绘图已明确中央双页／单页正文分页、左侧策划案／机位目录、模态Agent拍纸本与独立对话设置；评估／定时设置／反馈／历史在案尾。T08a已实现持久草稿／不可变快照与主动版本保存，并同步Agent、来源、图片引用及保存版评估；UI已按新图实现并通过本地分页／协作验收。精确契约见[实施架构](../ARCHITECTURE.md#t08a-草稿与显式版本契约)。
