/**
 * 文件作用：定义账号工作区模型设置的输入校验、能力检测状态和面向界面公开的配置视图。
 *
 * 模块调用关系：
 * - 上游调用方：server/workspace/config 与 model-routes 处理模型配置，components/account/account 和 settings 使用能力及配置视图类型。
 * - 下游依赖：无项目内部依赖，使用 Zod 定义配置校验。
 */
import { z } from "zod";
export const capabilityStatus = z.enum(["untested", "available", "unavailable"]);
export const modelInputSchema = z.object({
    baseVersion: z.number().int().nonnegative(),
    baseUrl: z.string().min(1).max(2048),
    model: z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/),
    apiKey: z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/),
}).strict();
export type CapabilityStatus = z.infer<typeof capabilityStatus>;
export type ModelCapabilities = Record<"text" | "image" | "tools", CapabilityStatus>;
export interface ModelConfigView {
    configured: boolean;
    version: number;
    baseUrl: string | null;
    model: string | null;
    capabilities: ModelCapabilities;
}
