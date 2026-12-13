/**
 * 文件作用：集中定义地理编码来源版本、缓存时限、回落说明与来源署名。
 *
 * 模块调用关系：
 * - 上游调用方：geocoding/cache 与 provider 使用常量，adapter 和 geocoding/index 转出元数据。
 * - 下游依赖：无内部模块依赖。
 */
import "server-only";

export const GEOCODING_VERSION = "geocoding-v2-taipei";
export const LOCATION_CACHE_SECONDS = 86_400;
export const LOCATION_FALLBACK_NOTE = "区县无结果时，请搜索并选择所属城市。";
export const LOCATION_ATTRIBUTION = {
  provider: "Open-Meteo Geocoding", dataset: "GeoNames",
  url: "https://www.geonames.org/", licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
} as const;
