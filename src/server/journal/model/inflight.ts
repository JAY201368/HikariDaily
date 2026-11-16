import "server-only";
// Intentionally separate from all account/owner cancellation maps.
const calls = new Map<AbortController, number>();
export function trackSiteCall(version: number, controller: AbortController) {
    calls.set(controller, version);
    return () => { calls.delete(controller); };
}
export function cancelSiteCalls(beforeVersion: number) {
    for (const [controller, version] of calls) if (version < beforeVersion) controller.abort();
}
