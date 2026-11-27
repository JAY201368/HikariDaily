import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const backends = vi.hoisted(() => ({ getCache: vi.fn(), query: vi.fn() }));
vi.mock("@vercel/functions", () => ({ getCache: backends.getCache }));
vi.mock("../../src/server/workspace/db", async (original) => ({
  ...await original<typeof import("../../src/server/workspace/db")>(),
  query: backends.query,
}));
import {
  createCachedLocationLoader, createLocationProvider, createLocationUpstream, createMemoryLocationStore,
  GEOCODING_VERSION, normalizeLocation, parseLocationQuery,
  LOCATION_ATTRIBUTION, LOCATION_CACHE_SECONDS, LOCATION_FALLBACK_NOTE,
} from "../../src/server/providers/geocoding/adapter";
import type { GeocodingDiagnosticEvent, LocationCacheStore } from "../../src/server/providers/geocoding/adapter";
import { resetLocationCacheForTests } from "../../src/server/providers/geocoding";
import { LocationError, locationErrorResponse } from "../../src/server/http/errors";
import { GET } from "../../src/app/api/locations/route";

// Artificial contract records, not captured upstream responses or coverage evidence.
const district = { id: 1809104, name: "海淀", country_code: "CN", feature_code: "PPLA3", latitude: 39.99064, longitude: 116.28868, timezone: "Asia/Shanghai", admin1_id: 2038349, admin1: "北京市", admin2: "北京市" };
const cityCases = [
  [1816670, "北京", "PPLC", 2038349, "北京市"],
  [1796236, "上海", "PPLA", 1796231, "上海市"],
  [1809858, "广州", "PPLA", 1809935, "广东"],
  [1815286, "成都", "PPLA", 1794299, "四川"],
  [2037013, "哈尔滨", "PPLA", 2036965, "黑龙江"],
] as const;
function fetchStub(body: unknown, status = 200) { return vi.fn<typeof fetch>().mockImplementation(async () => Response.json(body, { status })); }
const start = Date.UTC(2026, 10, 27, 12);
const day = LOCATION_CACHE_SECONDS * 1_000;
const location = normalizeLocation(district)!;
const searchKey = (query: string) =>
  `${GEOCODING_VERSION}:search:zh:CN:10:${createHash("sha256").update(query).digest("hex")}`;
const resolveKey = `${GEOCODING_VERSION}:resolve:zh:CN:${location.id}`;
const cooldownKey = `${GEOCODING_VERSION}:cooldown:open-meteo`;
const unavailable = { data: null, error: { code: "LOCATION_UNAVAILABLE", message: "地点服务暂时不可用，请稍后重试。" } };
const searchRequest = () => new Request("https://local.test/api/locations?q=海淀");

function recordStore(records = new Map<string, unknown>()) {
  return {
    get: vi.fn(async (key: string) => records.get(key) ?? null),
    set: vi.fn<LocationCacheStore["set"]>(async (key, record) => { records.set(key, record); }),
  };
}

beforeEach(() => {
  vi.stubEnv("HIKARI_SOURCE_CACHE", "disabled");
  resetLocationCacheForTests();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("mainland administrative normalization (synthetic)", () => {
  it.each(cityCases)("accepts city %s/%s", (id, name, feature_code, admin1_id, admin1) => {
    expect(normalizeLocation({ ...district, id, name, feature_code, admin1_id, admin1 })?.granularity).toBe("city");
  });
  it("retains Haidian and distinct same-name administrative paths", () => {
    expect(normalizeLocation(district)).toMatchObject({ id: "geonames:1809104", granularity: "district", administrativePath: ["北京市", "海淀"] });
    const a = normalizeLocation({ ...district, name: "朝阳" });
    const b = normalizeLocation({ ...district, id: 1794779, name: "朝阳", admin1_id: 1795912, admin1: "山西", admin2: "晋中市" });
    expect(a?.administrativePath).not.toEqual(b?.administrativePath);
  });
  it.each([
    { country_code: "US" }, { country_code: "HK" }, { country_code: "MO" }, { country_code: "TW" },
    { admin1_id: 1819730 }, { admin1_id: 999 }, { admin1: undefined }, { admin2: undefined },
    { feature_code: "PPL" }, { feature_code: "PPLA4" }, { feature_code: "ADM4" }, { feature_code: "ADMD" }, { feature_code: "constructor" }, { feature_code: "__proto__" },
    { latitude: 100 }, { longitude: null }, { name: "<script>" }, { timezone: "Europe/Berlin" },
  ])("filters unsupported or invalid record %j", (override) => { expect(normalizeLocation({ ...district, ...override })).toBeNull(); });
  it("uses Beijing product time for a supported Xinjiang source timezone", () => {
    expect(normalizeLocation({ ...district, feature_code: "PPLA", admin1_id: 1529047, admin1: "新疆", timezone: "Asia/Urumqi" })?.timezone).toBe("Asia/Shanghai");
  });
  it.each(["ADM3", "PPLA3", "ADM2", "PPLA2"])("maps explicit code %s", (feature_code) => { expect(normalizeLocation({ ...district, feature_code })).not.toBeNull(); });
});
describe("fixed upstream boundary", () => {
  it("encodes input only into fixed search parameters and enforces limit/dedup", async () => {
    const fetcher = fetchStub({ results: Array.from({ length: 20 }, (_, i) => ({ ...district, id: i + 1 })) });
    expect(await createLocationUpstream(fetcher).search("海淀")).toMatchObject({ data: expect.any(Array) });
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe("https://geocoding-api.open-meteo.com/v1/search?name=%E6%B5%B7%E6%B7%80&countryCode=CN&count=10&language=zh&format=json");
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) });
    expect((await createLocationUpstream(fetcher).search("https://x.test/?url=a")).data).toHaveLength(10);
    expect(await createLocationUpstream(fetchStub({ results: [district, district] })).search("海淀")).toMatchObject({ data: [normalizeLocation(district)] });
  });
  it("empty district search stays empty, keeps city fallback/attribution metadata", async () => {
    expect((await createLocationUpstream(fetchStub({})).search("不存在区县")).data).toEqual([]);
    expect(LOCATION_FALLBACK_NOTE).toContain("所属城市"); expect(LOCATION_ATTRIBUTION.dataset).toBe("GeoNames");
  });
  it("resolves ID using fixed get endpoint and checks returned identity", async () => {
    const fetcher = fetchStub(district);
    expect((await createLocationUpstream(fetcher).resolve("geonames:1809104")).data).toEqual(normalizeLocation(district));
    expect(String(fetcher.mock.calls[0][0])).toBe("https://geocoding-api.open-meteo.com/v1/get?id=1809104&language=zh&format=json");
    await expect(createLocationUpstream(fetcher).resolve("geonames:123")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
  });
  it.each([{}, null])("missing resolve %j maps to 404", async (raw) => {
    const provider = createLocationProvider(createLocationUpstream(fetchStub(raw)));
    await expect(provider.resolveLocation("geonames:123")).rejects.toMatchObject({ code: "LOCATION_NOT_FOUND" });
  });
  it("observed upstream missing-ID 400 maps to not-found, other 400 is a fault", async () => {
    await expect(createLocationProvider(createLocationUpstream(fetchStub({ error: true, reason: "Location ID not found." }, 400))).resolveLocation("geonames:123")).rejects.toMatchObject({ code: "LOCATION_NOT_FOUND" });
    await expect(createLocationUpstream(fetchStub({ error: true, reason: "other" }, 400)).resolve("geonames:123")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
  });
  it("unsupported resolve maps to 404; upstream 404 also does", async () => {
    await expect(createLocationProvider(createLocationUpstream(fetchStub({ ...district, feature_code: "PPL" }))).resolveLocation("geonames:1809104")).rejects.toMatchObject({ code: "LOCATION_NOT_FOUND" });
    await expect(createLocationProvider(createLocationUpstream(fetchStub({ ...district, country_code: "HK", admin1: undefined, admin1_id: undefined }))).resolveLocation("geonames:1809104")).rejects.toMatchObject({ code: "LOCATION_NOT_FOUND" });
    await expect(createLocationProvider(createLocationUpstream(fetchStub({}, 404))).resolveLocation("geonames:123")).rejects.toMatchObject({ code: "LOCATION_NOT_FOUND" });
  });
  it.each([{ error: true, reason: "secret" }, { results: "bad" }, null])("bad search payload becomes unavailable %j", async (raw) => {
    await expect(createLocationUpstream(fetchStub(raw)).search("海淀")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
  });
  it("does not expose thrown upstream errors or immediately retry", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("private url/token"));
    await expect(createLocationUpstream(fetcher).search("海淀")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["fetch", "json"] as const)("times out a stalled %s within one 4s budget", async (phase) => {
    vi.useFakeTimers();
    const stalled = Promise.withResolvers<never>();
    const response = Response.json({});
    const json = vi.spyOn(response, "json").mockReturnValue(stalled.promise);
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
      if (phase === "fetch") return stalled.promise;
      await new Promise<void>((resolve) => setTimeout(resolve, 3_000));
      return response;
    });
    const logger = vi.fn<(event: GeocodingDiagnosticEvent) => void>();
    const pending = expect(createLocationUpstream(fetcher, Date.now, logger).search("海淀"))
      .rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    await vi.advanceTimersByTimeAsync(3_999);
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(false);
    expect(json).toHaveBeenCalledTimes(phase === "json" ? 1 : 0);
    expect(logger).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(logger).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      phase, outcome: "TIMEOUT", httpStatus: phase === "json" ? 200 : null,
    }));
    // A late rejection still has a handler after the request has already failed.
    stalled.reject(new Error("private late failure"));
  });
});
describe("input, shared cache and HTTP envelopes", () => {
  it.each(["北", " ", "北".repeat(41), "<script>", "a\nxx"])("rejects query %j", (q) => { expect(() => parseLocationQuery(q)).toThrow(LocationError); });
  it("trims query and measures Unicode code points", () => { expect(parseLocationQuery(" 海淀 ")).toBe("海淀"); expect(() => parseLocationQuery("😀")).toThrow(); });
  it("enforces the 24h limit in the provider as well", async () => {
    const loader = { search: vi.fn().mockResolvedValue({ fetchedAt: 0, data: [] }), resolve: vi.fn().mockResolvedValue({ fetchedAt: 0, data: normalizeLocation(district) }) };
    expect(await createLocationProvider(loader, () => 86399999).searchLocations("海淀")).toEqual([]);
    await expect(createLocationProvider(loader, () => 86400000).searchLocations("海淀")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    await expect(createLocationProvider(loader, () => 86400001).resolveLocation("geonames:1809104")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
  });
  it.each(["geonames:0", "geonames:-1", "geonames:01", "geonames:9007199254740992", "https://x.test", "39,116"])("rejects invalid ID before network %s", async (id) => {
    const fetcher = fetchStub(district); await expect(createLocationUpstream(fetcher).resolve(id)).rejects.toMatchObject({ code: "INVALID_LOCATION" }); expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["", "?q=北", "?q=海淀&q=上海", "?q=海淀&url=https://x.test", "?latitude=1&longitude=2"])("400 on invalid API parameters %s", async (query) => {
    const response = await GET(new Request(`https://local.test/api/locations${query}`)); expect(response.status).toBe(400); expect(await response.json()).toMatchObject({ data: null, error: { code: "INVALID_LOCATION" } });
  });
  it("200 results/empty and 503 consistent envelope, no upstream exception", async () => {
    for (const raw of [{ results: [district] }, {}]) {
      resetLocationCacheForTests();
      vi.stubGlobal("fetch", fetchStub(raw)); const response = await GET(new Request("https://local.test/api/locations?q=海淀")); expect(response.status).toBe(200); expect(await response.json()).toEqual({ data: "results" in raw ? [normalizeLocation(district)] : [], error: null });
    }
    resetLocationCacheForTests();
    vi.stubGlobal("fetch", fetchStub({}, 503)); const response = await GET(new Request("https://local.test/api/locations?q=海淀")); expect(response.status).toBe(503); expect(await response.json()).toEqual({ data: null, error: { code: "LOCATION_UNAVAILABLE", message: "地点服务暂时不可用，请稍后重试。" } });
    const missing = locationErrorResponse(new LocationError("LOCATION_NOT_FOUND")); expect(missing.status).toBe(404);
    expect(JSON.stringify(await locationErrorResponse(new Error("private token")).json())).not.toContain("private");
  });
});

describe("runtime cache selection", () => {
  it("uses the verified Vercel namespace and geocoding tag", async () => {
    vi.stubEnv("HIKARI_SOURCE_CACHE", "vercel");
    vi.stubEnv("HIKARI_SHARED_CACHE_VERIFIED", "true");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_PROJECT_ID", "prj_contract");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.spyOn(Date, "now").mockReturnValue(start);
    const set = vi.fn();
    backends.getCache.mockReturnValue({ get: async () => null, set });
    vi.stubGlobal("fetch", fetchStub({ results: [district] }));

    expect((await GET(searchRequest())).status).toBe(200);
    const key = searchKey("海淀");
    expect(backends.getCache).toHaveBeenCalledExactlyOnceWith({
      namespace: "hikari:prj_contract:preview:sources-v1", keyHashFunction: expect.any(Function),
    });
    expect(backends.getCache.mock.calls[0][0].keyHashFunction(key)).toBe(key);
    expect(set).toHaveBeenCalledExactlyOnceWith(key,
      { version: "location-search-v1", fetchedAt: start, data: [location] },
      { ttl: 86_400, name: "", tags: ["hikari-geocoding-v1"] },
    );
    expect(backends.query).not.toHaveBeenCalled();
  });

  it("uses source_cache_entries when Postgres is configured", async () => {
    vi.stubEnv("HIKARI_SOURCE_CACHE", "postgres");
    vi.stubEnv("HIKARI_DATABASE_URL", "postgres://contract.test/db");
    vi.spyOn(Date, "now").mockReturnValue(start);
    backends.query.mockResolvedValue({ rows: [] });
    vi.stubGlobal("fetch", fetchStub({}));

    expect((await GET(searchRequest())).status).toBe(200);
    const key = searchKey("海淀");
    expect(backends.query).toHaveBeenNthCalledWith(1, expect.stringContaining("FROM source_cache_entries"), [key]);
    expect(backends.query).toHaveBeenNthCalledWith(2, expect.stringContaining("FROM source_cache_entries"), [cooldownKey]);
    expect(backends.query).toHaveBeenNthCalledWith(3, expect.stringContaining("INSERT INTO source_cache_entries"), [
      key, expect.stringContaining('"version":"location-search-v1"'), 86_400,
    ]);
    expect(backends.getCache).not.toHaveBeenCalled();
  });

  it.each(["vercel", "postgres", "invalid"])("uses memory when %s is unavailable", async (cache) => {
    vi.stubEnv("HIKARI_SOURCE_CACHE", cache);
    vi.stubEnv("HIKARI_SHARED_CACHE_VERIFIED", "false");
    vi.stubEnv("HIKARI_DATABASE_URL", undefined);
    const fetcher = fetchStub({});
    vi.stubGlobal("fetch", fetcher);

    expect((await GET(searchRequest())).status).toBe(200);
    expect(await (await GET(searchRequest())).json()).toEqual({ data: [], error: null });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(backends.getCache).not.toHaveBeenCalled();
    expect(backends.query).not.toHaveBeenCalled();
  });
});

describe("hard-expiry read-through cache", () => {
  it.each([200, 503])("returns %s on the first HTTP request after 24h", async (status) => {
    let current = start;
    vi.spyOn(Date, "now").mockImplementation(() => current);
    const fetcher = fetchStub({ results: [{ ...district, name: "新海淀" }] }, status)
      .mockResolvedValueOnce(Response.json({ results: [district] }));
    vi.stubGlobal("fetch", fetcher);

    expect(await (await GET(searchRequest())).json()).toEqual({ data: [location], error: null });
    current += day - 1;
    expect(await (await GET(searchRequest())).json()).toEqual({ data: [location], error: null });
    expect(fetcher).toHaveBeenCalledTimes(1);

    current += 1;
    const refreshed = await GET(searchRequest());
    expect(refreshed.status).toBe(status);
    expect(await refreshed.json()).toEqual(status === 200
      ? { data: [normalizeLocation({ ...district, name: "新海淀" })], error: null }
      : unavailable);
    expect(fetcher).toHaveBeenCalledTimes(2);

    if (status === 503) {
      fetcher.mockResolvedValueOnce(Response.json({}));
      expect(await (await GET(searchRequest())).json()).toEqual({ data: [], error: null });
      expect(fetcher).toHaveBeenCalledTimes(3);
    }
  });

  it("recognizes stored empty searches and missing IDs as hits across loader instances", async () => {
    const now = () => start;
    const store = recordStore();
    const fetcher = fetchStub({}).mockResolvedValueOnce(Response.json({}, { status: 404 }));
    const upstream = createLocationUpstream(fetcher, now);
    const loader = createCachedLocationLoader(upstream, store, { now });
    const secondLoader = createCachedLocationLoader(upstream, store, { now });

    expect(await loader.resolve(location.id)).toEqual({ fetchedAt: start, data: null });
    await expect(createLocationProvider(secondLoader, now).resolveLocation(location.id))
      .rejects.toMatchObject({ code: "LOCATION_NOT_FOUND" });
    const query = "😀".repeat(40);
    expect(await loader.search(` ${query} `)).toEqual({ fetchedAt: start, data: [] });
    expect(await secondLoader.search(query)).toEqual({ fetchedAt: start, data: [] });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(store.set.mock.calls).toEqual([
      [resolveKey, { version: "location-resolve-v1", fetchedAt: start, data: null }, 86_400],
      [searchKey(query), { version: "location-search-v1", fetchedAt: start, data: [] }, 86_400],
    ]);
    expect(searchKey(query)).toMatch(/^geocoding-v2-taipei:search:zh:CN:10:[a-f0-9]{64}$/);
    expect(searchKey(query).length).toBeLessThan(160);
  });

  it("validates search and resolve input before touching the store", async () => {
    const store = recordStore();
    const fetcher = fetchStub({});
    const loader = createCachedLocationLoader(createLocationUpstream(fetcher), store);
    await expect(loader.search("北")).rejects.toMatchObject({ code: "INVALID_LOCATION" });
    await expect(loader.resolve("geonames:0")).rejects.toMatchObject({ code: "INVALID_LOCATION" });
    expect(store.get).not.toHaveBeenCalled();
    expect(store.set).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["cold", "expired"])("coalesces concurrent %s requests for one key", async (state) => {
    const now = () => start;
    const store = recordStore();
    const key = searchKey("海淀");
    if (state === "expired") {
      await store.set(key, { version: "location-search-v1", fetchedAt: start - day, data: [] }, 86_400);
    }
    const response = Promise.withResolvers<Response>();
    const dispatched = Promise.withResolvers<void>();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => {
      dispatched.resolve();
      return response.promise;
    });
    const loader = createCachedLocationLoader(createLocationUpstream(fetcher, now), store, { now });

    const requests = Array.from({ length: 8 }, () => loader.search("海淀"));
    await dispatched.promise;
    response.resolve(Response.json({ results: [district] }));
    expect(await Promise.all(requests)).toEqual(Array.from({ length: 8 }, () => ({
      fetchedAt: start, data: [location],
    })));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(store.set.mock.lastCall).toEqual([key, { version: "location-search-v1", fetchedAt: start, data: [location] }, 86_400]);
  });

  it.each([
    ["expired", { fetchedAt: start - day }],
    ["expired", { fetchedAt: start + 1 }],
    ["invalid", { fetchedAt: -1 }],
    ["invalid", { fetchedAt: Infinity }],
    ["invalid", { version: "location-search-v0" }],
    ["invalid", { unexpected: true }],
    ["invalid", { data: [{ ...location, timezone: "Europe/Berlin" }] }],
    ["invalid", { data: Array(11).fill(location) }],
  ] as const)("treats a %s stored record as a miss (%j)", async (cacheState, fields) => {
    const key = searchKey("海淀");
    const now = () => start;
    const store = recordStore(new Map([[key, { version: "location-search-v1", fetchedAt: start, data: [], ...fields }]]));
    const logger = vi.fn<(event: GeocodingDiagnosticEvent) => void>();
    const fetcher = fetchStub({ results: [district] }).mockResolvedValueOnce(Response.json({}, { status: 503 }));
    const loader = createCachedLocationLoader(createLocationUpstream(fetcher, now, logger), store, { now });

    await expect(loader.search("海淀")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    expect(store.set).not.toHaveBeenCalled();
    expect(logger).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cacheState, outcome: "HTTP_ERROR" }));
    expect(await loader.search("海淀")).toEqual({ fetchedAt: start, data: [location] });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("refreshes an expired resolve and writes only the remaining retention", async () => {
    const store = recordStore(new Map([[resolveKey, {
      version: "location-resolve-v1", fetchedAt: start - day, data: null,
    }]]));
    const now = () => start;
    const upstream = createLocationUpstream(fetchStub(district), () => start - 1_001);
    expect(await createCachedLocationLoader(upstream, store, { now }).resolve(location.id))
      .toEqual({ fetchedAt: start - 1_001, data: location });
    expect(store.set).toHaveBeenCalledExactlyOnceWith(resolveKey, {
      version: "location-resolve-v1", fetchedAt: start - 1_001, data: location,
    }, 86_399);
  });

  it("serves healthy upstream data when cache reads and writes fail", async () => {
    const store = recordStore();
    store.get.mockRejectedValue(new Error("postgres://PRIVATE-CACHE"));
    store.set.mockRejectedValue(new Error("PRIVATE_WRITE"));
    const logger = vi.fn<(event: GeocodingDiagnosticEvent) => void>();
    const fetcher = fetchStub({ results: [district] });
    const loader = createCachedLocationLoader(createLocationUpstream(fetcher), store, { logger });
    expect((await loader.search("私人地名")).data).toEqual([location]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(logger.mock.calls.map(([event]) => event.outcome))
      .toEqual(["CACHE_READ_FAILED", "CACHE_READ_FAILED", "CACHE_WRITE_FAILED"]);
    for (const [event] of logger.mock.calls) {
      expect(event).toEqual({
        scope: "geocoding", operation: "search", phase: expect.stringMatching(/^cache_(read|write)$/),
        outcome: expect.stringMatching(/^CACHE_(READ|WRITE)_FAILED$/), cacheState: "error",
        elapsedMs: expect.any(Number), httpStatus: null, retryAfterMs: null, causeCode: null,
      });
    }
  });

  it("expires memory entries at the deadline and evicts by oldest write", async () => {
    let current = start;
    const store = createMemoryLocationStore({ now: () => current, maxEntries: 2 });
    await store.set("first", 1, 1);
    await store.set("second", 2, 1);
    expect(await store.get("first")).toBe(1);
    await store.set("third", 3, 2);
    expect(await store.get("first")).toBeNull();
    current += 1_000;
    expect(await store.get("second")).toBeNull();
    expect(await store.get("third")).toBe(3);
  });
});

describe("429 cooldown", () => {
  it.each([
    ["2", 2_000],
    [new Date(start + 9_000).toUTCString(), 9_000],
    ["0", 1_000],
    ["7200", 3_600_000],
    [null, 60_000],
    ["https://private.test/token", 60_000],
    ["2099-01-01", 60_000],
  ] as const)("honors Retry-After %j for %d ms across keys and loader instances", async (header, delay) => {
    let current = start;
    const now = () => current;
    const store = recordStore();
    const logger = vi.fn<(event: GeocodingDiagnosticEvent) => void>();
    const limited = Response.json({ error: true, reason: "PRIVATE_BODY" }, {
      status: 429, headers: header === null ? {} : { "Retry-After": header },
    });
    const body = vi.spyOn(limited, "json");
    const fetcher = fetchStub(district).mockResolvedValueOnce(limited);
    const upstream = createLocationUpstream(fetcher, now, logger);
    const loader = createCachedLocationLoader(upstream, store, { now, logger });
    const secondLoader = createCachedLocationLoader(upstream, store, { now, logger });

    const limitedResponse = await loader.search("机密地点").then(
      () => { throw new Error("Expected the rate-limited search to fail"); }, locationErrorResponse,
    );
    expect(limitedResponse.status).toBe(503);
    expect(await limitedResponse.json()).toEqual(unavailable);
    expect(body).not.toHaveBeenCalled();
    expect(store.set).toHaveBeenCalledExactlyOnceWith(cooldownKey, {
      version: "location-cooldown-v1", retryAt: start + delay, updatedAt: start,
    }, delay / 1_000);
    expect(logger).toHaveBeenCalledExactlyOnceWith({
      scope: "geocoding", operation: "search", phase: "fetch", outcome: "RATE_LIMITED",
      cacheState: "miss", elapsedMs: expect.any(Number), httpStatus: 429, retryAfterMs: delay, causeCode: null,
    });

    current += delay - 1;
    await expect(loader.search("另一地点")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    await expect(secondLoader.resolve(location.id)).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(logger).toHaveBeenLastCalledWith({
      scope: "geocoding", operation: "resolve", phase: "cooldown", outcome: "COOLDOWN_ACTIVE",
      cacheState: "cooldown", elapsedMs: expect.any(Number), httpStatus: null, retryAfterMs: 1, causeCode: null,
    });

    current += 1;
    expect(await secondLoader.resolve(location.id)).toEqual({ fetchedAt: current, data: location });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("retains local cooldown after a failed shared write and continues serving hits", async () => {
    const now = () => start;
    const logger = vi.fn<(event: GeocodingDiagnosticEvent) => void>();
    const store = recordStore(new Map([[searchKey("上海"), { version: "location-search-v1", fetchedAt: start, data: [] }]]));
    store.set.mockRejectedValueOnce(new Error("private cache rejection"));
    const fetcher = fetchStub({}, 429);
    const loader = createCachedLocationLoader(createLocationUpstream(fetcher, now), store, { now, logger });

    await expect(loader.resolve(location.id)).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    expect(logger).toHaveBeenCalledWith(expect.objectContaining({ phase: "cache_write", outcome: "CACHE_WRITE_FAILED" }));
    expect((await loader.search("上海")).data).toEqual([]);
    await expect(loader.search("海淀")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("ignores a malformed shared cooldown record", async () => {
    const now = () => start;
    const store = recordStore(new Map([[cooldownKey, { version: "location-cooldown-v1", retryAt: start + day }]]));
    const fetcher = fetchStub({});
    const loader = createCachedLocationLoader(createLocationUpstream(fetcher, now), store, { now });
    expect((await loader.search("海淀")).data).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("transport diagnostics", () => {
  it.each([
    ["NETWORK_ERROR", "fetch", null, "ECONNRESET", () => vi.fn<typeof fetch>().mockRejectedValue(
      new Error("https://private.test/token", { cause: { code: "ECONNRESET", message: "PRIVATE_MESSAGE" } }),
    )],
    ["NETWORK_ERROR", "fetch", null, null, () => vi.fn<typeof fetch>().mockRejectedValue(
      new Error("https://private.test/token", { cause: { code: "SECRET_TOKEN" } }),
    )],
    ["ABORTED", "fetch", null, "AbortError", () => vi.fn<typeof fetch>().mockRejectedValue(
      new DOMException("PRIVATE_ABORT", "AbortError"),
    )],
    ["HTTP_ERROR", "fetch", 503, null, () => fetchStub({ error: true, reason: "PRIVATE_BODY" }, 503)],
    ["INVALID_JSON", "json", 200, null, () => vi.fn<typeof fetch>().mockResolvedValue(
      new Response("PRIVATE_BODY", { status: 200 }),
    )],
    ["INVALID_PAYLOAD", "schema", 200, null, () => fetchStub({ error: true, reason: "PRIVATE_BODY" })],
  ] as const)("logs %s with strictly safe metadata", async (outcome, phase, httpStatus, causeCode, createFetcher) => {
    const fetcher = createFetcher();
    const logger = vi.fn<(event: GeocodingDiagnosticEvent) => void>();
    const upstream = createLocationUpstream(fetcher, Date.now, logger);
    const response = await upstream.search("私人地点").then(
      () => { throw new Error("Expected the upstream request to fail"); }, locationErrorResponse,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(unavailable);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(logger).toHaveBeenCalledExactlyOnceWith({
      scope: "geocoding", operation: "search", phase, outcome, cacheState: "miss",
      elapsedMs: expect.any(Number), httpStatus, retryAfterMs: null, causeCode,
    });
  });
});
