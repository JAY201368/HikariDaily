# 数据来源与适配边界

客户端数据结构见[后端能力规格](BACKEND_API_AND_CAPABILITIES.md)。本页记录来源、时间语义、适配与缓存边界。

## 正式共享天气

共享日刊和天气／分析能力使用同一个 [增强天气入口](../src/server/providers/weather-evidence/README.md)。GFS 提供观察点天气和分压强层云场，CAMS 分开提供空间气溶胶光学厚度和观察点污染物，IFS 与 MET 提供独立观察点天气。SunCalc 本地计算星历。[晚霞模型](../src/domain/photography/sunset-physics/methods.md)使用 GFS 垂直云场与 CAMS 气溶胶，计算太阳至云和云至观察者的路径。

增强入口使用持久分区、模型元数据回执、加权额度和跨进程租约。MET 依实际 HTTP 缓存规则验证，坐标级共享下载同时保留今天与明天的小时预报，已过小时保留原预报和原时钟。正式天气无法取得的字段保留缺失，来源、时刻、覆盖和验证仍可回查。

## 地点：Open-Meteo Geocoding / GeoNames

地点服务仅在服务器使用固定 HTTPS 主机 `geocoding-api.open-meteo.com` 的 `/v1/search` 和 `/v1/get`。搜索固定 `language=zh`、`countryCode=CN`、`count=10`、JSON；按 ID 解析使用 `geonames:<positive integer>`，请求 `/v1/get?id=…&language=zh`。重定向被拒绝，单次超时 4 秒，无立即重试。用户不能配置主机、坐标、日期、字段或绕开缓存。

公开接口为 `GET /api/locations?q=…`：去首尾空白后 2–40 个 Unicode 字符；仅接受单个 q，拒绝额外参数。返回 `{data: Location[], error:null}`，最多 10 个；无结果是 200 空数组。400 `INVALID_LOCATION`、404 `LOCATION_NOT_FOUND`、503 `LOCATION_UNAVAILABLE` 统一为 `{data:null,error:{code,message}}`。404 由服务器 `resolveLocation` 供 SSR/BriefingService 使用，不另设公开 ID 解析路由。异常内容和上游 reason 不透传。

### 服务范围与粒度

服务端二次检查 `country_code=CN`、GeoNames 官方省级表中的 31 个大陆行政 ID，以及 `Asia/Shanghai` / `Asia/Urumqi` 来源时区；产品输出统一北京时间。普通上游结果按该白名单过滤。台北 `geonames:1668341` 通过独立的固定 GeoNames 记录支持，匹配台北、臺北与 Taipei 三种精确查询。来源保留 `Asia/Taipei`，产品时区仍为 `Asia/Shanghai`。省级名单来源：[GeoNames admin1CodesASCII](https://download.geonames.org/export/dump/admin1CodesASCII.txt)，2026-10-23 实际读取核对。

分类为显式保守白名单，依据 [GeoNames feature codes](https://www.geonames.org/export/codes.html)：PPLC/PPLA/PPLA2/ADM2 → city，PPLA3/ADM3 → district（后者包含区、县及县级市，如五常，不代表所有同级名称都叫“区”）。district 额外要求 admin2 城市上下文。PPL、PPLA4、ADM4、ADMD、村落、历史及未知分类均过滤；不以人口、名称后缀猜测行政级别，也不猜坐标。去重后的行政路径保留省、市和区域文本；同名结果按不同 ID 保留供用户辨认。上游中文翻译缺失时可能保留原名，不能宣称全国行政中文覆盖。

区县无结果时，请搜索并选择所属城市；城市级地点不代表区县精确天气。该说明以 `LOCATION_FALLBACK_NOTE` 导出供界面使用，不会自动替用户选城市。地点粒度与气象网格分辨率分别表达，地点坐标不是气象站实况。

### 缓存和署名

搜索与解析使用 Next 共享 Data Cache，键含适配器版本、操作、语言、国家及实际查询/ID，搜索另含固定数量。重验证 24 小时；缓存保存原始 fetchedAt 毫秒，不因复用改写。业务层拒绝年龄达到 24 小时或异常时间的旧条目，避免 Next 重验证失败无限延长旧值；首次过期请求可能得到 503，后台刷新后可恢复。上游失败不作为成功值缓存。未使用进程内 Map 冒充共享缓存；本机测试不证明生产跨实例缓存和配额保证，发布前仍需验证平台行为。

[Open-Meteo Geocoding 文档](https://open-meteo.com/en/docs/geocoding-api)注明地点数据来自 **GeoNames**。保留 [GeoNames 署名](https://www.geonames.org/)及 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 链接；`LOCATION_ATTRIBUTION` 供来源 UI 使用。[GeoNames 使用说明](https://www.geonames.org/export/)和 [Open-Meteo 条款](https://open-meteo.com/en/terms)需在公开发布时再次核对。数据许可与免费托管服务的非商业用途/额度条件分别适用，本次接入不证明项目用途获准。

### 验证限制

契约测试为人工合成，验证映射、过滤、缓存时限与错误处理，不验证气象准确率或全国覆盖。2026-10-23 独立真实检查结果见 [T03 证据](archive/development-2026-10-26/verification/T03.md)：海淀、五个城市、五常、朝阳和不存在区县；仅代表当前机器通过临时代理可达。没有真实大陆终端、部署缓存或许可审批证据。

## 逐时天气与来源

读端把观察点序列投影到北京时间 24 个小时格。Open-Meteo 的降水累计、降水概率与阵风对应前一个小时，MET 的逐小时降水对应后一个小时。只使用区间匹配的统计字段。当前时段采用值、缺失、数据时效和来源分歧均随日刊返回。参考 AQI 沿用 US EPA 口径，能见度来自独立气象字段。[证据分区与时钟](../src/server/providers/weather-evidence/README.md) · [公开数据结构](BACKEND_API_AND_CAPABILITIES.md#42-weather-中的逐时天气与读数)

- 预报及空间数据使用 Open-Meteo 的 GFS、ECMWF IFS 与 CAMS。数据与来源标识随观测点证据保留。免费托管服务的非商业用途和调用额度按服务条款核对。保留 Open-Meteo、ECMWF 与 Copernicus CAMS 署名及相应数据许可。[预报字段](https://open-meteo.com/en/docs) · [IFS](https://open-meteo.com/en/docs/ecmwf-api) · [空气质量字段](https://open-meteo.com/en/docs/air-quality-api) · [使用条款](https://open-meteo.com/en/terms) · [数据许可](https://open-meteo.com/en/licence)
- MET Locationforecast 提供独立对照。按实际覆盖保留气温、风、湿度、云及逐时降水等来源字段。服务要求真实可联系的使用方身份并遵守缓存时钟。保留 MET Norway 署名及 NLOD 2.0 或 CC BY 4.0 许可链接。[数据模型](https://docs.api.met.no/doc/locationforecast/datamodel.html) · [接口条款](https://api.met.no/doc/TermsOfService) · [MET 数据许可](https://api.met.no/doc/License)
- 边界与原始来源的可追溯性由气象证据保留，晚霞物理结果使用绝对时刻和实际覆盖。旧 IFS 空间云场仍有离线研究记录。[晚霞方法](../src/domain/photography/sunset-physics/methods.md) · [T09 研究对照](../research/interpretation/T09-RESULTS.md)

显式人工天气模式供开发与契约验证使用。人工数据标注来源，正式环境拒绝启用。已核实及待验事项见[当前状态](CURRENT.md)。
