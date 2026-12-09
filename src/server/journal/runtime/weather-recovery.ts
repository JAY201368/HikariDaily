/**
 * 文件作用：识别核心天气字段因暂时故障而缺失的情况，按版次登记重查。
 *
 * 模块调用关系：
 * - 上游调用方：journal/reader 和 journal/scheduler。
 * - 下游依赖：domain/normalization/evidence 读取证据，shared/journal-schedule 确定目标版次，journal/store 提供时限及重查存储入口。
 */
import { coreWeatherFields } from '../../../domain/normalization/evidence';
import type { WeatherEvidence } from '../../../domain/schemas/evidence';
import { scheduledEditionSlot } from '../../../shared/journal-schedule';
import type { GenerationStore } from '../generation/store';
import { digest, type DayKey, type WeatherValidation, WEATHER_CHECK_SPACING_MS } from '../store';

const coreFields = new Set<string>(coreWeatherFields);
const transientFailures = new Set([
    'NETWORK_ERROR', 'TIMEOUT', 'HTTP_ERROR', 'DEADLINE_EXCEEDED', 'RETRY_AFTER', 'INVALID_RESPONSE',
    'INVALID_JSON', 'METADATA_NOT_READY', 'CACHE_UNAVAILABLE', 'CACHE_INVALID', 'LEASE_LOST', 'ABORTED',
    'NO_VALID_SAMPLES', 'COVERAGE_INCOMPLETE', 'PERSISTENCE_FAILED', 'NOT_MODIFIED_WITHOUT_DATA', 'SOURCE_UNAVAILABLE',
]);
const disabled = (code: string | null) => code === 'SOURCE_DISABLED' || code === 'MET_IDENTITY_REQUIRED';

export function unavailableWeatherRecovery(evidence: WeatherEvidence, observerPointId: string, nowMs: number, receipt?: WeatherValidation | null) {
    if (evidence.series.some(series => series.pointId === observerPointId && coreFields.has(series.field) &&
        series.samples.some(sample => sample.value !== null && sample.state !== 'missing'))) return {recoverable: false} as const;

    const failures = evidence.failures.filter(f => f.pointId === null || f.pointId === observerPointId);
    const disabledSources = new Set(failures.filter(f => disabled(f.code)).map(f => f.sourceId));
    for (const source of receipt?.sourceValidations ?? []) {
        if (disabled(source.errorCode)) disabledSources.add(source.sourceId);
    }
    const retryable = failures.some(f => !disabledSources.has(f.sourceId) && transientFailures.has(f.code));
    if (!retryable) return {recoverable: false} as const;

    // The supplemental check loads every enabled partition. Honor their recorded cooldowns.
    let availableAt = nowMs + WEATHER_CHECK_SPACING_MS;
    for (const source of receipt?.sourceValidations ?? []) {
        if (!disabledSources.has(source.sourceId) && source.retryAt) availableAt = Math.max(availableAt, Date.parse(source.retryAt));
    }
    for (const metadata of receipt?.metadataValidations ?? []) {
        if (metadata.retryAt) availableAt = Math.max(availableAt, Date.parse(metadata.retryAt));
    }
    return {recoverable: true, retryAfterMs: availableAt - nowMs} as const;
}

export function requestUnavailableWeatherRecovery(store: GenerationStore, key: DayKey, expected: {evidenceId: string; checkSequence: number},
    nowMs: number, retryAfterMs: number) {
    const event = digest({kind: 'weather-unavailable', slot: scheduledEditionSlot(nowMs) ?? 'pre-morning'});
    return store.requestWeatherRecheck(key, expected, event, {oncePerCheckHour: true, availableAt: new Date(nowMs + retryAfterMs)})
        .catch((error: unknown) => {
            if ((error as {code?: string}).code === 'TARGET_CHANGED') return null;
            throw error;
        });
}
