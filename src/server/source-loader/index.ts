import "server-only";
import type { SourceTarget } from "../../domain/normalization/snapshot";
import { createPostgresMetForecastStore } from "../cache/met-forecast-store";
import { createPostgresEvidenceStore, createPostgresSourceStore, createPostgresSunsetStore } from "../cache/postgres-source-store";
import { createVercelEvidenceStore, createVercelSourceStore, createVercelSunsetStore } from "../cache/vercel-source-store";
import { readSourceConfig } from "./config";
import { demoSourceSnapshots, demoSunsetField } from "./fixtures";
import { createSourceLoader } from "./loader";
import { createSunsetLoader } from "./sunset";

import { createWeatherEvidenceLoader } from "./evidence";
import type { WeatherEvidenceRequest } from "./evidence";
import type { LoadedSources } from "./types";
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

type EnhancedSourceOptions = Omit<WeatherEvidenceRequest, "target">;
export function loadSources(target: SourceTarget): Promise<LoadedSources>;
export function loadSources(target: SourceTarget, evidence: EnhancedSourceOptions): Promise<LoadedSources & { evidence: WeatherEvidence }>;
/** Existing SSR calls retain the four/six second path. Enhanced loading is explicit. */
export async function loadSources(target: SourceTarget, evidence?: EnhancedSourceOptions) {
  const config = readSourceConfig();
  const postgres = config.mode === "live" && config.cache === "postgres" && process.env.HIKARI_DATABASE_URL;
  const store = config.mode !== "live" ? null : config.cacheNamespace
    ? createVercelSourceStore(config.cacheNamespace)
    : postgres ? createPostgresSourceStore() : null;
  const sunsetStore = config.mode !== "live" || !config.sunsetEnabled ? null : config.cacheNamespace
    ? createVercelSunsetStore(config.cacheNamespace)
    : postgres ? createPostgresSunsetStore() : null;
  const legacy = createSourceLoader({
    config, store, metStore: postgres ? createPostgresMetForecastStore() : null, fixture: demoSourceSnapshots, sunsetFixture: demoSunsetField,
    sunsetLoader: createSunsetLoader({ store: sunsetStore }),
    logger: (event) => console.info(JSON.stringify(event)),
  })(target);
  if (!evidence) return legacy;
  const [loaded, enhanced] = await Promise.all([legacy, loadWeatherEvidence({ ...evidence, target })]);
  return { ...loaded, evidence: enhanced };
}
export type { LoadedSources, SourceLog } from "./loader";
export { createSourceGraph, SourceGraphState } from "./graph";
export type { SourceLoaderDependencies, SourceGraphRuntime } from "./types";
