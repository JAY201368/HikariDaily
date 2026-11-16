import type { ModelArtifact, JournalContent, JournalCopy, KnowledgeSelection } from '../../server/journal/generation/contracts';
import type { z } from 'zod';
import type { FusionSchema, FactSchema } from '../../server/journal/generation/contracts';
import { projectFusedWindows } from '../../domain/photography/fusion';
import { cleanPublicData } from './copy-policy';
export const GENRES = ['landscape', 'portrait', 'street'] as const;
const names = {
    landscape: '风光', portrait: '人像', street: '街拍'
};
export const MANUAL_PARTS = ['timing', 'light', 'composition', 'operation', 'film', 'alternative'] as const;
export const clock = (iso: string) => new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false
}).format(new Date(iso));
export const rangeText = (r: {
    start: string;
    end: string;
}) => {
    const date=(value:string)=>new Date(Date.parse(value)+8*3600000).toISOString().slice(0,10);
    return `${clock(r.start)}—${date(r.start)===date(r.end)?'':'次日'}${clock(r.end)}`;
};
const joinData=(values:string[])=>values.map(value=>cleanPublicData(value)).join('');
export function factsFor(models: ModelArtifact): z.infer<typeof FactSchema>[] {
    const { evidence: e, photography: p, sunset: s } = models;
    const facts: z.infer<typeof FactSchema>[] = [{
            id: 'day', kind: 'data-state', text: `${e.target.localDate}，天气覆盖${rangeText(e.requestedRange)}。`, evidenceIds: [], range: e.requestedRange
        },
        {
            id: 'solar', kind: 'calculation', text: `太阳计算：日出${models.solar.sunrise ? clock(models.solar.sunrise) : '无对应事件'}，日落${models.solar.sunset ? clock(models.solar.sunset) : '无对应事件'}。`, evidenceIds: [], range: null
        }];
    for (const [i, c] of p.components.entries())
        facts.push({
            id: `light:${i}`, kind: 'inference', text: `${rangeText(c.range)}：${joinData(c.reasons)}${joinData(c.unknowns)}`, evidenceIds: c.evidenceIds, range: c.range
        });
    for (const o of p.opportunities)
        facts.push({
            id: o.id, kind: 'inference', text: `${o.title}，模型机会${o.level}级。${joinData(o.reasons)}${joinData(o.unknowns)}`, evidenceIds: o.evidenceIds, range: null
        });
    for (const w of p.windows)
        facts.push({
            id: w.id, kind: 'inference', text: `${rangeText(w.range)}，${w.status === 'past' ? '当天记录' : w.status === 'ongoing' ? `进行中，剩余${rangeText(w.remainingRange!)}` : '尚未开始'}；${w.qualification === 'eligible' ? '天气风险资格通过' : w.qualification === 'blocked' ? `停止推荐：${w.blockers.join('')}` : '天气风险资格未知'}。`, evidenceIds: w.evidenceIds, range: w.range
        });
    facts.push({
        id: 'sunset', kind: 'inference', text: `晚霞模型：${s.overall.level === null ? '未知' : `整体${s.overall.level}级`}；${s.peak ? `局部峰值${s.peak.level}级，${clock(s.peak.at)}，方位${s.peak.azimuthRange.join('—')}度。` : '无已知局部峰值。'}评价范围${s.evaluationRanges.map(rangeText).join('、') || '无'}。${joinData(s.unknowns)}`, evidenceIds: s.evidenceIds, range: null
    });
    const labels: Record<string, string> = {
        temperature: '气温', humidity: '相对湿度', cloudTotal: '总云量', visibility: '能见度', windSpeed: '风速', windGust: '阵风', precipitation: '降水量', weatherCode: '天气代码', referenceAqi: '空气质量指数', aerosolOpticalDepth550: '气溶胶光学厚度', shortwaveRadiation: '总辐射', directRadiationHorizontal: '水平面直射辐射', diffuseRadiation: '散射辐射'
    };
    for (const series of e.series.filter(row => row.pointId === s.input.pointId && Object.hasOwn(labels, row.field))) {
        const values = series.samples.flatMap(v => v.value === null ? [] : [v.value]);
        facts.push({
            id: `weather:${series.id}`, kind: 'forecast', text: `${labels[series.field]}：${values.length ? `${Math.min(...values)}—${Math.max(...values)} ${series.unit}` : '缺失'}；${series.samples.filter(v => v.value === null).length}项缺失，${series.samples.filter(v => v.state === 'stale').length}项旧值；原始${series.nativeStepSeconds === null ? '步长未知' : `${series.nativeStepSeconds}秒步长`}，${series.temporalSemantics}。`, evidenceIds: [series.id], range: e.requestedRange
        });
    }
    for (const [i, r] of p.risks.entries())
        facts.push({
            id: `risk:${i}`, kind: 'forecast', text: r.message, evidenceIds: e.series.filter(s => r.sourceIds.includes(s.sourceId)).map(s => s.id), range: {
                start: r.start, end: r.end
            }
        });
    return facts;
}
export function sectionPlan(models: ModelArtifact) {
    const { photography: p } = models;
    return [
        {
            id: 'headline', factIds: ['day']
        }, {
            id: 'lead', factIds: ['day', 'solar']
        },
        {
            id: 'light', factIds: p.components.map((_, i) => `light:${i}`)
        },
        {
            id: 'timeline', factIds: p.windows.map(w => w.id)
        }, {
            id: 'sunset', factIds: ['sunset']
        },
        ...GENRES.flatMap(g => [{
                id: `${g}:advice`, factIds: p.opportunities.filter(o => o.genre === g).map(o => o.id)
            },
            ...[...new Set(p.opportunities.filter(o => o.genre === g).map(o => o.goal))].map(goal => ({
                id: `goal:${goal}`, factIds: p.opportunities.filter(o => o.goal === goal).map(o => o.id)
            })),
            ...MANUAL_PARTS.map(part => ({
                id: `${g}:${part}`, factIds: p.opportunities.filter(o => o.genre === g).map(o => o.id)
            }))])
    ].map(s => ({
        ...s, factIds: s.factIds.length ? s.factIds : ['day']
    }));
}
/** A complete evidence-backed issue, also the fixed factual envelope of AI copy. */
export function createFoundation(models: ModelArtifact, fusion: z.infer<typeof FusionSchema>, knowledge: KnowledgeSelection[] = [], knowledgeCoverage: JournalContent['knowledgeCoverage'] = 'empty'): JournalContent {
    const { evidence: e, photography: p, sunset: s } = models, facts = factsFor(models);
    const section = (id: string, short: string, full: string): JournalCopy => ({
        id, short, full, factIds: sectionPlan(models).find(v => v.id === id)!.factIds, knowledgeKeys: []
    });
    const selectionText = fusion.mainWindowIds.map(id => { const w = p.windows.find(w => w.id === id)!; return `${names[w.genre]}${rangeText(w.remainingRange!)}，${p.opportunities.find(o => o.id === w.opportunityId)!.title}`; }).join('；');
    const lead = selectionText ? `今日主推：${selectionText}。` : '当前没有符合天气风险资格与剩余时长的主推窗口。';
    const manuals = {
        landscape: {
            composition: '用近景建立尺度，沿河岸、道路或建筑边缘整理前后层次。', operation: '固定相机后检查画面边缘与高光，横竖画幅各拍一组。', film: '彩色负片适合记录物体之间的色彩关系；黑白胶片适合突出线条和明暗层次。'
        },
        portrait: {
            composition: '让人物与背景保持间隔，先整理轮廓，再选择半身或环境人像。', operation: '对焦落在靠近相机的眼睛，连续拍摄时检查动作与衣物边缘。', film: '彩色负片用来保留肤色与环境色的关系；黑白胶片用表情、衣物和背景的明暗组织画面。'
        },
        street: {
            composition: '选定有层次的背景，再等待人物进入画面；把招牌、窗框或道路当作边界。', operation: '预先选择站位与焦点，拍摄人物进入和离开画面前后的连续动作。', film: '彩色负片适合招牌和衣物色块；黑白胶片适合动作、轮廓和街道结构。'
        },
    };
    const blocked = p.risks.some(r => r.code !== 'air-quality');
    const indoor = '在室内用窗框、桌面与物体轮廓组织画面。';
    return cleanPublicData({
        schemaVersion: 'journal-content-v1', mode: 'foundation', target: e.target, asOf: p.assessedAt, evidenceId: e.id, fusion,
        headline: section('headline', '今日摄影日刊。', '从光线、天气风险和拍摄目标安排今天的画面。'),
        lead: section('lead', lead, `${lead}已结束的机会列入当天记录；未来时段保留真实预报覆盖与风险资格。`),
        light: section('light', '按各段光线组织主体、背景与画面层次。', '先选择画面的明暗关系，再决定主体与背景的位置。直射、漫射、反差和通透分项见各时段依据。'),
        lightSequence: p.components,
        genres: GENRES.map(g => {
            const os = p.opportunities.filter(o => o.genre === g), main = p.windows.find(w => fusion.mainWindowIds.includes(w.id) && w.genre === g);
            const intro = main ? `${rangeText(main.remainingRange!)}拍${os.find(o => o.id === main.opportunityId)!.title}。` : `${names[g]}当前没有符合资格的主推时段。`;
            const selected = main ? os.find(o => o.id === main.opportunityId) : undefined;
            const action = blocked || !selected ? indoor : selected.action;
            const alt = blocked || !selected ? '选择室内静物或窗边人物，调整主体与背景之间的间隔。' : selected.alternative;
            const pair = (part: string, body: string) => section(`${g}:${part}`, body, `${body}${part === 'timing' ? ` ${intro}` : part === 'alternative' ? '先确定主体，再调整站位和画面边缘。' : '先拍完整画面，再靠近主体补充局部细节。'}`);
            return {
                genre: g, state: {
                    ...p.genres[g], mainWindowIds: fusion.mainWindowIds.filter(id => p.windows.some(w => w.id === id && w.genre === g)), waitingWindowIds: fusion.waitingWindowIds.filter(id => p.windows.some(w => w.id === id && w.genre === g))
                }, advice: section(`${g}:advice`, `${intro}${action}`, `${intro}${action}${alt}`),
                goals: [...new Set(os.map(o => o.goal))].map(goal => {
                    const items = os.filter(o => o.goal === goal), eligible = items.find(o => p.windows.some(w => o.windowIds.includes(w.id) && w.qualification === 'eligible' && w.status !== 'past' && !w.short)), o = eligible ?? items[0];
                    const canShoot = !blocked && !!eligible;
                    return {
                        goal, copy: section(`goal:${goal}`, `${o.title}。${canShoot ? o.action : '该目标没有当前可推荐窗口。'}`, `${o.title}。${canShoot ? `${o.action}${o.alternative}` : `该目标保留时段记录与具体资格。${indoor}`}`), opportunities: items, windowIds: items.flatMap(o => o.windowIds)
                    };
                }),
                manual: {
                    timing: pair('timing', intro), light: pair('light', action), composition: pair('composition', blocked ? indoor : manuals[g].composition), operation: pair('operation', manuals[g].operation), film: pair('film', manuals[g].film), alternative: pair('alternative', alt)
                }
            };
        }),
        timeline: {
            introduction: section('timeline', lead, `${lead}当天记录${fusion.recordWindowIds.length}段；其余候选按天气资格与剩余时间分别展示。`), windows: projectFusedWindows(p, fusion), mainWindowIds: fusion.mainWindowIds, waitingWindowIds: fusion.waitingWindowIds, recordWindowIds: fusion.recordWindowIds
        },
        sunset: {
            copy: section('sunset', s.overall.level === null ? '晚霞物理判断未知。' : `晚霞整体${s.overall.level}级。`, `${joinData(s.reasons)}${joinData(s.unknowns)} ${s.windows.map(w => `${rangeText(w.range)}：${w.status === 'past' ? '当天记录' : w.qualification === 'eligible' && w.remainingLevel !== null ? `剩余窗口${w.remainingLevel}级` : '停止等待推荐'}。`).join('')}` || '晚霞评价窗口内缺少可判断的云场与光路证据。'), state: s.state, overall: s.overall, peak: s.peak, evaluationRanges: s.evaluationRanges, windows: s.windows, selection: s.selection, fusedPhysicalLevel: fusion.sunset.physicalScore
        },
        facts, risks: p.risks, unknowns: [...new Set([...p.unknowns, ...s.unknowns])],
        sources: [...new Map(e.series.map(row => [`${row.sourceId}/${row.model}`, {
                    id: row.sourceId, provider: row.provider, dataset: row.dataset, model: row.model, attributionUrl: row.attributionUrl, issuedAt: row.issuedAt, fetchedAt: row.fetchedAt
                }])).values()],
        knowledge, knowledgeCoverage
    });
}
export function allCopies(body: JournalContent): JournalCopy[] {
    return [body.headline, body.lead, body.light, body.timeline.introduction, body.sunset.copy, ...body.genres.flatMap(g => [g.advice, ...g.goals.map(o => o.copy), ...MANUAL_PARTS.map(p => g.manual[p])])];
}
/** Each independently readable export includes its own cited factual context. */
export function renderJournalCopy(body: JournalContent, copy: JournalCopy, format: 'short' | 'full'): string {
    const facts = format === 'short' ? [journalShortContext(body, copy)] : [journalShortContext(body, copy), ...copy.factIds.map(id => body.facts.find(f => f.id === id)?.text).filter(Boolean)];
    const knowledge = copy.knowledgeKeys.map(key => body.knowledge.find(k => k.key === key)).filter(k => !!k).map(k => `知识依据：${k.entry.source.title} · ${k.entry.title}（${k.entry.locator}，${k.entry.source.permission}）。`);
    const adjustments = body.fusion.opportunities.filter(o => copy.factIds.includes(o.id)).map(o => {
        const window = body.timeline.windows.find(w => w.opportunityId === o.id);
        return `摄影判断${window ? `（${rangeText(window.range)}）` : ''}：${o.reason}物理分项${o.physicalScore.toFixed(2)}，画面价值${o.imageScore.toFixed(2)}。`;
    });
    if (copy.id === 'sunset' && body.fusion.sunset.reason)
        adjustments.push(`晚霞判断依据：${body.fusion.sunset.reason}`);
    for (const decision of body.fusion.windowDecisions ?? []) {
        const window = body.timeline.windows.find(window => window.id === decision.windowId);
        if (window && (copy.factIds.includes(window.id) || copy.factIds.includes(window.opportunityId))) {
            const selection = body.fusion.mainWindowIds.includes(window.id) ? '主推' : body.fusion.waitingWindowIds.includes(window.id) ? '等待候选' : body.fusion.recordWindowIds.includes(window.id) ? '当天记录' : '候选';
            adjustments.push(`时段取舍（${rangeText(window.range)}，${selection}）：${decision.reason}`);
        }
    }
    return [copy[format], ...facts, ...(format === 'full' ? [...adjustments, ...knowledge] : [])].filter(Boolean).join('\n');
}
/** Brief facts are composed from the same immutable data, never character slices.
 * The full export keeps every cited fact and the source/knowledge identities. */
export function journalShortContext(body: JournalContent, copy: JournalCopy): string {
    const labels = {
        direct: '直射为主', diffuse: '漫射为主', mixed: '直射与漫射混合', twilight: '暮光'
    };
    if (copy.id === 'headline')
        return `${body.target.localDate} · 逐光日刊。`;
    const riskText = [...new Set(body.risks.map(r => r.message))].join('');
    if (copy.id === 'light') {
        const groups: {
            start: string;
            end: string;
            label: string;
        }[] = [];
        for (const c of body.lightSequence) {
            const label = c.directDiffuse.value ? labels[c.directDiffuse.value] : '直射与漫射比例未知';
            const last = groups.at(-1);
            if (last && last.label === label && last.end === c.range.start)
                last.end = c.range.end;
            else
                groups.push({
                    ...c.range, label
                });
        }
        return `${groups.map(g => `${rangeText(g)}${g.label}`).join('；')}。${riskText}`;
    }
    if (copy.id === 'sunset') {
        const s = body.sunset, active = s.windows.filter(w => w.status !== 'past' && w.qualification === 'eligible' && w.remainingLevel !== null);
        return `晚霞${s.overall.level === null ? '物理判断未知' : `整体${s.overall.level}级`}；${s.peak ? `局部峰值${s.peak.level}级，${clock(s.peak.at)}` : '无已知局部峰值'}。${active.length ? active.map(w => `可用${rangeText(w.remainingRange!)}，剩余${w.remainingLevel}级`).join('；') : '当前无符合资格的等待窗口'}。${s.state === 'unknown' ? '云场或光路证据不足。' : ''}${riskText}`;
    }
    const genre = body.genres.find(g => copy.id.startsWith(`${g.genre}:`));
    const goal = copy.id.startsWith('goal:') ? body.genres.flatMap(g => g.goals).find(g => `goal:${g.goal}` === copy.id) : undefined;
    const windows = body.timeline.windows.filter(w => goal ? goal.windowIds.includes(w.id) : genre ? w.genre === genre.genre : true);
    const main = windows.filter(w => body.timeline.mainWindowIds.includes(w.id));
    const unifiedOrder = [...body.fusion.mainWindowIds, ...body.fusion.waitingWindowIds];
    const priority = (id: string) => {const index=unifiedOrder.indexOf(id);return index < 0 ? Number.MAX_SAFE_INTEGER : index;};
    const candidate = goal ? windows.filter(w => w.qualification === 'eligible' && !w.short && w.status !== 'past').sort((a, b) => priority(a.id) - priority(b.id) || (body.fusion.opportunities.find(o => o.id === b.opportunityId)?.rankingScore ?? 0) - (body.fusion.opportunities.find(o => o.id === a.opportunityId)?.rankingScore ?? 0) || Date.parse(a.range.start) - Date.parse(b.range.start) || a.id.localeCompare(b.id)).slice(0, 1) : main;
    const title = (id: string) => body.genres.flatMap(g => g.goals).flatMap(g => g.opportunities).find(o => o.id === id)?.title ?? '摄影机会';
    const recommended = candidate.length ? candidate.map(w => `${title(w.opportunityId)}，${rangeText(w.remainingRange!)}${w.status === 'ongoing' ? '进行中' : '待开始'}`).join('；') : '当前无符合资格的主推窗口';
    return `${recommended}。${windows.some(w => w.status === 'past') ? `当天记录${windows.filter(w => w.status === 'past').length}段。` : ''}${windows.some(w => w.qualification === 'unknown') ? '部分时段天气风险资格未知。' : ''}${riskText}`;
}
export function applyEditorial(base: JournalContent, sections: JournalCopy[]): JournalContent {
    const body = structuredClone(base), map = new Map(sections.map(s => [s.id, s]));
    body.mode = 'ai';
    for (const target of allCopies(body))
        Object.assign(target, map.get(target.id));
    return body;
}
