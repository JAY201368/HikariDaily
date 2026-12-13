/**
 * 文件作用：对建议快照按稳定键序编码并计算 SHA-256 摘要，供浏览器与服务端按同一编码校验成对快照。
 *
 * 模块调用关系：
 * - 上游调用方：domain/workspace/advice 比对叙事短文与对应字段，server/workspace/request-hash 复用规范化编码。
 * - 下游依赖：无项目内部依赖，使用平台的 TextEncoder 和 Web Crypto。
 */
export function canonicalSnapshot(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalSnapshot).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => `${JSON.stringify(key)}:${canonicalSnapshot(child)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export async function snapshotHash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalSnapshot(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}
