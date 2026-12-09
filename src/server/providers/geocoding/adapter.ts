/**
 * 文件作用：地理编码模块的兼容入口，汇集已拆分的地名解析、输入、缓存和诊断接口。
 *
 * 模块调用关系：
 * - 上游调用方：briefing-service 的 navigation 与 shared-service 从此读取地点 ID 校验。
 * - 下游依赖：转出 metadata、input、normalization、upstream、provider、types、cache 和 diagnostics。
 */
import "server-only";

/** Compatibility surface. Each implementation module owns one provider responsibility. */
export { GEOCODING_VERSION, LOCATION_CACHE_SECONDS, LOCATION_FALLBACK_NOTE, LOCATION_ATTRIBUTION } from "./metadata";
export { parseLocationQuery, parseLocationId } from "./input";
export { normalizeLocation } from "./normalization";
export { createLocationUpstream } from "./upstream";
export { createLocationProvider } from "./provider";
export type { LocationCacheEntry, LocationLoader } from "./types";
export { createCachedLocationLoader, createMemoryLocationStore } from "./cache";
export type { LocationCacheStore } from "./cache";
export type { GeocodingDiagnosticEvent } from "./diagnostics";
