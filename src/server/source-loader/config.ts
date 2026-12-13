/**
 * 文件作用：读取并校验服务器的天气来源、缓存、环境开关和配额配置，供数据源运行层使用。
 *
 * 模块调用关系：
 * - 上游调用方：天气证据加载与元数据模块、geocoding 运行入口，以及 cache/weather-runtime。
 * - 下游依赖：providers/met-norway 校验 MET 的 User-Agent。
 */
import "server-only";
import { z } from "zod";
import { validMetUserAgent } from "../providers/met-norway";

const switchSchema = z.enum(["true", "false"]);
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HIKARI_SOURCE_MODE: z.enum(["live", "fixture"]).default("live"),
  HIKARI_GFS_ENABLED: switchSchema.default("true"),
  HIKARI_MET_ENABLED: switchSchema.default("true"),
  HIKARI_CAMS_ENABLED: switchSchema.default("true"),
  HIKARI_SUNSET_ENABLED: switchSchema.default("true"),
  HIKARI_SOURCE_CACHE: z.enum(["disabled", "postgres", "vercel"]).default("disabled"),
  HIKARI_SHARED_CACHE_VERIFIED: switchSchema.default("false"),
  MET_NO_USER_AGENT: z.string().optional(),
  VERCEL: z.string().optional(), VERCEL_PROJECT_ID: z.string().optional(), VERCEL_ENV: z.string().optional(),
});
export type SourceConfig = {
  mode: "live" | "fixture";
  enabled: { weather: boolean; crosscheck: boolean; air: boolean };
  sunsetEnabled: boolean;
  metUserAgent: string | undefined;
  cache: "disabled" | "postgres" | "vercel"; cacheNamespace: string | null;
};
export function readSourceConfig(env: Record<string, string | undefined> = process.env): SourceConfig {
  const parsed = EnvSchema.safeParse(env);
  // Never echo values, Zod errors or contact details into a log/client error.
  if (!parsed.success) throw new Error("INVALID_SOURCE_CONFIG");
  const e = parsed.data;
  if (e.NODE_ENV === "production" && e.HIKARI_SOURCE_MODE === "fixture") throw new Error("PRODUCTION_FIXTURE_FORBIDDEN");
  const platform = e.HIKARI_SHARED_CACHE_VERIFIED === "true" && e.VERCEL === "1" && /^prj_[A-Za-z0-9_-]+$/.test(e.VERCEL_PROJECT_ID ?? "") &&
    ["production", "preview"].includes(e.VERCEL_ENV ?? "");
  return {
    mode: e.HIKARI_SOURCE_MODE,
    enabled: { weather: e.HIKARI_GFS_ENABLED === "true", crosscheck: e.HIKARI_MET_ENABLED === "true", air: e.HIKARI_CAMS_ENABLED === "true" },
    sunsetEnabled: e.HIKARI_SUNSET_ENABLED === "true",
    metUserAgent: validMetUserAgent(e.MET_NO_USER_AGENT) ? e.MET_NO_USER_AGENT : undefined,
    cache: e.HIKARI_SOURCE_CACHE,
    cacheNamespace: e.HIKARI_SOURCE_CACHE === "vercel" && platform
      ? `hikari:${e.VERCEL_PROJECT_ID}:${e.VERCEL_ENV}:sources-v1` : null,
  };
}

export type EvidenceQuotaLimits = { minute: number; hour: number; day: number; month: number };
export type EvidenceRuntimeConfig = {
  tier: "free" | "customer"; apiKey?: string; accountBucket: string; limits: EvidenceQuotaLimits;
};
/** Credentials are confined to this server module and fixed provider endpoints. */
export function readEvidenceRuntimeConfig(env: Record<string, string | undefined> = process.env): EvidenceRuntimeConfig {
  const parsed = z.object({
    HIKARI_OPEN_METEO_TIER: z.enum(["free", "customer"]).default("free"),
    HIKARI_OPEN_METEO_API_KEY: z.preprocess((value) => value === "" ? undefined : value,
      z.string().min(1).max(512).regex(/^[A-Za-z0-9_-]+$/).optional()),
    HIKARI_OPEN_METEO_LIMIT_MINUTE: z.coerce.number().positive().finite().default(600),
    HIKARI_OPEN_METEO_LIMIT_HOUR: z.coerce.number().positive().finite().default(5000),
    HIKARI_OPEN_METEO_LIMIT_DAY: z.coerce.number().positive().finite().default(10000),
    HIKARI_OPEN_METEO_LIMIT_MONTH: z.coerce.number().positive().finite().default(300000),
  }).safeParse(env);
  if (!parsed.success || parsed.data.HIKARI_OPEN_METEO_TIER === "customer" && !parsed.data.HIKARI_OPEN_METEO_API_KEY) throw new Error("INVALID_EVIDENCE_RUNTIME_CONFIG");
  const c = parsed.data;
  return { tier: c.HIKARI_OPEN_METEO_TIER,
    ...(c.HIKARI_OPEN_METEO_TIER === "customer" ? { apiKey: c.HIKARI_OPEN_METEO_API_KEY } : {}),
    accountBucket: `open-meteo:${c.HIKARI_OPEN_METEO_TIER}`,
    limits: { minute: c.HIKARI_OPEN_METEO_LIMIT_MINUTE, hour: c.HIKARI_OPEN_METEO_LIMIT_HOUR, day: c.HIKARI_OPEN_METEO_LIMIT_DAY, month: c.HIKARI_OPEN_METEO_LIMIT_MONTH } };
}
