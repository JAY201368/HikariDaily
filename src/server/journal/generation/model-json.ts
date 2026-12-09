/**
 * 文件作用：解码模型返回的 JSON，并在解析时拒绝重复对象键。
 *
 * 模块调用关系：
 * - 上游调用方：v3/engine 解析生成步骤的响应。
 * - 下游依赖：无内部模块依赖，使用 JavaScript 的 JSON 解析。
 */
export function decodeModelJson(payload: string) {
    const fence = /^\s*\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}[ \t]*\s*$/i.exec(payload);
    const source = fence?.[1] ?? payload;
    const value: unknown = JSON.parse(source);
    return {source, value};
}

/** JSON.parse validates the grammar, but silently chooses the last duplicate member.
 * Inspect only structural tokens; escaped keys are compared by their decoded names. */
export function readUniqueModelJson(payload: string): unknown {
    const {source, value} = decodeModelJson(payload);
    const objects: Set<string>[] = [];
    for (const token of source.matchAll(/("(?:\\[\s\S]|[^"\\])*")(\s*:)?|[{}]/gu)) {
        if (token[0] === '{') objects.push(new Set());
        else if (token[0] === '}') objects.pop();
        else if (token[2]) {
            const key: string = JSON.parse(token[1]);
            const keys = objects.at(-1)!;
            if (keys.has(key)) throw Error('DUPLICATE_MODEL_FIELD');
            keys.add(key);
        }
    }
    return value;
}
