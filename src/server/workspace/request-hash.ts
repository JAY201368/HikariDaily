/**
 * 文件作用：对规范化的工作区请求生成 SHA-256 摘要，供摄影建议请求绑定输入快照。
 *
 * 模块调用关系：
 * - 上游调用方：workspace/advice。
 * - 下游依赖：domain/workspace/snapshot 提供规范序列化，Node.js crypto 生成摘要。
 */
import "server-only";
import { createHash } from "node:crypto";
import { canonicalSnapshot } from "../../domain/workspace/snapshot";
export const requestHash = (value: unknown) => createHash("sha256").update(canonicalSnapshot(value)).digest("hex");
