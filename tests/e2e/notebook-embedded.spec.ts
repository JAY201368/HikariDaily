import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { spawn } from "node:child_process";
import { homeBaseBriefing } from "../fixtures/workspace/home-advice";
import { existsSync, mkdirSync } from "node:fs";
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
test("global topbar account and embedded book keep identity, input and independent modal focus",async({page},info)=>{
  await page.goto('/');await expect(page.locator('.header-account')).toBeInViewport();await capture(page,'homepage-entry',info);await page.locator('.header-account').click();
  const account=page.getByRole('dialog',{name:'全局账户与模型设置'}),username=`global_${info.project.name.replaceAll('-','_')}_${Date.now().toString(36)}`;
  await page.getByRole('button',{name:'第一次来，注册'}).click();await account.getByLabel('用户名',{exact:true}).fill(username);await account.getByLabel('密码',{exact:true}).fill(password);await account.getByRole('button',{name:'注册并打开',exact:true}).click();await expect(account).not.toBeVisible();
  try{
    await page.locator('.notebook-object').scrollIntoViewIfNeeded();await capture(page,'satchel-entry-v2',info);await page.locator('.notebook-object').click();const book=page.getByRole('dialog',{name:'摄影策划簿',exact:true});await expect(book).toBeVisible();expect(await page.locator('iframe').count()).toBe(0);
    if(info.project.name!=='wide')await page.getByRole('button',{name:'☷ 策划案与机位册',exact:true}).click();await page.getByRole('button',{name:'＋ 新建计划',exact:true}).click();await page.getByLabel('计划名称',{exact:true}).fill('保留的草稿');
    await page.getByRole('button',{name:'取出拍纸本',exact:true}).click();const pad=page.getByRole('dialog',{name:'独立 Agent 拍纸本',exact:true});const question=pad.getByRole('textbox',{name:'给 Agent 的问题',exact:true});await question.evaluate(el=>el.dispatchEvent(new CustomEvent('paper:anchor',{bubbles:true,detail:el})));await question.fill('收回后继续讨论');await page.keyboard.press('Tab');expect(await page.evaluate(()=>!!document.activeElement?.closest('.planner-agent-dialog'))).toBe(true);await page.keyboard.press('Escape');await expect(pad).not.toBeVisible();await expect(page.getByLabel('计划名称',{exact:true})).toBeFocused();
    await page.getByRole('button',{name:'合上策划簿',exact:true}).click();await page.locator('.header-planner').click();await expect(page.getByLabel('计划名称',{exact:true})).toHaveValue('保留的草稿');await page.getByRole('button',{name:'取出拍纸本',exact:true}).click();await expect(question).toHaveText('收回后继续讨论');await page.keyboard.press('Escape');
    await book.getByRole('button',{name:'账户与模型设置',exact:true}).click();await expect(account.getByText('未配置模型 · 手动编辑可用',{exact:true})).toBeVisible();await account.getByRole('button',{name:'退出登录',exact:true}).click();await expect(page.getByLabel('计划名称',{exact:true})).toHaveCount(0);await page.keyboard.press('Escape');await expect(book.getByRole('button',{name:'登录 / 注册',exact:true})).toBeVisible();
  }finally{await api(page,'auth/login','POST',{username,password});await api(page,'auth/account','DELETE',{password});}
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

test('the generated planning cover is taken from the existing weather bag',async({page},info)=>{
  test.skip(info.project.name!=='wide','One completed bag composition is sufficient');
  const base=homeBaseBriefing();await page.clock.setFixedTime(new Date(base.generatedAt));await page.addInitScript(place=>localStorage.setItem('hikari-daily.preferences.v1',JSON.stringify({place,genre:'landscape'})),base.location.id);
  await page.route('**/api/briefing?*',route=>route.fulfill({json:{data:base,error:null}}));await page.goto('/');await page.getByRole('button',{name:'静态阅读',exact:true}).click();
  const cover=page.locator('.bag-scene>.notebook-object');await expect(cover.locator('img')).toHaveAttribute('src','/objects/planner/closed-binder-v1.png');await cover.scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/hikari-t08-loose-leaf/home-weather-bag-wide.png'});await cover.click();await expect(page.getByRole('dialog',{name:'摄影策划簿',exact:true})).toBeVisible();
});
