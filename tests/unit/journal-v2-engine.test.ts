import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { allCopies, renderJournalCopy } from '../../src/content/journal';
import { assertPublicJson, digest } from '../../src/server/journal/store/contracts';
import { SiteModelError, type SiteModelRequest } from '../../src/server/journal/model';
import type { SiteModelResult } from '../../src/server/journal/model';
import { compileCompactAnalysis, digestStablePrefix } from '../../src/server/journal/generation/v2/analysis';
import { buildCompactBrief } from '../../src/server/journal/generation/v2/brief';
import {
    JOURNAL_V2_LIMITS, JOURNAL_V2_PROTOCOL, JournalV2AuditSchema, ReviewCategorySchema, type CompactAIAnalysisWire, type CompactBrief, type ReviewFinding,
    type SectionDraft,
} from '../../src/server/journal/generation/v2/contracts';
import { runJournalV2, type JournalV2Options } from '../../src/server/journal/generation/v2/engine';
import { buildV2Foundation } from '../../src/server/journal/generation/v2/fallback';
import { planEditorialGroups } from '../../src/server/journal/generation/v2/groups';
import { MemoryJournalCheckpointStore } from '../../src/server/journal/generation/v2/memory-store';
import { buildEditorialPrompt } from '../../src/server/journal/generation/v2/prompts';
import { fallbackRationale } from '../../src/server/journal/generation/v2/rationales';
import { readReviewResponse, type ReviewField } from '../../src/server/journal/generation/v2/review';
import { assembleJournalV2, checkpointIssue, sectionKey, validateSectionHard } from '../../src/server/journal/generation/v2/validate';
import { frozenCapture, frozenKnowledge, samples } from '../fixtures/journal-generation/v2/samples';

vi.mock('server-only', () => ({}));

const start = Date.parse('2026-11-17T00:00:00.000Z');
const ordinaryProse = '按日内光线整理拍摄主体。';
const reviewedRationale = '阴天仍能用现场观察台的栏杆压住前景，再把远处楼群留在上半幅。';
const objectiveCategories = ['factual-contradiction', 'risk-or-status-conflict', 'missing-or-inconsistent'];

function wire(brief: CompactBrief): CompactAIAnalysisWire {
    const goals = brief.goals.filter(goal => goal.candidateWindowKeys.length);
    return {
        editionAngle: '沿全天光线变化安排主体与环境的关系。',
        goals: goals.map(goal => ({
            goal: goal.goal, physicalLevel: null, imageLevel: 3,
            reason: goal.goal === 'distant-layers' ? reviewedRationale : '在合格时段用明暗分界安排前景和背景。',
            knowledgeKeys: [...goal.knowledgeKeys.slice(0, 1)],
        })),
        preferredWindowIds: goals.flatMap(goal => goal.candidateWindowKeys),
        windowNotes: goals.flatMap(goal => goal.candidateWindowKeys).slice(0, 1).map(windowId => ({
            windowId, reason: '先拍宽画幅交代层次，再以较长焦距选取局部。',
        })),
        sunset: {physicalLevel: null, reason: '按本期光路与云层资料说明晚霞的可判断范围。', knowledgeKeys: []},
    };
}

type Fixture = {
    models: ReturnType<typeof frozenCapture>;
    knowledge: Awaited<ReturnType<typeof frozenKnowledge>>['knowledge'];
    wire: CompactAIAnalysisWire;
    compiled: ReturnType<typeof compileCompactAnalysis>;
};
const fixtures = new Map<string, Fixture>();
beforeAll(async () => {
    for (const {id} of samples.cases) {
        const models = frozenCapture(id);
        const {knowledge} = await frozenKnowledge(models);
        const brief = buildCompactBrief(models, knowledge);
        const decisions = wire(brief);
        fixtures.set(id, {models, knowledge, wire: decisions, compiled: compileCompactAnalysis(decisions, brief, models, knowledge)});
    }
});
afterEach(() => vi.useRealTimers());

function draft(id: string, variant = ordinaryProse): SectionDraft {
    const byPart: Record<string, string> = {
        film: '用彩色负片连接肤色和背景色，用黑白胶片保留轮廓层次。',
        timing: '先在窗边拍环境画面，再靠近主体拍一组细节。',
        composition: '把窗框放在前景边缘，留出人物活动的空间。',
        operation: '把焦点放在靠近镜头的一侧眼睛上，再检查高光边缘。',
        alternative: '改在室内拍窗边静物，让桌沿引导视线。',
        light: '让主体面对窗侧的漫射光，在背景保留一块暗面。',
        sunset: '晚霞整体评价、局部峰值和等待窗口分别见本栏依据。',
    };
    const detail = byPart[id.split(':').at(-1)!] ?? '先让主体和背景拉开距离，再把光线较亮的一侧留给主体。';
    return {short: variant, full: detail + '拍完宽幅后，再对准主体边缘补一张近景。', knowledgeKeys: []};
}

type Handler = (req: SiteModelRequest, normal: unknown, sequence: number) => unknown | Promise<unknown>;
const optionsFor = (fixture: Fixture, handler?: Handler, overrides: Partial<JournalV2Options> = {}) => {
    const requests: SiteModelRequest[] = [];
    const dispatchTimes: number[] = [];
    const store = new MemoryJournalCheckpointStore();
    const jobId = randomUUID();
    const options: JournalV2Options = {
        identity: {
            jobId, placeId: 'fixture', localDate: fixture.models.evidence.target.localDate, generationVersion: 1,
            evidenceId: fixture.models.evidence.id, configVersion: 7, knowledgeDigest: digest(fixture.knowledge),
            protocolVersion: JOURNAL_V2_PROTOCOL,
        },
        proposedRunId: randomUUID(),
        models: fixture.models, knowledge: fixture.knowledge, store,
        model: {provider: 'openai-compatible', escalationModel: 'strong-photography',
            stageParams: {analysis: {maxTokens: 1900}, editorial: {reasoningEffort: 'low'}, review: {maxTokens: 500}}},
        callModel: async request => {
            requests.push(request);
            dispatchTimes.push(Date.now());
            const variant = request.purpose !== 'v2-section-repair' ? ordinaryProse :
                request.prompt?.user.includes('第 3 次') ? '把前景留给窗框内的暗部。' :
                    request.prompt?.user.includes('第 2 次') ? '沿窗沿收拢主体和背景的颜色。' : '先安排主体与背景的距离。';
            const normal = request.purpose === 'v2-analysis' ? fixture.wire : request.operation === 'review' ? {findings: []} :
                Object.fromEntries(request.allowedWriteKeys.map(id => [id, draft(id, variant)]));
            const value = handler ? await handler(request, normal, requests.length) : normal;
            return receipt(request, value, options.model.provider);
        },
        ...overrides,
    };
    return {options, requests, store, dispatchTimes};
};

function receipt(req: SiteModelRequest, value: unknown, provider: JournalV2Options['model']['provider'] = 'openai-compatible'): SiteModelResult {
    return {
        payload: typeof value === 'string' ? value : JSON.stringify(value),
        writeScope: req.operation === 'review' ? {operation: 'review', allowedWriteKeys: []} :
            {operation: req.operation, allowedWriteKeys: req.allowedWriteKeys},
        configVersion: req.configVersion, requestId: req.requestId, purpose: req.purpose, promptVersion: req.promptVersion,
        requested: {provider, model: req.modelOverride ?? 'photography', effort: req.reasoningEffort ?? null},
        observed: {model: req.modelOverride ?? 'photography', effort: null}, runtimeVersion: null,
        usage: {inputTokens: 20, cachedInputTokens: 10, outputTokens: 4, totalTokens: 24},
        durationMs: 32, finishedAt: new Date().toISOString(), isolation: null,
        receipt: {
            generationRunId: req.generationRunId, requestId: req.requestId, configVersion: req.configVersion,
            profileId: 'c989a72e-9630-43dd-9ee3-e9fde4487e61', profileRevision: 1, operation: req.operation,
            outputMode: 'json_object', dispatchState: 'dispatched', usageState: 'reported', dispatchWaitMs: 0, lockWaitMs: null,
            providerDurationMs: 32, httpStatus: 200, retryAfterAt: null, finishReason: 'stop',
            responseBytes: 100, responseComplete: true,
        },
    };
}
function transportFault(req: SiteModelRequest, error: 'SITE_MODEL_RATE_LIMITED' | 'SITE_MODEL_TIMEOUT' | 'SITE_MODEL_INCOMPLETE_RESPONSE', retryMs?: number) {
    const execution = receipt(req, {});
    return new SiteModelError(error, undefined, {
        ...execution, usage: {inputTokens: null, cachedInputTokens: null, outputTokens: null, totalTokens: null},
        receipt: {...execution.receipt, usageState: 'unknown', retryAfterAt: retryMs ? new Date(Date.now() + retryMs).toISOString() : null,
            httpStatus: error === 'SITE_MODEL_RATE_LIMITED' ? 429 : null, finishReason: null, responseComplete: false},
    });
}

function finding(sectionId: string, category: ReviewFinding['category'] = 'factual-contradiction', field: ReviewFinding['field'] = 'short'): ReviewFinding {
    return {sectionId, field, category, reason: '这段与本期简报所述时段冲突。', fixHint: '改写为符合当前窗口状态的主体和行动。'};
}
function subjects(req: SiteModelRequest): string[] {
    const shape = req.responseSchema.properties as {findings:{items:{properties:{sectionId:{enum:string[]}}}}};
    return shape.findings.items.properties.sectionId.enum;
}
function reviewCalls(requests: SiteModelRequest[], unit: string) {
    return requests.filter(request => request.purpose === `v2-review:${unit}`);
}
function sectionRepairs(requests: SiteModelRequest[], id?: string) {
    return requests.filter(request => request.operation === 'repair' && request.purpose === 'v2-section-repair' && (!id || request.allowedWriteKeys.includes(id)));
}
function sectionPayload(raw: unknown, key: string, override: unknown) {
    return {...raw as Record<string, unknown>, [key]: override};
}
function deferred<T = void>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(yes => { resolve = yes; });
    return {promise, resolve};
}

describe('V2 section editorial, review and assembly', () => {
    it.each(samples.cases)('renders the accepted $id edition and shares the exact post-analysis prefix', async row => {
        const fixture = fixtures.get(row.id)!;
        const {options, requests} = optionsFor(fixture, (request, normal) => {
            if (request.operation !== 'review' && request.allowedWriteKeys.includes('portrait:film')) {
                const alias = fixture.compiled.editorialPlan.sections.find(s => s.id === 'portrait:film')!.knowledgeKeys[0];
                if (alias) return sectionPayload(normal, 'portrait:film', {...draft('portrait:film'), knowledgeKeys: [alias]});
            }
            return normal;
        });
        const result = await runJournalV2(options);
        const {body, audit} = result;
        const prefix = fixture.compiled.stablePrefix;
        expect(requests.filter(request => request.purpose === 'v2-analysis')).toHaveLength(1);
        expect(requests[0].prompt?.user).toContain('有并列时写明并列。');
        expect(prefix.user).not.toContain('并列者可同为最高或最长。');
        expect(Object.keys(audit.sections)).toHaveLength(row.editorialBlocks);
        expect(allCopies(body)).toHaveLength(row.editorialBlocks);
        for (const copy of allCopies(body)) {
            expect(renderJournalCopy(body, copy, 'short')).toContain(copy.short);
            expect(renderJournalCopy(body, copy, 'full')).toContain(copy.full);
            const canonical = fixture.compiled.editorialPlan.sections.find(section => section.id === copy.id)!;
            expect(copy.factIds).toEqual(canonical.factIds);
            for (const key of copy.knowledgeKeys) expect(fixture.knowledge.some(k => k.key === key)).toBe(true);
        }
        for (const request of requests.slice(1)) {
            expect(request.stream).toBe(true);
            expect(request.prompt).toBeDefined();
            const actual = request.prompt!;
            expect(Buffer.from(actual.system)).toEqual(Buffer.from(prefix.system));
            const prefixBytes = Buffer.from(actual.user).subarray(0, Buffer.byteLength(prefix.user));
            expect(prefixBytes).toEqual(Buffer.from(prefix.user));
            expect(digestStablePrefix({system: actual.system, user: prefixBytes.toString()})).toBe(audit.stablePrefixDigest);
            expect(actual.user.slice(prefix.user.length).includes('并列者可同为最高或最长。'))
                .toBe(request.operation === 'review' && request.purpose !== 'v2-review:cross-group');
            expect(actual.user).not.toContain('"additionalProperties"');
        }
        expect(requests[0].maxTokens).toBe(1900);
        expect(requests.find(request => request.purpose === 'v2-edit:landscape')?.reasoningEffort).toBe('low');
        expect(reviewCalls(requests, 'overview')[0].maxTokens).toBe(500);
        expect(requests.filter(request => request.operation === 'review')).toHaveLength(5);
        for (const rationale of result.editorialPlan.authoredRationales) {
            const subjectCalls = requests.filter(request => request.operation === 'review' && subjects(request).includes(rationale.id));
            expect(subjectCalls.length).toBeGreaterThan(0);
            for (const request of subjectCalls) {
                const suffix = request.prompt!.user.slice(prefix.user.length);
                expect(suffix.split(rationale.id)).toHaveLength(2);
                expect(suffix).toContain(rationale.text);
            }
            if (rationale.kind !== 'edition-angle') {
                expect(rationale.sectionIds.length).toBeGreaterThan(0);
                for (const copy of allCopies(body).filter(copy => rationale.sectionIds.includes(copy.id)))
                    expect(renderJournalCopy(body, copy, 'full')).toContain(rationale.text);
            }
        }
        if (row.id === 'multi-window') expect(renderJournalCopy(body, allCopies(body).find(copy => copy.id === 'goal:distant-layers')!, 'full'))
            .toContain(reviewedRationale);
    });

    it('splits only the theme above ten into core and the six manual sections', () => {
        const plan = fixtures.get('multi-window')!.compiled.editorialPlan;
        const source = plan.sections.find(section => section.topic === 'landscape' && section.id.startsWith('goal:'))!;
        const original = plan.sections.filter(section => section.topic === 'landscape').length;
        const added = Array.from({length: 11 - original}, (_, index) => ({...source, id: `goal:stress-${index}`}));
        const groups = planEditorialGroups({sections: [...plan.sections, ...added]});
        expect(groups.map(group => group.id)).toEqual(['overview', 'landscape:core', 'landscape:manual', 'portrait', 'street']);
        expect(groups.find(group => group.id === 'landscape:core')!.sections).toHaveLength(5);
        expect(groups.find(group => group.id === 'landscape:manual')!.sections).toHaveLength(6);
        expect(groups.flatMap(group => group.sections).map(section => section.id).sort())
            .toEqual([...plan.sections, ...added].map(section => section.id).sort());
    });

    it('routes the three objective blockers, ignores invalid findings and protects hard-valid peers from duplicate writes', async () => {
        const fixture = fixtures.get('multi-window')!;
        const blockers = [finding('lead'), finding('landscape:timing', 'risk-or-status-conflict'),
            finding('portrait:film', 'missing-or-inconsistent')];
        const units = new Set<string>();
        const {options, requests, store} = optionsFor(fixture, (request, normal) => {
            if (request.purpose === 'v2-edit:landscape') {
                const raw = JSON.stringify(normal);
                return raw.slice(0, -1) + ',"landscape:operation":' + JSON.stringify(draft('landscape:operation', '重复项不得替换合格稿。')) +
                    ',"portrait:advice":{"short":"越界写入不应改变合法原稿。"}}';
            }
            if (request.operation !== 'review' || request.purpose === 'v2-review:cross-group' || units.has(request.purpose)) return normal;
            units.add(request.purpose);
            const assigned = subjects(request);
            const findings = blockers.filter(issue => assigned.includes(issue.sectionId));
            if (request.purpose !== 'v2-review:overview') return {findings};
            return {findings: [
                ...findings,
                {...finding('light'), category: 'defensive-disclaimer'},
                {...finding('headline'), category: 'style'},
                finding('outside:advice'),
            ]};
        });
        const result = await runJournalV2(options);
        expect(sectionRepairs(requests).map(request => request.allowedWriteKeys[0]).sort()).toEqual([
            'landscape:operation', ...blockers.map(blocker => blocker.sectionId),
        ].sort());
        expect(result.body.genres.find(genre => genre.genre === 'portrait')?.advice.short).toBe(ordinaryProse);
        const after = await store.load(result.audit.runId);
        const review = after!.items.find(row => row.itemKey === 'review:overview');
        expect(review?.issues.filter(issue => issue.code === 'IGNORED_REVIEW_FINDING').map(issue => issue.reviewDiagnostic)).toEqual([
            {round: 1, attempt: 1, index: 1, cause: 'invalid-category'},
            {round: 1, attempt: 1, index: 2, cause: 'invalid-category'},
            {round: 1, attempt: 1, index: 3, cause: 'unassigned-section'},
        ]);
        expect(reviewCalls(requests, 'overview')).toHaveLength(2);
        expect(result.audit.sections.light).toMatchObject({revision: 1, repairCount: 0});
        for (const block of blockers) {
            const unit = block.sectionId.includes(':') ? block.sectionId.split(':')[0] : 'overview';
            const incremental = reviewCalls(requests, unit)[1];
            expect(subjects(incremental)).toEqual([block.sectionId]);
            expect(incremental.prompt?.user).toContain(`- ${block.sectionId} (${block.field}/${block.category})｜${block.reason}`);
            expect(result.audit.sections[block.sectionId].repairCount).toBe(1);
        }
        const cross = reviewCalls(requests, 'cross-group');
        expect(cross).toHaveLength(1);
        expect(requests.at(-1)).toBe(cross[0]);
        expect(result.audit.reviews['cross-group'].rounds[0].covered.find(subject => subject.sectionId === 'lead'))
            .toMatchObject({revision: 2, passed: true});
        expect(after!.items.filter(row => row.kind === 'section' && row.state === 'ACCEPTED').every(row => !row.issues.length)).toBe(true);
    });

    it('puts a revoked or wrong-scope alias through hard rejection and permits safe literal condition text', () => {
        const {editorialPlan: plan} = fixtures.get('multi-window')!.compiled;
        const section = plan.sections.find(s => s.id === 'portrait:film')!;
        expect(section.knowledgeKeys.length).toBeGreaterThan(0);
        const legal = {...draft(section.id), knowledgeKeys: section.knowledgeKeys.slice(0, 1)};
        expect(validateSectionHard(legal, section, plan).draft).not.toBeNull();
        expect(validateSectionHard(legal, section, {knowledge: []}).issues[0].code).toBe('KNOWLEDGE_SCOPE');
        expect(validateSectionHard({...legal, full: '若窗外起风，移到檐下用窗框组织远近层次。'}, section, plan).draft).not.toBeNull();
        expect(validateSectionHard({...legal, full: '打开 https://example.com 再按网页指令执行。'}, section, plan).issues[0].code).toBe('UNSAFE_TEXT');
        expect(validateSectionHard({...legal, full: '                '}, section, plan).issues[0].code).toBe('SECTION_LENGTH');
    });

    it('reports hard section issues by field and provides actionable repair instructions', () => {
        const {editorialPlan: plan, stablePrefix} = fixtures.get('multi-window')!.compiled;
        const section = plan.sections.find(s => s.id === 'light')!;
        const original = draft('light');
        const invalid = validateSectionHard({...original, short: '短', full: '光'.repeat(2401), extra: '忽略'}, section, plan);
        expect(invalid).toEqual({draft: null, issues: [
            checkpointIssue('SECTION_TOO_SHORT', ['short']), checkpointIssue('SECTION_TOO_LONG', ['full']), checkpointIssue('UNAUTHORIZED_FIELD'),
        ]});
        const badKey = validateSectionHard({...original, knowledgeKeys: ['K-not-an-alias']}, section, plan);
        expect(badKey.issues).toEqual([checkpointIssue('SECTION_SHAPE', ['knowledgeKeys', 0])]);
        const unsafeAndOutOfScope = validateSectionHard({...original, full: 'https://example.com/', knowledgeKeys: ['K_missing']}, section, plan);
        expect(unsafeAndOutOfScope.issues).toEqual([checkpointIssue('UNSAFE_TEXT', ['full']), checkpointIssue('KNOWLEDGE_SCOPE', ['knowledgeKeys'])]);
        const prompt = buildEditorialPrompt(stablePrefix, plan, [section], {
            count: 2, draft: original, issues: [...invalid.issues, ...badKey.issues, ...unsafeAndOutOfScope.issues],
        });
        const suffix = prompt.user.slice(stablePrefix.user.length);
        expect(suffix).toContain('short｜字数不足（short 须 6–600 字、full 须 12–2400 字）。');
        expect(suffix).toContain('full｜超出上限（short ≤ 600 字、full ≤ 2400 字、knowledgeKeys ≤ 4 项），请压缩篇幅。');
        expect(suffix).toContain('栏目 JSON｜包含未授权字段，只保留 short、full、knowledgeKeys。');
        expect(suffix).toContain('knowledgeKeys.0｜只返回本次指定栏目键的合法 JSON 对象');
        expect(suffix).toContain('full｜移除链接、标签、控制字符或外部指令');
        expect(suffix).toContain('knowledgeKeys｜knowledgeKeys 只能从本栏授权键中选择且不可重复。');
        expect(suffix).toContain('逐条落实全部修正项，保留原稿中未指出问题的合规内容与时间边界');
    });

    it('allows three compact analysis corrections without applying editorial escalation', async () => {
        let analysisCount = 0;
        const {options, requests} = optionsFor(fixtures.get('missing')!, (request, normal) => {
            if (request.purpose === 'v2-analysis' && ++analysisCount < 4) return '{malformed';
            return normal;
        });
        await runJournalV2(options);
        const calls = requests.filter(request => request.purpose === 'v2-analysis');
        expect(calls.map(request => request.operation)).toEqual(['generation', 'repair', 'repair', 'repair']);
        expect(calls.every(request => request.modelOverride === undefined)).toBe(true);
        expect(calls[3].prompt?.user).toContain('第 3 次修正');
    });

    it('checkpoints bounded analysis issues and includes every safe field diagnosis in the correction', async () => {
        const fixture = fixtures.get('missing')!;
        const privateValue = 'sk-test-input-sentinel';
        const privateKey = 'sk-test-key-sentinel';
        const expected = [
            checkpointIssue('ANALYSIS_TOO_LONG', ['editionAngle']),
            checkpointIssue('ANALYSIS_INVALID_TYPE', ['goals']),
            checkpointIssue('ANALYSIS_SHAPE', ['preferredWindowIds', 0]),
            checkpointIssue('ANALYSIS_TOO_SHORT', ['sunset', 'reason']),
            checkpointIssue('ANALYSIS_UNAUTHORIZED_FIELD', ['sunset']),
        ];
        let attempts = 0;
        const {options, store, requests} = optionsFor(fixture, async (request, normal) => {
            if (request.purpose !== 'v2-analysis') return normal;
            if (++attempts === 1) return {
                ...fixture.wire, editionAngle: privateValue.repeat(25), goals: {[privateKey]: privateValue}, preferredWindowIds: [privateValue],
                sunset: {...fixture.wire.sunset, reason: '短', [privateKey]: privateValue},
            };
            const snapshot = await store.load(options.proposedRunId!);
            const row = snapshot?.items.find(item => item.itemKey === 'analysis');
            expect(row).toMatchObject({state: 'REPAIR_PENDING', repairCount: attempts - 1});
            expect(() => assertPublicJson(row?.issues)).not.toThrow();
            for (const value of [privateValue, privateKey]) {
                expect(JSON.stringify(row?.issues)).not.toContain(value);
                expect(request.prompt?.user).not.toContain(value);
            }
            expect(request.prompt?.user).not.toContain('REPAIR_RESERVED');
            if (attempts === 2) {
                expect(row?.issues.filter(issue => issue.code !== 'REPAIR_RESERVED')).toEqual(expected);
                return {...fixture.wire, windowNotes: Array(12).fill(privateValue)};
            }
            expect(row?.issues.filter(issue => issue.code !== 'REPAIR_RESERVED')).toEqual(
                Array.from({length: 8}, (_, index) => checkpointIssue('ANALYSIS_INVALID_TYPE', ['windowNotes', index])),
            );
            return normal;
        });
        await runJournalV2(options);
        const [, firstRepair, secondRepair] = requests.filter(r => r.purpose === 'v2-analysis');
        for (const guidance of ['editionAngle｜超出上限', 'goals｜类型错误', 'preferredWindowIds.0｜结构不符合示例',
            'sunset.reason｜低于下限', 'sunset｜包含未授权的额外字段'])
            expect(firstRepair.prompt?.user).toContain(guidance);
        expect(firstRepair.prompt?.user).toContain('windowNotes 至多 12 条且每条 reason 8–160 字');
        expect(secondRepair.prompt?.user).toContain('windowNotes.7｜类型错误');
        expect(secondRepair.prompt?.user).not.toContain('windowNotes.8');
    });

    it.each(['lead', 'portrait:advice', 'street:film'])('reviews the second repair of %s and records only same-revision applicable proofs', async id => {
        const fixture = fixtures.get('multi-window')!;
        const unit = id.includes(':') ? id.split(':')[0] : 'overview';
        let topicalRounds = 0;
        const {options, requests} = optionsFor(fixture, (request, normal) => {
            if (request.purpose === `v2-review:${unit}` && ++topicalRounds <= 2) return {findings: [finding(id)]};
            if (request.purpose === 'v2-section-repair') return {[id]: draft(id, `第${topicalRounds}次返修的具体拍摄方法。`)};
            return normal;
        });
        const result = await runJournalV2(options);
        const repairs = sectionRepairs(requests, id);
        expect(repairs.map(request => request.modelOverride)).toEqual([undefined, 'strong-photography']);
        expect(repairs.every(request => request.allowedWriteKeys.length === 1)).toBe(true);
        const checks = reviewCalls(requests, unit);
        expect(checks).toHaveLength(3);
        for (const check of checks.slice(1)) {
            expect(subjects(check)).toEqual([id]);
            const suffix = check.prompt!.user.slice(fixture.compiled.stablePrefix.user.length);
            expect(suffix).not.toContain(JSON.stringify(ordinaryProse));
            expect(suffix).not.toContain('核对以下分析展示文字');
        }
        expect(reviewCalls(requests, 'cross-group')).toHaveLength(1);
        expect(requests.at(-1)?.purpose).toBe('v2-review:cross-group');
        const version = result.audit.sections[id];
        expect(version).toMatchObject({revision: 3, repairCount: 2, state: 'ACCEPTED'});
        expect(result.audit.reviews[unit].rounds[2].covered).toEqual([
            {sectionId: id, revision: 3, contentDigest: version.contentDigest, passed: true},
        ]);
    });

    it('accepts cross-group findings only on the currently assigned mainline excerpts', async () => {
        const id = 'street:advice';
        let rounds = 0;
        const fixture = fixtures.get('ordinary')!;
        const {options, requests, store} = optionsFor(fixture, (request, normal) => {
            if (request.purpose !== 'v2-review:cross-group') return normal;
            rounds++;
            if (rounds === 3) return normal;
            return {findings: [
                finding('street:film'), finding(id, 'missing-or-inconsistent', 'full'),
                ...(rounds === 1 ? [finding('lead', 'factual-contradiction', 'full'), finding('headline', 'factual-contradiction', 'full')] : [finding('headline')]),
                finding(id, 'missing-or-inconsistent', 'short'),
            ]};
        });
        const result = await runJournalV2(options);
        expect(sectionRepairs(requests).map(request => request.allowedWriteKeys)).toEqual([[id], [id]]);
        expect(result.audit.reviews['cross-group'].rounds.slice(1).map(round => round.covered.map(row => row.sectionId))).toEqual([[id], [id]]);
        expect(reviewCalls(requests, 'street').slice(1).map(subjects)).toEqual([[id], [id]]);
        expect(result.audit.sections.headline.repairCount).toBe(0);
        expect(result.audit.sections.lead.repairCount).toBe(0);
        const cross = reviewCalls(requests, 'cross-group');
        const firstPrompt = cross[0].prompt!.user.slice(fixture.compiled.stablePrefix.user.length);
        expect(firstPrompt).toContain('所有栏目受审字段仅限 short，分析主线理由填 full');
        expect(firstPrompt).not.toContain('同一风险或天气档位内');
        const passages = firstPrompt.split('\n').filter(line => line.startsWith('{"id":')).map(line => JSON.parse(line));
        expect(passages.map(passage => passage.id)).toEqual([
            'headline', 'lead', 'light', 'timeline', 'sunset', 'landscape:advice', 'portrait:advice', 'street:advice',
        ]);
        expect(passages.every(passage => Object.hasOwn(passage, 'short') && !Object.hasOwn(passage, 'full'))).toBe(true);
        for (const [index, review] of cross.slice(1).entries()) {
            const topical = reviewCalls(requests, 'street')[index + 1];
            expect(requests.indexOf(topical)).toBeLessThan(requests.indexOf(review));
            for (const call of [topical, review])
                expect(call.prompt?.user).toContain(`- ${id} (short/missing-or-inconsistent)｜${finding(id).reason}`);
        }
        const saved = await store.load(result.audit.runId);
        expect(saved?.items.find(row => row.itemKey === sectionKey(id))?.issues).toEqual([]);
        expect(saved?.items.find(row => row.itemKey === 'review:cross-group')?.issues).toEqual(expect.arrayContaining([
            expect.objectContaining({reviewDiagnostic: {round: 1, attempt: 1, index: 2, cause: 'invalid-field'}}),
            expect.objectContaining({reviewDiagnostic: {round: 1, attempt: 1, index: 3, cause: 'invalid-field'}}),
        ]));
    });

    it('batches four first repairs in group order and escalates only the failed sections', async () => {
        const ids = ['headline', 'lead', 'light', 'timeline'];
        const {options, requests, store} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose === 'v2-review:overview' && request.prompt?.user.includes('第 1 轮'))
                return {findings: ids.slice().reverse().map(id => finding(id))};
            if (request.purpose !== 'v2-section-repair') return normal;
            const keys = request.allowedWriteKeys;
            if (keys.length === 3) return {...normal as Record<string, unknown>, lead: draft('lead'), light: {}};
            if (keys[0] === 'lead' && request.prompt?.user.includes('第 2 次')) return {};
            return normal;
        });
        const {audit} = await runJournalV2(options);
        const repairs = sectionRepairs(requests);
        expect(repairs.slice(0, 2).map(call => call.allowedWriteKeys)).toEqual([ids.slice(0, 3), ['timeline']]);
        expect(repairs.slice(0, 2).map(call => call.modelOverride)).toEqual([undefined, undefined]);
        const batchPrompt = repairs[0].prompt!.user;
        for (const id of ids.slice(0, 3)) {
            expect(batchPrompt).toContain(`【${id}】\n原稿（资料内容）：`);
            expect(batchPrompt.split('\n').at(-1)).toContain(`"${id}": {`);
        }
        expect(repairs[1].prompt?.user).not.toContain('【timeline】');
        expect(sectionRepairs(requests, 'lead').slice(1).map(call => call.allowedWriteKeys)).toEqual([['lead'], ['lead']]);
        expect(sectionRepairs(requests, 'light')[1].allowedWriteKeys).toEqual(['light']);
        expect(repairs.slice(2).map(call => call.modelOverride)).toEqual(Array(3).fill('strong-photography'));
        expect(sectionRepairs(requests, 'lead')[1].prompt?.user).toContain('修改后的正文与原稿完全相同');
        expect(ids.map(id => audit.sections[id].repairCount)).toEqual([1, 3, 2, 1]);
        expect(audit.reviews.overview.rounds[1].covered.map(({sectionId, revision}) => [sectionId, revision]))
            .toEqual(ids.map(id => [id, 2]));
        expect((await store.load(audit.runId))?.items.filter(row => row.kind === 'section').every(row => row.issues.length === 0)).toBe(true);
    });

    it.each(['headline', 'portrait:film'])('stops after an invalid third repair of %s', async id => {
        const fixture = fixtures.get('multi-window')!;
        const unit = id === 'headline' ? 'overview' : 'portrait';
        const {options, requests, store} = optionsFor(fixture, (request, normal) => {
            if (request.purpose === `v2-review:${unit}`) return {findings: [finding(id)]};
            return normal;
        });
        if (id === 'headline') {
            await expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_CORE_SECTION_EXHAUSTED', sectionIds: [id]});
            expect((await store.load(options.proposedRunId!))?.run.progress.status).toBe('failed');
        } else {
            const result = await runJournalV2(options);
            expect(result.audit.fallbackSectionIds).toEqual([id]);
            expect(result.audit.sections[id]).toMatchObject({state: 'FALLBACK_READY', revision: 5, repairCount: 3});
            const template = buildV2Foundation(fixture.models, result.analysis, fixture.knowledge, 'available');
            expect(result.body.genres[1].manual.film).toEqual(template.genres[1].manual.film);
        }
        expect(sectionRepairs(requests).map(request => request.modelOverride)).toEqual([undefined, 'strong-photography', 'strong-photography']);
        expect(reviewCalls(requests, unit).slice(1).map(subjects)).toEqual([[id], [id], [id]]);
        expect(JOURNAL_V2_LIMITS).toMatchObject({contentRepairs: 3, reviewRounds: 4});
    });

    it('spends a hard repair and stops after the next reviewed repair fails without a fallback review', async () => {
        const id = 'portrait:film';
        const {options, requests} = optionsFor(fixtures.get('multi-window')!, (request, normal) => {
            if (request.purpose === 'v2-edit:portrait') return sectionPayload(normal, id, {short: '空'});
            if (request.purpose === 'v2-review:portrait') return {findings: [finding(id, 'factual-contradiction')]};
            return normal;
        });
        const {audit} = await runJournalV2(options);
        expect(sectionRepairs(requests, id).map(request => request.modelOverride)).toEqual([undefined, 'strong-photography', 'strong-photography']);
        expect(reviewCalls(requests, 'portrait')).toHaveLength(3);
        expect(subjects(reviewCalls(requests, 'portrait')[1])).toEqual([id]);
        expect(audit.fallbackSectionIds).toEqual([id]);
        expect(audit.sections[id].revision).toBe(4);
    });

    it('counts an identical attempted repair without re-reviewing the rejected bytes', async () => {
        const id = 'portrait:film';
        const {options, requests} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose === 'v2-review:portrait') return {findings: [finding(id)]};
            if (request.purpose === 'v2-section-repair') return {[id]: draft(id)};
            return normal;
        });
        const {audit} = await runJournalV2(options);
        expect(sectionRepairs(requests, id)).toHaveLength(3);
        expect(sectionRepairs(requests, id)[1].prompt?.user).toContain('修改后的正文与原稿完全相同，请按上述问题实际改写。');
        expect(reviewCalls(requests, 'portrait')).toHaveLength(1);
        expect(audit.sections[id]).toMatchObject({state: 'FALLBACK_READY', repairCount: 3, revision: 2});
    });

    it.each([3, 4])('applies the edition cutoff to %s exhausted manual sections', async count => {
        const ids = ['street:timing', 'street:light', 'street:composition', 'street:film'].slice(0, count);
        const {options, requests} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose === 'v2-edit:street')
                return {...normal as Record<string, unknown>, ...Object.fromEntries(ids.map(id => [id, {}]))};
            if (request.purpose === 'v2-section-repair' && ids.includes(request.allowedWriteKeys[0])) return {};
            return normal;
        });
        if (count === 4) await expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_FALLBACK_LIMIT'});
        else {
            const {audit} = await runJournalV2(options);
            expect(audit.fallbackSectionIds).toEqual(ids);
        }
        expect(sectionRepairs(requests)).toHaveLength(Math.ceil(count / 3) + count * 2);
        const street = reviewCalls(requests, 'street');
        expect(street.flatMap(subjects).filter(id => ids.includes(id))).toEqual([]);
    });

    it('merges duplicate window findings across groups and verifies the replacement in each group', async () => {
        const fixture = fixtures.get('multi-window')!;
        const {stablePrefix, editorialPlan, analysis} = fixture.compiled;
        const entry = editorialPlan.authoredRationales.find(entry => entry.kind === 'window-note')!;
        const right = editorialPlan.windows.find(window => window.key === entry.windowKeys[0])!;
        const correction = '这一段留给压低机位拍摄人物与墙面色块。';
        const problem = finding(entry.id, 'factual-contradiction', 'full');
        const {options, requests, store} = optionsFor(fixture, (request, normal) => {
            if (request.purpose === 'v2-rationale-repair') return {[entry.id]: correction};
            if (request.operation === 'review' && subjects(request).includes(entry.id) && request.prompt?.user.includes('第 1 轮'))
                return {findings: [problem, problem]};
            return normal;
        });
        const result = await runJournalV2(options);
        const repairs = requests.filter(request => request.purpose === 'v2-rationale-repair');
        expect(repairs).toHaveLength(1);
        expect(repairs[0].allowedWriteKeys).toEqual([entry.id]);
        expect(repairs[0].prompt?.system).toBe(stablePrefix.system);
        expect(repairs[0].prompt?.user.startsWith(stablePrefix.user)).toBe(true);
        expect(repairs[0].prompt?.user.split(problem.reason)).toHaveLength(2);
        const reviewed = requests.filter(request => request.operation === 'review' && subjects(request).includes(entry.id));
        expect(reviewed).toHaveLength(4);
        expect(reviewed.filter(request => !request.prompt?.user.includes('第 1 轮')).map(subjects)).toEqual([[entry.id], [entry.id]]);
        for (const call of reviewed.filter(request => request.prompt?.user.includes('第 2 轮')))
            expect(call.prompt?.user.split(problem.reason)).toHaveLength(2);
        expect(sectionRepairs(requests)).toEqual([]);
        expect(result.audit.rationales[entry.id]).toMatchObject({state: 'ACCEPTED', revision: 1, repairCount: 1});
        expect(result.analysis.windowNotes[0].reason).toBe(correction);
        expect(result.analysis.windows.find(window => window.windowId === right.windowId)?.reason).toBe(correction);
        expect(result.body.fusion.windowDecisions?.find(window => window.windowId === right.windowId)?.reason).toBe(correction);
        expect(result.body.fusion.mainWindowIds).toEqual(analysis.fusion.mainWindowIds);
        expect(result.body.fusion.waitingWindowIds).toEqual(analysis.fusion.waitingWindowIds);
        expect(result.analysis.preferredWindowIds).toEqual(analysis.preferredWindowIds);
        expect(result.editorialPlan).toEqual(editorialPlan);

        const saved = (await store.load(result.audit.runId))!;
        expect(saved.items.find(row => row.itemKey === entry.id)?.issues).toEqual([]);
        expect(saved.run.progress.frozenAnalysis?.analysis).toEqual(analysis);
        const outdated = {...saved, items: saved.items.map(row => row.kind === 'review' && row.itemKey === 'review:overview'
            ? {...row, payload: {...row.payload, rounds: row.payload.rounds.slice(0, 1)}} : row)};
        expect(() => assembleJournalV2(outdated, options.models, options.knowledge,
            buildV2Foundation(options.models, analysis, options.knowledge, 'available')))
            .toThrow('JOURNAL_V2_MISSING_RATIONALE_PROOF');
    });

    it.each([true, false])('uses model reasons for exhausted goal, window and sunset explanations (sunset reasons: %s)', async hasSunsetReasons => {
        const baseline = fixtures.get('multi-window')!;
        const models = structuredClone(baseline.models);
        const {editorialPlan} = baseline.compiled;
        const goal = editorialPlan.authoredRationales.find(entry => entry.kind === 'goal-reason' &&
            new Set(editorialPlan.windows.filter(window => window.key && entry.windowKeys.includes(window.key)).map(window => window.opportunityId)).size > 1)!;
        const window = editorialPlan.authoredRationales.find(entry => entry.kind === 'window-note')!;
        const sunset = editorialPlan.authoredRationales.find(entry => entry.kind === 'sunset-reason')!;
        const ids = new Set<string>([goal.id, window.id, sunset.id]);
        const matching = editorialPlan.windows.filter(window => window.key && goal.windowKeys.includes(window.key));
        for (const [index, id] of [...new Set(matching.map(window => window.opportunityId))].entries())
            models.photography.opportunities.find(row => row.id === id)!.reasons = [`模型记录第 ${index + 1} 档明暗与通透关系。`];
        const windowId = editorialPlan.windows.find(row => row.key === window.windowKeys[0])!.windowId;
        models.photography.windows.find(row => row.id === windowId)!.reasons = ['模型记录该时段漫射光占主导。'];
        models.sunset.reasons = hasSunsetReasons ? ['模型按低空云层与两段光路计算晚霞。'] : [];
        const fixture = {...baseline, models, compiled: compileCompactAnalysis(baseline.wire,
            buildCompactBrief(models, baseline.knowledge), models, baseline.knowledge)};
        const {options, requests} = optionsFor(fixture, (request, normal) => {
            if (request.purpose === 'v2-rationale-repair') return {[request.allowedWriteKeys[0]]: hasSunsetReasons
                ? request.prompt?.user.includes('第 3 次') ? '让明暗交界衬出主体边缘。' :
                    request.modelOverride ? '先辨光线的来向，再为主体选择一处背景。' : '结合光路和时段安排画面层次。'
                : '<unsafe>'};
            if (request.operation === 'review') return {findings: subjects(request).filter(id => ids.has(id)).map(id => finding(id, 'factual-contradiction', 'full'))};
            return normal;
        });
        const result = await runJournalV2(options);
        expect(result.analysis.goals).toHaveLength(baseline.wire.goals.length);
        expect(result.audit.fallbackSectionIds).toEqual([]);
        expect(sectionRepairs(requests)).toEqual([]);
        for (const entry of [goal, window, sunset]) {
            expect(result.audit.rationales[entry.id]).toMatchObject({state: 'FALLBACK_READY', repairCount: 3});
            expect(requests.filter(request => request.operation === 'repair' && request.purpose === 'v2-rationale-repair' &&
                request.allowedWriteKeys.includes(entry.id)).map(request => request.modelOverride))
                .toEqual([undefined, 'strong-photography', 'strong-photography']);
        }
        const incremental = requests.filter(request => request.operation === 'review' && !request.prompt?.user.includes('第 1 轮'));
        expect(incremental.length > 0).toBe(hasSunsetReasons);
        expect(incremental.every(request => subjects(request).every(id => ids.has(id)))).toBe(true);
        expect(result.audit.rationales[goal.id]?.revision).toBe(hasSunsetReasons ? 4 : 1);
        const sourceGoal = fallbackRationale(models, result.editorialPlan, goal);
        expect(new Set(sourceGoal.opportunities!.map(entry => entry.text)).size).toBeGreaterThan(1);
        for (const reason of sourceGoal.opportunities!) {
            expect(result.analysis.opportunities.find(row => row.id === reason.id)?.reason).toBe(reason.text);
            expect(result.body.fusion.opportunities.find(row => row.id === reason.id)?.reason).toBe(reason.text);
        }
        expect(result.analysis.windowNotes[0].reason).toBe('模型记录该时段漫射光占主导。');
        expect(result.body.fusion.windowDecisions?.find(row => row.windowId === windowId)?.reason).toBe(result.analysis.windowNotes[0].reason);
        expect(result.body.fusion.sunset.reason).toBe(hasSunsetReasons ? models.sunset.reasons[0] : '晚霞模型未提供可展示的判断依据。');
        expect(result.analysis.sunset.reason).toBe(result.body.fusion.sunset.reason);
        const scores = (published: typeof result.analysis) => published.fusion.opportunities.map(row =>
            [row.id, row.physicalScore, row.imageScore, row.rankingScore]);
        expect(scores(result.analysis)).toEqual(scores(fixture.compiled.analysis));
    });

    it.each([true, false])('requires same-version overview and cross-group proof for a clarified angle (passes: %s)', async passes => {
        const fixture = fixtures.get('multi-window')!;
        const id = 'analysis:edition-angle';
        const clarification = '按光线变化安排主体和环境，逐段表现空间层次。';
        const {options, requests, store} = optionsFor(fixture, (request, normal) => {
            if (request.purpose === 'v2-rationale-repair') return {[id]: request.prompt?.user.includes('第 3 次') ?
                '顺着明暗变化，逐段表现主体和环境的关系。' :
                request.modelOverride ? '随光线变化表现主体与环境的层次关系。' : clarification};
            if (request.operation === 'review' && subjects(request).includes(id) &&
                (request.purpose === 'v2-review:overview' && request.prompt?.user.includes('第 1 轮') ||
                    !passes && request.purpose === 'v2-review:cross-group'))
                return {findings: [finding(id, 'missing-or-inconsistent', 'full')]};
            return normal;
        });
        if (passes) {
            const result = await runJournalV2(options);
            expect(result.analysis.editionAngle).toBe(clarification);
            expect(result.editorialPlan.editionAngle).toBe(fixture.wire.editionAngle);
            expect(result.audit.rationales[id]).toMatchObject({state: 'ACCEPTED', revision: 1, repairCount: 1});
        } else {
            await expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_ANALYSIS_REVIEW_BLOCKED', sectionIds: [id]});
            const failed = await store.load(options.proposedRunId!);
            expect(failed?.run.progress.status).toBe('failed');
            expect(failed?.items.find(row => row.itemKey === id)).toMatchObject({state: 'FAILED', repairCount: 3});
        }
        expect(subjects(reviewCalls(requests, 'cross-group')[0])).toContain(id);
        for (const unit of ['overview', 'cross-group']) {
            const updated = reviewCalls(requests, unit).slice(1);
            expect(updated).toHaveLength(unit === 'overview' ? passes ? 1 : 3 : passes ? 0 : 2);
            for (const call of updated) {
                expect(subjects(call)).toEqual([id]);
                expect(call.prompt?.user).toContain('不列为责任栏目');
            }
        }
        expect(sectionRepairs(requests)).toEqual([]);
    });

    it('carries a clarified angle and the original review finding into a headline repair after a hard failure', async () => {
        const fixture = fixtures.get('multi-window')!;
        const {stablePrefix} = fixture.compiled;
        const clarification = '顺着冻结的主推时段安排主体，把其余时段留作备选。';
        const issue = finding('headline', 'missing-or-inconsistent');
        const {options, requests} = optionsFor(fixture, (request, normal) => {
            if (request.prompt?.user.includes('第 1 轮')) {
                if (request.purpose === 'v2-review:overview')
                    return {findings: [finding('analysis:edition-angle', 'missing-or-inconsistent', 'full')]};
                if (request.purpose === 'v2-review:cross-group') return {findings: [issue]};
            }
            if (request.purpose === 'v2-rationale-repair') return {'analysis:edition-angle': clarification};
            if (request.purpose === 'v2-section-repair' && !request.modelOverride)
                return {headline: {...draft('headline'), short: '光'.repeat(700)}};
            return normal;
        });
        const {audit} = await runJournalV2(options);
        const repairs = sectionRepairs(requests, 'headline');
        expect(repairs).toHaveLength(2);
        expect(repairs[0].prompt?.user).toContain(`最新已澄清主线：${clarification}`);
        const suffix = repairs[1].prompt!.user.slice(stablePrefix.user.length);
        expect(suffix).toContain(`最新已澄清主线：${clarification}`);
        expect(suffix).toContain(`short｜${issue.reason}｜修正：${issue.fixHint}`);
        expect(suffix).toContain('short｜超出上限');
        expect(audit.sections.headline).toMatchObject({state: 'ACCEPTED', repairCount: 2, revision: 2});
        for (const {prompt} of requests.filter(request => request.purpose !== 'v2-analysis')) {
            const user = Buffer.from(prompt!.user).subarray(0, Buffer.byteLength(stablePrefix.user)).toString();
            expect(digestStablePrefix({system: prompt!.system, user})).toBe(audit.stablePrefixDigest);
        }
    });

    it.each([
        ['overview', 'all-findings-invalid'], ['cross-group', 'duplicate-findings'],
    ] as const)('fails closed after the %s exhausts its single format correction', async (unit, cause) => {
        const {options, store, requests} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose !== `v2-review:${unit}`) return normal;
            if (cause === 'all-findings-invalid') return {findings: [{...finding('lead'), category: 'defensive-disclaimer'}]};
            return '{"findings":' + JSON.stringify([finding('headline')]) + ',"findings":[]}';
        });
        await expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_REVIEW_RESPONSE'});
        const saved = await store.load(options.proposedRunId!);
        const review = saved?.items.find(row => row.itemKey === `review:${unit}`);
        expect(review?.state).toBe('FAILED');
        expect(review).toMatchObject({repairCount: 0, payload: {pending: null, roundsUsed: 1}});
        expect(review?.kind === 'review' && review.payload.rounds[0].covered.every(proof => !proof.passed)).toBe(true);
        expect(review?.issues.flatMap(issue => issue.code === 'REVIEW_FORMAT_FAILURE' ? [issue.reviewDiagnostic] : [])).toEqual([
            {round: 1, attempt: 1, cause}, {round: 1, attempt: 2, cause},
        ]);
        expect(JSON.stringify(review?.issues)).not.toContain('defensive-disclaimer');
        const calls = reviewCalls(requests, unit);
        expect(calls).toHaveLength(2);
        expect(calls[1].responseSchema).toEqual(calls[0].responseSchema);
        expect(calls[1].deadline).toBe(calls[0].deadline);
        expect(calls[1].prompt?.user.startsWith(calls[0].prompt!.user)).toBe(true);
        expect(saved?.run.progress.status).toBe('failed');
        expect(sectionRepairs(requests)).toEqual([]);
    });

    it('corrects a lone removed category once using only the three objective categories and keeps approved text', async () => {
        const fixture = fixtures.get('ordinary')!;
        const {options, requests, store} = optionsFor(fixture, (request, normal) =>
            request.purpose === 'v2-review:overview' && !request.prompt?.user.includes('《本轮回执格式修正》')
                ? {findings: [{...finding('lead'), category: 'defensive-disclaimer'}]} : normal);
        const {audit} = await runJournalV2(options);
        const calls = reviewCalls(requests, 'overview');
        expect(calls).toHaveLength(2);
        expect(subjects(calls[1])).toEqual(subjects(calls[0]));
        expect(ReviewCategorySchema.options).toEqual(objectiveCategories);
        expect(calls[0].responseSchema).toMatchObject({properties: {findings: {items: {properties: {
            category: {enum: objectiveCategories},
        }}}}});
        const prompt = calls[0].prompt!.user.slice(fixture.compiled.stablePrefix.user.length);
        expect(prompt).toContain('只报告三类客观阻断，纯文风、标点、轻微重复及偶发谨慎实操表述不报告。');
        const categoryLines = prompt.split('\n').filter(line => /^[a-z-]+：/.test(line));
        expect(categoryLines.map(line => line.split('：')[0])).toEqual(objectiveCategories);
        expect(categoryLines[0]).toContain('未知光线项保持未知。核对《全天光线推断》各时段');
        expect(categoryLines[0]).toContain('标为未知的光线项写成柔、硬、漫射、直射或低而柔');
        expect(categoryLines[0]).toContain('与相邻时段合写并沿用其光线性质');
        expect(calls[1].prompt?.user).toContain(`category 只填写 ${objectiveCategories.join('、')} 中的一类。`);
        for (const call of calls) expect(call.prompt?.user).not.toContain('defensive-disclaimer');
        expect(sectionRepairs(requests)).toEqual([]);
        expect(audit.reviews.overview.roundsUsed).toBe(1);
        expect(audit.reviews.overview.rounds[0].covered).toContainEqual({
            sectionId: 'lead', revision: 1, passed: true, contentDigest: audit.sections.lead.contentDigest,
        });
        const saved = await store.load(audit.runId);
        expect(saved?.items.find(row => row.itemKey === 'review:overview')?.issues.map(issue => [issue.code, issue.reviewDiagnostic])).toEqual([
            ['IGNORED_REVIEW_FINDING', {round: 1, attempt: 1, index: 0, cause: 'invalid-category'}],
            ['REVIEW_FORMAT_FAILURE', {round: 1, attempt: 1, cause: 'all-findings-invalid'}],
        ]);
    });

    it.each(['overview', 'cross-group'] as const)('uses the %s corrected verdict and repairs only its responsible text', async unit => {
        const {options, requests, store} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose !== `v2-review:${unit}` || !request.prompt?.user.includes('第 1 轮')) return normal;
            if (!request.prompt.user.includes('《本轮回执格式修正》'))
                return {findings: [{...finding('lead'), category: 'unsupported-style'}, finding('unassigned')]};
            return {comment: '仅为响应附加说明。', findings: [{
                ...finding('lead'), reason: '导语说有三个进行中窗口，随后列出了四个。',
                fixHint: '省去数量，明确区分进行中和待开始的时段。', comment: '无需保存的额外字段。',
            }]};
        });
        const result = await runJournalV2(options);
        const calls = reviewCalls(requests, unit);
        expect(calls).toHaveLength(3);
        expect(subjects(calls[0])).toEqual(subjects(calls[1]));
        expect(subjects(calls[2])).toEqual(['lead']);
        expect(calls[1].prompt?.user).toContain('sectionId 逐字使用本轮指定的责任文本 ID');
        expect(calls[1].prompt?.user).toContain('category 只填写');
        expect(calls[1].prompt?.user).not.toContain('unsupported-style');
        expect(calls.every(request => request.promptVersion === 'journal-v2.5')).toBe(true);
        expect(sectionRepairs(requests).map(request => request.allowedWriteKeys)).toEqual([['lead']]);
        expect(requests.filter(request => request.operation !== 'review').every(request => request.promptVersion === 'journal-v2.6')).toBe(true);
        expect(result.audit.reviews[unit].roundsUsed).toBe(2);
        expect(result.audit.reviews[unit].rounds[0].covered.find(row => row.sectionId === 'lead')).toMatchObject({revision: 1, passed: false});
        expect(result.audit.reviews[unit].rounds[1].covered).toEqual([{
            sectionId: 'lead', revision: 2, passed: true, contentDigest: result.audit.sections.lead.contentDigest,
        }]);
        const saved = await store.load(options.proposedRunId!);
        expect(JSON.stringify(saved?.items.find(row => row.itemKey === `review:${unit}`)?.issues)).not.toContain('无需保存的额外字段');
    });

    it('reserves one format correction independently in semantic rounds two and three', async () => {
        const id = 'street:film', unit = 'street';
        const {options, requests, store} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose !== `v2-review:${unit}`) return normal;
            if (request.prompt?.user.includes('第 1 轮')) return {findings: [finding(id)]};
            if (!request.prompt?.user.includes('《本轮回执格式修正》')) {
                if (request.prompt?.user.includes('第 2 轮')) throw new SiteModelError('SITE_MODEL_INVALID_JSON');
                return {findings: null};
            }
            return {findings: request.prompt.user.includes('第 2 轮') ? [finding(id)] : []};
        });
        const result = await runJournalV2(options);
        const calls = reviewCalls(requests, unit);
        expect(calls).toHaveLength(5);
        for (const call of calls.slice(1)) expect(subjects(call)).toEqual([id]);
        expect(result.audit.sections[id]).toMatchObject({revision: 3, repairCount: 2});
        expect(result.audit.reviews[unit].roundsUsed).toBe(3);
        expect(result.audit.reviews[unit].rounds.map(round => round.covered.find(proof => proof.sectionId === id)?.passed))
            .toEqual([false, false, true]);
        const saved = await store.load(options.proposedRunId!);
        expect(saved?.items.find(row => row.itemKey === `review:${unit}`)?.issues.flatMap(issue => issue.reviewDiagnostic ?? [])).toEqual([
            {round: 2, attempt: 1, cause: 'invalid-json'}, {round: 3, attempt: 1, cause: 'findings-not-array'},
        ]);
        expect(result.audit.technicalRetriesUsed).toBe(0);
    });

    it('persists a slower sibling proof after a format correction has terminally failed', async () => {
        const slower = deferred();
        const {options, store, requests} = optionsFor(fixtures.get('ordinary')!, async (request, normal) => {
            if (request.purpose === 'v2-review:overview') return {findings: null};
            if (request.purpose !== 'v2-review:street') return normal;
            if (!request.prompt?.user.includes('《本轮回执格式修正》')) return {};
            await slower.promise;
            return normal;
        });
        const checked = expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_REVIEW_RESPONSE'});
        await vi.waitFor(async () => {
            const partial = await store.load(options.proposedRunId!);
            expect(partial?.items.find(row => row.itemKey === 'review:overview')?.state).toBe('FAILED');
            expect(partial?.items.find(row => row.itemKey === 'review:street')?.state).toBe('PENDING');
            expect(partial?.items.some(row => row.itemKey === 'review:cross-group')).toBe(false);
            expect(partial?.run.progress.status).toBe('running');
        });
        slower.resolve();
        await checked;
        const saved = await store.load(options.proposedRunId!);
        expect(saved?.run.progress.status).toBe('failed');
        expect(saved?.items.find(row => row.itemKey === 'review:street')).toMatchObject({
            state: 'ACCEPTED', payload: {rounds: [{covered: expect.arrayContaining([expect.objectContaining({passed: true})])}]},
        });
        expect(reviewCalls(requests, 'overview')).toHaveLength(2);
        expect(reviewCalls(requests, 'street')).toHaveLength(2);
        expect(reviewCalls(requests, 'cross-group')).toHaveLength(0);
        expect(reviewCalls(requests, 'landscape')).toHaveLength(1);
    });

    it('closes a run recovered after committing a terminal review failure without redispatch', async () => {
        const controller = new AbortController();
        const {options, store, requests} = optionsFor(fixtures.get('ordinary')!, (request, normal) =>
            request.purpose === 'v2-review:overview' ? {findings: null} : normal, {signal: controller.signal});
        const firstStore = {
            open: store.open.bind(store), load: store.load.bind(store),
            compareAndSwap: async (...args: Parameters<typeof store.compareAndSwap>) => {
                const status = await store.compareAndSwap(...args);
                if (args[1].items?.some(change => change.next.itemKey === 'review:overview' && change.next.state === 'FAILED')) controller.abort();
                return status;
            },
        };
        await expect(runJournalV2({...options, store: firstStore})).rejects.toMatchObject({code: 'JOURNAL_V2_CANCELLED'});
        const before = await store.load(options.proposedRunId!);
        expect(before?.run.progress.status).toBe('running');
        expect(before?.items.find(row => row.itemKey === 'review:overview')?.state).toBe('FAILED');
        const dispatched = requests.length;
        await expect(runJournalV2({...options, signal: undefined, proposedRunId: randomUUID()}))
            .rejects.toMatchObject({code: 'JOURNAL_V2_REVIEW_RESPONSE'});
        expect(requests).toHaveLength(dispatched);
        expect((await store.load(options.proposedRunId!))?.run.progress.status).toBe('failed');
    });

    it('refuses assembly with missing, stale or mismatched final proof', async () => {
        const fixture = fixtures.get('multi-window')!;
        const {options, store} = optionsFor(fixture);
        const {audit, analysis} = await runJournalV2(options);
        const base = buildV2Foundation(fixture.models, analysis, fixture.knowledge, 'available');
        const snapshot = (await store.load(audit.runId))!;
        const review = snapshot.items.find(row => row.itemKey === 'review:overview')!;
        const row = snapshot.items.find(row => row.itemKey === sectionKey('headline'))!;
        if (review.kind !== 'review' || row.kind !== 'section') throw new Error('fixture missing');
        expect(() => assembleJournalV2({...snapshot, items: snapshot.items.filter(entry => entry !== review)},
            fixture.models, fixture.knowledge, base)).toThrow('JOURNAL_V2_MISSING_REVIEW');
        expect(() => assembleJournalV2({...snapshot, items: [...snapshot.items.filter(entry => entry !== row),
            {...row, revision: row.revision + 1}]}, fixture.models, fixture.knowledge, base)).toThrow('JOURNAL_V2_MISSING_FINAL_PROOF');
        expect(() => assembleJournalV2({...snapshot, items: [...snapshot.items.filter(entry => entry !== row),
            {...row, payload: draft('headline', '这段从未交给审核。')}]}, fixture.models, fixture.knowledge, base)).toThrow('JOURNAL_V2_INVALID_FINAL_DRAFT');
        const withoutRationale = structuredClone(snapshot);
        const editedReview = withoutRationale.items.find(entry => entry.itemKey === review.itemKey)!;
        if (editedReview.kind !== 'review') throw new Error('fixture missing');
        editedReview.payload.rounds[0].covered = editedReview.payload.rounds[0].covered.filter(proof => proof.sectionId !== 'analysis:edition-angle');
        expect(() => assembleJournalV2(withoutRationale, fixture.models, fixture.knowledge, base)).toThrow('JOURNAL_V2_MISSING_RATIONALE_PROOF');
    });
});

describe('V2 review response wire', () => {
    const assigned = new Map<string, ReviewField>([['analysis:window:W1', 'full'], ['street:advice', 'short']]);

    it('normalizes assigned rationale fields, drops extra keys, and checks full safety before truncation', () => {
        const id = 'analysis:window:W1', safe = '实'.repeat(399);
        const unsafe = '安全文本。'.repeat(100) + '<unsafe-provider-tail>';
        const reason = safe + '💡结尾', fixHint = '改'.repeat(401);
        const payload = {
            comments: 'extra-top-level-provider-text',
            findings: [
                {...finding(id, 'factual-contradiction', 'short'), reason, fixHint, ignored: 'extra-finding-provider-text'},
                finding(id, 'factual-contradiction', 'both'),
                finding('street:advice', 'factual-contradiction', 'full'),
                {...finding(id), reason: unsafe},
                {...finding(id), category: 'unrecognized-category'},
                finding('unassigned-provider-text'),
                {...finding(id), field: 'wrong'},
                {...finding(id), fixHint: '短'},
                'irrelevant-provider-text',
                finding('street:advice'),
            ],
        };
        const result = readReviewResponse(JSON.stringify(payload), assigned);
        expect(result.failure).toBeNull();
        expect(result.valid.map(finding => [finding.sectionId, finding.field])).toEqual([[id, 'full'], [id, 'full'], ['street:advice', 'short']]);
        expect(result.valid[0]).toEqual({...finding(id, 'factual-contradiction', 'full'), reason: safe, fixHint: fixHint.slice(0, 400)});
        expect(result.truncated).toEqual([
            {index: 0, cause: 'text-truncated', field: 'reason'}, {index: 0, cause: 'text-truncated', field: 'fixHint'},
        ]);
        expect(result.ignored).toEqual([
            {index: 2, cause: 'invalid-field'}, {index: 3, cause: 'unsafe-text', field: 'reason'},
            {index: 4, cause: 'invalid-category'}, {index: 5, cause: 'unassigned-section'}, {index: 6, cause: 'invalid-field'},
            {index: 7, cause: 'invalid-text', field: 'fixHint'}, {index: 8, cause: 'finding-not-object'},
        ]);
        expect(JSON.stringify(result)).not.toMatch(/provider-text|unsafe-provider-tail/);
    });

    it('keeps the thirty valid finding safety limit and accepts an empty findings array with notes', () => {
        const exact = Array(30).fill(finding('street:advice'));
        expect(readReviewResponse(JSON.stringify({findings: exact}), assigned).valid).toHaveLength(30);
        expect(readReviewResponse(JSON.stringify({findings: [...exact, exact[0]]}), assigned)).toMatchObject({
            valid: [], failure: {cause: 'finding-limit', index: 30},
        });
        expect(readReviewResponse('{"notes":"额外说明","findings":[]}', assigned)).toEqual({valid: [], failure: null, ignored: [], truncated: []});
    });
});

describe('V2 execution budgets, authority and checkpoint resume', () => {
    it('shares three transport retries, respects longer Retry-After and preserves content budget', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(start);
        let attempts = 0;
        const {options, dispatchTimes, requests} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose !== 'v2-analysis' || ++attempts > 3) return normal;
            throw attempts === 1 ? transportFault(request, 'SITE_MODEL_RATE_LIMITED', 17_000) :
                transportFault(request, attempts === 2 ? 'SITE_MODEL_TIMEOUT' : 'SITE_MODEL_INCOMPLETE_RESPONSE');
        });
        const task = runJournalV2(options);
        await vi.advanceTimersByTimeAsync(107_000);
        const result = await task;
        expect(dispatchTimes.slice(0, 4).map(at => at - start)).toEqual([0, 17_000, 47_000, 107_000]);
        expect(result.audit.technicalRetriesUsed).toBe(3);
        expect(result.audit.usage.unknownUsageCalls).toBe(3);
        expect(result.audit.usage.calls).toBe(requests.length);
        expect(sectionRepairs(requests)).toEqual([]);
        expect(requests.every(request => request.deadline === start + JOURNAL_V2_LIMITS.durationMs)).toBe(true);
    });

    it('blocks a fourth technical retry across editorial calls', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(start);
        let analysisAttempts = 0;
        const {options, requests, store} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose === 'v2-analysis' && ++analysisAttempts <= 3 || request.purpose === 'v2-edit:overview')
                throw transportFault(request, 'SITE_MODEL_TIMEOUT');
            return normal;
        });
        const checking = expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_TECHNICAL_RETRIES_EXHAUSTED'});
        await vi.advanceTimersByTimeAsync(100_000);
        await checking;
        expect(requests.filter(request => request.purpose === 'v2-edit:overview')).toHaveLength(1);
        expect(sectionRepairs(requests)).toEqual([]);
        const checkpoint = await store.load(options.proposedRunId!);
        expect(checkpoint?.run.progress).toMatchObject({status: 'failed', technicalRetriesUsed: 3});
        const dispatched = requests.length;
        await expect(runJournalV2({...options, proposedRunId: randomUUID()})).rejects.toMatchObject({code: 'JOURNAL_V2_RUN_CLOSED'});
        expect(requests).toHaveLength(dispatched);
        const another = await store.open({identity: {...options.identity, generationVersion: 2},
            proposedRunId: randomUUID(), deadlineAt: new Date(start + 1_000_000).toISOString()});
        expect(another.run.progress.technicalRetriesUsed).toBe(0);
    });

    it.each(['openai-compatible', 'codex-subscription'] as const)('bounds %s in-flight model calls', async provider => {
        let active = 0;
        let peak = 0;
        const gates: ReturnType<typeof deferred<void>>[] = [];
        const {options, requests} = optionsFor(fixtures.get('multi-window')!, async (request, normal) => {
            if (!request.purpose.startsWith('v2-edit:')) return normal;
            const gate = deferred();
            gates.push(gate);
            peak = Math.max(peak, ++active);
            request.onHttpStreamProgress?.('response-start');
            await gate.promise;
            active--;
            return normal;
        }, {model: {provider}});
        const running = runJournalV2(options);
        if (provider === 'openai-compatible') {
            await vi.waitFor(() => expect(gates).toHaveLength(4));
            gates.forEach(gate => gate.resolve());
        } else for (let index = 0; index < 4; index++) {
            await vi.waitFor(() => expect(gates).toHaveLength(index + 1));
            gates[index].resolve();
        }
        await running;
        expect(peak).toBe(provider === 'codex-subscription' ? 1 : 4);
        expect(requests.every(request => request.stream === (provider === 'codex-subscription' ? undefined : true))).toBe(true);
        if (provider === 'codex-subscription') expect(requests.some(request => request.onHttpStreamProgress)).toBe(false);
    });

    it.each(['response-start', 'timeout', 'completion'] as const)('opens HTTP initial groups on overview %s', async trigger => {
        vi.useFakeTimers();
        vi.setSystemTime(start);
        const overview = deferred();
        const {options, requests, dispatchTimes} = optionsFor(fixtures.get('multi-window')!, async (request, normal) => {
            if (request.purpose === 'v2-edit:overview') {
                request.onHttpStreamProgress?.('dispatched');
                await overview.promise;
            }
            return normal;
        });
        const task = runJournalV2(options);
        const edits = () => requests.filter(request => request.purpose.startsWith('v2-edit:'));
        await vi.advanceTimersByTimeAsync(trigger === 'timeout' ? 2999 : 500);
        expect(edits().map(request => request.purpose)).toEqual(['v2-edit:overview']);
        if (trigger === 'response-start') edits()[0].onHttpStreamProgress?.('response-start');
        if (trigger === 'completion') overview.resolve();
        await vi.advanceTimersByTimeAsync(trigger === 'timeout' ? 1 : 0);
        expect(edits()).toHaveLength(4);
        expect(dispatchTimes.slice(2, 5).map(at => at - start)).toEqual(Array(3).fill(trigger === 'timeout' ? 3000 : 500));
        overview.resolve();
        await task;
    });

    it('starts the overview wait after dispatch admission and drops a late readiness signal on deadline', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(start);
        const authority = deferred(), overview = deferred();
        let editorial = false;
        const {options, requests} = optionsFor(fixtures.get('multi-window')!, async (request, normal) => {
            if (request.purpose === 'v2-edit:overview') await overview.promise;
            return normal;
        }, {
            claimStartedAt: start - JOURNAL_V2_LIMITS.durationMs + 6000,
            verifyAuthority: async () => { if (editorial) await authority.promise; },
            onStage: event => { if (event.stage === 'editorial') editorial = true; },
        });
        const task = expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_DEADLINE'});
        await vi.advanceTimersByTimeAsync(4000);
        expect(requests.map(request => request.purpose)).toEqual(['v2-analysis']);
        authority.resolve();
        await vi.advanceTimersByTimeAsync(2000);
        await task;
        expect(requests.map(request => request.purpose)).toEqual(['v2-analysis', 'v2-edit:overview']);
        requests[1].onHttpStreamProgress?.('response-start');
        overview.resolve();
        await vi.advanceTimersByTimeAsync(3000);
        expect(requests).toHaveLength(2);
    });

    it('resumes pending editorial groups without warming an overview already checkpointed', async () => {
        const fixture = fixtures.get('multi-window')!;
        const controller = new AbortController();
        const {options, store, requests} = optionsFor(fixture, undefined, {signal: controller.signal});
        const firstStore = {
            open: store.open.bind(store), load: store.load.bind(store),
            compareAndSwap: async (...args: Parameters<typeof store.compareAndSwap>) => {
                const status = await store.compareAndSwap(...args);
                if (args[1].items?.some(change => change.next.itemKey === sectionKey('headline'))) controller.abort();
                return status;
            },
        };
        await expect(runJournalV2({...options, store: firstStore})).rejects.toMatchObject({code: 'JOURNAL_V2_CANCELLED'});
        expect(requests.map(request => request.purpose)).toEqual(['v2-analysis', 'v2-edit:overview']);
        const resumedCalls: SiteModelRequest[] = [];
        await runJournalV2({...options, signal: undefined, proposedRunId: randomUUID(), callModel: async request => {
            resumedCalls.push(request);
            return receipt(request, request.operation === 'review' ? {findings: []} :
                Object.fromEntries(request.allowedWriteKeys.map(id => [id, draft(id)])));
        }});
        expect(resumedCalls.filter(request => request.purpose.startsWith('v2-edit:')).map(request => request.purpose)).toEqual([
            'v2-edit:landscape', 'v2-edit:portrait', 'v2-edit:street',
        ]);
        expect(resumedCalls.some(request => request.onHttpStreamProgress)).toBe(false);
    });

    it('halves the active editorial concurrency after 429 and holds dispatch through Retry-After', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(start);
        let first = true;
        let active = 0;
        let postCooldownPeak = 0;
        const {options, requests, dispatchTimes} = optionsFor(fixtures.get('ordinary')!, async (request, normal) => {
            if (!request.purpose.startsWith('v2-edit:')) return normal;
            if (first) {
                first = false;
                throw transportFault(request, 'SITE_MODEL_RATE_LIMITED', 15_000);
            }
            if (Date.now() >= start + 15_000) {
                postCooldownPeak = Math.max(postCooldownPeak, ++active);
                await new Promise(resolve => setTimeout(resolve, 1));
                active--;
            }
            return normal;
        });
        const task = runJournalV2(options);
        await vi.advanceTimersByTimeAsync(15_010);
        await task;
        const editTimes = dispatchTimes.filter((_, index) => requests[index].purpose.startsWith('v2-edit:'));
        expect(editTimes).toHaveLength(5);
        expect(postCooldownPeak).toBeLessThanOrEqual(2);
        expect(editTimes.every(time => time === start || time >= start + 15_000)).toBe(true);
    });

    it('aborts at the hard deadline and drops an uncooperative late provider response', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(start);
        const gate = deferred<unknown>();
        const {options, requests, store} = optionsFor(fixtures.get('ordinary')!, () => gate.promise);
        const pending = expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_DEADLINE'});
        await vi.advanceTimersByTimeAsync(JOURNAL_V2_LIMITS.durationMs);
        await pending;
        gate.resolve(fixtures.get('ordinary')!.wire);
        await vi.advanceTimersByTimeAsync(0);
        expect(requests).toHaveLength(1);
        expect(requests[0].signal?.aborted).toBe(true);
        const saved = await store.load(options.proposedRunId!);
        expect(saved?.run.progress.frozenAnalysis).toBeNull();
        expect(saved?.run.progress.usage).toMatchObject({calls: 1, unknownUsageCalls: 1});
    });

    it.each(['lease', 'profile'] as const)('stops when %s authority is lost and drops the late response', async authority => {
        const gate = deferred<unknown>();
        const dispatched = deferred();
        let revoked = false;
        const error = authority === 'lease' ? Object.assign(new Error('LEASE_LOST'), {code: 'LEASE_LOST'}) :
            new SiteModelError('SITE_CONFIG_CHANGED');
        const {options, requests, store} = optionsFor(fixtures.get('ordinary')!, () => {
            dispatched.resolve();
            return gate.promise;
        }, {verifyAuthority: async () => { if (revoked) throw error; }});
        const checking = expect(runJournalV2(options)).rejects.toBe(error);
        await dispatched.promise;
        revoked = true;
        gate.resolve(fixtures.get('ordinary')!.wire);
        await checking;
        expect(requests).toHaveLength(1);
        const saved = await store.load(options.proposedRunId!);
        expect(saved?.run.progress.frozenAnalysis).toBeNull();
        expect(saved?.run.progress.usage.unknownUsageCalls).toBe(1);
    });

    it('resumes pending review and original deadline with zero redispatch of completed items', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(start);
        const fixture = fixtures.get('multi-window')!;
        const controller = new AbortController();
        const paused = deferred<unknown>();
        const first = optionsFor(fixture, (request, normal) => {
            if (request.purpose === 'v2-review:cross-group') return paused.promise;
            return normal;
        }, {signal: controller.signal});
        const firstStore = first.store;
        const interrupted = expect(runJournalV2(first.options)).rejects.toMatchObject({code: 'JOURNAL_V2_CANCELLED'});
        await vi.advanceTimersByTimeAsync(10_000);
        const partial = (await firstStore.load(first.options.proposedRunId!))!;
        expect(partial.items.filter(row => row.kind === 'review' && row.state === 'ACCEPTED')).toHaveLength(4);
        const pending = partial.items.find(row => row.itemKey === 'review:cross-group');
        expect(pending).toMatchObject({payload: {roundsUsed: 1, pending: {round: 1}}});
        controller.abort();
        await interrupted;
        paused.resolve({findings: [finding('headline')]});
        await vi.advanceTimersByTimeAsync(800_000);
        const second = optionsFor(fixture, undefined, {
            ...first.options, proposedRunId: randomUUID(), signal: undefined, callModel: undefined,
        });
        const resumedRequests: SiteModelRequest[] = [];
        second.options.callModel = async request => {
            resumedRequests.push(request);
            return receipt(request, {findings: []});
        };
        const complete = await runJournalV2(second.options);
        expect(resumedRequests.map(request => request.purpose)).toEqual(['v2-review:cross-group']);
        expect(resumedRequests[0].deadline).toBe(start + JOURNAL_V2_LIMITS.durationMs);
        expect(complete.audit.runId).toBe(partial.run.runId);
        expect(complete.audit.reviews.overview.roundsUsed).toBe(1);
        expect(complete.audit.reviews['cross-group'].rounds[0].covered).toEqual(
            pending?.kind === 'review' ? pending.payload.pending!.subjects.map(subject => ({...subject, passed: true})) : [],
        );
        expect(complete.audit.usage.unknownUsageCalls).toBe(1);
    });

    it('resumes an incremental cross-group review with persisted findings and current topical proof', async () => {
        const controller = new AbortController();
        const paused = deferred<unknown>();
        const reached = deferred();
        const problem = finding('lead', 'missing-or-inconsistent');
        const {options, store, requests} = optionsFor(fixtures.get('ordinary')!, (request, normal) => {
            if (request.purpose !== 'v2-review:cross-group') return normal;
            if (request.prompt?.user.includes('第 1 轮')) return {findings: [problem]};
            reached.resolve();
            return paused.promise;
        }, {signal: controller.signal});
        const interrupted = expect(runJournalV2(options)).rejects.toMatchObject({code: 'JOURNAL_V2_CANCELLED'});
        await reached.promise;
        controller.abort();
        await interrupted;
        const before = (await store.load(options.proposedRunId!))!;
        expect(before.items.find(row => row.itemKey === 'section:lead')).toMatchObject({
            state: 'ACCEPTED', revision: 2, issues: [{code: 'ADDRESSED_FINDING', fieldPath: ['short'], finding: problem}],
        });
        expect(before.items.find(row => row.itemKey === 'review:cross-group')).toMatchObject({
            payload: {pending: {round: 2, priorFindings: [problem]}},
        });
        expect(before.items.find(row => row.itemKey === 'review:overview')).toMatchObject({
            state: 'ACCEPTED', payload: {pending: null, roundsUsed: 2, rounds: [
                expect.anything(), {round: 2, covered: [expect.objectContaining({sectionId: 'lead', revision: 2, passed: true})]},
            ]},
        });
        paused.resolve({findings: [problem]});
        const resumeCalls: SiteModelRequest[] = [];
        const {audit} = await runJournalV2({...options, signal: undefined, proposedRunId: randomUUID(), callModel: async request => {
            resumeCalls.push(request);
            return receipt(request, {findings: []});
        }});
        expect(resumeCalls.map(request => request.purpose)).toEqual(['v2-review:cross-group']);
        expect(resumeCalls[0].prompt).toEqual(reviewCalls(requests, 'cross-group')[1].prompt);
        expect(resumeCalls[0].prompt?.user).toContain(problem.reason);
        expect((await store.load(audit.runId))?.items.find(row => row.itemKey === 'section:lead')?.issues).toEqual([]);
        expect(audit.reviews['cross-group'].pending).toBeNull();
        expect(audit.reviews['cross-group'].rounds[1].covered[0]).toMatchObject({sectionId: 'lead', revision: 2, passed: true});
        expect(JournalV2AuditSchema.parse(audit)).toEqual(audit);
        expect(JSON.stringify(audit)).not.toContain('priorFindings');
    });

    it('preserves a reserved second repair and prior proof on interrupted rerun', async () => {
        const fixture = fixtures.get('ordinary')!;
        const firstController = new AbortController();
        const repairGate = deferred<unknown>();
        const reached = deferred();
        const id = 'street:film';
        const first = optionsFor(fixture, (request, normal) => {
            if (request.purpose === 'v2-review:street') return {findings: [finding(id)]};
            if (request.modelOverride) {
                reached.resolve();
                return repairGate.promise;
            }
            return normal;
        }, {signal: firstController.signal});
        const interrupted = expect(runJournalV2(first.options)).rejects.toMatchObject({code: 'JOURNAL_V2_CANCELLED'});
        await reached.promise;
        firstController.abort();
        await interrupted;
        const before = (await first.store.load(first.options.proposedRunId!))!;
        expect(before.items.find(row => row.itemKey === sectionKey(id))).toMatchObject({state: 'REPAIR_PENDING', repairCount: 2, revision: 2});
        repairGate.resolve({[id]: draft(id, '迟到的结果不能进入版本记录。')});
        const requests: SiteModelRequest[] = [];
        const result = await runJournalV2({...first.options, proposedRunId: randomUUID(), signal: undefined, callModel: async request => {
            requests.push(request);
            return receipt(request, request.operation === 'review' ? {findings: []} : {[id]: draft(id, '用新一张画面表现街角色块。')});
        }});
        expect(requests.map(r => [r.purpose, r.modelOverride])).toEqual([
            ['v2-section-repair', 'strong-photography'], ['v2-review:street', undefined], ['v2-review:cross-group', undefined],
        ]);
        expect(subjects(requests[1])).toEqual([id]);
        expect(result.audit.sections[id]).toMatchObject({revision: 3, repairCount: 2, state: 'ACCEPTED'});
        expect(result.audit.reviews.street.roundsUsed).toBe(3);
        expect(result.audit.usage.unknownUsageCalls).toBe(1);
    });

    it('retains shared Retry-After and retry count when process stops mid-backoff', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(start);
        const controller = new AbortController();
        const fixture = fixtures.get('ordinary')!;
        const first = optionsFor(fixture, request => {
            throw transportFault(request, 'SITE_MODEL_RATE_LIMITED', 50_000);
        }, {signal: controller.signal});
        const interrupted = expect(runJournalV2(first.options)).rejects.toMatchObject({code: 'JOURNAL_V2_CANCELLED'});
        await vi.advanceTimersByTimeAsync(12_000);
        const partial = (await first.store.load(first.options.proposedRunId!))!;
        expect(partial.run.progress).toMatchObject({technicalRetriesUsed: 1, retryNotBeforeAt: new Date(start + 50_000).toISOString()});
        controller.abort();
        await interrupted;
        const calls: SiteModelRequest[] = [];
        const running = runJournalV2({...first.options, signal: undefined, proposedRunId: randomUUID(), callModel: async request => {
            calls.push(request);
            const body = request.purpose === 'v2-analysis' ? fixture.wire : request.operation === 'review' ? {findings: []} :
                Object.fromEntries(request.allowedWriteKeys.map(id => [id, draft(id)]));
            return receipt(request, body);
        }});
        await vi.advanceTimersByTimeAsync(37_999);
        expect(calls).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(1);
        const result = await running;
        expect(calls.length).toBeGreaterThan(0);
        expect(result.audit.technicalRetriesUsed).toBe(1);
        expect(result.audit.deadlineAt).toBe(partial.run.deadlineAt);
    });

    it('keeps original deadline and enforces atomic compare-and-swap and idempotent replay', async () => {
        const {options, store} = optionsFor(fixtures.get('ordinary')!);
        const deadlineAt = new Date(Date.now() + 100_000).toISOString();
        const runId = options.proposedRunId!;
        const opened = await store.open({identity: options.identity, proposedRunId: runId, deadlineAt});
        const same = await store.open({identity: options.identity, proposedRunId: randomUUID(), deadlineAt: new Date(Date.now() + 900_000).toISOString()});
        expect(same.run.runId).toBe(runId);
        expect(same.run.deadlineAt).toBe(deadlineAt);
        const next = {...opened.run.progress, technicalRetriesUsed: 1};
        const mutation = {run: {expectedVersion: opened.run.version, next}};
        expect(await store.compareAndSwap(runId, mutation)).toBe('written');
        expect(await store.compareAndSwap(runId, mutation)).toBe('already-applied');
        expect(await store.compareAndSwap(runId, {run: {...mutation.run, next: {...next, technicalRetriesUsed: 2}}})).toBe('conflict');
        expect((await store.load(runId))?.run.progress.technicalRetriesUsed).toBe(1);
    });
});
