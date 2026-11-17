/** Isolated local container smoke. No live weather, provider call, or real auth. */
import { Pool } from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
const url = process.env.HIKARI_TEST_DATABASE_URL;
if (!url || process.env.HIKARI_DATABASE_URL !== url || !/test/i.test(new URL(url).pathname))
    throw Error('Explicit isolated test database required');
const finalOnly = process.argv.includes('--final');
const dir = process.env.HIKARI_JOURNAL_RUNTIME_EVIDENCE_DIR;
if (!dir) throw Error('HIKARI_JOURNAL_RUNTIME_EVIDENCE_DIR required');
await mkdir(dir, { recursive: true });
const id = randomUUID().replaceAll('-', '').slice(0, 12);
const schema = `t10_container_${id}`;
const name = `hikari-journal-t10-${id}`;
const volume = `${name}-data`;
const envPath = resolve(dir, `container-${id}.env`);
const admin = new Pool({ connectionString: url });
const commands: string[][] = [];
const report: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    image: 'hikaridaily-journal:t10',
    schema,
    volume,
    providerCalls: 0,
    realCredentials: false,
};
const run = (args: string[]) => {
    commands.push(['docker', ...args]);
    const r = spawnSync('docker', args, {
        encoding: 'utf8',
        timeout: 60000,
        maxBuffer: 1024 * 1024,
    });
    if (r.status !== 0)
        throw Error(`docker ${args[0]} failed: ${r.stderr ?? r.error?.message ?? ''}`);
    return r.stdout.trim();
};
let container = false;
let createdVolume = false;
try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    const { readdir } = await import('node:fs/promises');
    const migrations = new URL('../src/server/workspace/migrations/', import.meta.url);
    const p = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
    try {
        for (const file of (await readdir(migrations))
            .filter((f) => /^\d+_[\w-]+\.sql$/.test(f))
            .sort())
            await p.query(await readFile(new URL(file, migrations), 'utf8'));
    } finally {
        await p.end();
    }
    const containerUrl = new URL(url);
    containerUrl.hostname = 'host.docker.internal';
    containerUrl.searchParams.set('options', `-c search_path=${schema}`);
    const secret = randomUUID() + randomUUID();
    await writeFile(
        envPath,
        `HIKARI_DATABASE_URL=${containerUrl.href}\nHIKARI_JOURNAL_PINNED_PLACE_IDS=[]\nHIKARI_JOURNAL_TICK_SECRET=${secret}\nHIKARI_JOURNAL_APP_ORIGIN=http://127.0.0.1:3000\nHIKARI_APP_ORIGIN=http://127.0.0.1:3000\n`,
        { mode: 0o600 },
    );
    run(['volume', 'create', volume]);
    createdVolume = true;
    run([
        'run',
        '-d',
        '--name',
        name,
        '-p',
        '127.0.0.1:3107:3000',
        '--env-file',
        envPath,
        '--mount',
        `type=volume,source=${volume},target=/data`,
        'hikaridaily-journal:t10',
    ]);
    container = true;
    const tick = async (auth = true) =>
        fetch('http://127.0.0.1:3107/api/internal/journal/tick', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                ...(auth ? { authorization: `Bearer ${secret}` } : {}),
            },
            body: '{}',
            signal: AbortSignal.timeout(3000),
        });
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
        try {
            if ((await tick(false)).status === 401) {
                ready = true;
                break;
            }
        } catch {}
        await new Promise((r) => setTimeout(r, 1000));
    }
    if (!ready) throw Error('Next did not become ready');
    if (!finalOnly)
        report.nativeVersion = run([
            'exec',
            '--user',
            '1000',
            name,
            '/usr/local/bin/hikari-codex',
            '--version',
        ]);
    report.processes = run(['top', name, '-eo', 'pid,user,args']);
    if (!finalOnly) {
        const permissions = run([
            'exec',
            '--user',
            '1000',
            name,
            'python3',
            '-c',
            `import os,stat,json,fcntl;from pathlib import Path;p=Path('/data/codex-auth/auth.json');p.write_text('{"syntheticSmokeMarker":"${id}"}');os.chmod(p,0o600);f=p.open();fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB);print(json.dumps({'directories':[{"path":x,"mode":oct(stat.S_IMODE(os.stat(x).st_mode)),"uid":os.stat(x).st_uid} for x in ['/data/journal','/data/codex-auth']],"authMode":oct(stat.S_IMODE(p.stat().st_mode)),"flock":True}))`,
        ]);
        report.volumePermissions = JSON.parse(permissions);
    } else
        report.reusedBoundaries = {
            file: 'container-smoke.json',
            sha256: createHash('sha256')
                .update(await readFile(resolve(dir, 'container-smoke.json')))
                .digest('hex'),
            checks: ['native CLI', 'private volume permissions', 'flock', 'restart persistence'],
        };
    const acknowledged = await tick();
    report.tick = { status: acknowledged.status, body: await acknowledged.json() };
    if (acknowledged.status !== 202) throw Error('Authenticated tick failed');
    await new Promise((r) => setTimeout(r, 1500));
    const probe = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
    try {
        report.wake = (
            await probe.query(
                "SELECT wake_requested_at,acknowledged_at FROM journal_runtime_control WHERE id='worker'",
            )
        ).rows;
    } finally {
        await probe.end();
    }
    report.idleCron = run([
        'run',
        '--rm',
        '--network',
        `container:${name}`,
        '--env-file',
        envPath,
        'hikaridaily-journal:t10',
        'node',
        '--conditions=react-server',
        '--import',
        'tsx',
        'scripts/journal-worker-cron.ts',
    ]);
    // Pending durable wake makes the short cron perform an actual protected tick.
    const due = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
    try {
        await due.query(
            "UPDATE journal_runtime_control SET acknowledged_at=NULL WHERE id='worker'",
        );
    } finally {
        await due.end();
    }
    report.dueCron = run([
        'run',
        '--rm',
        '--network',
        `container:${name}`,
        '--env-file',
        envPath,
        'hikaridaily-journal:t10',
        'node',
        '--conditions=react-server',
        '--import',
        'tsx',
        'scripts/journal-worker-cron.ts',
    ]);
    report.missingPinnedCron = run([
        'run',
        '--rm',
        '--network',
        `container:${name}`,
        '--env-file',
        envPath,
        '-e',
        'HIKARI_JOURNAL_PINNED_PLACE_IDS=["geonames:1668341"]',
        'hikaridaily-journal:t10',
        'node',
        '--conditions=react-server',
        '--import',
        'tsx',
        'scripts/journal-worker-cron.ts',
    ]);
    if (
        JSON.parse(String(report.idleCron)).due !== false ||
        JSON.parse(String(report.dueCron)).status !== 202 ||
        JSON.parse(String(report.missingPinnedCron)).status !== 202
    )
        throw Error('Cron due/drift contract failed');
    if (!finalOnly) {
        run(['restart', '--time', '10', name]);
        await new Promise((r) => setTimeout(r, 2000));
        const preserved = run([
            'exec',
            '--user',
            '1000',
            name,
            'node',
            '-e',
            `process.stdout.write(require('fs').readFileSync('/data/codex-auth/auth.json','utf8'))`,
        ]);
        if (preserved !== `{"syntheticSmokeMarker":"${id}"}`) throw Error('Volume content changed');
        report.persistedAfterRestart = true;
    }
    report.resources = run(['stats', '--no-stream', '--format', '{{json .}}', name]);
    const files = [
        'src/server/journal/store/runtime.ts',
        'src/server/journal/reader/applicability.ts',
        'src/server/journal/scheduler/queue.ts',
        'src/server/journal/scheduler/eligibility.ts',
        'src/server/journal/places/index.ts',
        'src/server/journal/runtime/preparation.ts',
        'src/server/journal/runtime/http.ts',
        'src/server/journal/runtime/wake.ts',
        'src/server/journal/generation/store.ts',
        'src/server/journal/generation/contracts.ts',
        'src/server/journal/generation/service.ts',
        'src/server/journal/generation/quantity-contracts.ts',
        'src/server/journal/generation/quantity-protocol.ts',
        'src/server/journal/generation/validation.ts',
        'src/server/workspace/migrations/025_journal_runtime.sql',
        'src/server/journal/store/index.ts',
        'src/server/journal/store/recovery.ts',
        'src/server/journal/reader/index.ts',
        'src/server/journal/scheduler/index.ts',
        'scripts/journal-worker.ts',
        'scripts/journal-worker-cron.ts',
        'scripts/journal-worker-supervisor.py',
    ];
    report.fileSha256 = await Promise.all(
        files.map(async (path) => ({
            path,
            host: createHash('sha256')
                .update(await readFile(path))
                .digest('hex'),
            container: run(['exec', name, 'sha256sum', `/app/${path}`]).split(' ')[0],
        })),
    );
    if (
        (
            report.fileSha256 as {
                host: string;
                container: string;
            }[]
        ).some((row) => row.host !== row.container)
    )
        throw Error('Host/image runtime source differs');
    report.status = 'passed';
} catch (error) {
    report.status = 'failed';
    report.error = (error as Error).message;
    process.exitCode = 1;
} finally {
    if (container) {
        try {
            report.logs = run(['logs', name]);
        } catch {}
        try {
            run(['rm', '-f', name]);
        } catch {}
    }
    if (createdVolume) {
        try {
            run(['volume', 'rm', volume]);
        } catch {}
    }
    await rm(envPath, { force: true });
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
    report.finishedAt = new Date().toISOString();
    report.commands = commands;
    await writeFile(
        resolve(dir, finalOnly ? 'container-final-smoke.json' : 'container-smoke.json'),
        JSON.stringify(report, null, 2),
    );
    console.log({
        status: report.status,
        report: resolve(dir, finalOnly ? 'container-final-smoke.json' : 'container-smoke.json'),
        error: report.error,
    });
}
