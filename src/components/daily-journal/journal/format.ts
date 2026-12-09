/**
 * 文件作用：将诊断、风险和资格转换成可读文本，归并重复理由和相邻时段，保留已发布正文原文。
 *
 * 模块调用关系：
 * - 上游调用方：journal 下的 advice、detail-shell、editorial、graphics、html、light-sunset、schedule、sources、window-detail 和 windows 使用。
 * - 下游依赖：domain/time 格式化时间，evidence-opportunities 提供资格语义，content/journal 提供术语和文案映射，shared/journal-read 提供快照类型。
 */

import type { SharedJournalRead } from '../../../shared/journal-read';
import { BLUE_CITY_REASON } from '../../../domain/photography/evidence-opportunities';
import { shanghaiIso } from '../../../domain/time';
import { rangeText } from '../../../content/journal';

export { lightCharacterLabel, contrastLabel, transparencyLabel } from '../../../content/journal/wording';
export { genreNames } from '../../../content/journal/genres';

type Body = NonNullable<SharedJournalRead['body']>;
type Range = Body['timeline']['windows'][number]['range'];

export function compactTimeRange(range: Range) {
    const start = shanghaiIso(range.start);
    const end = shanghaiIso(range.end);
    const crossesMidnight = start.slice(0, 10) !== end.slice(0, 10);
    return `${start.slice(11, 16)}–${end.slice(11, 16)}${crossesMidnight ? '（次日）' : ''}`;
}

const diagnostics = new Map(Object.entries({
    '时段位于计算的蓝调范围内，天空与城市轮廓形成色调关系': BLUE_CITY_REASON,
    'weatherCode预报缺失，风险资格未知': '缺少天气现象预报，天气风险未知。',
    'windSpeed预报缺失，风险资格未知': '缺少风速预报，大风风险未知。',
    COVERAGE_INCOMPLETE: '部分时段预报覆盖不完整',
    CACHE_UNAVAILABLE: '共享天气缓存暂不可用',
    CACHE_INVALID: '缓存预报记录无法读取',
    CACHE_EXPIRED: '缓存预报已过期',
    SOURCE_DISABLED: '该天气来源已停用',
    OUTSIDE_FORECAST_COVERAGE: '所选时段超出预报覆盖范围',
    NO_VALID_SAMPLES: '天气来源缺少有效数据',
    TIMEOUT: '获取天气数据超时',
    NETWORK_ERROR: '获取天气数据时连接失败',
    HTTP_ERROR: '天气来源返回请求错误',
    INVALID_RESPONSE: '天气来源返回的数据无法读取',
    INVALID_JSON: '天气来源返回的数据格式有误',
    INVALID_METADATA: '天气来源的起报或覆盖信息有误',
    METADATA_NOT_READY: '天气来源尚未提供起报或覆盖信息',
    QUOTA_EXHAUSTED: '天气数据获取额度已用完',
    '受光云位置超出高度场空间支持': '远方受光云层位置超出高空预报覆盖范围。',
    '气溶胶光路超出其真实网格支持': '部分光路超出气溶胶网格覆盖范围。',
    '部分光路超出真实空间采样支持': '部分光路超出空间采样覆盖范围。',
    '受光云位置所在高空网格间距超出插值上限': '远方受光云层所在高空网格间距超出插值上限。',
    '受光云位置缺少该压力层位势高度': '远方受光云层缺少对应气压层位势高度预报。',
    '部分光路所经空间网格间距超出插值上限': '部分光路所经空间网格间距超出插值上限。',
    '气溶胶光路所经网格间距超出插值上限': '部分光路所经气溶胶网格间距超出插值上限。',
    '缺少同源同区间的水平直射与散射辐射配对': '缺少同来源的直射与散射辐射配对数据。',
    '缺少相邻的同源时段，光线变化未知': '缺少相邻时段同源预报，该段光线变化未知。',
    '部分天气来源在本时段达到显著分歧阈值': '多家天气预报在该时段结论分歧较大。',
    '550纳米气溶胶光学厚度缺失': '缺少气溶胶光学厚度预报。',
    '低层垂直云场缺失': '缺少低层云的垂直分布资料。',
    '部分分项使用旧预报': '部分光线判断使用了较早的预报。',
    '能见度支持远景轮廓，通透分项决定远近反差': '能见度足以辨认远景轮廓，大气通透度影响远近景物的反差。',
    'missing-published-analysis': '原期刊的分析记录缺失或版本已更新。',
    'computation-authority-changed': '日刊采用的计算依据或版本已更新。',
    'photography-judgment-changed': '天气资料更新后，拍摄时段或判断已经变化。',
    'authority-revoked-at-read': '这期采用的资料授权已变更。',
    'analysis-structure': '原期刊的分析记录无法读取。',
    'immutable-fact-risk-time-envelope': '原期刊的事实、风险或时段与其分析记录不一致。',
}));

export function humanizeDiagnostic(text: string): string {
    const value = text.replace(/物理分项\s*\d+(?:\.\d+)?\s*[，,]\s*画面价值\s*\d+(?:\.\d+)?[。.]?/gu, '').trim();
    const key = value.replace(/^天气证据\s*[：:]\s*/u, '').replace(/[。.]$/u, '');
    return diagnostics.get(key) ?? value
        .replace(/550纳米整柱AOD为(\d+(?:\.\d+)?)/gu, '气溶胶光学厚度预报为 $1')
        .replace(/远处很通透/gu, '远处很清晰');
}

const noteKey = (value: string) => value.replace(/[。.]$/u, '');
const boilerplateDiagnostics = new Set([
    '太阳事件按地点坐标与北京时间日期计算',
    '能见度足以辨认远景轮廓，大气通透度影响远近景物的反差',
    '能见度支持远景轮廓，通透分项决定远近反差',
]);

export function isBoilerplateDiagnostic(text: string): boolean {
    return boilerplateDiagnostics.has(text.trim().replace(/[。.]$/u, ''));
}

export function deduplicateTextList(items: readonly string[]): string[] {
    const unique = new Map<string, string>();
    for (const item of items) {
        const text = item.trim();
        if (text && !unique.has(noteKey(text))) unique.set(noteKey(text), text);
    }
    return [...unique.values()];
}

export function humanizeDiagnostics(items: readonly string[]): string[] {
    return deduplicateTextList(items.map(humanizeDiagnostic));
}

/** Unknown machine records retain their original text in the technical disclosure. */
export function isTechnicalDiagnostic(text: string): boolean {
    return /^(?:天气证据\s*[：:]\s*)?[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+[。.]?$/u.test(text) ||
        /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+(?:[:][\w:-]+)?$/u.test(text);
}

export function isTelemetryDiagnostic(text: string): boolean {
    return readTelemetry(text) !== null;
}

const telemetryMetrics = [
    { label: '总短波辐射', prefix: '对应预报区间总短波辐射', unit: '瓦/平方米', digits: 0 },
    { label: '水平直射占比', prefix: '同一预报区间的水平直射占直射与散射之和', unit: '%', digits: 0 },
    { label: '低层最大云覆盖', prefix: '低层最大云覆盖', unit: '%', digits: 0 },
    { label: '有效云覆盖', prefix: '有效云覆盖', unit: '%', suffix: '，据云场推断受光倾向', digits: 0 },
    { label: '能见度预报', prefix: '能见度预报', unit: '公里', digits: 1 },
    { label: '气溶胶光学厚度（550 nm）', prefix: '(?:气溶胶光学厚度(?:预报)?|550纳米整柱AOD)', unit: '', digits: 2 },
].map(metric => ({
    ...metric,
    pattern: new RegExp(`^(?:天气证据\\s*[：:]\\s*)?${metric.prefix}\\s*(?:约|为|[：:])?\\s*(-?\\d+(?:\\.\\d+)?)\\s*${metric.unit}(?:${metric.suffix ?? ''})?[。.]?$`, 'u'),
}));

function readTelemetry(text: string) {
    for (const metric of telemetryMetrics) {
        const match = metric.pattern.exec(text);
        if (match) return { metric, value: Number(match[1]) };
    }
    return null;
}

/** Published prose is displayed as authored. Diagnostics are formatted separately. */
export function cleanReaderProse(text: string): string {
    return text;
}

export function qualificationBadge(q: 'eligible' | 'blocked' | 'unknown'): string | null {
    switch (q) {
        case 'eligible': return null;
        case 'blocked': return '天气风险阻断';
        case 'unknown': return '气象风险资料不足';
    }
}

export function genreDisplayState(genre: Body['genres'][number], windows: Body['timeline']['windows']): {
    label: string; tone: 'good' | 'warn' | 'muted' | 'risk';
} {
    switch (genre.state.state) {
        case 'available': return { label: '有可拍时段', tone: 'good' };
        case 'short-only': return { label: '仅有短时机会', tone: 'warn' };
        case 'blocked': return { label: '天气风险阻断', tone: 'risk' };
        case 'unknown': return { label: '判断资料不足', tone: 'muted' };
        case 'no-opportunity':
            return { label: windows.some(w => w.genre === genre.genre && w.status === 'past') ? '今日已结束' : '暂无可推荐机会', tone: 'muted' };
    }
}

/** Merge duplicate, overlapping and touching intervals, retaining disjoint intervals. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
    const merged: Range[] = [];
    for (const range of [...ranges].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
        const previous = merged.at(-1);
        if (previous && Date.parse(range.start) <= Date.parse(previous.end)) {
            if (Date.parse(range.end) > Date.parse(previous.end)) previous.end = range.end;
        } else {
            merged.push({ ...range });
        }
    }
    return merged;
}

const reasonNumber = /[+-]?\d+(?:\.\d+)?/gu;
export const reasonTemplate = (reason: string) => JSON.stringify(reason.split(reasonNumber));

export function mergedReason(reasons: string[]) {
    const [first, ...rest] = reasons;
    if (!rest.length) return first ?? '';
    const template = reasonTemplate(first);
    if (rest.some(reason => reasonTemplate(reason) !== template)) return '';
    const values = reasons.map(reason => (reason.match(reasonNumber) ?? []).map(Number));
    let index = 0;
    return first.replace(reasonNumber, original => {
        const numbers = values.map(row => row[index]);
        index++;
        const min = Math.min(...numbers), max = Math.max(...numbers);
        return min === max ? original : `${min}–${max}`;
    });
}

type TimedNotes = { range: Range; notes: readonly string[] };
const readerRanges = (ranges: Range[]) => mergeRanges(ranges).map(range => rangeText(range).replace('—', '–'));
export const diagnosticSentences = (text: string) => text.match(/[^。！？]+[。！？]?/gu) ?? [];

const riskTemplateKey = (text: string) => noteKey(text).replace(/[+-]?\d+(?:\.\d+)?(?:[–-][+-]?\d+(?:\.\d+)?)?/gu, '#');

const comparisonSentences = (text: string) => diagnosticSentences(text)
    .flatMap(sentence => sentence.split(/\.(?=\s|$)/u))
    .map(sentence => noteKey(humanizeDiagnostic(sentence))).filter(Boolean);

export function decisionReasonCoverage(lead: string, riskTexts: readonly string[]) {
    const leadSentences = new Set(comparisonSentences(lead));
    const riskSentences = new Set(riskTexts.flatMap(comparisonSentences).map(riskTemplateKey));
    return (text: string) => {
        const sentences = comparisonSentences(text);
        return sentences.length > 0 && sentences.every(sentence =>
            leadSentences.has(sentence) || riskSentences.has(riskTemplateKey(sentence)));
    };
}

function collectNotes(items: readonly { range?: Range; notes: readonly string[] }[]) {
    const groups = new Map<string, { text: string; ranges: Range[] }>();
    for (const { range, notes } of items) {
        for (const text of humanizeDiagnostics(notes.flatMap(diagnosticSentences))) {
            const key = noteKey(text);
            const group = groups.get(key) ?? { text, ranges: [] };
            if (range) group.ranges.push(range);
            groups.set(key, group);
        }
    }
    return [...groups.values()];
}

export function mergeTimedNotes(items: readonly TimedNotes[]) {
    return collectNotes(items).map(({ text, ranges }) => ({ text, ranges: readerRanges(ranges) }));
}

export function summarizeTelemetryNotes(items: readonly TimedNotes[], untimed: readonly string[] = []) {
    const qualitative: ReturnType<typeof mergeTimedNotes> = [];
    const technical: ReturnType<typeof mergeTimedNotes> = [];
    const values = new Map<typeof telemetryMetrics[number], { min: number; max: number; ranges: Range[] }>();
    const notes = [...items, { notes: untimed }].map(item => ({ ...item, notes: item.notes.flatMap(diagnosticSentences) }));
    for (const { text, ranges } of collectNotes(notes)) {
        const parsed = readTelemetry(text);
        if (parsed) {
            const { metric, value } = parsed;
            const summary = values.get(metric) ?? { min: value, max: value, ranges: [] };
            summary.min = Math.min(summary.min, value);
            summary.max = Math.max(summary.max, value);
            summary.ranges.push(...ranges);
            values.set(metric, summary);
        } else {
            (isTechnicalDiagnostic(text) ? technical : qualitative).push({ text, ranges: readerRanges(ranges) });
        }
    }
    const telemetry = telemetryMetrics.flatMap(metric => {
        const summary = values.get(metric);
        if (!summary) return [];
        const min = summary.min.toFixed(metric.digits), max = summary.max.toFixed(metric.digits);
        const percent = metric.unit === '%';
        const suffix = percent ? '%' : metric.unit ? ` ${metric.unit}` : '';
        const value = min === max ? `${metric.unit ? '约 ' : ''}${min}${suffix}` :
            `${min}${percent ? '%' : ''}–${max}${suffix}`;
        return [{ label: metric.label, value, ranges: readerRanges(summary.ranges) }];
    });
    return { qualitative, telemetry, technical };
}

/** Reader-facing decisions, with numeric variants and their covered periods combined. */
export function summarizeDecisionReasons(
    items: readonly TimedNotes[],
    untimed: readonly string[] = [],
    options: { fullRanges?: Range[]; risks?: readonly TimedNotes[]; lead?: string } = {},
) {
    type Entry = { text: string; ranges: Range[] };
    const collect = (input: readonly TimedNotes[], extra: readonly string[] = []) => {
        const groups = new Map<string, Entry>();
        for (const { range, notes } of [...input, { notes: extra }]) {
            for (const raw of notes.flatMap(diagnosticSentences)) {
                const text = humanizeDiagnostic(raw.trim());
                if (!text || isBoilerplateDiagnostic(text) || isTechnicalDiagnostic(text) || isTelemetryDiagnostic(text)) continue;
                const key = noteKey(text);
                const entry = groups.get(key) ?? { text, ranges: [] };
                if (range) entry.ranges.push(range);
                groups.set(key, entry);
            }
        }
        return [...groups.values()].map(entry => ({ ...entry, ranges: mergeRanges(entry.ranges) }));
    };
    const risks = collect(options.risks ?? []);
    const riskKeys = new Set(risks.map(({ text }) => riskTemplateKey(text)));
    const covered = options.lead === undefined ? undefined : decisionReasonCoverage(options.lead, risks.map(({ text }) => text));
    const reasons = collect(items, untimed).filter(({ text }) => !riskKeys.has(riskTemplateKey(text)));
    const full = mergeRanges(options.fullRanges ?? []);
    const scoped = (entry: Entry) => {
        const ranges = mergeRanges(entry.ranges);
        const coversAll = full.length === ranges.length && full.every((span, index) =>
            Date.parse(span.start) === Date.parse(ranges[index].start) && Date.parse(span.end) === Date.parse(ranges[index].end));
        return { text: entry.text, ranges: coversAll ? [] : readerRanges(ranges) };
    };
    const byTemplate = (entries: Entry[]) => {
        const templates = new Map<string, Entry[]>();
        for (const entry of entries) {
            const key = reasonTemplate(entry.text);
            const group = templates.get(key);
            if (group) group.push(entry);
            else templates.set(key, [entry]);
        }
        return [...templates.values()];
    };
    return {
        risks: byTemplate(risks).flatMap(group => mergeRanges(group.flatMap(entry => entry.ranges)).map(span => {
            const evidence = group.filter(entry => entry.ranges.some(r => Date.parse(r.start) < Date.parse(span.end) && Date.parse(r.end) > Date.parse(span.start)));
            return { ...scoped({ text: mergedReason(evidence.map(entry => entry.text)), ranges: [span] }), span, evidence };
        })).slice(0, 6),
        reasons: byTemplate(reasons).map(group => scoped({
            text: mergedReason(group.map(entry => entry.text)), ranges: group.flatMap(entry => entry.ranges),
        })).filter(({ text }) => !covered?.(text)).slice(0, 6),
        telemetry: summarizeTelemetryNotes(items, untimed).telemetry,
    };
}
