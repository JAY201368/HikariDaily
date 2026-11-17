/** Parameter/source checks precede any independent-label access. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertIndependentExecution } from './independent_execution';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function assertFrozenParameters() {
  const research = resolve('research/interpretation'),
    path = resolve(research, 'evaluation/parameter-freeze.json');
  const bytes = readFileSync(path),
    frozen = JSON.parse(bytes.toString()),
    identity = digest(bytes);
  if (identity !== readFileSync(resolve(research, 'evaluation/parameter-freeze.sha256'), 'utf8').trim().split(/\s+/)[0])
    throw Error('FREEZE_SEAL_CHANGED');
  if (frozen.executionSnapshotRequired)
    assertIndependentExecution(identity);

  for (const [name, expected] of Object.entries({ ...frozen.sealedFiles, ...frozen.t03FrozenFiles }))
    if (digest(readFileSync(resolve(research, name))) !== expected)
      throw Error('FROZEN_RESEARCH_CHANGED:' + name);
  for (const [name, expected] of Object.entries(frozen.sourceFiles))
    if (digest(readFileSync(resolve(name))) !== expected)
      throw Error('FROZEN_SOURCE_CHANGED:' + name);
  return frozen;
}
