/**
 * 文件作用：将公开的摄影分析能力注册为 POST 路由，让 API 调用方按地点请求分析。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 POST /api/capabilities/analysis。
 * - 下游依赖：server/capabilities/routes 的 analysis 处理器负责请求校验和分析响应。
 */

import { createPhotographyCapabilityRoutes } from '@/server/capabilities/routes';
export const runtime = 'nodejs';
export const POST = createPhotographyCapabilityRoutes().analysis;
