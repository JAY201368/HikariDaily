# 数据来源与适配边界

## 地点：Open-Meteo Geocoding / GeoNames（T03）

地点服务仅在服务器使用固定 HTTPS 主机 `geocoding-api.open-meteo.com` 的 `/v1/search` 和 `/v1/get`。搜索固定 `language=zh`、`countryCode=CN`、`count=10`、JSON；按 ID 解析使用 `geonames:<positive integer>`，请求 `/v1/get?id=…&language=zh`。重定向被拒绝，单次超时 4 秒，无立即重试。用户不能配置主机、坐标、日期、字段或绕开缓存。

公开接口为 `GET /api/locations?q=…`：去首尾空白后 2–40 个 Unicode 字符；仅接受单个 q，拒绝额外参数。返回 `{data: Location[], error:null}`，最多 10 个；无结果是 200 空数组。400 `INVALID_LOCATION`、404 `LOCATION_NOT_FOUND`、503 `LOCATION_UNAVAILABLE` 统一为 `{data:null,error:{code,message}}`。404 由服务器 `resolveLocation` 供后续 SSR/BriefingService 使用，本卡未新增公开 ID 解析路由。异常内容和上游 reason 不透传。

### 服务范围与粒度

服务端二次检查 `country_code=CN`、GeoNames 官方省级表中的 31 个大陆行政 ID，以及 `Asia/Shanghai` / `Asia/Urumqi` 来源时区；产品输出统一北京时间。香港、澳门、台湾及未知省级行政 ID 不接纳。省级名单来源：[GeoNames admin1CodesASCII](https://download.geonames.org/export/dump/admin1CodesASCII.txt)，2026-10-23 实际读取核对。

分类为显式保守白名单，依据 [GeoNames feature codes](https://www.geonames.org/export/codes.html)：PPLC/PPLA/PPLA2/ADM2 → city，PPLA3/ADM3 → district（后者包含区、县及县级市，如五常，不代表所有同级名称都叫“区”）。district 额外要求 admin2 城市上下文。PPL、PPLA4、ADM4、ADMD、村落、历史及未知分类均过滤；不以人口、名称后缀猜测行政级别，也不猜坐标。去重后的行政路径保留省、市和区域文本；同名结果按不同 ID 保留供用户辨认。上游中文翻译缺失时可能保留原名，不能宣称全国行政中文覆盖。

区县无结果时，请搜索并选择所属城市；城市级地点不代表区县精确天气。该说明以 `LOCATION_FALLBACK_NOTE` 导出供后续 UI 使用，不会自动替用户选城市。地点粒度与未来气象网格分辨率分别表达，地点坐标不是气象站实况。

### 缓存和署名

搜索与解析使用 Next 共享 Data Cache，键含适配器版本、操作、语言、国家及实际查询/ID，搜索另含固定数量。重验证 24 小时；缓存保存原始 fetchedAt 毫秒，不因复用改写。业务层拒绝年龄达到 24 小时或异常时间的旧条目，避免 Next 重验证失败无限延长旧值；首次过期请求可能得到 503，后台刷新后可恢复。上游失败不作为成功值缓存。未使用进程内 Map 冒充共享缓存；本机测试不证明生产跨实例缓存和配额保证，发布前仍需验证平台行为。

[Open-Meteo Geocoding 文档](https://open-meteo.com/en/docs/geocoding-api)注明地点数据来自 **GeoNames**。保留 [GeoNames 署名](https://www.geonames.org/)及 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 链接；`LOCATION_ATTRIBUTION` 供未来来源 UI 使用。[GeoNames 使用说明](https://www.geonames.org/export/)和 [Open-Meteo 条款](https://open-meteo.com/en/terms)需在公开发布时再次核对。数据许可与免费托管服务的非商业用途/额度条件分别适用，本次接入不证明项目用途获准。

### 验证限制

契约测试为人工合成，验证映射、过滤、缓存时限与错误处理，不验证气象准确率或全国覆盖。2026-10-23 独立真实检查结果见 [T03 证据](verification/T03.md)：海淀、五个城市、五常、朝阳和不存在区县；仅代表当前机器通过临时代理可达。没有真实大陆终端、部署缓存或许可审批证据。

## 天气与空气质量（T04，待主agent验收）

本节为已实现的服务端内部适配接口；尚未接入网页或 BriefingService。天气不读取 prototype fixture，不做共享缓存或调度。本地测试样例均为人工合成。三源固定 ID／版本如下；服务商、数据集和模型分别保存，不能把两个 Open-Meteo 接口称为两个独立天气模型。

| 模块导出 | source.id / adapterVersion | 模型与固定端点 |
| --- | --- | --- |
| `fetchGfs` / `parseGfs` | `open-meteo-gfs` / `gfs-v1` | `gfs_seamless`；`https://api.open-meteo.com/v1/forecast` |
| `fetchMet` / `parseMet` | `met-norway` / `met-complete-v1` | Locationforecast complete，全球 ECMWF 经 MET 处理；`https://api.met.no/weatherapi/locationforecast/2.0/complete` |
| `fetchCams` / `parseCams` | `open-meteo-cams` / `cams-global-v1` | `cams_global`；`https://air-quality-api.open-meteo.com/v1/air-quality` |

### 供 T05／T06／T07 复用的内部接口

`src/domain/normalization/snapshot.ts` 导出 `SourceSnapshotSchema`、推导类型 `SourceSnapshot` / `SourceHour` / `SourceTarget`、`SOURCE_IDS` / `ADAPTER_VERSIONS`。不修改 T02 的公开 Briefing schema。

```ts
type SourceTarget = {
  locationId: string; localDate: string; latitude: number; longitude: number;
};
// 实际 TS 类型由 Zod 推导；以下为形状说明。
type SourceSnapshot = {
  source: Source; adapterVersion: string; target: SourceTarget;
  grid: { latitude: number; longitude: number } | null;
  hours: { start: string; end: string; weather: Weather; air: Air }[]; // 严格24格
  semantics: Record<string, {
    upstreamField: string; unit: string;
    timing: "instant" | "preceding-hour" | "following-hour"; notes: string[];
  }>;
  notes: string[];
};
```

`weather` / `air` 复用公开字段及 `Metric`。标准单位不改变：温度°C、湿度/云/概率%、风m/s、来向北0°顺时针、降水mm、能见度m、污染物μg/m³、指数US_EPA；`semantics.unit` 保留上游原单位字符串（如 MET `celsius`，CAMS `USAQI`）。`grid` 单独保存实际网格坐标；不能把地点 ID 精度等同于气象网格或站点观测。

三个 `fetch*` 接受已由服务端地点解析得到的 `SourceTarget` 和可选 `{fetcher,clock,signal}`，不从客户端收任意URL。MET 另收 `{userAgent,ifModifiedSince}`。`clock` 只在成功读完响应时生成实际 `fetchedAt`；`parse*(body,target,fetchedAt)` 可单独运行纯响应校验映射。源失败或禁用时保留24格且值均null、fetchedAt=null。Open-Meteo 未提供模型发布时间，issuedAt=null；MET仅使用 `meta.updated_at`，不以获取时间冒充发布时间。

返回 `ProviderResult`（定义于 `src/server/providers/shared/values.ts`）：

- `{kind:"snapshot",snapshot,http}`：已完成 Zod 结构和字段校验。
- `{kind:"not-modified",http}`：304，不产生新快照、不刷新 fetchedAt。T05 必须结合原缓存处理；没有原缓存不能当作成功数据。
- `{kind:"unavailable",snapshot,http,code}`：稳定原因代码与 failed/disabled 来源。异常栈和上游 reason 不透传。

`http={status,expires,lastModified,retryAfter}`，全部可null，原始头供 T05 按时钟解释。源模块不重试、不睡眠、不维护 Map 缓存；T05 负责 Expires 等待、If-Modified-Since／304、Retry-After、共享缓存、过期≤3h和覆盖范围检查。`normalizeSources` 接受的 stale 已经过上述可用性判断，不能独自承担缓存寿命验证。版本、模型、字段集合、目标日期、时区、四位小数请求坐标均可供 T05 构建缓存键。坐标截断至最多四位小数。

所有源通过 `shared/http.ts` 的固定端点枚举请求；HTTPS、拒绝重定向、`cache:no-store`、单次4秒 AbortController 预算覆盖响应体，调用者 signal 可取消；JSON/网络/超时/HTTP错误分别稳定编码。上游JSON不记录到日志，MET联系方式不返回公开元数据。该层不开放代理路由。

### 小时语义与校验

[Forecast 官方字段文档](https://open-meteo.com/en/docs)于2026-10-23核对：`temperature_2m`、`relative_humidity_2m`、`weather_code`、`wind_speed_10m`、`wind_direction_10m`、总云和低/中/高云、`visibility` 均按小时起点读取；`precipitation`、`precipitation_probability`、`wind_gusts_10m` 是此前一小时的累计／概率／最大值。请求固定北京时间、unixtime（UTC秒）、两天、m/s、GFS；按绝对epoch匹配，后三字段使用下一时间戳。当天23时仅读取次日00补完整区间，次日其他小时不进入结果。缺下一整点则保留null，不借邻小时补值。

响应坐标、时区/offset、时间单位和严格递增整点轴先校验；字段数组长度不一致则该字段全日缺失，绝不截断或按错位数组拼接。缺单位／未知单位、数值字符串、非有限数、负降水/风/能见度/污染物、百分比超0–100、未知天气码均null并附原因。温度采用−100至70°C防错范围；风向360归北0，超0–360缺失。无依据的上限不用于过滤强风、降水或AQI危险值。

[MET 数据模型](https://docs.api.met.no/doc/locationforecast/datamodel.html)和[JSON格式](https://docs.api.met.no/doc/ForecastJSON.html)于2026-10-23核对：瞬时温湿风云从 `instant.details` 读；本小时累计仅用 `next_1_hours.details.precipitation_amount`。没有 next_1_hours 时缺失，不拆 next_6_hours。全球文档未承诺概率/阵风/能见度，本适配器这些能力保持缺失；真实大陆覆盖尚未实测。MET低/中/高云仅作为该源独立输入保留。

天气符号依据 [MET 官方符号库](https://github.com/metno/weathericons)显式映射：晴0、少云1、局部云2、阴3、雾45；雨61/63/65、阵雨80/81/82、雪71/73/75、雪阵雨85/86，雷暴家族95。合法时段后缀仅移除 day/night/polartwilight；未知符号为missing。MET非原生WMO数据，此为近似分类并带说明，不能据此增加精度。已知 sleet（雨夹雪）在既有公开WMO集合中没有等价类型，保留缺失和原因，避免错标为冻雨。

[Air Quality 官方文档](https://open-meteo.com/en/docs/air-quality-api)于2026-10-23核对 `pm2_5` / `pm10` / `us_aqi`，CAMS global约45km、原生3小时；保存“模型小时序列，含插值”说明。参考AQI明确US_EPA；指数可能超过500，不做500封顶。不从指数推浓度或能见度，不把单小时PM值套中国AQI，不把API小时输出称为原生小时观测。

### 合并与风险边界

`normalizeSources(target,snapshots)` 是纯函数，拒绝目标地点/日期/坐标不一致及重复source ID，输出 `NormalizedDay={target,sources,hours}`。24格按epoch取源；源failed/disabled无贡献。主源有效优先，不求平均。主源缺字段仅以 MET 实际提供的兼容字段回退，notes标明回退和原缺失；备用无阵风、概率、能见度时不补。分层云在合并主值中保持主源；MET层云仍可通过riskInputs独立读取，不能与GFS拼成晚霞条件。

严格使用spec阈值：温差≥5°C、平均风差≥4m/s、总云差≥30个百分点，或一源降水≥1mm另一源≤0.1mm。达到阈值保留主值、`alternatives`和分歧说明，不把不同高度定义的层云互判冲突。状态遵循missing/stale/conflict/ok；参与比较源为stale时分歧仍写notes。

每小时额外保留 `riskInputs: {source,weather,air}[]`（每个可用源各一份），供 T06 **先逐源判风险**，不能只看合并主值；备用源雷暴/强风/强雨不得被正常主值覆盖。`primaryWeather` 严格保留GFS原字段及state，供晚霞取低/中/高云、能见度、降水；主分层缺失仍null，不能改用MET。总云/降水多源分歧可从合并weather查看，供T06限级。T04本身不生成摄影结论或风险文案。

### 身份、许可和当前限制

MET无真实可联系项目标识则 `MET_IDENTITY_REQUIRED` / disabled，不发请求。`validMetUserAgent` 仅做语法/常见placeholder拒绝，不能验证联系方式真实归属；部署者须提供并核实真实身份。测试中的 `.invalid` 联系方式仅用于注入的mock fetch，永不发送到真实端点。T04不读取或写入环境配置，不伪造MET身份。

[MET条款](https://api.met.no/doc/TermsOfService)及[许可](https://api.met.no/doc/License)于2026-10-23核对：识别项目和联系入口、遵守Expires、条件请求、四位小数坐标及署名；数据一般为NLOD2.0 / CC BY4.0，需保留“Data from MET Norway”、源和许可链接。文档查阅不证明本项目身份/用途已获核实。[Open-Meteo条款](https://open-meteo.com/en/terms)的免费非商业与服务额度条件仍独立于数据许可，公开部署前重新检查；CAMS需同时署名 Copernicus CAMS 和 Open-Meteo，保留[数据许可](https://open-meteo.com/en/licence)链接。不能因本地可访问或fixture通过宣称全国覆盖、准确度、用途许可或部署配额通过。

当前官方Forecast表明确97为强雷暴；主agent完成变更控制后，T04获授权最小扩充WeatherCodeSchema支持97，T06雷暴集合随之纳入97。其他未知码仍missing，未改变其他公开字段或schema版本。MET天气图标旧文档URL404、猜测的variables页不可达，改用以上官方数据模型和符号仓库；不把失败页面当字段证据。独立live脚本及结果见 [T04证据](verification/T04.md)。
