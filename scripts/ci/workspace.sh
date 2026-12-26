#!/usr/bin/env bash
# Use only an explicitly provisioned, fresh local PostgreSQL service. Never load .env.
set -euo pipefail
: "${HIKARI_TEST_DATABASE_URL:?Set HIKARI_TEST_DATABASE_URL to an empty local test database}"
unset HIKARI_DATABASE_URL HIKARI_WEATHER_LIVE_PROBE HIKARI_JOURNAL_RESEARCH_MEASURE
reports=$(mktemp -d)
trap 'rm -rf "$reports"' EXIT

node --conditions=react-server --import tsx --input-type=module <<'NODE'
import { getPool, closeDatabase } from './src/server/workspace/db.ts';
import { migrate } from './src/server/workspace/migrate.ts';
const url = URL.parse(process.env.HIKARI_TEST_DATABASE_URL);
if (!url || !['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || !/^\/[\w-]*test[\w-]*$/i.test(url.pathname) || url.search || url.hash) {
    throw Error('CI requires a local PostgreSQL test database without connection overrides');
}
process.env.HIKARI_DATABASE_URL = url.href;
try {
    const tables = await getPool().query("SELECT 1 FROM pg_tables WHERE schemaname='public' LIMIT 1");
    if (tables.rowCount) throw Error('CI requires an empty public schema');
    await migrate();
    console.log('Fresh PostgreSQL migration passed');
} finally {
    await closeDatabase();
}
NODE

# test:workspace binds the app URL to the test DB. The weather suite deliberately
# rejects that alias, so run it separately with only the isolated test URL.
weather=tests/contracts/weather-runtime-postgres.test.ts
pnpm test:workspace --exclude "$weather" --reporter=default --reporter=json --outputFile.json="$reports/workspace.json"
pnpm exec vitest run "$weather" --reporter=default --reporter=json --outputFile.json="$reports/weather.json"
node scripts/ci/check-results.mjs vitest "$reports/workspace.json" "$reports/weather.json"
