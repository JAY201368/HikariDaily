/**
 * 文件作用：接收地点访问登记，为日刊生成和天气检查调度提供访问信号。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 的 POST /api/journal/visit，由 briefing-client/controller.ts 在浏览器中提交。
 * - 下游依赖：server/journal/runtime/http 的 visit 处理器校验访问请求并登记地点。
 */

import { createJournalHttp } from '../../../../server/journal/runtime/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = createJournalHttp().visit;
