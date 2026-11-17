import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  createPublicStateGuard, guardedInvocation, type PublicStateIdentity
} from '../../scripts/interpretation-evaluation/public_state_guard';

const configSha256 = 'a'.repeat(64),
  knowledgeSha256 = 'b'.repeat(64),
  identity = { configSha256, knowledgeSha256 };
const directories: string[] = [];

function fixture(readState: () => Promise<PublicStateIdentity>) {
  const directory = mkdtempSync(resolve(tmpdir(), 'hikari-public-guard-'));
  directories.push(directory);
  const path = resolve(directory, 'public-contract.json');
  writeFileSync(path, JSON.stringify({ publicState: identity }));
  const sha = createHash('sha256').update(readFileSync(path)).digest('hex');
  return { path, guard: createPublicStateGuard({ contractPath: path, contractSha256: sha, readState }) };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('T09 public-input custody around each invocation', () => {
  it.each(['config', 'knowledge'] as const)('rejects a changed %s before dispatch', async field => {
    const changed = { ...identity, [field + 'Sha256']: 'c'.repeat(64) },
      read = vi.fn(async () => changed);
    const { guard } = fixture(read),
      invoke = vi.fn(async () => ({ usage: 7 })),
      capture = vi.fn();
    await expect(guardedInvocation(guard, invoke, capture)).rejects.toMatchObject({
      code: 'EVALUATION_PUBLIC_STATE_CHANGED', phase: 'before'
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(guard.checks[0].changedFields).toEqual([field]);
  });

  it.each(['config', 'knowledge'] as const)('keeps the spent result before rejecting a post-call %s change', async field => {
    const sequence: string[] = [],
      read = vi.fn(async () => {
        sequence.push(read.mock.calls.length === 1 ? 'before' : 'after');
        return read.mock.calls.length === 1 ? identity : { ...identity, [field + 'Sha256']: 'd'.repeat(64) };
      });
    const { guard } = fixture(read),
      result = { output: 'private-output-marker', usage: { totalTokens: 17 } },
      capture = vi.fn(() => { sequence.push('capture'); });
    const invoke = vi.fn(async () => {
      sequence.push('invoke');
      return result;
    });
    let caught: unknown;
    try {
      await guardedInvocation(guard, invoke, capture, settlement =>
        settlement.kind === 'succeeded' ? { usage: settlement.result.usage } : null);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: 'EVALUATION_PUBLIC_STATE_CHANGED', phase: 'after', execution: { usage: { totalTokens: 17 } }
    });
    expect(capture).toHaveBeenCalledExactlyOnceWith({ kind: 'succeeded', result });
    expect(sequence).toEqual(['before', 'invoke', 'capture', 'after']);
    expect(JSON.stringify(caught) + JSON.stringify(guard.checks)).not.toContain('private-output-marker');
  });

  it('checks after a provider error and preserves the original error once', async () => {
    const read = vi.fn(async () => identity),
      { guard } = fixture(read),
      original = Object.assign(new Error('synthetic-provider-failure'), { execution: { usage: null } }),
      capture = vi.fn();
    await expect(guardedInvocation(guard, async () => { throw original; }, capture)).rejects.toBe(original);
    expect(read).toHaveBeenCalledTimes(2);
    expect(capture).toHaveBeenCalledExactlyOnceWith({ kind: 'failed', error: original });
    expect(guard.checks.map(check => check.passed)).toEqual([true, true]);
  });

  it('retains spent failure metadata when knowledge changes after the failed request', async () => {
    let calls = 0;
    const { guard } = fixture(async () => ++calls === 1 ? identity : { ...identity, knowledgeSha256: 'e'.repeat(64) });
    const original = { code: 'synthetic-provider-error', execution: { usage: { totalTokens: null } } },
      capture = vi.fn();
    await expect(guardedInvocation(guard, async () => { throw original; }, capture, settlement =>
      settlement.kind === 'failed' ? (settlement.error as typeof original).execution : null))
      .rejects.toMatchObject({ phase: 'after', execution: { usage: { totalTokens: null } } });
    expect(capture).toHaveBeenCalledExactlyOnceWith({ kind: 'failed', error: original });
  });

  it('rejects a modified contract without consulting live state or dispatching', async () => {
    const read = vi.fn(async () => identity),
      { guard, path } = fixture(read),
      invoke = vi.fn(async () => true);
    writeFileSync(path, JSON.stringify({ publicState: { ...identity, configSha256: 'f'.repeat(64) } }));
    await expect(guardedInvocation(guard, invoke, () => { })).rejects.toMatchObject({
      code: 'EVALUATION_EXTERNAL_CONTRACT_CHANGED', phase: 'before'
    });
    expect(read).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps the spent result when the contract file changes during the request', async () => {
    const { guard, path } = fixture(async () => identity),
      capture = vi.fn();
    await expect(guardedInvocation(guard, async () => {
      writeFileSync(path, JSON.stringify({ publicState: { ...identity, configSha256: 'f'.repeat(64) } }));
      return { usage: 19 };
    }, capture, settlement => settlement.kind === 'succeeded' ? { usage: settlement.result.usage } : null))
      .rejects.toMatchObject({
        code: 'EVALUATION_EXTERNAL_CONTRACT_CHANGED', phase: 'after', execution: { usage: 19 }
      });
    expect(capture).toHaveBeenCalledExactlyOnceWith({ kind: 'succeeded', result: { usage: 19 } });
    expect(guard.checks[1].changedFields).toEqual(['contract']);
  });

  it('redacts extra adapter data and underlying credential errors', async () => {
    const secret = 'synthetic-credential-do-not-print',
      read = vi.fn(async () => ({ ...identity, credential: secret }));
    const { guard } = fixture(read),
      capture = vi.fn();
    expect(await guardedInvocation(guard, async () => true, capture)).toBe(true);
    expect(JSON.stringify(guard.checks)).not.toContain(secret);
    const broken = fixture(async () => { throw Error(secret); }).guard;
    let caught: unknown;
    try {
      await broken.assert('before');
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'EVALUATION_PUBLIC_STATE_UNAVAILABLE' });
    expect(String(caught) + JSON.stringify(broken.checks)).not.toContain(secret);
  });
});
