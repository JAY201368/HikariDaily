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
