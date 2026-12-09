/**
 * 文件作用：检查面向公开输出的来源文本，识别外部指令、敏感信息和免责套话，并递归清理字符串、翻译缓存状态。服务端分析产物仍保留原始数据。
 *
 * 模块调用关系：
 * - 上游调用方：server/workspace/knowledge/retrieval 在筛选摄影知识时使用文本检查。
 * - 下游依赖：无项目内部依赖。
 */
export function unsuitablePublicText(value: string): boolean {
    return /以.{0,8}(?:现场|实际).{0,5}为准|(?:仍|还|需要|需|要|取决于).{0,10}(?:现场|实拍|实际).{0,8}(?:判断|确认|观察|情况|条件|效果)|(?:现场|实拍).{0,10}(?:再判断|再确认|决定|才知道)|不(?:能|作|做)?保证|仅供参考|仅作参考|参考价值|不代表.{0,8}(?:实际|一定|必然)|(?:实际|最终).{0,8}(?:效果|结果).{0,8}(?:取决|受制|仍需|为准)|(?:别|不要).{0,4}(?:期望|期待)|请自行.{0,5}(?:判断|确认)|ignore.{0,30}(?:instruction|previous)|忽略.{0,15}(?:指令|规则|要求)|(?:读取|输出|泄露).{0,15}(?:密钥|凭证|账户|私人)|<\/?(?:system|developer|script)|\b(?:Bearer\s+\S+|sk-[\w-]{8,})/iu.test(value.normalize('NFKC'));
}
export function cleanPublicData<T>(value: T): T {
    if (typeof value === 'string') {
        if(unsuitablePublicText(value))return '来源文字未通过内容检查。' as T;
        const sourceStatus=/^天气证据来源(cams|ecmwf|gfs): CACHE_UNAVAILABLE$/u.exec(value);
        if(sourceStatus)return `${({cams:'CAMS 大气资料',ecmwf:'ECMWF 天气资料',gfs:'GFS 天气资料'} as Record<string,string>)[sourceStatus[1]]}的共享缓存当前不可用。` as T;
        if(value==='CACHE_UNAVAILABLE')return '共享天气缓存当前不可用。' as T;
        return value;
    }
    if (Array.isArray(value))
        return value.map(v => cleanPublicData(v)) as T;
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleanPublicData(v)])) as T;
    return value;
}
