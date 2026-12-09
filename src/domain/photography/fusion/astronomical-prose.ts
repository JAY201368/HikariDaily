/**
 * 文件作用：校正融合结果中关于黄金时段的措辞。按候选窗口与天文区间相交或相邻的情况改写理由，区分计算出的时段与推断的光色。
 *
 * 模块调用关系：
 * - 上游调用方：fusion/index 整理机会和窗口取舍理由时调用。
 * - 下游依赖：../evidence-types 提供证据时间区间类型。
 */
import type {EvidenceRange} from '../evidence-types';
export const ASTRONOMICAL_PROSE_VERSION = 'journal-astronomical-words-v1' as const;
/** A golden phase is a calculated time range, never evidence of golden light. */
export function normalizeAstronomicalReason(value:string,ranges:EvidenceRange[],phases:{phase:string;range:EvidenceRange}[]) {
    const golden=phases.filter(phase=>phase.phase==='golden');
    const overlaps=golden.some(phase=>ranges.some(range=>Date.parse(range.start)<Date.parse(phase.range.end)&&Date.parse(range.end)>Date.parse(phase.range.start)));
    const endsAtGolden=golden.some(phase=>ranges.some(range=>Math.abs(Date.parse(range.end)-Date.parse(phase.range.start))<1000));
    let result=value;
    if(endsAtGolden)result=result.replaceAll('末段进入晚金时段','末段接近傍晚黄金时段');
    if(overlaps)result=result.replaceAll('金色柔光','黄金时段的柔光').replaceAll('金色时段','黄金时段').replaceAll('晚金时段','傍晚黄金时段');
    return result;
}
