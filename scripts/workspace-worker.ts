import { runAssessmentWorker } from "../src/server/workspace/assessment-worker";
import { closeDatabase } from "../src/server/workspace/db";
const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGTERM", stop); process.once("SIGINT", stop);
try { await runAssessmentWorker({ once: process.argv.includes("--once"), signal: controller.signal }); }
catch { console.error("Workspace worker failed; verify database, migrations and worker configuration"); process.exitCode = 1; }
finally { process.removeListener("SIGTERM", stop); process.removeListener("SIGINT", stop); await closeDatabase(); }
