import "server-only";
import { resolveLocation } from "../providers/geocoding";
import { createSharedBriefingService } from "./shared-service";
import { createGenerationStore } from "../journal/generation/store";
import { createJournalReader } from "../journal/reader";
import { wakeJournalWorker } from "../journal/runtime/wake";

/** SSR and API read one current shared edition; only the worker fetches weather. */
export const getBriefing = createSharedBriefingService({ clock: Date.now, resolveLocation,
  reader: createJournalReader(createGenerationStore({ now: () => new Date() }), { wake: async () => { await wakeJournalWorker(); } }),
});
export { createSharedBriefingService } from "./shared-service";
export { createBriefingService, briefingFailure } from "./service";
export type { BriefingResult } from "./service";
export { createBriefingGraph, createBriefingGraphBuilder } from "./graph";
export type { BriefingCapabilities, BriefingDependencies, GenreAdviceInput, SummaryInput } from "./contracts";
