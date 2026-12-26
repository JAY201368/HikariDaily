import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { checkBrowser, checkVitest } from '../../scripts/ci/check-results.mjs';

function results() {
  const suite = (name, status = 'passed') => ({
    name: `/checkout/tests/${name}.test.ts`, assertionResults: [{ status }],
  });
  return [
    { success: true, testResults: [
      suite('contracts/journal-runtime'), suite('contracts/journal-generation-store'),
      suite('contracts/journal-v3-checkpoints'), suite('unit/journal-store-cache'),
      suite('contracts/weather-runtime-live', 'skipped'), suite('contracts/journal-store-research', 'skipped'),
    ] },
    { success: true, testResults: [suite('contracts/weather-runtime-postgres')] },
  ];
}

test('CI requires the isolated database and rejects a fallback before migration', () => {
  for (const url of ['', 'postgres://localhost/hikari', 'postgres://example.invalid/hikari_test']) {
    const run = spawnSync('bash', ['scripts/ci/workspace.sh'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HIKARI_TEST_DATABASE_URL: url, HIKARI_DATABASE_URL: 'postgres://localhost/ignored' },
    });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /HIKARI_TEST_DATABASE_URL|requires a local PostgreSQL test database/);
  }
});

test('a green test process cannot hide skipped PostgreSQL cases or missing demo checks', () => {
  assert.equal(checkVitest(results(), false), 5);
  assert.throws(() => checkVitest(results().slice(0, 1), false), /Missing PostgreSQL suite/);
  assert.throws(() => checkVitest(results(), true), /Missing demo contract/);
  const skipped = results();
  skipped[0].testResults[0].assertionResults.push({ status: 'skipped' });
  assert.throws(() => checkVitest(skipped, false), /Failed or skipped/);
  const broken = results();
  broken[1].success = false;
  assert.throws(() => checkVitest(broken, false), /Vitest failed/);
});

test('renamed and skipped browser tests cannot silently reduce coverage', () => {
  const report = { stats: { expected: 2, skipped: 0, unexpected: 0, flaky: 0 } };
  assert.equal(checkBrowser(report, 'first\nsecond\n'), 2);
  assert.throws(() => checkBrowser(report, 'first\nsecond\nmissing\n'));
  report.stats.skipped++;
  assert.throws(() => checkBrowser(report, 'first\nsecond\n'));
});
