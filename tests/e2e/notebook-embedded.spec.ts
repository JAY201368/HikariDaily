import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { spawn } from "node:child_process";
import sharp from "sharp";
import { existsSync, mkdirSync } from "node:fs";
import { homeBaseBriefing } from "../fixtures/workspace/home-advice";
test.skip(!process.env.HIKARI_TEST_DATABASE_URL || process.env.HIKARI_SOURCE_MODE !== "fixture", "Explicit isolated database and fixture weather required");
const origin = "http://localhost:3100", password = "embedded-notebook-test-password-2026";
async function api(page: Page, path: string, method = "GET", data?: unknown) {
  const response = await page.request.fetch(`${origin}/api/workspace/${path}`, { method, headers: { Origin: origin }, data });
  const value = await response.json(); expect(response.ok(), JSON.stringify(value.error)).toBe(true); return value.data;
}
async function bridge(context: BrowserContext, input: Record<string, unknown>) {
  const token = (await context.cookies()).find(c => c.name === "hikari_session")!.value;
  return new Promise<{ data: unknown }>((resolve, reject) => {
    const child = spawn(process.execPath, ["--conditions=react-server", "--import", "tsx", "tests/fixtures/workspace/planner-model-bridge.ts"], { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    const output: Buffer[] = [], errors: Buffer[] = []; child.stdout.on("data", c => output.push(c)); child.stderr.on("data", c => errors.push(c));
    child.on("error", reject); child.on("close", code => { if (code) reject(Error(Buffer.concat(errors).toString("utf8"))); else { try { resolve(JSON.parse(Buffer.concat(output).toString("utf8"))); } catch (e) { reject(e); } } }); child.stdin.end(JSON.stringify({ token, ...input }));
  });
}
async function capture(page: Page, name: string, info: { project: { name: string } }) {
  await page.locator(".notebook-open-cover").evaluateAll(nodes => Promise.all(nodes.flatMap(n => n.getAnimations()).map(a => a.finished.catch(() => undefined))));
  const directory = process.env.HIKARI_NOTEBOOK_CAPTURE; if (!directory) return; mkdirSync(directory, { recursive: true });
  const path = `${directory}/${info.project.name}-${name}.png`; if (!existsSync(path)) await page.screenshot({ path });
}
test("global account, bound pages and tucked pad retain live editing across close, refresh, requests and identity changes", async ({ page, context }, info) => {
  test.setTimeout(140000); page.setDefaultTimeout(12000);
  const username = `book_${info.project.name.replaceAll("-", "_")}_${Date.now().toString(36)}`;
  const base = homeBaseBriefing(); await page.clock.setFixedTime(new Date(base.generatedAt));
  await page.goto("/");
  await expect(page.locator(".header-account")).toBeInViewport();
  await capture(page, "homepage-entry", info);
  await page.locator(".header-account").click();
  const account = page.getByRole("dialog", { name: "全局账户与模型设置" });
  await page.getByRole("button", { name: "第一次来，注册" }).click();
  await account.getByLabel("用户名", { exact: true }).fill(username); await account.getByLabel("密码", { exact: true }).fill(password); await account.getByRole("button", { name: "注册并打开" }).click();
  await expect(account).not.toBeVisible(); await expect(page.locator(".header-account")).toContainText(username);
  try {
    await page.locator(".notebook-object").click(); const book = page.getByRole("dialog", { name: "摄影策划簿", exact: true });
    await expect(book).toBeVisible(); await expect(page).toHaveURL(/notebook=open/);
    expect(await page.locator("iframe").count()).toBe(0);
    await expect(page.getByRole("button", { name: "取出拍纸本" })).toBeVisible();
    await capture(page, "blank-book-tucked-pad", info);
    await page.getByRole("button", { name: "＋ 新建计划", exact: true }).click();
    await page.getByLabel("计划名称", { exact: true }).fill("窗边树影 · 出发笔记");
    const theme = page.getByRole("region", { name: "主题与场景", exact: true });
    await theme.getByRole("button", { name: "＋ 文字", exact: true }).click(); await theme.getByLabel("主题与场景 正文 1", { exact: true }).fill("沿窗边侧光移动站位，留出人物与背景的距离。");
    const reference = page.getByRole("region", { name: "样片与灵感", exact: true });
    await reference.getByText("＋ 添加图片", { exact: true }).click();
    const png = await sharp({ create: { width: 400, height: 260, channels: 3, background: "#bac5ad" } }).png().toBuffer();
    await reference.getByLabel("references 上传原图", { exact: true }).setInputFiles({ name: "leaf.png", mimeType: "image/png", buffer: png });
    await reference.getByLabel("图片说明", { exact: true }).fill("窗边样片");
    await page.route("**/api/workspace/assets", route => route.abort("failed"), { times: 1 });
    await reference.getByRole("button", { name: "上传并加入栏目", exact: true }).click(); await expect(reference.getByText(/已保留：leaf.png/)).toBeVisible();
    await page.keyboard.press("Escape"); await expect(book).not.toBeVisible(); await expect(page.locator(".notebook-object")).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
    await page.locator(".header-planner").click(); await expect(reference.getByText(/已保留：leaf.png/)).toBeVisible();
    await reference.getByRole("button", { name: "重试原图上传", exact: true }).click(); await expect(reference.getByRole("img", { name: "窗边样片", exact: true })).toBeVisible();
    await reference.getByLabel("新批注文字", { exact: true }).fill("侧光方向"); await reference.getByText("用键盘输入批注坐标", { exact: true }).click(); await reference.getByRole("button", { name: "添加方框", exact: true }).click();
    await page.getByRole("button", { name: "保存", exact: true }).click(); await expect(page.getByTestId("save-status")).toContainText("已保存");
    const plan = (await api(page, "plans"))[0];
    await page.getByRole("button", { name: "取出拍纸本" }).click();
    const pad = page.getByRole("complementary", { name: "协作上下文侧" });
    await expect(pad.getByRole("button", { name: "收回 · 返回书页", exact: true })).toBeFocused();
    await pad.getByLabel("给 Agent 的问题").fill("把刚才选中的样片批注用于下一轮计划");
    await expect(pad.getByText(/当前图上批注与图片/)).toBeVisible();
    await capture(page, "populated-book-open-pad", info);
    const beforeScroll = await pad.evaluate(n => { n.scrollTop = 160; return n.scrollTop; });
    await page.getByRole("button", { name: "收回 · 返回书页", exact: true }).click(); await expect(pad).not.toBeVisible(); await expect(page.getByRole("button", { name: "取出拍纸本" })).toBeFocused();
    await page.keyboard.press("Tab"); expect(await page.evaluate(() => !!document.activeElement?.closest(".planner-side-pad"))).toBe(false);
    await page.getByRole("button", { name: "取出拍纸本" }).click(); await expect(pad.getByLabel("给 Agent 的问题")).toHaveValue("把刚才选中的样片批注用于下一轮计划");
    expect(await pad.evaluate(n => n.scrollTop)).toBe(beforeScroll);
    await page.keyboard.press("Escape"); await page.locator(".header-planner").click(); await expect(pad.getByLabel("给 Agent 的问题")).toHaveValue("把刚才选中的样片批注用于下一轮计划");
    await pad.getByRole("button", { name: "放弃未发送输入", exact: true }).click();
    await page.getByRole("button", { name: "收回 · 返回书页", exact: true }).click();
    // The authoritative weather sheet is replaced while the editor and selected annotation survive.
    await page.route("**/api/briefing?*", route => route.fulfill({ json: { data: base, error: null } }));
    await page.evaluate(place => { const url = new URL(location.href); url.searchParams.set("place", place); history.replaceState(null, "", url); dispatchEvent(new PopStateEvent("popstate")); }, base.location.id);
    await expect(page.locator("#newspaper")).toHaveCount(1); await expect(reference.locator(".planner-annotations li")).toHaveCount(1);
    // Same operation remains in flight across the native book's close/open cycle.
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let held = false;
    await page.route(`**/api/workspace/plans/${plan.id}`, async route => { if (route.request().method() === "PATCH" && !held) { held = true; await gate; } await route.continue(); });
    await page.getByLabel("计划名称", { exact: true }).fill("保存中的书页"); await page.getByRole("button", { name: "保存", exact: true }).click(); await expect(page.getByTestId("save-status")).toContainText("保存中");
    await capture(page, "saving-book", info);
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => { const event = new Event("beforeunload", { cancelable: true }); dispatchEvent(event); return event.defaultPrevented; })).toBe(true);
    await page.locator(".header-planner").click();
    await page.evaluate(() => { document.querySelector<HTMLButtonElement>(".notebook-dialog [aria-label=合上策划簿]")!.click(); document.querySelector<HTMLButtonElement>(".header-planner")!.click(); });
    await expect(book).toBeVisible(); await expect(page).toHaveURL(/notebook=open/);
    await page.getByLabel("计划名称", { exact: true }).fill("合书之后继续写"); release();
    await expect(page.getByLabel("计划名称", { exact: true })).toHaveValue("合书之后继续写"); await expect(page.getByTestId("save-status")).toContainText("已保存");
    await page.unroute(`**/api/workspace/plans/${plan.id}`);
    const current = await api(page, `plans/${plan.id}`); await api(page, `plans/${plan.id}`, "PATCH", { baseVersion: current.version, operationId: crypto.randomUUID(), operations: [{ type: "set-field", field: "title", value: "另一页签的标题" }] });
    await page.getByLabel("计划名称", { exact: true }).fill("保留本页的标题"); await page.getByRole("button", { name: "保存", exact: true }).click(); await expect(page.getByRole("region", { name: "保存冲突", exact: true })).toBeVisible();
    await capture(page, "conflict-book", info);
    await page.getByRole("button", { name: "保留本页这一项", exact: true }).click(); await page.getByRole("button", { name: "保存", exact: true }).click(); await expect(page.getByTestId("save-status")).toContainText("已保存");
    await page.keyboard.press("Escape"); await page.locator(".header-account").click(); await expect(account.getByText("同一配置用于报纸、摄影手册、策划 Agent 和自动评估。")).toBeVisible();
    await capture(page, "global-settings", info);
    await account.getByLabel("API Key（每次更新需重新输入）", { exact: true }).fill("temporary-hidden-field-check");
    await page.keyboard.press("Escape"); await page.locator(".header-account").click(); await expect(account.getByLabel("API Key（每次更新需重新输入）", { exact: true })).toHaveValue("");
    await page.keyboard.press("Escape"); await expect(page.locator(".header-account")).toBeFocused();
    // Real services with an explicitly injected model: no production transport or credentials.
    await page.route("**/api/workspace/advice", async route => { const result = await bridge(context, { action: "advice", base }); await route.fulfill({ json: { data: result.data, error: null } }); });
    await bridge(context, { action: "configure" }); await page.evaluate(() => dispatchEvent(new Event("hikari:workspace-invalidated")));
    await page.route("**/api/workspace/plans/*/agent", async route => { if (route.request().method() !== "POST") { await route.continue(); return; } const input = route.request().postDataJSON(); const result = await bridge(context, { action: "agent", planId: plan.id, input }); await route.fulfill({ json: { data: result.data, error: null } }); });
    const configured = await api(page, "model"); await page.locator(".header-account").click(); await expect(account.getByText(`已配置 · 版本 ${configured.version}`, { exact: true })).toBeVisible();
    await page.route("**/api/workspace/model", route => route.request().method() === "GET" ? route.fulfill({ json: { data: { ...configured, version: configured.version - 1 }, error: null } }) : route.continue(), { times: 1 });
    const staleConfig = page.waitForResponse(r => r.url().endsWith("/api/workspace/model") && r.request().method() === "GET"); await page.evaluate(() => dispatchEvent(new Event("focus"))); await staleConfig; await page.evaluate(() => new Promise(requestAnimationFrame)); await expect(account.getByText(`已配置 · 版本 ${configured.version}`, { exact: true })).toBeVisible(); await page.keyboard.press("Escape");
    await page.locator(".header-planner").click(); await page.getByRole("button", { name: "取出拍纸本" }).click();
    await pad.getByLabel("给 Agent 的问题").fill("讨论这次窗边拍摄，给出具体用光建议"); await pad.getByRole("button", { name: "发送本轮", exact: true }).click(); await expect(pad.getByRole("button", { name: "发送本轮", exact: true })).toBeVisible({ timeout: 15000 }); await expect(pad.locator(".planner-turns li")).toHaveCount(1);
    await pad.getByRole("button", { name: "放弃未发送输入", exact: true }).click(); await pad.getByLabel("给 Agent 的问题").fill("配置移除也保留这段输入");
    await book.getByRole("button", { name: "账户与模型设置", exact: true }).click(); await account.getByRole("button", { name: "移除配置", exact: true }).click(); await expect(account.getByText("未配置模型 · 手动编辑可用", { exact: true })).toBeVisible(); await page.keyboard.press("Escape");
    await expect(pad.getByLabel("给 Agent 的问题")).toHaveValue("配置移除也保留这段输入"); await expect(pad.getByRole("button", { name: "发送本轮", exact: true })).toBeDisabled();
    await book.getByRole("button", { name: "账户与模型设置", exact: true }).click(); await account.getByRole("button", { name: "退出登录", exact: true }).click(); await expect(page.getByLabel("计划名称", { exact: true })).toHaveCount(0); await expect(pad.getByLabel("给 Agent 的问题")).toHaveCount(0);
    await page.keyboard.press("Escape"); await expect(book.getByRole("button", { name: "登录 / 注册", exact: true })).toBeVisible();
  } finally {
    await api(page, "auth/login", "POST", { username, password }); await bridge(context, { action: "cleanup" }); await api(page, "auth/account", "DELETE", { password });
  }
});

test("account operation remains serialized when its dialog is closed, and delayed session reads cannot restore a previous owner", async ({ page }, info) => {
  test.skip(info.project.name !== "wide", "Account concurrency is independent of viewport"); page.setDefaultTimeout(15000);
  const username = `account_pending_${Date.now().toString(36)}`;
  await api(page, "auth/register", "POST", { username, password }); await api(page, "auth/logout", "POST");
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let calls = 0;
  await page.route("**/api/workspace/auth/login", async route => { calls++; const response = await route.fetch(); await gate; await route.fulfill({ response }); });
  await page.goto("/"); await page.locator(".header-account").click(); const account = page.getByRole("dialog", { name: "全局账户与模型设置" });
  await account.getByLabel("用户名", { exact: true }).fill(username); await account.getByLabel("密码", { exact: true }).fill(password); await account.getByRole("button", { name: "登录", exact: true }).click();
  await expect.poll(() => calls).toBe(1);
  await page.evaluate(() => { document.querySelector<HTMLButtonElement>(".workspace-account-heading button")!.click(); document.querySelector<HTMLButtonElement>(".header-account")!.click(); });
  await expect(account).toBeVisible();
  await expect(account.getByLabel("密码", { exact: true })).toHaveValue(""); await expect(account.getByRole("button", { name: "登录", exact: true })).toBeDisabled();
  release(); await expect(account).not.toBeVisible(); await expect(page.locator(".header-account")).toContainText(username); expect(calls).toBe(1);
  let finishSession!: () => void; const finishedSession = new Promise<void>(resolve => { finishSession = resolve; });
  let releaseSession!: () => void; const old = new Promise<void>(resolve => { releaseSession = resolve; }); let held = false;
  await page.route("**/api/workspace/auth/session", async route => { if (!held) { held = true; const response = await route.fetch(); await old; await route.fulfill({ response }); finishSession(); } else await route.continue(); });
  await page.evaluate(() => dispatchEvent(new Event("focus"))); await expect.poll(() => held).toBe(true);
  await page.locator(".header-account").click(); await account.getByRole("button", { name: "退出登录", exact: true }).click(); await expect(account.getByRole("button", { name: "登录", exact: true })).toBeVisible(); releaseSession(); await finishedSession; await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(page.locator(".header-account")).toHaveText("登录 / 注册"); await page.keyboard.press("Escape"); await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe("");
  await api(page, "auth/login", "POST", { username, password }); await api(page, "auth/account", "DELETE", { password });
});

test("delayed global configuration fills pristine fields while preserving newly typed model input", async ({ page, context }, info) => {
  test.skip(info.project.name !== "wide", "Settings response sequencing is independent of viewport"); page.setDefaultTimeout(15000);
  await api(page, "auth/register", "POST", { username: `config_late_${Date.now().toString(36)}`, password }); await bridge(context, { action: "configure" });
  const configured = await api(page, "model");
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let held = false;
  await page.route("**/api/workspace/model", async route => { const response = await route.fetch(); held = true; await gate; await route.fulfill({ response }); }, { times: 1 });
  try {
    await page.goto("/"); await expect.poll(() => held).toBe(true); await page.locator(".notebook-object").click(); await page.getByRole("dialog", { name: "摄影策划簿", exact: true }).getByRole("button", { name: "账户与模型设置", exact: true }).click();
    const account = page.getByRole("dialog", { name: "全局账户与模型设置" }); await account.getByLabel("模型名称", { exact: true }).fill("newly-typed-model"); release();
    await expect(account.getByLabel("服务地址", { exact: true })).toHaveValue(configured.baseUrl); await expect(account.getByLabel("模型名称", { exact: true })).toHaveValue("newly-typed-model"); await expect(account.getByLabel("API Key（每次更新需重新输入）", { exact: true })).toHaveValue("");
    await page.keyboard.press("Escape"); expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden"); await page.keyboard.press("Escape"); await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe("");
  } finally { release(); await bridge(context, { action: "cleanup" }); await api(page, "auth/account", "DELETE", { password }); }
});
