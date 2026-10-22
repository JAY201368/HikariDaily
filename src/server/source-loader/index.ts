import "server-only";
import type { SourceTarget } from "../../domain/normalization/snapshot";
import { createVercelSourceStore } from "../cache/vercel-source-store";
import { readSourceConfig } from "./config";
import { demoSourceSnapshots } from "./fixtures";
import { createSourceLoader } from "./loader";

/** Server-only entry for T07. No client cache bypass or arbitrary upstream configuration. */
export async function loadSources(target: SourceTarget) {
  const config = readSourceConfig();
  const store = config.mode === "live" && config.cacheNamespace ? createVercelSourceStore(config.cacheNamespace) : null;
  return createSourceLoader({
    config, store, fixture: demoSourceSnapshots,
    logger: (event) => console.info(JSON.stringify(event)),
  })(target);
}
export type { LoadedSources, SourceLog } from "./loader";
