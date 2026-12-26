import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkDemo } from '../../scripts/release/check-demo.mjs';
import { imageIdentity } from '../../scripts/release/image-identity.mjs';

test('verify the saved manifest and config against either local image ID without Buildx metadata', () => {
  const files = new Map();
  const blob = value => {
    const body = Buffer.from(JSON.stringify(value));
    const hash = createHash('sha256').update(body).digest('hex');
    files.set(`blobs/sha256/${hash}`, body);
    return `sha256:${hash}`;
  };
  const config = blob({ architecture: 'amd64' });
  const manifest = blob({ config: { digest: config } });
  const read = name => files.get(name);
  files.set('index.json', JSON.stringify({ manifests: [{ digest: manifest }] }));
  for (const imageId of [manifest, config]) {
    assert.deepEqual(imageIdentity(read, imageId), { manifest, config, imageId });
  }
  assert.throws(() => imageIdentity(read, 'unrelated'), /differs/);
  files.set(`blobs/sha256/${config.slice(7)}`, '{}');
  assert.throws(() => imageIdentity(read, manifest));
  files.set('index.json', '{"manifests":[]}');
  assert.throws(() => imageIdentity(read, manifest), /Expected one image/);
});

test('the demo candidate must match the dispatch and contain the full tested commit', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'hikari-candidate-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const commit = () => {
    git('-c', 'user.name=CI', '-c', 'user.email=ci@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'test');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'codex/public-demo-singapore');
  const source = commit();
  const candidate = commit();
  const script = fileURLToPath(new URL('../../scripts/release/verify-source.sh', import.meta.url));
  const verify = (revision, sha = candidate, ref = 'refs/heads/codex/public-demo-singapore') =>
    spawnSync('bash', [script], {
      cwd, env: { ...process.env, SOURCE_SHA: revision, GITHUB_REF: ref, GITHUB_SHA: sha },
    }).status;
  assert.equal(verify(source), 0);
  assert.equal(verify('HEAD'), 1);
  assert.equal(verify(source, source), 1);
  assert.equal(verify(source, candidate, 'refs/heads/main'), 1);
  const future = commit();
  git('checkout', '-q', '--detach', candidate);
  assert.equal(verify(future), 1);
});

test('the isolated image must match the requested build and keep accounts closed', async () => {
  const revision = '1'.repeat(40);
  const status = { ok: true, publicDemo: true, webOnly: true, buildRevision: revision };
  const probe = async (path, response) => {
    const request = async url => {
      if (url === path) return response;
      if (url === '/api/health') return Response.json(status);
      if (url === '/') return new Response('<button class="header-location"></button>');
      return new Response(null, { status: 404 });
    };
    await checkDemo(revision, request);
  };
  await probe();
  await assert.rejects(probe('/api/health', Response.json({ ...status, buildRevision: 'wrong' })));
  await assert.rejects(probe('/api/health', Response.json({ ...status, webOnly: false })));
  await assert.rejects(probe('/', new Response('<header class="header-location header-account"></header>')));
  await assert.rejects(probe('/api/workspace/planner', Response.json({})));
});
