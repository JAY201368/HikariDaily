import { z } from 'zod';
import { assertPublicJson } from '../../store/contracts';
import { genres, ChiefEditorResponseSchema, FrontPageDispatchSchema, GenreColumnSchema, type StablePrefixV3, type UnitDraft, type UnitId } from './contracts';
import { unsafeProse, validateUnitHard } from './validate';

// Decode the envelope independently. A bad field in one revision can only affect its own unit.
const envelope = ChiefEditorResponseSchema.extend({
    revisedFrontPage: z.unknown().optional(),
    revisedChapters: z.strictObject({landscape: z.unknown().optional(), portrait: z.unknown().optional(), street: z.unknown().optional()}).nullish(),
});
// Strict HTTP/Codex schemas require every object property in required. Text-mode
// gateways can still return the compact optional-field representation.
export const ChiefEditorWireSchema = z.strictObject({
    status: z.enum(['pass','revised']), notes: z.array(z.string().max(240)).max(6),
    revisedFrontPage: FrontPageDispatchSchema.nullable(),
    revisedChapters: z.strictObject({
        landscape: GenreColumnSchema.nullable(), portrait: GenreColumnSchema.nullable(), street: GenreColumnSchema.nullable(),
    }).nullable(),
});
export function chiefPrompt(prefix: StablePrefixV3, drafts: Partial<Record<UnitId, UnitDraft>>, reference?: unknown) {
    return {system: prefix.system, user: [prefix.user, '只审三项客观硬伤：与光质未知、降水预报等事实矛盾；与户外阻断、时段资格冲突；各篇主推、时段口径互相冲突。保留作者文风。',
        '无硬伤输出 {"status":"pass"}。需改时在同一响应直接交成稿：{"status":"revised","revisedFrontPage":完整手记,"revisedChapters":{"landscape":完整专栏}}。只有需要修改且送审的篇目填正文。结构化输出中，未改字段填 null、notes 可填 []。各篇保留自己的授权知识范围。',
        ...(reference ? [`已印文章供对照，禁止改动：${JSON.stringify(reference)}`] : []),
        `送审初稿：${JSON.stringify(drafts)}`].join('\n')};
}
export type PolishResult = {state: 'VERIFIED'; draft: UnitDraft} | {state: 'CORRECTION'; issues: string[]; revision: string | null};
export function applyChiefResponse(raw: unknown, drafts: Partial<Record<UnitId, UnitDraft>>, keys: Record<UnitId, string[]>) {
    const reply = envelope.parse(raw);
    const revisions = new Map<UnitId, unknown>();
    if (reply.revisedFrontPage != null) revisions.set('front-page', reply.revisedFrontPage);
    for (const genre of genres) if (reply.revisedChapters?.[genre] != null) revisions.set(`chapter:${genre}`, reply.revisedChapters![genre]);
    if ((reply.status === 'revised') !== (revisions.size > 0) || [...revisions.keys()].some(unit => !drafts[unit]))
        throw Error('CHIEF_WRITE_SCOPE');
    const outcomes = new Map<UnitId, PolishResult>();
    for (const [id, draft] of Object.entries(drafts)) {
        const unit = id as UnitId;
        if (!revisions.has(unit)) { outcomes.set(unit, {state: 'VERIFIED', draft}); continue; }
        const revision = revisions.get(unit);
        const check = validateUnitHard(unit, revision, keys[unit]);
        if (check.ok) outcomes.set(unit, {state: 'VERIFIED', draft: check.draft});
        else {
            // Never persist arbitrary provider fields, credentials or prompt injection as repair context.
            let text: string | null = null;
            try {
                assertPublicJson(revision);
                const encoded = JSON.stringify(revision);
                if (encoded && encoded.length <= 8000 && !unsafeProse(encoded.replaceAll(/K_[\w-]+/gu, '出处'))) text = encoded;
            } catch { /* Keep safe diagnostics only. */ }
            outcomes.set(unit, {state: 'CORRECTION', issues: check.issues, revision: text});
        }
    }
    return outcomes;
}
