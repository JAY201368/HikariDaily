/**
 * 文件作用：将公开的天气能力注册为 POST 路由，让 API 调用方按地点请求天气数据。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 POST /api/capabilities/weather。
 * - 下游依赖：server/capabilities/routes 的 weather 处理器负责请求校验和天气响应。
 */

import { createPhotographyCapabilityRoutes } from '@/server/capabilities/routes';
export const runtime = 'nodejs';
export const POST = createPhotographyCapabilityRoutes().weather;
