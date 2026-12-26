# HikariDaily 后端接口、数据契约与前端接入指南

本文是 SSR、HTTP、公开数据结构与前端接入的主规格。运行时字段由相应路由及 schema 定义。后台模块与持久化见[架构](ARCHITECTURE.md)，产品范围与体验见[需求](../requirement.md)。

---

## 1. 代码边界：替换前端时什么保留、什么可换

项目采用严格的前后端与领域分层。开发新前端时，以下目录属于**后端与共享领域基座**，保持原样即可获得完整气象、天文、晚霞物理计算、AI 共享日刊与私人工作区能力：

| 目录 / 文件 | 职责边界 | 新前端使用方式 |
| --- | --- | --- |
| `src/server/**` | Server-only 网络边界、多源气象抓取与缓存、V3 共享日刊生成管线、Authing/Better Auth 会话、加密模型凭证、PostgreSQL 存储 | **严禁在浏览器端直接导入**（带 `server-only` 保护）；由 RSC、Route Handlers 和独立后台 worker 调用 |
| `src/app/api/**` | 全部正式 HTTP Route Handlers | 保持不变；前端通过同源 `fetch` 调用 |
| `src/domain/**` | 纯确定性领域计算与 Zod Schema：北京时间（`Asia/Shanghai`）、SunCalc 星历、光线/窗口/风险评估、球面单次散射晚霞物理模型、手账计划文档与操作契约 | **前后端同构安全**，前端可直接导入类型、单位常量与纯函数 |
| `src/content/**` | 确定性白话解释（`interpret/`）、光线/反差/通透度文案映射（`journal/wording.ts`）、胶片类型规则（`film-types.ts`）、公共文案安全与免责红线检查（`journal/copy-policy.ts`） | 前端可直接导入辅助词条与文案校验函数 |
| `src/shared/**` | 浏览器安全的共享日刊读取契约（`journal-read.ts`）、V3 编辑部文章结构（`journal-editorial.ts`）、晨/午刊档期计算（`journal-schedule.ts`）、气象元数据可读化（`weather-evidence-notes.ts`） | **新前端核心类型入口**（注意：不要在客户端直接导入 `src/server/journal/generation/contracts.ts`，因其依赖 `node:crypto`） |

### 可直接复用的两套无头（Headless）客户端引擎

若新前端只重做视觉与交互，**强烈建议直接复用**以下两个零 UI 依赖的无头模块，避免重复实现复杂的竞态控制、轮询退避与离线冲突合并：

1. **日刊读取与生命周期控制器**：`src/components/briefing-client/controller.ts`
   - 导出 `BriefingController`、`fetchBriefing`、`fetchLocations`、`readSelection`、`MEMORY_KEY`、`WORKSPACE_INVALIDATION_KEY`。
   - 内置能力：URL `?place=&genre=` 与 `localStorage` 双向同步、首次进入地点的 `POST /api/journal/visit` 独立登记（防 React StrictMode 双挂载误取消）、`preparing/updating` 状态下的有界短轮询（`5s × 12` 次后切回 `60s`）、拍摄窗口起止时刻与北京时间跨零点精准定时重读、30 秒读取超时与请求代次（`generation`）防乱序覆盖、同日瞬时刷新失败保留已读版面（`refreshFailed: true`）。
   - 共享读响应带 `Cache-Control: no-store`。内置控制器的 GET 不附 `cache: "no-store"` 请求选项，以免本地开发时绕过服务端地点 Data Cache。
   - React 接入方式：直接用 `useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)` 订阅状态快照。
2. **拍摄计划本双层存储与能力桥**：`src/components/shooting-planner/storage.ts` + `capabilities.ts`
   - 导出 `PlannerStorage`、`purgePlannerAccount`、`registerPlannerCapabilities`、`getActivePlannerCapabilities`。启用账户同步时自动初始化会话，访客在接近或打开计划本、收录资料时按需初始化。能力桥在当前会话就绪后注册。
   - 内置能力：IndexedDB（`hikari-shooting-planner` v2）本机持久保存、访客（`guest`）与多登录账户（`ownerId`）严格分区、SHA-256 去重原图存储与 `URL.createObjectURL` 水合、900ms 防抖自动上传图片并按 `baseVersion + operationId` 幂等同步至服务端、多窗口本机 `clock` CAS 与多设备 `revision` 冲突合并（`merge()`）、访客草稿一键导入账户（`importGuest()`）。

---

## 2. 动态 SSR 首页入口合同（`src/app/page.tsx`）

首页必须是动态 Node.js Server Component（`export const dynamic = "force-dynamic"; export const runtime = "nodejs";`），直接调用服务端读取器而**不走自身 HTTP 回环请求**：

```tsx
import { GenreSchema } from "../domain/schemas";
import { getBriefing, briefingFailure } from "../server/briefing-service";
import { headers } from "next/headers";
import { registerBriefingNavigation } from "../server/briefing-service/navigation";
```

### 关键执行顺序与规则

1. **先登记真实导航，再读取日刊**：
   - 当 `typeof params.place === "string"` 时，先调用 `await registerBriefingNavigation(params.place, navigationHeaders)`，再调用 `await getBriefing(params.place)`。
   - `registerBriefingNavigation` 识别 `Sec-Fetch-Mode: navigate` 或 `Sec-Fetch-Dest: document`，并排除 RSC 及携带预取头的请求。只有用户真实打开页面才会续期该地点 **72 小时后台活跃窗口**并唤醒后台生成队列；预取或 API 轮询不会误续期。
   - 客户端入口接收 `initialVisitRegistered` 并传入控制器的 `visitRegistered`，避免水合后重复发一次 `/api/journal/visit`。已登记且成功返回的同地点日刊从 `projectedAt` 起算刷新间隔。水合时若已跨过拍摄窗口、刊期或北京时间零点，或已到刷新时间，立即重读。
2. **参数容错**：
   - `params.place === undefined`：未选地点空态（**严禁调用 `getBriefing`**，也不得渲染任何虚构天气数值或单位）。
   - `Array.isArray(params.place)`（如 `?place=a&place=b`）：直接判定 `briefingFailure("INVALID_LOCATION")`，不调用 `getBriefing`。
   - `params.genre`：用 `GenreSchema.safeParse(params.genre)` 解析，非法或缺省统一回退为 `"landscape"`。

---

## 3. 全量 HTTP API 接口清单

日刊、工作区及能力接口通常返回 `{ data, error }`，简报还可附 `journal`。Better Auth 协议、健康探针、个人资料跳转和二进制图片各有独立响应。共享日刊读取、工作区及能力路由显式设置 `Cache-Control: no-store`，地点路由未显式设置该响应头。

> **同源写保护。** 访问登记、Better Auth 登录／退出及启用的工作区写操作执行 `requireSameOrigin`，要求请求头 `Origin` 和请求 URL origin 均等于 `HIKARI_APP_ORIGIN`。不匹配返回 `403 ORIGIN_REJECTED`。非生产未配置时使用 `http://localhost:3000`，生产必须配置。天气／分析是只读 POST，内部 tick 使用 Bearer 鉴权。

### 3.1 公开日刊、天气与地点接口（无需登录）

#### `GET /api/briefing?place=<placeId>`
读取指定地点的当日共享日刊。游客与登录用户返回**完全一致**的公共内容。

- **严格查询参数校验（易踩坑）**：URL 中**只允许出现唯一的 `place` 参数**！如果附带 `genre`、`date`、`lat` 等任何额外 query key，或出现多个 `place`，路由会直接拒绝并返回 `400 INVALID_LOCATION`。`genre` 仅属于前端页面路由状态（`/?place=...&genre=...`），发往 `/api/briefing` 时必须剥离。
- **`place` 格式**：`geonames:<正整数>`（例如上海 `geonames:1796236`）。数字部分最多 16 位且须为 JavaScript 安全整数。
- **响应结构**（通过 `JournalReadEnvelopeSchema` 校验）：
  ```ts
  type JournalReadEnvelope = {
    error: { code: string; message: string } | null;
    journal: SharedJournalRead | null; // 正式共享日刊视图（shared-journal-read-v2）
  };
  ```
- **状态码与错误码映射**：
  - `200`：成功读取（`error: null`，`journal` 非空）。注意：当新地点处于 `journal.status === 'preparing' | 'updating'` 且尚未完成首次气象拉取（`journal.latest === null`）时，`200` 响应中的 `journal.weather.state` 可能为 `'unavailable'`，前端展示准备状态。凌晨数据版和出刊档期使用各自状态说明。
  - `400`：`INVALID_LOCATION`（地点 ID 非法或携带了多余查询参数）。
  - `404`：`LOCATION_NOT_FOUND`（未找到地点或地点不受支持）。
  - `503`：
    - `WEATHER_UNAVAILABLE`：所有气象与空气源均不可用，但**此时 `journal` 仍可能非空并携带有效的 `journal.observer.solar`（本地天文推算的日出日落与蓝金调时刻）及 `journal.weather.interpretation.dataNote`**，前端应在报错同时保留展示太阳时刻表！
    - `LOCATION_UNAVAILABLE` / `BRIEFING_UNAVAILABLE` / `SHARED_STORAGE_UNAVAILABLE`：上游或存储瞬时不可用（客户端可退避重试，同日已有旧数据时应保留旧版面并轻提示）。

#### `POST /api/journal/visit`
客户端切换地点时的显式访问登记与后台生成唤醒入口。

- **请求体**：`{ "placeId": "geonames:1796236" }`。上限 1 KiB，地点数字部分最多 16 位。携带 `Purpose`、`Sec-Purpose` 或 `Next-Router-Prefetch` 的请求返回 `400 INVALID_INPUT`。
- **响应（`202 Accepted`）**：
  ```json
  {
    "data": {
      "placeId": "geonames:1796236",
      "activeUntil": "2026-12-06T10:20:00.000Z",
      "preparing": true
    },
    "error": null
  }
  ```

#### `GET /api/locations?q=<keyword>`
检索中国大陆城市或区县。台北、臺北和 Taipei 匹配独立的台北内置记录。

- **查询参数**：仅允许唯一的 `q` 参数，去除首尾空白后为 2–40 字符（支持中文地名或拼音）。
- **响应（`200 OK`）**：`{ data: Location[], error: null }`（最多 10 条）。
  ```ts
  type Location = {
    id: string;                        // 如 "geonames:1796236"
    name: string;                      // 如 "上海" 或 "黄浦区"
    administrativePath: string[];      // 省/市/区县行政路径
    granularity: "district" | "city";  // 区县级 vs 城市级代表范围（UI 需如实区分，不可把城市级包装为区县实测）
    latitude: number;
    longitude: number;
    timezone: "Asia/Shanghai";
  };
  ```
- **后端内置常驻省会与直辖市 GeoNames ID（可直接做前端快选预设）**：
  - 直辖市常用：`上海 geonames:1796236`、`北京 geonames:1816670`
  - 后端 `PROVINCIAL_CAPITALS` 23 城（持续后台巡检）：`石家庄 1795270`、`太原 1793511`、`沈阳 2034937`、`长春 2038180`、`哈尔滨 2037013`、`南京 1799962`、`杭州 1808926`、`合肥 1808722`、`福州 1810821`、`南昌 1800163`、`济南 1805753`、`郑州 1784658`、`武汉 1791247`、`长沙 1815577`、`广州 1809858`、`海口 1809078`、`成都 1815286`、`贵阳 1809461`、`昆明 1804651`、`西安 1790630`、`兰州 1804430`、`西宁 1788852`、`台北 1668341`（均加 `geonames:` 前缀）。

---

### 3.2 账户身份与会话接口（Authing OIDC + Better Auth）

项目采用托管 Authing OIDC 登录，本地密码登录接口已退役。

| 路由 | 方法 | 用途与契约说明 |
| --- | --- | --- |
| `/api/workspace/auth/session` | `GET` | 查询当前登录账户。未登录返回 `401 UNAUTHORIZED`；已登录返回 `{ data: { id, username, email, deletionStage? }, error: null }`（`deletionStage` 可用于恢复分阶段注销） |
| `/api/auth/sign-in/social` | `POST` | 发起托管登录。请求体：`{ provider: "authing", callbackURL: "<origin>/auth/return", errorCallbackURL: "<origin>/auth/return" }`。返回 `{ url }` 后前端执行 `window.location.assign(url)`。跳转前可将当前浏览 URL 存入 `sessionStorage.setItem("hikari:auth-return", location.href)`，由 `/auth/return` 页面负责跳回并恢复上下文 |
| `/api/auth/callback/authing` | `GET` | Better Auth OIDC 回调入口（浏览器重定向自动经过，前端无需手动 fetch） |
| `/api/auth/error` | `GET` | Better Auth 协议错误入口，由认证流程访问 |
| `/api/auth/sign-out` | `POST` | 退出登录。请求体：`{ callbackURL: "<origin>/auth/return", disableRedirect: true }` |
| `/api/workspace/auth/profile` | `GET` | 已登录用户浏览器直接导航访问，返回 `302` 跳转至托管个人资料中心 |
| `/api/workspace/auth/delete-code` | `POST` | 发送 6 位邮箱注销验证码（限流：60 秒冷却，10 分钟内最多 3 次）。返回 `{ data: { sent: true }, error: null }` |
| `/api/workspace/auth/account` | `DELETE` | 执行永久注销。首次请求体 `{ code: "123456" }`；若返回 `503 DELETE_PENDING`（外部身份或本地清理部分完成），后续重试传 `{}` 继续幂等清理。成功返回 `{ data: { deleted: true }, error: null }`。随后前端调用 `purgePlannerAccount(ownerId)` 清理该账户在本机 IndexedDB 的分区缓存 |
| `/api/workspace/auth/login\|register\|logout` | `POST` | 已退役，返回 `410 AUTH_RETIRED` |
| `/api/workspace/auth/password` | `PUT` | 已退役，返回 `410 AUTH_RETIRED` |

---

### 3.3 拍摄计划本接口（本机离线优先 + 登录账户同步）

计划本文档的可选 `clips` 保存账户内的剪贴夹，导入与同步随整本计划一起处理。`plans[].references[]` 内的 `anchor` 记录正文字段、UTF-16 起止位置及呈现方式，`clipId` 用于查找使用位置。引用持有独立快照，移除剪贴夹中的原件不删除正文或引用。

所有 `/api/workspace/planner*` 接口均要求：
1. 已登录有效会话 Cookie；
2. 携带预期账户 `X-Planner-Owner: <account.id>`。缺该请求头时服务端也接受 `?owner=<account.id>`，内置客户端用它读取图片。预期账户与当前会话不一致时返回 `409 ACCOUNT_CHANGED` 防止多标签切换账号串写。

| 路由 | 方法 | 请求 / 响应说明 |
| --- | --- | --- |
| `/api/workspace/planner` | `GET` | 读取整本云端手账快照：`{ revision: number, operationId: string \| null, notebook: Notebook }` |
| `/api/workspace/planner` | `PUT` | 全量 CAS 保存快照（上限 4 MiB）：`{ baseVersion: number, operationId: UUID, notebook: Notebook }`。必须在所有新增引用图片均已上传后提交，否则返回 `409 IMAGES_PENDING`；版本落后返回 `409 PLANNER_CONFLICT` |
| `/api/workspace/planner/capabilities` | `GET` | 结构化读取账户计划（可选 `?planId=...`），返回计划内容、当前 `version`、`missingFields`（缺失结构化地点/时段/意图路径）与 `identityLinks` |
| `/api/workspace/planner/capabilities` | `POST` | 提交增量结构化操作 `planner-operation-v1`（`plan.create` / `plan.update`，带 `operationId` 幂等重放保护；同 ID 不同内容返回 `OPERATION_ID_REUSED`） |
| `/api/workspace/planner/images/[sha256]` | `PUT` | 上传原始二进制图片（`Content-Type: application/octet-stream`）。路径参数必须是图片字节真实的 64 位小写十六进制 SHA-256；服务端使用 `sharp` 校验格式（仅限 JPEG / PNG / WebP）、单张 ≤ 15 MiB、像素 ≤ 4000 万 |
| `/api/workspace/planner/images/[sha256]?owner=<id>` | `GET` | 读取私有原图二进制流（`Cache-Control: private, no-store`） |

---

### 3.4 私人加密模型、知识检索与增强建议接口

> **产品边界提醒**：公共主页日刊默认直接消费站点统一生成的 `SharedJournalRead`，**绝不在进入主页、聚焦或切换题材时自动触发私人模型生成**。以下接口仅供用户工作台显式配置或显式私人调用使用。

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `/api/workspace/model` | `GET` | 获取当前账户的私人 OpenAI 兼容模型配置视图：`{ configured, version, baseUrl, model, capabilities }`。响应不含凭证 |
| `/api/workspace/model` | `PUT` | 保存前在服务端执行 HTTPS/DNS/TLS 固定校验与文本连通性验证，通过后以独立密钥环 AES-GCM 加密落库。请求体：`{ baseVersion: number, baseUrl: string, model: string, apiKey: string }`。版本冲突返回 `409 VERSION_CONFLICT` |
| `/api/workspace/model` | `DELETE` | 删除已存密钥：`{ baseVersion: number }` |
| `/api/workspace/model/probe` | `POST` | 对已存私人模型执行连通性与能力探测（限流：10 分钟 5 次） |
| `/api/workspace/knowledge?genre=<genre>&query=<q>` | `GET` | 已登录只读检索共享摄影知识库条目，返回 `{ evidence, coverage: "covered" \| "not-covered" }` |
| `/api/workspace/advice/context` | `GET` | 查询账户私人建议可用状态（未登录返回 `401`） |
| `/api/workspace/advice` | `POST` | 显式调用私人模型为当前地点生成七维度摄影讲义（`timing / light / subject / composition / viewpoint / alternative / film`）。请求体：`{ place: "geonames:..." }`（限流：10 分钟 12 次） |

---

### 3.5 Agent / 扩展能力与运维接口

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `/api/capabilities/weather` | `POST` | 确定性气象证据查询能力。请求体：`{ placeId, localDate, range? }`（跨日 range 返回 `400 RANGE_OUTSIDE_LOCAL_DATE` 并给出 `splitDateRange` 提示）。返回 `photography-weather-capability-v1`（含 `WeatherEvidence`、`availability`、`validation`） |
| `/api/capabilities/analysis` | `POST` | 确定性光线 + 机会窗口 + 球面物理晚霞联合分析能力。入参同上，返回 `photography-analysis-capability-v1`（含完整模型与参数版本号） |
| `/api/health` | `GET` | 实例健康检查：`{ ok: true, buildRevision, publicDemo, startedAt }` |
| `/api/internal/journal/tick` | `POST` | 平台定时任务唤醒入口，需 `Authorization: Bearer <HIKARI_JOURNAL_TICK_SECRET>`（服务端配置至少 32 字符）及空对象请求体 `{}`。成功返回 `202`，数据为 `{ accepted: true, workerSignalled }` |

---

## 4. 共享日刊读取契约

`/api/briefing` 与 SSR `getBriefing(place)` 返回同一份 `SharedJournalRead`。版面、仪表、逐时明细、计划本收录和显式私人建议使用同一读取快照。

### 4.1 期次、正文与当前时段
定义于 `src/shared/journal-read.ts` 与 `src/shared/journal-editorial.ts`：

- **每日两刊档期（`src/shared/journal-schedule.ts`）**：
  - `morning`：晨刊（北京时间 `08:00` 检查出刊）
  - `afternoon`：午刊（北京时间 `14:00` 跨档必出新刊）
  - `00:00–07:59` 空白首访仅拉取确定性天气数据版（`data-only`），不提前消耗 AI 出刊。
- **`journal.status` 五种状态机**：
  1. `published`：当期 AI 编辑部日刊已发布（`body.mode === 'ai'`，`body.editorial` 与 `edition` 非空）。
  2. `preparing`：首次访问新地点，后台正在抓取天气或排印首期日刊。
  3. `updating`：跨档或天气实质变化后正在生成新一期。
  4. `data-only`：当前无可用 AI 正文（如 `00:00–07:59`、模型停用（`editorialDisabled: true`） 或生成降级），`body` 仍完整携带全部确定性光线序列、窗口、晚霞与来源数据！
  5. `storage-unavailable`：PostgreSQL 期刊库不可连，`body / projection / observer / modelDetails` 和 `weather` 为 `null`，返回 `503 SHARED_STORAGE_UNAVAILABLE`。有同地点同日的已读版面时可保留并标记刷新失败，否则展示可重试的存储状态。
- **局部补印与后台刷新标志**：
  - `journal.backgroundUpdating === true`：当前展示有效旧期或数据版的同时，后台正在检查或更新。
  - `journal.body.editorial.pendingGenres`：V3 管线支持**头版准入先行出刊**；若某题材专栏仍在同档轻量补印，对应 `chapters[genre]` 为 `null` 且题材名列在 `pendingGenres` 中，前端对该题材回退展示确定性窗口与规则建议并提示“同档补印中”即可。
- **核心子对象职责**：
  - `body.editorial.frontPage`：`headline`（8–42 字头条）、`paragraphs`（2–4 段主笔导语）、`genreHighlights`（风光/人像/街拍三栏头版短评）。
  - `body.editorial.chapters[genre]`：`lead`（导语）、`sections`（2–3 节带小标题正文）、`film`（胶片类型 `彩色负片 | 黑白负片 | 彩色反转片`、感光度 `低感 | 中感 | 较高感` 与选型说明 `note`）。
  - `projection`（实时时间投影）：随每次读取的当前时刻 `projectedAt` 动态划分 `mainWindowIds`（主推未结束窗口）、`waitingWindowIds`（值得等待窗口）、`recordWindowIds`（已结束当日记录），无需重跑 AI 即可保持时态准确。
  - `body.sunset` + `modelDetails.sunset`：自建球面单次散射晚霞物理模型结果，含整体五级等级 `overall.level`（`1..5` 或 `null`）、峰值时刻与方位/仰角扇区 `peak`（`azimuthRange`, `elevationRange`, `at`）、各 `windows[]` 的等待价值 `waitingValue`（`worthwhile | nearby | none | unknown | blocked`）及逐帧方向积分序列 `sequence`。
  - `edition` 只关联仍适用的已发布正文。`recordedEdition` 保留旧期标识与生成／发布时间，应用可用它说明期次状态。
  - `observer`：观察点的原始气象证据序列（`series`）、多源交叉对比差异（`comparisons`）、单源失败详情（`failures`）与星历（`solar`）。

### 4.2 `weather` 中的逐时天气与读数
定义于 `src/shared/journal-read.ts`。日期和当前投影时刻由日刊提供，天文时刻取自 `observer.solar`。

- `hours`（固定长度 24）：严格对齐北京时间当日 `00:00` 至次日 `00:00` 的 24 个整点区间。
  - 每格包含 13 项 `weather` 指标（`temperature`, `humidity`, `weatherCode`, `precipitation`, `precipitationProbability`, `windSpeed`, `windGust`, `windFrom`, `cloudTotal`, `cloudLow`, `cloudMid`, `cloudHigh`, `visibility`）与 3 项 `air` 指标（`pm25`, `pm10`, `referenceAqi`）。
  - **每个指标均为带溯源的 `Metric` 对象**：`{ value: number | null, state: "ok" | "missing" | "stale" | "conflict", sourceIds: string[], notes: string[], alternatives?: { sourceId, value }[] }`。
  - 每格还包含 `light`（太阳阶段 `night | blue | golden | day | unknown`、性质 `direct | diffuse | variable | unknown`、太阳高度角 `altitude`（−90° 至 90°）和方位角 `azimuth`（北 0° 顺时针，小于 360°），角度缺失为 `null`）与 `risks`（`thunderstorm | heavy-rain | strong-wind | air-quality`）。
- `interpretation`：确定性白话解释层，包含天气概括、`periods`（最多 6 个自然时段概括）、`hours[0..23]` 逐时白话短句与四类随身仪器结构化读数 `devices`（`wind / direction / light / weather`）。
- `sources`：上游数据源清单，含 `provider`、`dataset`、`model`、`kind`（`forecast | observation | astronomical`）、`status`（`ok | stale | failed | disabled`）、`issuedAt`（上游起报）、`fetchedAt`（本站获取）、`nativeResolution` 与 `attributionUrl`。

---

## 5. 开发新前端必须遵守的领域与验收硬约束

以下约定适用于各客户端及对应契约检查。

1. **产品时区恒定为北京时间（`Asia/Shanghai`）**
   - 严禁使用依赖浏览器本地时区的 `new Date().getHours()` 或 `toLocaleTimeString()` 直接格式化日刊时间；统一使用 `src/domain/time` 导出的 `shanghaiDate`、`shanghaiIso`、`shanghaiDayBounds` 处理，确保海外或 UTC 容器环境下时刻一致。
2. **正文、天气与来源时钟分别标注，正文用绝对时刻**
   - 界面溯源区须明确区分 **正文生成时间**（`contentGeneratedAt`）、**天气检查时间**（`weatherCheckedAt`）、**各源下载时间**（`fetchedAt`）与**上游起报时间**（`issuedAt`）。逐时读数与版面共用本次读取时间 `journal.projectedAt`。正文叙述统一使用绝对时间（如 `16:22–17:13`）。
3. **缺失数据保持 `null` / `unknown`，严禁造零或混算指标**
   - 缺失值必须明确显示“缺失 / 未记录 / 未知”，绝不能用 `0` 兜底。
   - **空气质量（`US_EPA` AQI / PM2.5）与光学能见度（`m` / `km`）必须独立展示**，严禁互相换算或混为一谈。
   - **晚霞“暂无法判断”（`unknown` / `level: null`）是独立于 1–5 级之外的状态**，严禁渲染成 0 级或最低等级 1 级，也不得将 1–5 级表述为百分比发生概率。
4. **风险与窗口资格共用后端判断**
   - 遵循后端时段 `qualification` 与风险标记。`blocked` 不作户外主推。空气质量提醒独立展示，保留后端已给出的窗口资格。
5. **静态文案与模板严禁任何“防御性免责声明”（验收一票否决红线）**
   - 静态 UI 标签、空态、图注、页脚与回退文案中，**严禁出现**“以现场为准”“仅供参考”“不保证发生”“实际效果取决于现场”“别抱太大期望”等推卸判断的套话（详见 `AGENTS.md`）。
   - 代码中的 `unsuitablePublicText(text)` 负责公开文本校验的一部分。静态文案还需逐条核对语义及实际展示出口。
6. **存量 SSR 契约测试（`tests/contracts/briefing-entrypoints.test.ts` 与 `tests/unit/toolchain.test.ts`）关键锚点**
   - 未选地点（`place === null`）SSR 输出应包含 `"日刊投递登记单"` 与 `"输入城市或区县"`，且不包含任何天气数值单位（`°C`、`μg`、`PM2.5` 等）或已出刊容器 `#newspaper`。
   - 有效日刊 SSR 输出应安全转义一切外部/模型字符串（React JSX 默认安全，切勿将未清洗的源字段塞入 `dangerouslySetInnerHTML`），保留展示 `warnings`（含人工合成演示数据标识）、`US_EPA`、各源 `nativeResolution`、`生成时间` / `数据获取` / `上游发布`、`data-journal-edition`、`aria-label="共享日刊状态"`、`光线时刻 · 天文推算`，并提供 `<noscript>` 重新读取链接与可读摘要。
