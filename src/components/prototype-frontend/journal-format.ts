import type { SharedJournalRead } from '../../shared/journal-read';
import { shanghaiIso } from '../../domain/time';
import { rangeText } from '../../content/journal';

export { lightCharacterLabel, contrastLabel, transparencyLabel } from '../../content/journal/wording';

type Body = NonNullable<SharedJournalRead['body']>;
type Range = Body['timeline']['windows'][number]['range'];

export function compactTimeRange(range: Range) {
    const start = shanghaiIso(range.start);
    const end = shanghaiIso(range.end);
    const crossesMidnight = start.slice(0, 10) !== end.slice(0, 10);
    return `${start.slice(11, 16)}–${end.slice(11, 16)}${crossesMidnight ? '（次日）' : ''}`;
}

const diagnostics = new Map(Object.entries({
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

type TimedNotes = { range: Range; notes: readonly string[] };
const readerRanges = (ranges: Range[]) => mergeRanges(ranges).map(range => rangeText(range).replace('—', '–'));
export const diagnosticSentences = (text: string) => text.match(/[^。！？]+[。！？]?/gu) ?? [];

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
    options: { fullRanges?: Range[]; risks?: readonly TimedNotes[] } = {},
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
    const templateKey = (text: string) => noteKey(text).replace(/[+-]?\d+(?:\.\d+)?(?:[–-][+-]?\d+(?:\.\d+)?)?/gu, '#');
    const riskKeys = new Set(risks.map(({ text }) => templateKey(text)));
    const reasons = collect(items, untimed).filter(({ text }) => !riskKeys.has(templateKey(text)));
    const scoped = (entries: Entry[]) => entries.map(({ text, ranges: sourceRanges }) => {
        const ranges = mergeRanges(sourceRanges);
        return {
        text,
        ranges: ranges.length && options.fullRanges?.length &&
            ranges.every(range => options.fullRanges!.some(full => Date.parse(range.start) <= Date.parse(full.start) && Date.parse(range.end) >= Date.parse(full.end)))
            ? [] : readerRanges(ranges),
        };
    });
    const merged = (entries: Entry[]) => {
        const grouped = new Map<string, { template: string; min: number[]; max: number[]; ranges: Range[] }>();
        for (const entry of entries) {
            const key = entry.text.replace(/[+-]?\d+(?:\.\d+)?/gu, '#');
            const values = [...entry.text.matchAll(/[+-]?\d+(?:\.\d+)?/gu)].map(match => Number(match[0]));
            const current = grouped.get(key);
            if (!current) grouped.set(key, { template: entry.text, min: [...values], max: [...values], ranges: [...entry.ranges] });
            else {
                values.forEach((value, index) => {
                    current.min[index] = Math.min(current.min[index], value);
                    current.max[index] = Math.max(current.max[index], value);
                });
                current.ranges.push(...entry.ranges);
            }
        }
        return [...grouped.values()].map(group => {
            let index = 0;
            const text = group.template.replace(/[+-]?\d+(?:\.\d+)?/gu, () => {
                const min = group.min[index], max = group.max[index++];
                return min === max ? String(min) : `${min}–${max}`;
            });
            return { text, ranges: mergeRanges(group.ranges) };
        });
    };
    const format = (entries: Entry[]) => scoped(merged(entries)).slice(0, 6);
    return { risks: format(risks), reasons: format(reasons), telemetry: summarizeTelemetryNotes(items, untimed).telemetry };
}
