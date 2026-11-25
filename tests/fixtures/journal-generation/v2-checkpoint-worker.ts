import assert from 'node:assert/strict';
import { setInterval } from 'node:timers';
import { allCopies, renderJournalCopy } from '../../../src/content/journal';
import {
    bindSampleCheckpoint, claimFrozenSample, prepareFrozenSample, withSampleLease,
} from '../../../scripts/journal-v2-sample';
import { projectBrief } from '../../../src/server/journal/generation/v2/brief';
import type { JournalCheckpointStore } from '../../../src/server/journal/generation/v2/checkpoint-port';
import type { CompactAIAnalysisWire, ReviewFinding } from '../../../src/server/journal/generation/v2/contracts';
import { JournalV2EngineError, runJournalV2 } from '../../../src/server/journal/generation/v2/engine';
import { createSiteModelGateway, type SiteModelRequest } from '../../../src/server/journal/model';
import { loadSiteConfig } from '../../../src/server/journal/model/config';
import { closeDatabase } from '../../../src/server/workspace/db';
import { pinnedReply } from './model-transport';

type Case = 'ordinary' | 'multi-window' | 'missing';
type Scenario = 'repair' | 'rationale' | 'format' | 'edge' | 'core';
type BoundClaim = Awaited<ReturnType<typeof claimFrozenSample>>;
export type WorkerMessage =
    | {kind: 'paused'; claim: BoundClaim}
    | {kind: 'dispatch'; purpose: string; sectionIds: readonly string[]; model: string; subjects: string[]; stream: boolean; deadline?: number}
    | {kind: 'assembled'; claim: BoundClaim; sectionIds: string[]; readable: boolean}
    | {kind: 'failed'; code: string; sectionIds: readonly string[]};

const send = (message: WorkerMessage) => new Promise<void>((resolve, reject) => {
    if (!process.send) return reject(new Error('Expected parent IPC'));
    process.send(message, error => error ? reject(error) : resolve());
});

function reviewSubjects(request: SiteModelRequest) {
    if (request.operation !== 'review') return [];
    const shape = request.responseSchema.properties as {findings: {items: {properties: {sectionId: {enum: string[]}}}}};
    return shape.findings.items.properties.sectionId.enum;
}

async function worker(runId: string, caseId: Case, scenario: Scenario, pause: boolean) {
    const config = await loadSiteConfig(1);
    assert.equal(config.provider, 'openai-compatible');
    const prepared = await prepareFrozenSample(caseId);
    const leaseMs = 1_200;
    const claim = await claimFrozenSample(prepared, runId, config.version, 'fixture', {leaseMs});
    await withSampleLease(claim, async signal => {
        const bound = bindSampleCheckpoint(prepared, claim);
        const {brief} = projectBrief(prepared.models, prepared.knowledge);
        const goals = brief.goals.filter(goal => goal.candidateWindowKeys.length);
        const analysis: CompactAIAnalysisWire = {
            editionAngle: '沿全天光线变化安排主体与环境的关系。',
            goals: goals.map(goal => ({goal: goal.goal, physicalLevel: null, imageLevel: 3,
                reason: '沿明暗分界取出单独的主体轮廓。', knowledgeKeys: []})),
            preferredWindowIds: goals.flatMap(goal => goal.candidateWindowKeys).slice(0, 1),
            windowNotes: [],
            sunset: {physicalLevel: null, reason: '沿本期的云层与光路安排傍晚的取景。', knowledgeKeys: []},
        };
        const finding: ReviewFinding = {sectionId: 'headline', field: 'short', category: 'factual-contradiction',
            reason: '标题的光线判断与本期简报冲突。', fixHint: '按明暗变化改写标题。'};
        const rationaleId = 'analysis:sunset';
        function modelOutput(request: SiteModelRequest) {
            if (request.purpose === 'v2-analysis') return analysis;
            if (request.operation === 'review') {
                const assigned = reviewSubjects(request);
                if (scenario === 'format' && request.purpose === 'v2-review:cross-group' && !request.prompt?.user.includes('《本轮回执格式修正》'))
                    return {findings: [{...finding, sectionId: 'unassigned-fixture-text', extra: 'untracked-fixture-text'}]};
                if (request.purpose === 'v2-review:overview' && !request.prompt?.user.includes('第 4 轮')) {
                    if (scenario === 'repair' && assigned.includes('headline')) return {findings: [finding]};
                    if (scenario === 'rationale' && assigned.includes(rationaleId)) return {findings: [{
                        ...finding, sectionId: rationaleId, field: 'full', reason: '本栏需要分开描述整体与局部峰值。',
                        fixHint: '把局部峰值单列在整体判断后。'
                    }]};
                }
                return {findings: []};
            }
            if (request.purpose === 'v2-rationale-repair') return {[rationaleId]:
                request.prompt?.user.includes('第 3 次') ? '分开说明整体光路和傍晚的局部峰值。' :
                    request.modelOverride ? '整体使用评价范围内的云层与光路，另列局部峰值。' : '先描述整体光路，再写局部峰值时间。'};
            const broken = scenario === 'edge' ? 'portrait:film' : scenario === 'core' ? 'lead' : null;
            return Object.fromEntries(request.allowedWriteKeys.map(id => [id, {
                short: id === broken ? '' : request.operation === 'generation' ? '沿窗光整理画面的明暗。' :
                    request.prompt?.user.includes('第 3 次') ? '沿檐下的明暗分界取景。' :
                        request.modelOverride ? '用檐下阴影分出前景和远处。' : '选一处低反光背景压住亮部。',
                full: '先用宽画幅交代主体的位置，再缩小取景范围，沿光线较亮的一边取一张细节。',
                knowledgeKeys: [],
            }]));
        }
        const callModel = async (request: SiteModelRequest) => createSiteModelGateway({transport: async (_endpoint, _key, body, signal, authorize, receive, sse) => {
            const wire = body as {model: string; stream: boolean; stream_options: {include_usage: boolean}; response_format: {type: string}};
            assert.equal(wire.stream, true);
            assert.equal(wire.stream_options.include_usage, true);
            assert.equal(wire.response_format.type, 'json_object');
            assert.ok(sse);
            await authorize!(() => signal.throwIfAborted());
            await send({kind: 'dispatch', purpose: request.purpose, sectionIds: request.allowedWriteKeys,
                model: wire.model, subjects: reviewSubjects(request), stream: wire.stream, deadline: request.deadline});
            const payload = JSON.stringify(modelOutput(request));
            const cut = Math.floor(payload.length / 2);
            const events = [
                {model: wire.model, choices: [{index: 0, delta: {content: payload.slice(0, cut)}, finish_reason: null}]},
                {model: wire.model, choices: [{index: 0, delta: {content: payload.slice(cut)}, finish_reason: 'stop'}],
                    usage: {prompt_tokens: 25, completion_tokens: 5, total_tokens: 30, prompt_tokens_details: {cached_tokens: 12}}},
            ];
            sse.onHeaders();
            for (const event of events) sse.onEvent(event);
            const response = pinnedReply(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') +
                'data: [DONE]\n\n', {eventStream: {malformed: false}});
            receive?.(response);
            return response;
        }})(request);
        const store: JournalCheckpointStore = pause ? {
            ...bound.store,
            async compareAndSwap(id, mutation) {
                const applied = await bound.store.compareAndSwap(id, mutation);
                let shouldPause = applied === 'written' && scenario === 'rationale' && mutation.items?.some(({next}) =>
                    next.itemKey === rationaleId && next.repairCount === 3 && next.state === 'REPAIR_PENDING' &&
                    next.issues.some(issue => issue.code === 'REPAIR_RESERVED'));
                if (applied === 'written' && scenario === 'repair' &&
                    mutation.items?.some(item => item.next.kind === 'review' && item.next.state === 'ACCEPTED')) {
                    const snapshot = await bound.store.load(id);
                    const settled = snapshot?.items.filter(item => item.kind === 'review' && item.groupId !== null && item.payload.rounds.length === 1);
                    shouldPause = settled?.length === 4 && !snapshot?.items.some(item => item.itemKey === 'review:cross-group');
                }
                if (applied === 'written' && scenario === 'format' && mutation.items?.some(item => item.next.kind === 'review')) {
                    const snapshot = await bound.store.load(id);
                    const formatUnit = snapshot?.items.find(row => row.itemKey === 'review:cross-group');
                    const settledPeers = snapshot?.items.filter(row => row.kind === 'review' && row.itemKey !== 'review:cross-group' &&
                        row.payload.rounds.length === 1 && row.payload.pending === null);
                    shouldPause = formatUnit?.kind === 'review' && formatUnit.payload.pending?.formatCorrection === 'all-findings-invalid' &&
                        settledPeers?.length === 4;
                }
                if (shouldPause) {
                    await send({kind: 'paused', claim});
                    // The checkpoint transaction has committed and the lease is still renewable.
                    await new Promise<never>(() => { setInterval(() => {}, 60_000); });
                }
                return applied;
            },
        } : bound.store;
        try {
            const result = await runJournalV2({...bound, store, identity: claim.identity, proposedRunId: runId,
                claimStartedAt: claim.originalClaimedAt, models: prepared.models, knowledge: prepared.knowledge,
                knowledgeCoverage: prepared.coverage, model: config, callModel, signal});
            const copies = allCopies(result.body);
            await send({kind: 'assembled', claim, sectionIds: copies.map(copy => copy.id), readable: copies.every(copy =>
                renderJournalCopy(result.body, copy, 'short').includes(copy.short) &&
                renderJournalCopy(result.body, copy, 'full').includes(copy.full))});
        } catch (error) {
            if (!(error instanceof JournalV2EngineError)) throw error;
            await send({kind: 'failed', code: error.code, sectionIds: error.sectionIds});
        }
    }, leaseMs);
}

try {
    const [runId, caseId, scenario, pause] = process.argv.slice(2) as [string, Case, Scenario, string | undefined];
    await worker(runId, caseId, scenario, pause === 'pause');
} finally {
    await closeDatabase();
    process.disconnect?.();
}
