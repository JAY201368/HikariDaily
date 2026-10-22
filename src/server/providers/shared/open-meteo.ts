import "server-only";
import { z } from "zod";
import { HOUR_MS } from "../../../domain/schemas";
import { createSnapshot, finishSnapshot, missing } from "../../../domain/normalization/snapshot";
import type { SourceSnapshot, SourceTarget, FieldSemantics } from "../../../domain/normalization/snapshot";
import type { Source } from "../../../domain/types";
import { coordinate, targetSchema, validNumber } from "./values";

export const OpenMeteoResponseSchema = z.object({
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
  timezone: z.literal("Asia/Shanghai"), utc_offset_seconds: z.literal(28800),
  hourly_units: z.record(z.string(), z.unknown()),
  hourly: z.object({ time: z.array(z.number().int().nonnegative()).max(1000) }).catchall(z.unknown()),
}).superRefine(({ hourly }, ctx) => {
  hourly.time.forEach((time, index) => {
    if (time % 3600 !== 0 || (index > 0 && time <= hourly.time[index - 1])) ctx.addIssue({ code: "custom", message: "时间轴必须严格递增且为整点", path: ["hourly", "time", index] });
  });
});
export type FieldMap = Record<string, { field: string; unit: string; timing: FieldSemantics["timing"]; notes?: string[] }>;
export function openMeteoParams(target: SourceTarget, fields: FieldMap) {
  targetSchema.parse(target);
  return new URLSearchParams({ latitude: coordinate(target.latitude), longitude: coordinate(target.longitude),
    timezone: "Asia/Shanghai", timeformat: "unixtime", forecast_days: "2", hourly: Object.values(fields).map((f) => f.field).join(",") });
}
export function parseOpenMeteo(body: unknown, target: SourceTarget, source: Source, version: string, fields: FieldMap, group: "weather" | "air", fetchedAt: number): SourceSnapshot {
  targetSchema.parse(target);
  const raw = OpenMeteoResponseSchema.parse(body);
  if (raw.hourly_units.time !== "unixtime") throw new Error("INVALID_TIME_UNIT");
  const snapshot = createSnapshot(source, version, target);
  snapshot.grid = { latitude: raw.latitude, longitude: raw.longitude };
  const epochs = new Map(raw.hourly.time.map((time, i) => [time * 1000, i]));
  for (const [name, config] of Object.entries(fields)) {
    snapshot.semantics[name] = { upstreamField: config.field, unit: config.unit, timing: config.timing, notes: config.notes ?? [] };
    const values = raw.hourly[config.field];
    const badField = !Array.isArray(values) ? "字段缺失或非数组"
      : values.length !== raw.hourly.time.length ? "数组长度与时间轴不一致"
      : raw.hourly_units[config.field] !== config.unit ? "未知或不兼容单位" : null;
    for (const hour of snapshot.hours) {
      const index = epochs.get(Date.parse(hour.start) + (config.timing === "preceding-hour" ? HOUR_MS : 0));
      const metrics = hour[group] as Record<string, ReturnType<typeof missing>>;
      metrics[name] = badField ? missing(`${name}: ${badField}`) : index === undefined ? missing(`${name}: 所需整点缺失`)
        : validNumber(name, (values as unknown[])[index], source.id, config.notes ?? []);
    }
  }
  return finishSnapshot(snapshot, fetchedAt);
}
