import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileDirectorDecision } from '../../src/server/journal/generation/v3/director';
import { createDataOnlyContent } from '../../src/content/journal';
import { JournalGenerationAuditSchema } from '../../src/server/journal/generation/contracts';
import { checkJournal } from '../../src/server/journal/generation/validation';
import { digest } from '../../src/server/journal/store/contracts';
import { SiteModelError, type SiteModelRequest, type SiteModelResult } from '../../src/server/journal/model';
import { buildTruthPacket, JOURNAL_V3_PROTOCOL, MemoryV3CheckpointStore, runJournalV3,
    type JournalV3Options, type JournalV3Stage } from '../../src/server/journal/generation/v3';
import { chapter, front } from '../fixtures/journal-generation/v3';
import { frozenCapture } from '../fixtures/journal-generation/v2/samples';
vi.mock('server-only', () => ({}));

type Handler = (request: SiteModelRequest, normal: unknown) => unknown;
function setup(handler?: Handler) {
    const models = frozenCapture('multi-window');
    const packet = buildTruthPacket(models,[]);
    const calls: SiteModelRequest[] = [];
    const identity = {protocolVersion:JOURNAL_V3_PROTOCOL, placeId:models.evidence.target.locationId,localDate:models.evidence.target.localDate,
        knowledgeDigest:digest([]),configVersion:1,generationVersion:1,evidenceId:models.evidence.id,jobId:randomUUID()} as const;
    const store = new MemoryV3CheckpointStore();
    const options: JournalV3Options = {identity,models,knowledge:[],model:{provider:'openai-compatible'},store,callModel:async req => {
        calls.push(req);
        req.onHttpStreamProgress?.('response-start');
        const normal = req.purpose === 'v3-chief-editor' ? {status:'pass'} : req.purpose === 'v3-director' ?
            {internalAngle:'沿着城市与江岸的交界安排整期画面。',goals:packet.goals.map(goal => ({goal,physicalLevel:null,imageLevel:3})),
                preferredWindowIds:[],sunsetPhysicalLevel:null} : req.allowedWriteKeys[0] === 'front-page' ? front : chapter;
        const output = handler ? await handler(req,normal) : normal;
        return {configVersion:req.configVersion,requestId:req.requestId,purpose:req.purpose,promptVersion:req.promptVersion,
            requested:{provider:'openai-compatible',model:'fixture',effort:null},observed:{model:'fixture',effort:null},
            receipt:{configVersion:req.configVersion,generationRunId:req.generationRunId,requestId:req.requestId,operation:req.operation,
                profileId:randomUUID(),profileRevision:1,dispatchState:'dispatched',usageState:'reported',outputMode:'text',dispatchWaitMs:0,lockWaitMs:null,
                providerDurationMs:10,httpStatus:200,retryAfterAt:null,finishReason:'stop',responseBytes:100,responseComplete:true},
            usage:{inputTokens:20,cachedInputTokens:10,outputTokens:4,totalTokens:24},durationMs:15,finishedAt:new Date().toISOString(),isolation:null,
            writeScope:{operation:'generation',allowedWriteKeys:req.allowedWriteKeys},runtimeVersion:null,payload:JSON.stringify(output)} satisfies SiteModelResult;
    }};
    return {options,calls,store};
}
afterEach(() => vi.useRealTimers());
describe('V3 edition', () => {
    it('publishes after exactly six calls with the same frozen prefix and settles receipts', async () => {
        const {options,calls} = setup();
        const result = await runJournalV3(options);
        expect(calls.map(c => c.purpose)).toEqual(['v3-director','v3-author','v3-author','v3-author','v3-author','v3-chief-editor']);
        expect(calls[1].allowedWriteKeys).toEqual(['front-page']);
        const prefix = calls[1].prompt!.user.split('写本刊头版')[0];
        for (const request of calls.slice(1)) {
            expect(request.prompt!.user.startsWith(prefix)).toBe(true);
            expect(request.stream).toBe(true);
        }
        for (const request of calls.slice(1, 5)) expect(request.prompt!.system).toBe(calls[1].prompt!.system);
        expect(calls[5].prompt!.system).toContain('值班总编');
        expect(calls[5].prompt!.system).not.toBe(calls[1].prompt!.system);
        for (const [index, name] of ['风光', '人像', '街拍'].entries())
            expect(calls[index + 2].prompt!.user).toContain(`写本刊「${name}」专栏`);
        expect(result.usage).toEqual({calls:6,unknownUsageCalls:0,inputTokens:120,cachedInputTokens:60,outputTokens:24,providerMs:60});
        expect(result.editorial.pendingGenres).toEqual([]);
        expect((await runJournalV3(options)).editorial).toEqual(result.editorial);
        expect(calls).toHaveLength(6);
    });
    it('accepts a whole fenced response and rejects duplicate fields inside chapter sections', async () => {
        const {options,calls} = setup();
        const model = options.callModel!;
        let corrupt = true;
        options.callModel = async req => {
            const response = await model(req);
            if (req.allowedWriteKeys[0] === 'chapter:street' && corrupt) {
                corrupt = false;
                response.payload = response.payload.replace('"heading":','"heading":"重复位置","heading":');
            }
            return {...response, payload: ['`'.repeat(3) + 'json',response.payload,'`'.repeat(3)].join('\n')};
        };
        expect((await runJournalV3(options)).editorial.pendingGenres).toEqual([]);
        expect(calls.filter(c => c.operation === 'repair').map(c => c.allowedWriteKeys)).toEqual([['chapter:street']]);
    });
    it('sends closed strict schemas and accepts the nullable provider wire representation', async () => {
        const {options,calls} = setup((r,v) => r.purpose === 'v3-chief-editor'
            ? {status:'revised',notes:[],revisedFrontPage:null,revisedChapters:{landscape:null,street:null,portrait:chapter}} : v);
        const result = await runJournalV3(options);
        expect(result.editorial.pendingGenres).toEqual([]);
        const strict = (schema: unknown) => {
            if (!schema || typeof schema !== 'object') return;
            for (const [key, value] of Object.entries(schema)) {
                if (key === 'properties') {
                    expect(Reflect.get(schema,'required').sort()).toEqual(Object.keys(value).sort());
                    expect(Reflect.get(schema,'additionalProperties')).toBe(false);
                }
                strict(value);
            }
        };
        for (const call of calls) strict(call.responseSchema);
    });
    it('takes direct edits and repairs only one out-of-bounds unit once', async () => {
        const headline = '穿过窗框看江岸的层次';
        const {options,calls} = setup((r,v) => r.purpose === 'v3-chief-editor'
            ? {status:'revised',revisedFrontPage:{...front,headline},revisedChapters:{street:{...chapter,lead:'短'}}} : v);
        const result = await runJournalV3(options);
        expect(result.editorial.frontPage.headline).toBe(headline);
        expect(result.editorial.chapters.street).toEqual(chapter);
        expect(calls.slice(6).map(r => [r.purpose,r.allowedWriteKeys])).toEqual([['v3-polish-repair',['chapter:street']]]);
    });
    it('isolates a bad chief revision and never silently accepts the old draft', async () => {
        const {options,calls} = setup((r,v) => r.purpose === 'v3-chief-editor'
            ? {status:'revised',revisedChapters:{portrait:{...chapter,knowledgeKeys:['bad']}}} : r.purpose === 'v3-polish-repair' ? {} : v);
        const result = await runJournalV3(options);
        expect(result.editorial.pendingGenres).toEqual(['portrait']);
        expect(result.editorial.chapters.portrait).toBeNull();
        expect(calls).toHaveLength(7);
    });
    it('repairs one draft, publishes remaining units, then reprints only the missing genre', async () => {
        let broken = true;
        let first = true;
        const {options,calls} = setup((r,v) => {
            if (r.purpose === 'v3-author' && r.allowedWriteKeys[0] === 'chapter:street' && first) { first=false; return {}; }
            return broken && r.purpose === 'v3-author' && r.allowedWriteKeys[0] === 'chapter:portrait' ? {} : v;
        });
        const before = await runJournalV3(options);
        expect(before.editorial.pendingGenres).toEqual(['portrait']);
        expect(calls.filter(r => r.operation === 'repair')).toHaveLength(3);
        const n = calls.length;
        broken = false;
        const after = await runJournalV3({...options,identity:{...options.identity,jobId:randomUUID()},onlyGenres:['portrait'],base:before});
        expect(calls.slice(n).map(r => r.allowedWriteKeys)).toEqual([['chapter:portrait'],['chapter:portrait']]);
        expect(after.editorial.frontPage).toEqual(before.editorial.frontPage);
        expect(after.editorial.pendingGenres).toEqual([]);
        expect(after.plan).toEqual(before.plan);
    });
    it.each([
        [undefined, 'bc584e698be04374a3601d09db2eddc7a05d56214c0b6d1c6fc8f42fd58c14fc'],
        ['editorial-v1', 'f4023fc88eb7f17cf74649d6b5267181d9e8d50049570a84073b8efef9f63e58'],
    ] as const)('verifies the stored %s prefix before reprinting its missing column', async (briefVersion, originalDigest) => {
        const {options,calls} = setup();
        const initial = await runJournalV3(options);
        initial.editorial.chapters.street = null;
        initial.editorial.pendingGenres = ['street'];
        const legacy = briefVersion === undefined;
        const oldPacket = buildTruthPacket(options.models, options.knowledge, legacy);
        const {plan} = compileDirectorDecision(initial.plan.decision, oldPacket, options.models, {...initial.plan, briefVersion}, initial.plan.fusion.parameters, legacy);
        expect(plan.prefixDigest).toBe(originalDigest);
        const audit = JournalGenerationAuditSchema.shape.v3Audit.unwrap().parse({plan, runId:initial.runId, usage:initial.usage,
            deadlineAt:initial.deadlineAt, technicalRetriesUsed:0, editorialDigest:digest(initial.editorial)});
        const body = {...createDataOnlyContent(options.models, plan.fusion), mode:'ai' as const, editorial:initial.editorial};
        expect(checkJournal(body, options.models, plan.fusion, [], audit).issues).toEqual([]);
        const reprint = (prefixDigest: string) => runJournalV3({...options, identity:{...options.identity,jobId:randomUUID()},
            onlyGenres:['street'], base:{editorial:initial.editorial,plan:{...plan,prefixDigest}}});
        await expect(reprint('0'.repeat(64))).rejects.toThrow('JOURNAL_V3_FROZEN_PLAN_CHANGED');
        const result = await reprint(plan.prefixDigest);
        expect(result.plan).toEqual(initial.plan);
        expect(result.plan.briefVersion).toBe('editorial-v2');
        expect(result.editorial.frontPage).toEqual(initial.editorial.frontPage);
        expect(calls.slice(6).map(r => r.purpose)).toEqual(['v3-author','v3-chief-editor']);
        expect(calls[6].prompt!.user).not.toContain('可选时段（键、题材');
    });
    it('repairs only a malformed chief envelope and sends back structural issue codes', async () => {
        const {options, calls} = setup((r, v) => r.purpose === 'v3-chief-editor' && r.operation !== 'repair'
            ? {status:'sensitive-model-text', extra:'untrusted model reply'} : v);
        const diagnostic = vi.fn();
        options.onCallDiagnostic = diagnostic;
        expect((await runJournalV3(options)).editorial.pendingGenres).toEqual([]);
        const [initial, repair] = calls.filter(c => c.purpose === 'v3-chief-editor');
        expect(repair.operation).toBe('repair');
        expect(repair.allowedWriteKeys).toEqual(initial.allowedWriteKeys);
        expect(repair.prompt!.user).toContain('status: invalid_value');
        expect(repair.prompt!.user).not.toContain('sensitive-model-text');
        expect(diagnostic.mock.calls).toEqual([[{stage:'chief-editor', purpose:'v3-chief-editor', code:'JOURNAL_V3_CHIEF_ENVELOPE',
            attemptWillRetry:true, retryClass:null, dispatchState:'dispatched', durationMs:15}]]);
    });
    it.each([
        [{status:'unexpected'}, 'JOURNAL_V3_CHIEF_ENVELOPE', [true, false]],
        [{status:'pass', revisedFrontPage:front}, 'JOURNAL_V3_CHIEF_WRITE_SCOPE', [false]],
    ] as const)('bounds chief failure %# and closes the run', async (reply, code, retries) => {
        const {options, calls} = setup((r, v) => r.purpose === 'v3-chief-editor' ? reply : v);
        const diagnostic = vi.fn();
        options.onCallDiagnostic = diagnostic;
        await expect(runJournalV3(options)).rejects.toThrow(code);
        expect(calls.filter(c => c.purpose === 'v3-chief-editor')).toHaveLength(retries.length);
        expect(diagnostic.mock.calls.map(([e]) => [e.code,e.attemptWillRetry])).toEqual(retries.map(retry => [code,retry]));
        await expect(runJournalV3(options)).rejects.toThrow('JOURNAL_V3_RUN_FAILED');
    });
    it('rejects an edit to an unsubmitted reprint unit without repair', async () => {
        const {options, calls} = setup((r, v) => r.purpose === 'v3-chief-editor' && !r.allowedWriteKeys.some(key => key === 'front-page')
            ? {status:'revised', revisedFrontPage:front} : v);
        const base = await runJournalV3(options);
        base.editorial.chapters.street = null;
        base.editorial.pendingGenres = ['street'];
        await expect(runJournalV3({...options, identity:{...options.identity,jobId:randomUUID()}, base, onlyGenres:['street']}))
            .rejects.toThrow('JOURNAL_V3_CHIEF_WRITE_SCOPE');
        expect(calls.slice(6).map(c => c.operation)).toEqual(['generation', 'generation']);
    });
    it('keeps the single chief repair spent after a worker stops mid-dispatch', async () => {
        const {options, calls} = setup((r, v) => {
            if (r.purpose !== 'v3-chief-editor') return v;
            if (r.operation === 'repair') throw Error('worker-stopped');
            return {};
        });
        await expect(runJournalV3(options)).rejects.toThrow('worker-stopped');
        await expect(runJournalV3(options)).rejects.toThrow('JOURNAL_V3_CHIEF_ENVELOPE');
        expect(calls.filter(c => c.purpose === 'v3-chief-editor').map(c => c.operation)).toEqual(['generation','repair']);
    });
    it('closes after the deadline and keeps a pre-deadline interruption resumable', async () => {
        vi.useFakeTimers();
        const {options, calls, store} = setup();
        const alarm = new AbortController();
        options.onStage = () => alarm.abort(Error('LEASE_LOST'));
        await expect(runJournalV3({...options, signal:alarm.signal})).rejects.toThrow('LEASE_LOST');
        const reopen = () => store.open(options.identity, randomUUID(), new Date(Date.now() + 600_000).toISOString());
        const stopped = await reopen();
        expect(stopped.progress.status).toBe('running');
        vi.setSystemTime(Date.parse(stopped.deadlineAt));
        await expect(runJournalV3(options)).rejects.toThrow('JOURNAL_V3_DEADLINE');
        expect((await reopen()).progress.status).toBe('failed');
        expect(calls).toHaveLength(1);
    });
    it.each(['director','authoring','chief-editor'] as const)('recovers after %s with zero duplicate calls',async stage => {
        const {options,calls} = setup();
        options.onStage = (done:JournalV3Stage) => { if (done === stage) throw Error('worker-stopped'); };
        await expect(runJournalV3(options)).rejects.toThrow('worker-stopped');
        const resumed = await runJournalV3({...options,onStage:undefined});
        expect(resumed.editorial.pendingGenres).toEqual([]);
        expect(calls).toHaveLength(6);
    });
    it('bounds director repairs and prevents resurrecting failed front pages', async () => {
        for (const purpose of ['v3-director','v3-author']) {
            const {options,calls} = setup((r,v) => r.purpose === purpose && (purpose === 'v3-director' || r.allowedWriteKeys[0] === 'front-page') ? {} : v);
            await expect(runJournalV3(options)).rejects.toThrow(/EXHAUSTED/);
            const n = calls.length;
            expect(calls.filter(r => r.operation === 'repair')).toHaveLength(2);
            await expect(runJournalV3(options)).rejects.toThrow('RUN_FAILED');
            expect(calls).toHaveLength(n);
        }
    });
    it('honors transport backoff, aborts changed authority and keeps unknown calls unestimated',async () => {
        vi.useFakeTimers();
        let fail = true;
        const {options,calls} = setup((_r,v) => { if (fail) { fail=false; throw new SiteModelError('SITE_MODEL_RATE_LIMITED'); } return v; });
        const diagnostic = vi.fn(() => { throw Error('diagnostic storage unavailable'); });
        options.onCallDiagnostic = diagnostic;
        const running = runJournalV3(options);
        await vi.advanceTimersByTimeAsync(9_999);
        expect(calls).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(2);
        const result = await running;
        expect(result.technicalRetriesUsed).toBe(1);
        expect(diagnostic).toHaveBeenCalledWith({stage:'director', purpose:'v3-director', code:'SITE_MODEL_RATE_LIMITED',
            dispatchState:'unknown', retryClass:'transport', attemptWillRetry:true, durationMs:null});
        expect(result.usage.unknownUsageCalls).toBe(1);
        const revoked = setup();
        revoked.options.verifyAuthority = async () => { if (revoked.calls.length) throw Error('KNOWLEDGE_CHANGED'); };
        await expect(runJournalV3(revoked.options)).rejects.toThrow('KNOWLEDGE_CHANGED');
        expect(revoked.calls).toHaveLength(1);
    });
});
