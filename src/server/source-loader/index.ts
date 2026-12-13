/**
 * 文件作用：组装独立的天气证据加载器，按运行配置接入共享缓存，并汇集增强证据与地点级加载接口。
 *
 * 模块调用关系：
 * - 上游调用方：当前业务源码和脚本无直接导入方，生产调用方直接引用 place-evidence 等实现。
 * - 下游依赖：config 与 evidence 组装加载流程，cache 下的 Vercel、PostgreSQL 和 MET 存储模块提供缓存，evidence-service、place-evidence、validation 提供转出接口。
 */
import "server-only";
import { createPostgresMetForecastStore } from "../cache/met-forecast-store";
import { createPostgresEvidenceStore } from "../cache/postgres-source-store";
import { createVercelEvidenceStore } from "../cache/vercel-source-store";
import { readSourceConfig } from "./config";
import { createWeatherEvidenceLoader } from "./evidence";
import type { WeatherEvidenceRequest } from "./evidence";
import type { WeatherEvidence } from "../../domain/schemas/evidence";

export { createWeatherEvidenceLoader } from "./evidence";
export type { WeatherEvidenceRequest, WeatherEvidenceDependencies } from "./evidence";
export { createWeatherEvidenceService, loadWeatherEvidenceWithValidation } from "./evidence-service";
export type { ValidatedWeatherEvidence, WeatherEvidenceServiceDependencies } from "./evidence-service";
export { loadPlaceWeatherEvidence } from "./place-evidence";
export type { PlaceWeatherEvidenceRequest, WeatherAvailability } from "./place-evidence";
export { WeatherValidationSchema } from "./validation";
export type { WeatherValidation, SourceValidation, MetadataIdentity, MetadataValidation, WeatherRuntimeError } from "./validation";

/** Resolved targets only; no arbitrary endpoint, credential or cache-bypass input. */
export async function loadWeatherEvidence(request: WeatherEvidenceRequest): Promise<WeatherEvidence> {
  const config = readSourceConfig();
  const postgres = config.mode === "live" && config.cache === "postgres" && process.env.HIKARI_DATABASE_URL;
  const store = config.mode !== "live" ? null : config.cacheNamespace ? createVercelEvidenceStore(config.cacheNamespace) : postgres ? createPostgresEvidenceStore() : null;
  return createWeatherEvidenceLoader({ config, store, metStore: postgres ? createPostgresMetForecastStore() : null })(request);
}
