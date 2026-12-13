/**
 * 文件作用：校验 V3 写作单元的结构、文本安全、栏目要求和允许使用的知识引用。
 *
 * 模块调用关系：
 * - 上游调用方：v3/engine、director 与 chief-editor，以及经 v3/index 调用的 generation/validation。
 * - 下游依赖：v3/contracts 定义规则所用结构，generation/knowledge 检查外部指令，journal/store/contracts 校验公开数据。
 */
import { assertPublicJson } from '../../store/contracts';
import { externalInstruction } from '../knowledge';
import { FrontPageDispatchSchema, GenreColumnSchema, type UnitDraft, type UnitId } from './contracts';

export function unsafeProse(value: string) {
    const text = value.normalize('NFKC');
    if (/[<>]|\]\(|(?:https?:\/\/|www\.)|[\p{Cc}\p{Cf}\p{Cs}]|(?<![a-z0-9_])W\d+(?![a-z0-9_])|K_/iu.test(text) || externalInstruction(text))
        return true;
    try { assertPublicJson(text); return false; } catch { return true; }
}
export type HardCheck = {ok: true; draft: UnitDraft} | {ok: false; issues: string[]};
export function validateUnitHard(unit: UnitId, value: unknown, authorized: readonly string[]): HardCheck {
    const parsed = (unit === 'front-page' ? FrontPageDispatchSchema : GenreColumnSchema).safeParse(value);
    if (!parsed.success) return {ok: false, issues: parsed.error.issues.slice(0, 10).map(i => `${i.path.join('.')}: ${i.code}`)};
    const draft = parsed.data;
    const front = 'headline' in draft;
    const body = front ? draft.paragraphs : [draft.lead, ...draft.sections.flatMap(s => s.paragraphs), draft.film.note];
    const all = front ? [...body, draft.headline, ...Object.values(draft.genreHighlights)] : [...body, ...draft.sections.map(s => s.heading)];
    const length = body.reduce((sum, paragraph) => sum + Array.from(paragraph.trim()).length, 0);
    const issues = [];
    const [minLength, maxLength] = front ? [180, 560] : [320, 950];
    if (length < minLength || length > maxLength)
        issues.push(`${front ? '头版正文' : '全章正文'}总长度须在 ${minLength}–${maxLength} 字之间`);
    if (all.some(s => s.trim() !== s || !s.trim() || unsafeProse(s))) issues.push('正文空白、安全文本或内部索引号');
    if (new Set(draft.knowledgeKeys).size !== draft.knowledgeKeys.length || draft.knowledgeKeys.some(k => !authorized.includes(k)))
        issues.push('knowledgeKeys 重复或未授权');
    return issues.length ? {ok: false, issues} : {ok: true, draft};
}
