export const dynamic = "force-dynamic";
const startedAt = new Date(performance.timeOrigin).toISOString();

export function GET() {
  return Response.json({
    ok: true,
    buildRevision: process.env.HIKARI_BUILD_REVISION ?? "unknown",
    publicDemo: process.env.HIKARI_PUBLIC_DEMO === "1",
    startedAt,
  }, { headers: { "Cache-Control": "no-store" } });
}
