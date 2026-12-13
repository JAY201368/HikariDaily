/**
 * 文件作用：把天气与摄影分析能力包装成 HTTP 处理器，读取 JSON 并返回结构化响应。
 *
 * 模块调用关系：
 * - 上游调用方：/api/capabilities/weather 和 /api/capabilities/analysis。
 * - 下游依赖：workspace/http 处理请求与响应，capabilities/service 执行具体能力。
 */
import 'server-only';
import { readJson } from '../workspace/http';
import { photographyCapabilities, type createPhotographyCapabilities } from './service';

export function createPhotographyCapabilityRoutes(service: ReturnType<typeof createPhotographyCapabilities> = photographyCapabilities) {
  const handle = (kind: 'weather' | 'analysis') => async (request: Request): Promise<Response> => {
    // Bounded JSON failures enter the stable input-error contract; service preserves cancellation.
    let input: unknown;
    try { input = await readJson(request); } catch { input = null; }
    const result = await service[kind](input, { signal: request.signal });
    const code = result.error?.code;
    const status = !code ? 200 : code === 'ABORTED' ? 499 : code === 'LOCATION_NOT_FOUND' ? 404 : code === 'LOCATION_UNAVAILABLE' || code === 'CAPABILITY_UNAVAILABLE' ? 503 : 400;
    return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
  };
  return { weather: handle('weather'), analysis: handle('analysis') };
}
