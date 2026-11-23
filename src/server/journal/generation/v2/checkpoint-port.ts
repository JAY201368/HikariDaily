import type {
    AIAnalysisV2, EditorialGroupId, EditorialPlan, JournalV2ReviewProgress, JournalV2Usage,
    JOURNAL_V2_PROTOCOL, RationaleId, RationalePayload, ReviewDiagnostic, ReviewFinding, SectionDraft,
} from './contracts';

/** The store is bound to a current claim. Lease and authority checks are supplied by the adapter. */
export type JournalV2RunIdentity = Readonly<{
    jobId: string;
    placeId: string;
    localDate: string;
    generationVersion: number;
    evidenceId: string;
    configVersion: number;
    knowledgeDigest: string;
    protocolVersion: typeof JOURNAL_V2_PROTOCOL;
}>;

export type JournalV2FrozenAnalysis = {
    briefDigest: string;
    analysis: AIAnalysisV2;
    editorialPlan: EditorialPlan;
    stablePrefixDigest: string;
};
export type JournalV2RunProgress = {
    status: 'running' | 'assembled' | 'completed' | 'failed' | 'superseded';
    frozenAnalysis: JournalV2FrozenAnalysis | null;
    technicalRetriesUsed: number;
    /** Shared provider cooldown reserved with a technical retry; retained across claims. */
    retryNotBeforeAt: string | null;
    fallbackSectionIds: string[];
    usage: JournalV2Usage;
};
export type JournalV2RunCheckpoint = Readonly<{
    runId: string;
    identity: JournalV2RunIdentity;
    deadlineAt: string;
    version: number;
    progress: JournalV2RunProgress;
}>;

export type JournalV2CheckpointIssue = {
    code: string;
    fieldPath: (string | number)[];
    finding: ReviewFinding | null;
    reviewDiagnostic?: ReviewDiagnostic;
};
export type JournalV2ItemState = 'PENDING' | 'ACCEPTED' | 'REPAIR_PENDING' | 'FALLBACK_READY' | 'FAILED';
type ItemMeta = {
    state: JournalV2ItemState;
    /** Logical content revision, stable across state updates for the same content. */
    revision: number;
    repairCount: number;
    contentDigest: string | null;
    issues: JournalV2CheckpointIssue[];
    lastModel: string | null;
    lastUsage: Omit<JournalV2Usage, 'calls' | 'unknownUsageCalls'> | null;
};
export type JournalV2Item = ItemMeta & (
    | {kind: 'analysis'; itemKey: 'analysis'; groupId: null; payload: null}
    | {kind: 'analysis'; itemKey: RationaleId; groupId: null; payload: RationalePayload}
    | {kind: 'section'; itemKey: `section:${string}`; groupId: EditorialGroupId; payload: SectionDraft | null}
    | {kind: 'review'; itemKey: `review:${EditorialGroupId | 'cross-group'}`; groupId: EditorialGroupId | null; payload: JournalV2ReviewProgress}
);
export type JournalV2ItemCheckpoint = JournalV2Item & {
    /** Storage CAS version. Increases on each write, including proof and state updates. */
    version: number;
};
export type RationaleCheckpoint = Extract<JournalV2ItemCheckpoint, {itemKey: RationaleId}>;
export type JournalV2Checkpoint = Readonly<{
    run: JournalV2RunCheckpoint;
    items: readonly JournalV2ItemCheckpoint[];
}>;
export type JournalV2CheckpointMutation = Readonly<{
    run?: Readonly<{expectedVersion: number; next: JournalV2RunProgress}>;
    items?: readonly Readonly<{
        /** null only for insertion. Version and identity are owned by the store. */
        expectedVersion: number | null;
        next: JournalV2Item;
    }>[];
}>;

export interface JournalCheckpointStore {
    /**
     * Continue the same unfinished identity with its original deadline, or return its failed
     * checkpoint so a terminal budget cannot reset. New work requires a new generation identity.
     */
    open(input: Readonly<{identity: JournalV2RunIdentity; proposedRunId: string; deadlineAt: string}>): Promise<JournalV2Checkpoint>;
    load(runId: string): Promise<JournalV2Checkpoint | null>;
    /**
     * Check lease and frozen authority before the atomic write. Check every expected version before
     * changing any row. Disjoint item-only writes do not contend on the run version.
     * Reread on conflict. A lost receipt may be replayed idempotently while all written versions still match.
     * The run update can reserve a technical retry before re-dispatch, or change fallback accounting
     * in the same transaction as the affected items. Review proof and covered item updates can commit together.
     */
    compareAndSwap(runId: string, mutation: JournalV2CheckpointMutation): Promise<'written' | 'already-applied' | 'conflict'>;
}
