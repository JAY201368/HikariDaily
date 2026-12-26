import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

function localRequest(path) {
  return fetch(`http://127.0.0.1:3000${path}`, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
}

export async function checkDemo(revision, request = localRequest) {
  // Retry only while Next is starting. A wrong response is a failed check.
  const deadline = Date.now() + 45_000;
  let health;
  while (!health) {
    try {
      health = await request('/api/health');
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED' || Date.now() >= deadline) throw error;
      await delay(500);
    }
  }
  assert.equal(health.status, 200);
  const status = await health.json();
  assert.equal(status.ok, true);
  assert.equal(status.buildRevision, revision);
  assert.equal(status.publicDemo, true);
  assert.equal(status.webOnly, true);
  const home = await request('/');
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /header-location/);
  assert.doesNotMatch(html, /header-account|workspace-account-dialog/);
  for (const path of ['/api/auth/get-session', '/api/workspace/auth/session', '/api/workspace/planner', '/auth/return']) {
    const response = await request(path);
    assert.equal(response.status, 404, `${path} must be disabled in the demo`);
  }
}

if (import.meta.main) await checkDemo(process.argv[2]);
