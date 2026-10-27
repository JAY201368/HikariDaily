/** Independent process test only. No HTTP page, Next server, real upstream, or production fallback. */
import { runAssessmentWorker } from "../../../src/server/workspace/assessment-worker";
import { closeDatabase } from "../../../src/server/workspace/db";
import { assessmentFacts, assessmentTransport } from "./assessment-runtime";
const database = process.env.HIKARI_TEST_DATABASE_URL;
if (process.env.NODE_ENV === "production" || !database || process.env.HIKARI_DATABASE_URL !== database || !/test/i.test(new URL(database).pathname)) throw new Error("Explicit isolated assessment test database required");
try { await runAssessmentWorker({ once: true, facts: assessmentFacts, transport: assessmentTransport }); }
finally { await closeDatabase(); }
