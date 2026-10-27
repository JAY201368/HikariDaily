import "server-only";
import type { SourceTarget } from "../../domain/normalization/snapshot";
import { createVercelSourceStore, createVercelSunsetStore } from "../cache/vercel-source-store";
import { readSourceConfig } from "./config";
import { demoSourceSnapshots, demoSunsetField } from "./fixtures";
import { createSourceLoader } from "./loader";
import { createSunsetLoader } from "./sunset";

/** Server-only entry for T07. No client cache bypass or arbitrary upstream configuration. */
export async function loadSources(target: SourceTarget) {
  const config = readSourceConfig();
  const store = config.mode === "live" && config.cacheNamespace ? createVercelSourceStore(config.cacheNamespace) : null;
  const sunsetStore = config.mode === "live" && config.cacheNamespace && config.sunsetEnabled ? createVercelSunsetStore(config.cacheNamespace) : null;
  return createSourceLoader({
    config, store, fixture: demoSourceSnapshots, sunsetFixture: demoSunsetField,
    sunsetLoader: createSunsetLoader({ store: sunsetStore }),
    logger: (event) => console.info(JSON.stringify(event)),
  })(target);
}
export type { LoadedSources, SourceLog } from "./loader";
export { createSourceGraph, SourceGraphState } from "./graph";
export type { SourceLoaderDependencies, SourceGraphRuntime } from "./types";
