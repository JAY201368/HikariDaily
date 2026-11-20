export const READER_FINALIZATION_VERSION = 'journal-reader-finalization-v1' as const;
type Section = {id:string;short:string;full:string};
export function finalizeReaderText(value: string) {
    return value.replace(/[，；](?:不临时另换主线|不自行改选主拍时段|不必临时重新安排主线|不临时另换主推时段)(?=[。！？]|$)/gu,'')
        .replaceAll('先按既定主拍安排完成肖像','先在选定时段完成肖像')
        .replaceAll('把既定主拍安排作为当天拍摄骨架','用选定时段组织当天拍摄')
        .replaceAll('沿用已选主拍安排','按选定时段组织拍摄')
        .replaceAll('既定主拍安排','选定时段')
        .replaceAll('已选主拍安排','选定时段');
}
/** Reader-facing copy edit; source responses remain unchanged in the audit. */
export function finalizeReaderSections<T extends Section>(sections:T[]) {
    const changes:{path:string;rule:string;before:string;after:string}[]=[];
    const result=sections.map(section=>{
        const edited={...section};
        for(const variant of ['short','full'] as const) {
            const before=section[variant];
            const after=finalizeReaderText(before);
            edited[variant]=after;
            if(before!==after)changes.push({path:`${section.id}.${variant}`,rule:'reader-production-directions-v1',before,after});
        }
        return edited;
    });
    return {sections:result,changes};
}
