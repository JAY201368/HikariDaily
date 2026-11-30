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
