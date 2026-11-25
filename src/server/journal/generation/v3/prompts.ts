import { z } from 'zod';
import { FrontPageDispatchSchema, GenreColumnSchema, type StablePrefixV3, type UnitId } from './contracts';

export function responseSchema(schema: z.ZodType) {
    return z.toJSONSchema(schema, {target: 'draft-7', io: 'input'});
}
export function authorPrompt(prefix: StablePrefixV3, unit: UnitId, keys: readonly string[], issues: readonly string[], revision?: string | null) {
    const front = unit === 'front-page';
    const spec = front
        ? '写老报纸《今日总编手记》：headline 8–36 字；paragraphs 以 2–3 段串起全天光线、主推取舍与晚霞，建议合计 260–420 字；genreHighlights 写 landscape、portrait、street 各一句 15–50 字的点题导览。'
        : `写外拍手册 ${unit} 专栏：lead 14–180 字；sections 用 2–3 个随天立题的小节，每节 heading 3–22 字、paragraphs 1–3 段，每段 20–360 字。film 写 type（彩色负片、黑白负片、彩色反转片）、sensitivity（低感、中感、较高感）、note（12–180 字，具体运用）。导言、各段与胶片说明建议合计 450–700 字。`;
    return {system: prefix.system, user: [prefix.user, spec, `knowledgeKeys 为最多 4 个授权键，也可 []。本篇授权：${keys.join('、') || '无'}。`,
        ...issues, ...(revision ? ['请在这份总编直改稿上修正标出的硬约束，保留事实修订：', revision] : [])].join('\n')};
}
export function unitSchema(unit: UnitId) {
    return responseSchema(unit === 'front-page' ? FrontPageDispatchSchema : GenreColumnSchema);
}
