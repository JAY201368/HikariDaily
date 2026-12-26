import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// Check the single-platform image we ship. Buildx metadata fields vary by driver.
export function imageIdentity(read, imageId) {
  function blob(digest) {
    assert.match(digest, /^sha256:[0-9a-f]{64}$/);
    const body = read(`blobs/sha256/${digest.slice(7)}`);
    assert.equal(`sha256:${createHash('sha256').update(body).digest('hex')}`, digest);
    return JSON.parse(body);
  }
  const { manifests } = JSON.parse(read('index.json'));
  assert.equal(manifests.length, 1, 'Expected one image in the candidate archive');
  const manifest = manifests[0].digest;
  const config = blob(manifest).config.digest;
  blob(config);
  // The containerd and classic stores can expose different IDs for the same image.
  assert(imageId === manifest || imageId === config, 'The archive differs from the tested image');
  return { manifest, config, imageId };
}

if (import.meta.main) {
  const [, , archive, imageId] = process.argv;
  const read = name => execFileSync('tar', ['-xOf', archive, name]);
  console.log(JSON.stringify(imageIdentity(read, imageId)));
}
