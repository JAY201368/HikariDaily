import { test, expect, type Locator, type Page } from "@playwright/test";

const origin = "http://localhost:3100", password = "chapter-location-test-password";
async function api(page: Page, path: string, method = "GET", data?: unknown) {
  const response = await page.request.fetch(`${origin}/api/workspace/${path}`, { method, headers: { Origin: origin }, data });
  const body = await response.json(); expect(response.ok(), JSON.stringify(body.error)).toBeTruthy(); return body.data;
}
async function finish(page: Page) {
  await page.locator(".planner-turn-overlay").evaluateAll(nodes => nodes.flatMap(node => node.getAnimations({ subtree: true })).forEach(animation => animation.finish()));
  await expect(page.locator(".planner-turn-overlay")).toHaveCount(0);
}
async function reveal(target: Locator) {
  await target.evaluate(node => node.dispatchEvent(new CustomEvent("paper:anchor", { bubbles: true, detail: node })));
}
async function openPlan(page: Page) {
  await page.goto("/planner");
  await page.locator(".planner-plan-list .planner-file-top").click();
  await expect(page.locator(".notebook-dialog")).toHaveAttribute("data-phase", "reading");
  await expect(page.locator(".planner-writing-page")).toHaveAttribute("data-motion", "rest");
}
async function verifyTabLayers(paper: Locator) {
  const layers = await paper.evaluate(book => {
    const first = Number((book as HTMLElement).dataset.page) - 1, visible = Number((book as HTMLElement).dataset.visiblePages);
    return [...book.querySelectorAll<HTMLElement>(".planner-chapter-tabs > button")].map(tab => {
      const page = Number(tab.dataset.chapterPage), head = tab.querySelector(".planner-chapter-tab-head")!.getBoundingClientRect(), label = tab.querySelector(".planner-chapter-tab-label")!.getBoundingClientRect();
      const ownsPoint = (x: number, y: number) => document.elementFromPoint(x, y)?.closest("button") === tab;
      return { chapter: tab.dataset.chapter, exposed: page >= first && page < first + visible, headVisible: ownsPoint(head.left + head.width / 2, head.top + head.height / 2), labelClickable: ownsPoint(label.left + label.width / 2, label.top + label.height / 2) };
    });
  });
  for (const layer of layers) {
    expect(layer.headVisible, `${layer.chapter}: only the owning page exposes its adhesive head`).toBe(layer.exposed);
    expect(layer.labelClickable, `${layer.chapter}: the entire index stays available`).toBe(true);
  }
}

test("chapter flags start on fresh pages and travel with both faces of their sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "wide", "Desktop chapter changes");
  test.setTimeout(90_000);
  await api(page, "auth/register", "POST", { username: `chapters_${Date.now().toString(36)}`, password });
  try {
    await api(page, "plans", "POST", { id: crypto.randomUUID(), baseVersion: 0, operationId: crypto.randomUUID(), plan: { title: "秋日的街角", aesthetic: "保留自然光与街道里的生活气息。", location: { name: "南昌", latitude: 28.68, longitude: 115.85 } } });
    await openPlan(page);
    const paper = page.locator(".planner-writing-page > .planner-paged-paper"), flags = paper.locator(".planner-chapter-tabs > button");
    await expect(flags).toHaveCount(6);
    await expect(paper.locator(".planner-page-index")).toHaveCount(0);
    await verifyTabLayers(paper);
    await paper.locator(".planner-page-flow").evaluate(node => node.setAttribute("data-live-flow", "preserved"));
    if (process.env.HIKARI_VISUAL_REVIEW === "1") await page.screenshot({ path: info.outputPath("chapter-flags-desktop.png") });
    const attached = await flags.evaluateAll(nodes => nodes.map(node => ({ chapter: (node as HTMLElement).dataset.chapter!, page: Number((node as HTMLElement).dataset.chapterPage) })));
    expect(new Set(attached.map(chapter => chapter.page)).size, JSON.stringify(attached)).toBe(6);
    const moving = attached.find(chapter => chapter.page > 0 && chapter.page % 2 === 0)!;
    expect(moving).toBeTruthy();
    const flag = paper.locator(`.planner-chapter-tabs > [data-chapter="${moving.chapter}"]`);
    const before = await flag.boundingBox();
    await flag.click();
    const leaf = paper.locator(".planner-turn-leaf");
    await expect(leaf).toHaveCount(1);
    await leaf.evaluate(node => node.getAnimations({ subtree: true }).forEach(animation => { animation.pause(); animation.currentTime = 220; }));
    const copies = leaf.locator(`.planner-turn-tab[data-chapter="${moving.chapter}"]`);
    await expect(copies).toHaveCount(2);
    await expect(flag).toHaveCSS("visibility", "hidden");
    await expect(leaf.locator(`.planner-turn-tab-front[data-chapter="${moving.chapter}"]`)).toHaveAttribute("data-edge", "right");
    await expect(leaf.locator(`.planner-turn-tab-back[data-chapter="${moving.chapter}"]`)).toHaveAttribute("data-edge", "left");
    await expect(leaf.locator(`.planner-turn-tab-front[data-chapter="${moving.chapter}"]`)).toHaveAttribute("data-exposed", "false");
    await expect(leaf.locator(`.planner-turn-tab-back[data-chapter="${moving.chapter}"]`)).toHaveAttribute("data-exposed", "true");
    expect((await leaf.evaluate(node => getComputedStyle(node).transform))).toMatch(/^matrix3d/);
    const during = await copies.first().boundingBox();
    expect(Math.abs(during!.x - before!.x)).toBeGreaterThan(20);
    if (process.env.HIKARI_VISUAL_REVIEW === "1") {
      await page.screenshot({ path: info.outputPath("chapter-flag-turning.png"), animations: "allow", caret: "initial" });
      await expect(leaf).toHaveCount(1);
      await expect(flag).toHaveCSS("visibility", "hidden");
    }
    await finish(page);
    await expect(flag).toHaveAttribute("data-edge", "left");
    await expect(flag).toHaveCSS("visibility", "visible");
    await verifyTabLayers(paper);
    if (process.env.HIKARI_VISUAL_REVIEW === "1") await page.screenshot({ path: info.outputPath("chapter-head-on-owning-page.png") });
    await paper.getByRole("button", { name: "策划簿上一页", exact: true }).click();
    await expect(paper.locator(".planner-turn-leaf.is-reverse")).toHaveCount(1);
    await expect(paper.locator(`.planner-turn-tab[data-chapter="${moving.chapter}"]`)).toHaveCount(2);
    await expect(paper.locator(`.planner-turn-tab-front[data-chapter="${moving.chapter}"]`)).toHaveAttribute("data-exposed", "true");
    await expect(paper.locator(`.planner-turn-tab-back[data-chapter="${moving.chapter}"]`)).toHaveAttribute("data-exposed", "false");
    await finish(page);
    for (const chapter of attached) {
      const current = paper.locator(`.planner-chapter-tabs > [data-chapter="${chapter.chapter}"]`);
      await current.focus(); await page.keyboard.press("Enter"); await finish(page);
      const offset = await paper.locator(`[data-section="${chapter.chapter}"] > header`).evaluate(node => node.getBoundingClientRect().top - node.closest(".planner-paged-paper")!.querySelector(".planner-page-window")!.getBoundingClientRect().top);
      expect(Math.abs(offset)).toBeLessThan(2);
      await expect(current).toHaveAttribute("aria-current", "location");
      await verifyTabLayers(paper);
    }
    const count = Number(await paper.getAttribute("data-pages")), initialTheme = Number(await flags.first().getAttribute("data-chapter-page"));
    const aesthetic = page.getByRole("textbox", { name: "审美目标", exact: true }); await reveal(aesthetic);
    await aesthetic.fill("沿着街角寻找树影，记录午后经过的行人。".repeat(130));
    await expect.poll(async () => Number(await paper.getAttribute("data-pages"))).toBeGreaterThan(count);
    await expect.poll(async () => Number(await flags.first().getAttribute("data-chapter-page"))).toBeGreaterThan(initialTheme);
    await flags.first().click(); await finish(page);
    await expect(paper.locator(".planner-page-flow")).toHaveAttribute("data-live-flow", "preserved");
    const heading = paper.locator('[data-section="theme"] > header');
    expect(Math.abs(await heading.evaluate(node => node.getBoundingClientRect().top - node.closest(".planner-paged-paper")!.querySelector(".planner-page-window")!.getBoundingClientRect().top))).toBeLessThan(2);
    await page.emulateMedia({ reducedMotion: "reduce" }); await flags.last().click();
    await expect(paper.locator(".planner-turn-overlay")).toHaveCount(0);
    await expect(flags.last()).toHaveAttribute("aria-current", "location");
  } finally { await api(page, "auth/account", "DELETE", { password }); }
});

test("place names and search keep coordinates current without implicit saved versions", async ({ page }, info) => {
  test.skip(info.project.name !== "wide", "Desktop location changes");
  test.setTimeout(90_000);
  await api(page, "auth/register", "POST", { username: `places_${Date.now().toString(36)}`, password });
  try {
    const plan = (await api(page, "plans", "POST", { id: crypto.randomUUID(), baseVersion: 0, operationId: crypto.randomUUID(), plan: { title: "按地点策划", location: { name: "旧地点", latitude: 31.23, longitude: 121.47 } } })).plan;
    await openPlan(page);
    const paper = page.locator(".planner-writing-page > .planner-paged-paper"), place = paper.getByRole("textbox", { name: "地点", exact: true });
    await expect(page.getByTestId("save-status")).toHaveText("已保存版本 1");
    await expect(paper.getByRole("spinbutton", { name: /经度|纬度/ })).toHaveCount(0);
    await reveal(place); await place.fill("南昌");
    await expect.poll(async () => (await api(page, `plans/${plan.id}/draft`)).plan.location).toEqual({ name: "南昌", latitude: null, longitude: null, placeId: null, spotId: null });
    let failed = false;
    await page.route("**/api/locations?**", async route => {
      const query = new URL(route.request().url()).searchParams.get("q");
      if (query === "失败" && !failed) { failed = true; await route.fulfill({ status: 503, json: { error: "test-unavailable" } }); return; }
      await route.fulfill({ json: { data: query === "无结果" ? [] : [{ id: "geonames:1800163", name: "南昌", administrativePath: ["江西省", "南昌市"], granularity: "city", latitude: 28.68, longitude: 115.85, timezone: "Asia/Shanghai" }], error: null } });
    });
    await paper.getByRole("button", { name: "查找地点与机位 ↗", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "选择地点与机位", exact: true }), search = dialog.getByRole("searchbox", { name: "查找拍摄地点", exact: true });
    await expect(search).toBeFocused(); await expect(search).toHaveValue("南昌");
    const choose = dialog.getByRole("button", { name: /南昌.*江西省.*选用地点/ }); await expect(choose).toBeVisible();
    if (process.env.HIKARI_VISUAL_REVIEW === "1") await page.screenshot({ path: info.outputPath("place-name-search.png") });
    await search.fill("无结果"); await expect(dialog.getByText("没有找到地点，试试所属城市名称。", { exact: true })).toBeVisible();
    await search.fill("失败"); await dialog.getByRole("button", { name: "重试地点搜索", exact: true }).click();
    await choose.click(); await expect(dialog).not.toBeVisible();
    await expect.poll(async () => (await api(page, `plans/${plan.id}/draft`)).plan.location).toEqual({ name: "南昌", latitude: 28.68, longitude: 115.85, placeId: null, spotId: null });
    expect((await api(page, `plans/${plan.id}`)).version).toBe(1);
    await paper.getByRole("button", { name: "保存版本", exact: true }).click();
    await expect(page.getByTestId("save-status")).toHaveText("已保存版本 2");
    await reveal(place); await place.fill("街角的咖啡店");
    await expect.poll(async () => (await api(page, `plans/${plan.id}/draft`)).plan.location).toEqual({ name: "街角的咖啡店", latitude: null, longitude: null, placeId: null, spotId: null });
    expect((await api(page, `plans/${plan.id}`)).version).toBe(2);
  } finally { await api(page, "auth/account", "DELETE", { password }); }
});
