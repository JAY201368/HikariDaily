/**
 * 文件作用：返回进程启动时间、构建版本和公开演示标记，供部署探针检查服务是否就绪。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 GET /api/health，部署脚本通过 HTTP 读取。
 * - 下游依赖：无项目内部依赖，读取进程环境与运行时间。
 */

export const dynamic = "force-dynamic";
const startedAt = new Date(performance.timeOrigin).toISOString();

export function GET() {
  return Response.json({
    ok: true,
    buildRevision: process.env.HIKARI_BUILD_REVISION ?? "unknown",
    publicDemo: process.env.HIKARI_PUBLIC_DEMO === "1",
    webOnly: process.env.HIKARI_DEMO_WEB_ONLY === "1",
    startedAt,
  }, { headers: { "Cache-Control": "no-store" } });
}
