/**
 * 文件作用：汇集 V3 生成引擎、协议、事实包、检查点与验证接口，供日刊生成层使用。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store 运行 V3，generation/validation 复核产物，generation/service 引用类型。
 * - 下游依赖：转出 contracts、checkpoint、truth-packet、engine 和 validate。
 */
export * from './contracts';
export * from './checkpoint';
export { buildTruthPacket, type TruthPacket } from './truth-packet';
export { runJournalV3, type JournalV3Options, type JournalV3Result, type JournalV3Stage } from './engine';
export { validateUnitHard } from './validate';
