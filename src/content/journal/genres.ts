/**
 * 文件作用：统一定义风光、人像和街拍的题材标识及中文名称，供日刊和拍摄计划器展示。
 *
 * 模块调用关系：
 * - 上游调用方：components/daily-journal/adapter 及 journal 下的 advice、detail-shell、editorial、format、graphics、schedule 使用题材标识或名称，components/shooting-planner/index 同样复用。
 * - 下游依赖：无项目内部依赖。
 */
export const genres = ['landscape', 'portrait', 'street'] as const;
export const genreNames = { landscape: '风光', portrait: '人像', street: '街拍' } as const;
