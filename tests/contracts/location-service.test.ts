import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createLocationSearchService } from "../../src/server/location-service/service";
import { LocationError, locationErrorResponse } from "../../src/server/http/errors";
import type { Location } from "../../src/domain/types";

const location: Location = {
  id: "geonames:1809104", name: "人工海淀", administrativePath: ["北京市", "人工海淀"],
  granularity: "district", latitude: 39.99, longitude: 116.28, timezone: "Asia/Shanghai",
};

describe("location search service (synthetic provider)", () => {
  it("trims the query, calls the provider once and returns its valid results", async () => {
    const searchLocations = vi.fn(async () => [location]);
    const service = createLocationSearchService({ searchLocations });
    expect(await service(" 海淀 ")).toEqual([location]);
    expect(searchLocations).toHaveBeenCalledExactlyOnceWith("海淀");
  });

  it.each([undefined, null, "", "北", "<script>", "北".repeat(41)])("rejects invalid input before calling the provider: %j", async query => {
    const searchLocations = vi.fn(async () => [location]);
    const service = createLocationSearchService({ searchLocations });
    await expect(service(query)).rejects.toMatchObject({ code: "INVALID_LOCATION" });
    expect(searchLocations).not.toHaveBeenCalled();
  });

  it.each([
    null, {}, [{ ...location, timezone: "Europe/Berlin" }], [{ ...location, latitude: 91 }],
    Array.from({ length: 11 }, () => location),
  ])("rejects a malformed provider result without exposing its payload: %j", async value => {
    const searchLocations = vi.fn(async () => value as Location[]);
    const service = createLocationSearchService({ searchLocations });
    await expect(service("海淀")).rejects.toMatchObject({ code: "LOCATION_UNAVAILABLE" });
    expect(searchLocations).toHaveBeenCalledOnce();
  });

  it("sanitizes unexpected provider errors in the service and HTTP error envelope", async () => {
    const searchLocations = vi.fn(async (): Promise<Location[]> => { throw new Error("private transport token"); });
    const service = createLocationSearchService({ searchLocations });
    const failure = await service("海淀").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LocationError);
    expect(failure).toMatchObject({
      code: "LOCATION_UNAVAILABLE", message: "地点服务暂时不可用，请稍后重试。",
    });
    const response = locationErrorResponse(failure);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ data: null, error: {
      code: "LOCATION_UNAVAILABLE", message: "地点服务暂时不可用，请稍后重试。",
    } });
    expect(String(failure)).not.toContain("private");
  });

  it("returns an empty array for a valid search with no results", async () => {
    const emptySearch = vi.fn(async () => []);
    const service = createLocationSearchService({ searchLocations: emptySearch });
    expect(await service("不存在地点")).toEqual([]);
    expect(emptySearch).toHaveBeenCalledExactlyOnceWith("不存在地点");
  });

  it("preserves explicit errors from the provider", async () => {
    const error = new LocationError("LOCATION_UNAVAILABLE");
    const service = createLocationSearchService({
      searchLocations: vi.fn().mockRejectedValue(error),
    });
    await expect(service("海淀")).rejects.toBe(error);
  });
});
