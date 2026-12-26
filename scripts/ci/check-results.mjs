import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// A successful runner exit can still mean the PostgreSQL suites were skipped.
const required = [
  'contracts/journal-runtime.test.ts',
  'contracts/journal-generation-store.test.ts',
  'contracts/journal-v3-checkpoints.test.ts',
  'contracts/weather-runtime-postgres.test.ts',
  'unit/journal-store-cache.test.ts',
];
const optIn = new Set(['contracts/weather-runtime-live.test.ts', 'contracts/journal-store-research.test.ts']);

export function checkVitest(reports, publicDemo) {
  const files = new Map();
  let passed = 0;
  for (const report of reports) {
    assert.equal(report.success, true, 'Vitest failed');
    for (const suite of report.testResults) {
      const name = suite.name.split('/tests/').at(-1);
      const cases = suite.assertionResults;
      if (optIn.has(name)) {
        assert(cases.every(item => item.status === 'skipped'), `Unexpected opt-in run: ${name}`);
        continue;
      }
      assert(cases.length && cases.every(item => item.status === 'passed'), `Failed or skipped tests: ${name}`);
      files.set(name, cases);
      passed += cases.length;
    }
  }
  for (const name of required) assert(files.has(name), `Missing PostgreSQL suite: ${name}`);
  if (publicDemo) {
    for (const [name, title] of [
      ['journal-runtime', 'keeps public-demo weather outside the six-city AI list, including existing queued work'],
      ['journal-runtime-http', 'binds public-demo visits to the HTTPS tunnel host and browser origin'],
    ]) {
      assert(files.get(`contracts/${name}.test.ts`)?.some(item => item.title === title), `Missing demo contract: ${title}`);
    }
  }
  return passed;
}

export function checkBrowser(report, list) {
  const count = list.trim().split(/\r?\n/).filter(Boolean).length;
  assert.equal(report.stats.expected, count, 'Every required browser test must pass');
  assert.equal(report.stats.skipped + report.stats.unexpected + report.stats.flaky, 0);
  return count;
}

if (import.meta.main) {
  const [kind, ...paths] = process.argv.slice(2);
  const reports = paths.map(path => JSON.parse(readFileSync(path, 'utf8')));
  assert(['browser', 'vitest'].includes(kind));
  const count = kind === 'browser'
    ? checkBrowser(reports[0], readFileSync('tests/ci/browser.txt', 'utf8'))
    : checkVitest(reports, process.env.REQUIRE_DEMO_CONTRACTS === '1');
  console.log(`${kind}: confirmed ${count} passing tests`);
}
