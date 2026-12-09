/**
 * 文件作用：把直射漫射特征、反差和大气通透度转为统一中文标签，并为缺失值保留未知状态。
 *
 * 模块调用关系：
 * - 上游调用方：components/daily-journal/journal/format 和 server/journal/generation/v3/truth-packet 分别为页面和日刊事实包取标签。
 * - 下游依赖：无项目内部依赖。
 */
const lightCharacters = { direct: '阳光直射', diffuse: '云层柔光', mixed: '云隙混合光', twilight: '晨昏暮光' };
const contrasts = { strong: '反差强', moderate: '反差适中', soft: '光线柔和' };
const transparencies = { clear: '大气通透', mixed: '大气微朦', hazy: '大气偏浑' };

export function lightCharacterLabel(value: keyof typeof lightCharacters | null): string {
    return value === null ? '光线未知' : lightCharacters[value];
}

export function contrastLabel(value: keyof typeof contrasts | null): string {
    return value === null ? '反差未知' : contrasts[value];
}

export function transparencyLabel(value: keyof typeof transparencies | null): string {
    return value === null ? '通透度未知' : transparencies[value];
}
