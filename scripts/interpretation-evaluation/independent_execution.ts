/** Prevent independent readers from using a live worktree after parameter freeze. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function validateFrozenExecutionIdentity(input: {
  declaredRoot: string | null;
  currentRoot: string;
  moduleRoot: string;
  manifestBytes: Buffer;
  freezeSha256: string;
}) {
  if (!input.declaredRoot
    || input.declaredRoot !== input.currentRoot
    || input.declaredRoot !== input.moduleRoot)
    throw Error('INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT');

  const identity = createHash('sha256').update(input.manifestBytes).digest('hex'),
    manifest = JSON.parse(input.manifestBytes.toString());
  if (basename(input.declaredRoot) !== identity
    || manifest.version !== 't09-execution-snapshot-v1'
    || manifest.parameterFreezeSha256 !== input.freezeSha256)
    throw Error('INDEPENDENT_EXECUTION_SNAPSHOT_BINDING_CHANGED');
}

export function assertIndependentExecution(freezeSha256: string) {
  const declared = process.env.HIKARI_EVALUATION_SNAPSHOT_ROOT;
  if (!declared || !existsSync(resolve(declared, 'snapshot-manifest.json')))
    throw Error('INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT');
  validateFrozenExecutionIdentity({
    declaredRoot: realpathSync(declared),
    currentRoot: realpathSync(process.cwd()),
    moduleRoot: realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..')),
    manifestBytes: readFileSync(resolve(declared, 'snapshot-manifest.json')),
    freezeSha256
  });
}
