import { describe, expect, it, vi } from "vitest";
import { BriefingController, fetchLocations, readSelection, type ClientRuntime } from "../../src/components/briefing-client/controller";

const first = "geonames:1796236", second = "geonames:1816670";

describe("URL and optional memory", () => {
  it("URL values win independently, invalid genre defaults, duplicates never choose a place", () => {
    const saved = JSON.stringify({ place: first, genre: "portrait" });
    expect(readSelection(`/?place=${second}&genre=invalid`, saved)).toEqual({ place: second, genre: "landscape" });
    expect(readSelection("/?genre=street", saved)).toEqual({ place: first, genre: "street" });
    expect(readSelection("/", saved)).toEqual({ place: first, genre: "portrait" });
    expect(readSelection("/?place=x&place=y", saved).place).toBe("");
    expect(readSelection("/", "{bad-json")).toEqual({ place: null, genre: "landscape" });
    expect(readSelection("/", JSON.stringify({ place: "https://arbitrary.test", genre: "street" })).place).toBeNull();
  });
  it("blocked browser storage does not stop navigation or reading", async () => {
    const controller = new BriefingController({ place: null, genre: 'landscape', result: null });
    await new Promise<void>(resolve => {
      const runtime: ClientRuntime = {
        now: Date.now, fetch: async path => {
          if (path === '/api/journal/visit') return new Response(null, { status: 202 });
          resolve();
          return Response.json({ journal: null, error: { code: 'LOCATION_NOT_FOUND', message: '地点不存在' } }, { status: 404 });
        },
        visible: () => true, timer: () => () => {},
        readUrl: () => `/?place=${first}`, writeUrl: vi.fn(),
        readMemory: () => { throw new Error('blocked'); }, writeMemory: () => { throw new Error('quota'); },
      };
      controller.start(runtime);
      controller.selectGenre('street');
      expect(runtime.writeUrl).toHaveBeenLastCalledWith({ place: first, genre: 'street' }, false);
    });
    controller.stop();
  });
  it("rejects malformed location search documents", async () => {
    await expect(fetchLocations(async () => Response.json({ data: [{}], error: null }), "上海", new AbortController().signal)).rejects.toThrow();
  });
});
