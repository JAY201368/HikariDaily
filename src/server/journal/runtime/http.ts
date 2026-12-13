/**
 * 文件作用：实现日刊访问登记与内部 tick 的 HTTP 处理器，校验请求和授权后唤醒后台 worker。
 *
 * 模块调用关系：
 * - 上游调用方：/api/journal/visit 与 /api/internal/journal/tick。
 * - 下游依赖：workspace/http 解析请求并处理同源与响应，journal/places 与 generation/store 登记访问，runtime/wake 发送唤醒信号。
 */
import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { readJson, requireSameOrigin, json, route } from '../../workspace/http';
import { WorkspaceError } from '../../workspace/errors';
import { createGenerationStore } from '../generation/store';
import { registerJournalVisit } from '../places';
import { wakeJournalWorker } from './wake';
import { publicDemoEnabled } from '../../public-demo';
const visitSchema = z.strictObject({ placeId: z.string().regex(/^geonames:[1-9]\d{0,15}$/) });
const hash = (text: string) => createHash('sha256').update(text).digest();
export function validTickAuthorization(
    request: Request,
    secret = process.env.HIKARI_JOURNAL_TICK_SECRET,
) {
    const header = request.headers.get('authorization') ?? '';
    const candidate = header.length <= 4096 && header.startsWith('Bearer ') ? header.slice(7) : '';
    const equal = timingSafeEqual(hash(candidate), hash(secret ?? ''));
    return !!secret && secret.length >= 32 && candidate.length > 0 && equal;
}
export function createJournalHttp(
    deps: {
        wake?: typeof wakeJournalWorker;
        visit?: (placeId: string) => ReturnType<typeof registerJournalVisit>;
    } = {},
) {
    const wake = deps.wake ?? wakeJournalWorker;
    return {
        tick: (request: Request) =>
            route(async () => {
                if (!validTickAuthorization(request))
                    throw new WorkspaceError('UNAUTHORIZED', 401, '调度凭据无效。');
                if (!z.strictObject({}).safeParse(await readJson(request, 1024)).success)
                    throw new WorkspaceError('INVALID_INPUT', 400, '调度输入无效。');
                const signalled = await wake();
                return json({ accepted: true, workerSignalled: signalled }, 202);
            }),
        visit: (request: Request) =>
            route(async () => {
                requireSameOrigin(request, publicDemoEnabled());
                // Speculation/prefetch/polling is never a real visit, even if a caller
                // mistakenly reuses this dedicated mutation route.
                if (
                    request.headers.has('purpose') ||
                    request.headers.has('sec-purpose') ||
                    request.headers.has('next-router-prefetch')
                )
                    throw new WorkspaceError('INVALID_INPUT', 400, '请从正常页面访问登记地点。');
                const input = visitSchema.safeParse(await readJson(request, 1024));
                if (!input.success)
                    throw new WorkspaceError('INVALID_INPUT', 400, '地点 ID 无效。');
                const result = await (
                    deps.visit ??
                    ((id) =>
                        registerJournalVisit(createGenerationStore({ now: () => new Date() }), id))
                )(input.data.placeId);
                await wake();
                return json(
                    {
                        placeId: result.place.placeId,
                        activeUntil: result.place.activeUntil,
                        preparing: result.check.created,
                    },
                    202,
                );
            }),
    };
}
