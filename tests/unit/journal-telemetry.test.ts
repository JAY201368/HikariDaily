import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { observeBriefing, serializeBriefing, timedRead } from '../../src/server/operations/telemetry';
import { workerResponding } from '../../src/server/operations/runtime';
import { LruCache } from '../../src/server/journal/store/lru';
vi.mock('server-only', () => ({}));

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

it('isolates overlapping requests, records hits and duration, and drops non-public locations and errors', async () => {
    vi.stubEnv('HIKARI_JOURNAL_METRICS', '1');
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const cache = new LruCache<string, string>();
    cache.set('hot', 'private response');
    const api = observeBriefing('api', 'geonames:1796236', async () => {
        await timedRead('readMs', async () => cache.get('hot'));
        return serializeBriefing(() => Response.json({private: 'private response'}));
    });
    await expect(observeBriefing('ssr', 'private location', async () => {
        cache.get('cold');
        throw Error('private failure');
    })).rejects.toThrow('private failure');
    await api;
    expect(log.mock.calls).toHaveLength(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
    const events = log.mock.calls.map(([s]) => JSON.parse(s));
    expect(events).toContainEqual(expect.objectContaining({surface: 'ssr', placeId: null, status: 500, cacheHits: 0, cacheReads: 1}));
    expect(events).toContainEqual(expect.objectContaining({
        surface: 'api', status: 200, cacheReads: 1, cacheHits: 1, readMs: expect.any(Number), serializeMs: expect.any(Number),
    }));
});

it('probes the worker without a wake and detects shutdown', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'hk-'));
    const path = join(dir, 'w.sock');
    let command = '';
    const server = createServer(socket => socket.once('data', data => {
        command = data.toString().trim();
        socket.end();
    }));
    try {
        expect(await workerResponding(path)).toBe(false);
        await new Promise<void>(resolve => server.listen(path, resolve));
        expect(await workerResponding(path)).toBe(true);
        expect(command).toBe('ping');
        await new Promise<void>(resolve => server.close(() => resolve()));
        expect(await workerResponding(path)).toBe(false);
    } finally {
        if (server.listening) server.close();
        await rm(dir, {recursive: true, force: true});
    }
});
