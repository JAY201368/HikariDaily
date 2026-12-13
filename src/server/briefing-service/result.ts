/**
 * 文件作用：把简报失败码映射为稳定的公开错误响应。
 *
 * 模块调用关系：
 * - 上游调用方：shared-service 构造失败响应，briefing-service/index 转出对应接口。
 * - 下游依赖：shared/journal-read 提供失败结果类型。
 */
import "server-only";
import type { JournalReadResult, SharedJournalRead } from "../../shared/journal-read";

const errors = {
  INVALID_LOCATION: { status: 400, message: "地点参数无效，请使用有效地点 ID。" },
  LOCATION_NOT_FOUND: { status: 404, message: "地点不存在或不在当前服务范围内，请选择所属城市。" },
  LOCATION_UNAVAILABLE: { status: 503, message: "地点服务暂时不可用，请稍后重试。" },
  WEATHER_UNAVAILABLE: { status: 503, message: "天气与空气数据暂不可用；太阳时段仅为天文计算。" },
  SHARED_STORAGE_UNAVAILABLE: { status: 503, message: "共享日刊存储暂不可用，请稍后重试。" },
  BRIEFING_UNAVAILABLE: { status: 503, message: "简报暂时不可用，请稍后重试。" },
} as const;

export function briefingFailure(code: keyof typeof errors, journal: SharedJournalRead | null = null): JournalReadResult {
  const { status, message } = errors[code];
  return { status, journal, error: { code, message } };
}
