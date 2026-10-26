# 当前架构

本页描述当前源码的模块关系；产品目标见 [需求](../requirement.md)，详细约定见 [规格](../spec.md)。依赖版本由 [package.json](../package.json) 与锁文件决定。

## 数据流

```text
页面 /api/locations /api/briefing
  → 服务端地点解析与源加载
  → 多源归一化 → 太阳计算 → 摄影规则 → 中文解释
  → 同一份 Briefing
  → 报纸 / 选时仪表 / 三题材手册 / 数据与出处
```

SSR 直接调用简报服务，不请求自己的 HTTP API；规则结论每次按传入的当前时间生成，不持久缓存。

## 定位源码

| 职责 | 入口 |
| --- | --- |
| 动态 SSR、参数和页面状态 | [src/app/page.tsx](../src/app/page.tsx)、[API](../src/app/api/) |
| 同一份简报组装、错误信封、整体数据状态 | [briefing-service](../src/server/briefing-service/) |
| GFS / MET / CAMS / 地点固定端点与输入校验 | [providers](../src/server/providers/) |
| 源级时效、并发预算、条件请求和降级 | [source-loader](../src/server/source-loader/)、[cache](../src/server/cache/) |
| Zod 契约和类型、北京时间、标准化与太阳 | [domain](../src/domain/) |
| 光线、风险、切片评分、推荐和晚霞机会 | [photography](../src/domain/photography/) |
| 白话解释、时态、分档及胶片内容 | [content](../src/content/)、[interpret](../src/content/interpret/) |
| URL/记忆、刷新、跨日及迟到请求控制 | [controller.ts](../src/components/briefing-client/controller.ts) |
| React 宿主、Briefing 映射、原生物件动作与出处表 | [prototype-frontend](../src/components/prototype-frontend/) |
| 正式全局样式 | [globals.css](../src/app/globals.css) |

前端来自原型移植后的独立实现：React 管理宿主与请求状态，原生 runtime 管理物件子树、动作与销毁；adapter 安全生成文本与详情，sources-view 组织来源表和单项依据。正式应用不加载 `prototype/data.js`、`solar.js` 或原型全局变量。

## 必须保持的语义

- `src/server/` 是 server-only 网络边界；固定主机和参数，不接收任意 URL。`domain` / `content` 通过显式输入计算，不自行请求网络或读取系统时钟。前端消费结果，不另算一套摄影结论。
- `Briefing` 当前 `schemaVersion="2"`，规则 `photo-rules-v0.2`。精确公开结构由 [schemas](../src/domain/schemas/) 定义，包括服务端生成的 `interpretation`。调整版本和阈值时同步规格及有意义的回归证据。
- 产品日固定为北京时间24格，按绝对时刻对齐来源。Open-Meteo 前一小时累计与 MET 后一小时累计分别处理；缺失为 null，来源、时间、单位、冲突、旧值和备用值保留。
- 逐源风险在主值选择后仍保留；主推荐资格独立于评分。冻雨、强阵风、L=0 等资格与几何地平线切片契约见 [规格第6节](../spec.md#6-摄影计算与内容生成)，不能用高分覆盖。
- 预报、天文计算与经验推断分开；AQI 不换算能见度，光线解释不伪装测光值，晚霞五级不表示概率。未知独立于最低等级。

## 缓存与故障

地点使用 Next Data Cache；气象使用可替换的 `SharedSourceStore`。Vercel 适配器隔离在单个模块，只有显式配置及运维验证声明满足时才创建 SDK 客户端。默认无共享缓存，GFS/CAMS 可直接请求并标明降级，MET 关闭；`shared-configured` 只是配置事实。

地点24小时、源15分钟重验证；失败旧值最多保留原始获取时间起3小时且覆盖目标日。缓存命中或304不刷新 `fetchedAt`。单源4秒、聚合6秒，单次请求不立即重试；遵守 Expires 和 Retry-After。真实共享、配额和 SDK 回退的限制见 [CURRENT](CURRENT.md)，精确实现说明见 [来源技术细节](data-sources.md)。

未选地点不生成天气；部分来源失败保留其他内容；整体天气不可用可保留太阳计算并返回明确故障。客户端中止旧请求并检查代次，按可见性、15分钟与北京时间跨日刷新。
