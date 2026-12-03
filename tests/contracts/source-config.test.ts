import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { retryAfterTime } from "../../src/server/cache/source-store";
import { readSourceConfig } from "../../src/server/source-loader/config";
import { FETCHED_AT } from "../fixtures/weather-sources";

describe("weather source operating configuration", () => {
  it("permits explicit fixtures in tests and rejects them in production", () => {
    expect(readSourceConfig({ NODE_ENV: "test", HIKARI_SOURCE_MODE: "fixture" }).mode).toBe("fixture");
    expect(() => readSourceConfig({ NODE_ENV: "production", HIKARI_SOURCE_MODE: "fixture" }))
      .toThrow("PRODUCTION_FIXTURE_FORBIDDEN");
  });

  it("requires explicit verification and Vercel platform identity before creating a shared namespace", () => {
    const platform = { HIKARI_SOURCE_CACHE: "vercel", VERCEL: "1", VERCEL_PROJECT_ID: "prj_contract", VERCEL_ENV: "preview" };
    expect(readSourceConfig({}).cacheNamespace).toBeNull();
    expect(readSourceConfig(platform).cacheNamespace).toBeNull();
    expect(readSourceConfig({ ...platform, HIKARI_SHARED_CACHE_VERIFIED: "true" }).cacheNamespace)
      .toBe("hikari:prj_contract:preview:sources-v1");
    expect(readSourceConfig({ ...platform, HIKARI_SHARED_CACHE_VERIFIED: "true", VERCEL: "0" }).cacheNamespace).toBeNull();
    expect(() => readSourceConfig({ HIKARI_GFS_ENABLED: "yes" })).toThrow(/^INVALID_SOURCE_CONFIG$/);
  });

  it.each([null, "nonsense", "-1", "Infinity", "1\r\nX: bad", "99999999999999999999"])(
    "ignores invalid Retry-After %s",
    (value) => { expect(retryAfterTime(value, FETCHED_AT)).toBeNull(); },
  );
});
