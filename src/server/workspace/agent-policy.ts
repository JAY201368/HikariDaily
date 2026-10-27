import "server-only";
import type { AgentResult } from "../../domain/workspace/agent";
import { planFieldsSchema, type PlanOperation, type ShootPlan } from "../../domain/workspace/plans";
import type { TargetFacts } from "../../domain/workspace/target-facts";
import { WorkspaceError } from "./errors";
const rejected = () => new WorkspaceError("AGENT_UNGROUNDED", 422, "Agent位置或天气描述缺少对应事实");
/** Exact coordinate pairs must come from the current plan or an actually retrieved adopted owner-private record. */
export function guardAgentLocations(operations: PlanOperation[], plan: ShootPlan, result: AgentResult) {
  for (const op of operations) {
    if (op.type !== "set-field" || op.field !== "location") continue;
    const parsed = planFieldsSchema.shape.location.safeParse(op.value); if (!parsed.success) throw rejected();
    const location = parsed.data; if (!location) continue;
    const refs = result.evidence.private.filter(e => e.content.kind !== "memory");
    if (location.latitude !== null || location.longitude !== null) {
      const pairs = [plan.location, ...refs.map(e => e.content.kind === "memory" ? null : e.content.location)];
      if (!pairs.some(p => p && p.latitude === location.latitude && p.longitude === location.longitude)) throw rejected();
    }
    if (location.placeId && location.placeId !== plan.location?.placeId && !refs.some(e => e.content.kind === "place" && e.id === location.placeId)) throw rejected();
    if (location.spotId && location.spotId !== plan.location?.spotId && !refs.some(e => e.content.kind === "spot" && e.id === location.spotId)) throw rejected();
  }
}
/** Small deterministic weather claim guard. Source facts stay independently rendered; gear/time digits remain usable. */
export function guardAgentWeather(text: string, facts: unknown) {
  if (/(?:肯定|必定|一定|保证).{0,6}(?:晴|下雨|降雨|晚霞|无雨)|(?:明天|届时|当天).{0,6}(?:肯定|必定|一定).{0,4}(?:晴|下雨|晚霞)/u.test(text)) throw rejected();
  const data = facts as TargetFacts | null;
  const fields: Record<string, { field: string; units: Record<string, number> }> = {
    气温: { field: "temperature", units: { "℃": 1, "°C": 1 } }, 温度: { field: "temperature", units: { "℃": 1, "°C": 1 } },
    降水: { field: "precipitation", units: { "毫米": 1, mm: 1 } }, 雨量: { field: "precipitation", units: { "毫米": 1, mm: 1 } },
    降水概率: { field: "precipitationProbability", units: { "%": 1 } }, 降雨概率: { field: "precipitationProbability", units: { "%": 1 } },
    风速: { field: "windSpeed", units: { "m/s": 1, "米/秒": 1, "km/h": 1 / 3.6, "公里/小时": 1 / 3.6 } },
    阵风: { field: "windGust", units: { "m/s": 1, "米/秒": 1, "km/h": 1 / 3.6, "公里/小时": 1 / 3.6 } },
    湿度: { field: "humidity", units: { "%": 1 } }, 云量: { field: "cloudTotal", units: { "%": 1 } },
    能见度: { field: "visibility", units: { 米: 1, m: 1, 公里: 1000, km: 1000 } },
  };
  const claims = text.matchAll(/(气温|温度|降水概率|降雨概率|降水|雨量|风速|阵风|湿度|云量|能见度)[^。；\n\d]{0,8}(-?\d+(?:\.\d+)?)\s*(℃|°C|毫米|mm|m\/s|米\/秒|公里\/小时|km\/h|%|公里|km|米|m)/gu);
  for (const m of claims) {
    const spec = fields[m[1]], factor = spec.units[m[3]];
    if (factor === undefined) throw rejected();
    // Conditional/planned limits are advice, but field/unit combinations still must be valid.
    if (/(如果|若|超过|低于|高于|达到|阈值)/u.test(m[0])) continue;
    const value = Number(m[2]) * factor;
    const tolerance = Math.max(1e-6, Math.abs(value) * 1e-6);
    if (!data?.hours?.some(h => {
      const measured = (h.weather as unknown as Record<string, { value: number | null }>)[spec.field]?.value;
      return measured !== null && measured !== undefined && Math.abs(measured - value) <= tolerance;
    })) throw rejected();
  }
}
