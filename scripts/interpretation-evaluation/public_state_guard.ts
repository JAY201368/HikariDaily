/** Public-input guards and spent-call custody; no database or provider imports. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type PublicStateIdentity = {
  configSha256: string;
  knowledgeSha256: string;
};
type Phase = 'before' | 'after';
type GuardCode = 'EVALUATION_PUBLIC_STATE_CHANGED'
  | 'EVALUATION_EXTERNAL_CONTRACT_CHANGED'
  | 'EVALUATION_PUBLIC_STATE_UNAVAILABLE'
  | 'EVALUATION_PUBLIC_STATE_CONTRACT_INVALID';

export type PublicStateCheck = {
  phase: Phase;
  checkedAt: string;
  passed: boolean;
  contractSha256: string | null;
  configSha256: string | null;
  knowledgeSha256: string | null;
  changedFields: ('config' | 'knowledge' | 'contract')[];
  failureCode?: GuardCode;
};

export type InvocationSettlement<T> = {
  kind: 'succeeded';
  result: T;
} | {
  kind: 'failed';
  error: unknown;
};

export class PublicStateGuardError extends Error {
  execution?: unknown;

  constructor(readonly code: GuardCode, readonly phase: Phase) {
    super(code + ':' + phase);
    this.name = 'PublicStateGuardError';
  }
}

const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const valid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function createPublicStateGuard(options: {
  contractPath: string;
  contractSha256: string;
  readState: () => Promise<PublicStateIdentity>;
}) {
  const checks: PublicStateCheck[] = [];

  async function assert(phase: Phase) {
    const entry: PublicStateCheck = {
      phase,
      checkedAt: new Date().toISOString(),
      passed: false,
      contractSha256: null,
      configSha256: null,
      knowledgeSha256: null,
      changedFields: []
    };
    checks.push(entry);
    const fail = (code: GuardCode): never => {
      entry.failureCode = code;
      throw new PublicStateGuardError(code, phase);
    };

    let bytes: Buffer;
    try {
      bytes = readFileSync(options.contractPath);
    } catch {
      return fail('EVALUATION_PUBLIC_STATE_CONTRACT_INVALID');
    }
    entry.contractSha256 = digest(bytes);
    if (entry.contractSha256 !== options.contractSha256) {
      entry.changedFields = ['contract'];
      fail('EVALUATION_EXTERNAL_CONTRACT_CHANGED');
    }

    let expected: PublicStateIdentity;
    try {
      expected = JSON.parse(bytes.toString()).publicState;
    } catch {
      return fail('EVALUATION_PUBLIC_STATE_CONTRACT_INVALID');
    }
    if (!expected || !valid(expected.configSha256) || !valid(expected.knowledgeSha256))
      return fail('EVALUATION_PUBLIC_STATE_CONTRACT_INVALID');

    let actual: PublicStateIdentity;
    try {
      actual = await options.readState();
    } catch {
      return fail('EVALUATION_PUBLIC_STATE_UNAVAILABLE');
    }
    if (!actual || !valid(actual.configSha256) || !valid(actual.knowledgeSha256))
      return fail('EVALUATION_PUBLIC_STATE_UNAVAILABLE');

    // Copy only allowlisted hashes; additional adapter fields never enter audit.
    entry.configSha256 = actual.configSha256;
    entry.knowledgeSha256 = actual.knowledgeSha256;
    if (actual.configSha256 !== expected.configSha256)
      entry.changedFields.push('config');
    if (actual.knowledgeSha256 !== expected.knowledgeSha256)
      entry.changedFields.push('knowledge');
    if (entry.changedFields.length)
      fail('EVALUATION_PUBLIC_STATE_CHANGED');
    entry.passed = true;
    return entry;
  }

  return { checks, assert };
}

export async function guardedInvocation<T>(
  guard: ReturnType<typeof createPublicStateGuard>,
  invoke: () => Promise<T>,
  onSettled: (settlement: InvocationSettlement<T>) => void,
  safeExecution: (settlement: InvocationSettlement<T>) => unknown = () => undefined
): Promise<T> {
  await guard.assert('before');
  let settlement: InvocationSettlement<T>;
  try {
    settlement = { kind: 'succeeded', result: await invoke() };
  } catch (error) {
    settlement = { kind: 'failed', error };
  }

  let captureFailed = false, captureError: unknown;
  try {
    onSettled(settlement);
  } catch (error) {
    captureFailed = true;
    captureError = error;
  }

  // Capture the spent result/error before a post-call mismatch can reject it.
  try {
    await guard.assert('after');
  } catch (error) {
    if (error instanceof PublicStateGuardError)
      error.execution = safeExecution(settlement);
    throw error;
  }
  if (captureFailed)
    throw captureError;
  if (settlement.kind === 'failed')
    throw settlement.error;
  return settlement.result;
}
