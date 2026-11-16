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
