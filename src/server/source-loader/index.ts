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
