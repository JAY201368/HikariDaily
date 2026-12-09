/**
 * 文件作用：把天气序列说明、采样口径、旧版覆盖记录和 MET 留存时间转换成可读的北京时间说明。
 *
 * 模块调用关系：
 * - 上游调用方：server/briefing-service/weather-view、server/source-loader/met-retention 和日刊 journal/sources 使用。
 * - 下游依赖：domain/time 的 shanghaiIso 负责将时间格式化为北京时间。
 */

import { shanghaiIso } from '../domain/time';

const seriesNoteLabels = new Map([
  ['IFS HRES 9km原生1小时，提前量90小时后3小时、144小时后6小时；跨步长或未绑定起报时nativeStepSeconds为null',
    'IFS HRES 9km 原生步长随预报提前量变化：90 小时内为 1 小时，90–144 小时为 3 小时，144 小时后为 6 小时'],
  ['实际请求gfs_seamless，区别于gfs_global；地面与压力场可来自不同子模型/分辨率，响应未报告逐字段子模型',
    '采用 GFS 综合序列（gfs_seamless），地面与高空要素可能来自不同子模型与分辨率'],
  ['全球GFS地面约0.11°、压力场0.25°；全球分量原生1小时，提前量120小时后为3小时；seamless具体子模型未绑定，nativeStepSeconds保留null',
    '全球 GFS 分量地面约 0.11°、高空 0.25°，120 小时内原生步长 1 小时，之后为 3 小时'],
  ['组合预报未提供逐样本起报；原生步长随模型与预报提前量变化，未核定为null',
    '组合预报未提供逐小时起报时间，原生步长随预报提前量变化'],
  ['CAMS接口不支持本次天气指定起报，独立保留latest-composite',
    'CAMS 空气质量接口采用最新组合序列，不绑定单一天气起报时间'],
]);

export function humanizeSeriesNote(note: string): string | null {
  const trimmed = note.trim();
  if (!trimmed) return null;
  const coordinate = /^响应参考坐标按.+?邻近格距校验，距离上限(\d+(?:\.\d+)?)km；原生格点未核实$/.exec(trimmed);
  if (coordinate) return `按邻近网格匹配地点坐标（校验距离上限 ${coordinate[1]} km），未核实原始格点编号`;
  const met = /^MET资料更新时间([^，]+)，不作为模式起报$/.exec(trimmed);
  if (met) {
    const updatedAt = Date.parse(met[1]);
    if (Number.isFinite(updatedAt)) {
      const formatted = shanghaiIso(updatedAt).slice(0, 16).replace('T', ' ');
      return `MET 资料更新于 ${formatted} 北京时间，不作为模式起报时间`;
    }
  }
  return seriesNoteLabels.get(trimmed) ?? trimmed;
}

const temporalSemanticsLabels = new Map([
  ['instant', '瞬时值'],
  ['following-hour-category', '后一小时天气类型'],
  ['preceding-hour-sum', '前一小时累计'],
  ['preceding-hour-mean', '前一小时均值'],
  ['preceding-hour-maximum', '前一小时最大值'],
  ['preceding-hour-probability', '前一小时概率'],
  ['following-hour-sum', '后一小时累计'],
  ['interval-mean', '区间均值'],
  ['interval-sum', '区间累计'],
]);

export function formatCoverageNote(semantics: string, start: string | number, end?: string | number): string {
  const localStart = shanghaiIso(start).slice(0, 16).replace('T', ' ');
  let coverage = localStart;
  if (end !== undefined) {
    const localEnd = shanghaiIso(end).slice(0, 16).replace('T', ' ');
    coverage += localStart.slice(0, 10) === localEnd.slice(0, 10)
      ? `–${localEnd.slice(11)}`
      : ` — ${localEnd}`;
  }
  return `采样口径：${temporalSemanticsLabels.get(semantics) ?? semantics}（覆盖 ${coverage} 北京时间）`;
}

export function formatLegacyCoverageNote(note: string): string | null {
  const legacy = /^([a-z-]+)[；:]\s*(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))(?:\s*—\s*(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})))?$/.exec(note.trim());
  if (!legacy || !temporalSemanticsLabels.has(legacy[1])) return null;
  const start = Date.parse(legacy[2]);
  const end = legacy[3] === undefined ? undefined : Date.parse(legacy[3]);
  if (!Number.isFinite(start) || (end !== undefined && !Number.isFinite(end))) return null;
  return formatCoverageNote(legacy[1], start, end);
}

export function formatMetCapture(fetchedAt: string, ended: boolean) {
  return `${ended ? '已结束时段 · MET 预报留存' : 'MET 小时预报'} · ${shanghaiIso(fetchedAt).slice(0,16).replace('T',' ')} 获取`;
}
