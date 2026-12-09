/**
 * 文件作用：集中定义增强天气证据适配到摄影风险指标时接受的字段单位。按显式单位匹配，保留各字段原有语义。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-windows 使用字段单位表提取窗口风险读数。
 * - 下游依赖：无项目内部依赖。
 */
export const PHOTOGRAPHY_GOAL_UNITS: Record<string, string> = {
  temperature: "°C", humidity: "%", weatherCode: "wmo code", precipitation: "mm", precipitationProbability: "%",
  windSpeed: "m/s", windGust: "m/s", cloudTotal: "%", cloudLow: "%", cloudMid: "%", cloudHigh: "%",
  visibility: "m", referenceAqi: "USAQI", pm25: "μg/m³", pm10: "μg/m³",
};
