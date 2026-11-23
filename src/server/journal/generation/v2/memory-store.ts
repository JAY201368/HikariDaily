import { assertPublicJson, digest } from '../../store/contracts';
import { JOURNAL_V2_LIMITS } from './contracts';
import type {
    JournalCheckpointStore, JournalV2Checkpoint, JournalV2CheckpointMutation, JournalV2ItemCheckpoint, JournalV2RunIdentity,
    JournalV2RunCheckpoint,
} from './checkpoint-port';

export function emptyV2Usage() {
    return {calls: 0, inputTokens: null, cachedInputTokens: null, outputTokens: null, providerMs: 0, unknownUsageCalls: 0};
}

type MemoryRun = {run: JournalV2RunCheckpoint; items: Map<string, JournalV2ItemCheckpoint>};
type Options = {
    now?: () => number;
    verifyAuthority?: (identity: JournalV2RunIdentity) => void;
};

/** Durable for the lifetime of the test adapter. The callback emulates the current claim's authority. */
export class MemoryJournalCheckpointStore implements JournalCheckpointStore {
    private readonly runs = new Map<string, MemoryRun>();
    private readonly identities = new Map<string, string>();
    private readonly now: () => number;

    constructor(private readonly options: Options = {}) {
        this.now = options.now ?? Date.now;
    }

    async open(input: Parameters<JournalCheckpointStore['open']>[0]): Promise<JournalV2Checkpoint> {
        this.options.verifyAuthority?.(input.identity);
        const identityKey = digest(input.identity);
        const current = this.runs.get(this.identities.get(identityKey) ?? '');
        if (current && ['running', 'assembled', 'failed'].includes(current.run.progress.status)) return this.snapshot(current);
        if (this.runs.has(input.proposedRunId) || !Number.isFinite(Date.parse(input.deadlineAt)))
            throw new Error('JOURNAL_V2_INVALID_OPEN');
        const inserted: MemoryRun = {
            run: {
                runId: input.proposedRunId, identity: structuredClone(input.identity), deadlineAt: input.deadlineAt, version: 1,
                progress: {status: 'running', frozenAnalysis: null, technicalRetriesUsed: 0, retryNotBeforeAt: null, fallbackSectionIds: [], usage: emptyV2Usage()},
            },
            items: new Map(),
        };
        this.runs.set(inserted.run.runId, inserted);
        this.identities.set(identityKey, inserted.run.runId);
        return this.snapshot(inserted);
    }

    async load(runId: string): Promise<JournalV2Checkpoint | null> {
        const current = this.runs.get(runId);
        return current ? this.snapshot(current) : null;
    }

    async compareAndSwap(runId: string, {run, items = []}: JournalV2CheckpointMutation) {
        const current = this.runs.get(runId);
        if (!current) return 'conflict';
        this.options.verifyAuthority?.(current.run.identity);
        if (this.now() >= Date.parse(current.run.deadlineAt)) throw new Error('JOURNAL_V2_DEADLINE');
        if (new Set(items.map(change => change.next.itemKey)).size !== items.length) return 'conflict';
        const {version, progress} = current.run;

        const writes = items.map(({expectedVersion, next}) => {
            assertPublicJson(next);
            const previous = current.items.get(next.itemKey);
            const before = expectedVersion ?? 0;
            if (previous && (previous.kind !== next.kind || previous.groupId !== next.groupId))
                throw new Error('JOURNAL_V2_ITEM_IDENTITY');
            return {
                matches: (previous?.version ?? null) === expectedVersion,
                applied: previous?.version === before + 1 && digest(previous) === digest({...next, version: before + 1}),
                next: {...structuredClone(next), version: before + 1},
            };
        });
        const canWrite = (!run || run.expectedVersion === version) && writes.every(row => row.matches);
        if (!canWrite) {
            const alreadyApplied = (!run || version === run.expectedVersion + 1 && digest(progress) === digest(run.next)) &&
                writes.every(row => row.applied);
            return alreadyApplied ? 'already-applied' : 'conflict';
        }
        if (run) {
            assertPublicJson(run.next);
            if (progress.frozenAnalysis && digest(progress.frozenAnalysis) !== digest(run.next.frozenAnalysis) ||
                run.next.technicalRetriesUsed < progress.technicalRetriesUsed ||
                run.next.technicalRetriesUsed > JOURNAL_V2_LIMITS.technicalRetries)
                throw new Error('JOURNAL_V2_RUN_IMMUTABLE');
            current.run = {...current.run, version: version + 1, progress: structuredClone(run.next)};
        }
        for (const write of writes) current.items.set(write.next.itemKey, write.next);
        return 'written';
    }

    private snapshot(current: MemoryRun): JournalV2Checkpoint {
        return structuredClone({run: current.run, items: [...current.items.values()]});
    }
}
