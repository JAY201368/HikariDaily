import { describe, expect, it, vi } from "vitest";
vi.mock("server-only",()=>({}));
import { handleAdviceContext } from "../../src/server/workspace/home-advice";

describe("private advice context", () => {
  it("the read-only context rejects anonymous sessions and has no-store headers",async()=>{
    const response=await handleAdviceContext(new Request("https://hikari.invalid/"));expect(response.status).toBe(401);expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(JSON.stringify(await response.json())).not.toContain("apiKey");
  });
});
