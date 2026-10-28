import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
const origin = "http://localhost:3100";
const password = "planner-test-passphrase-2026";
async function saved(page: Page) { const button = page.getByRole("button", { name: "保存", exact: true }); await expect(button).toBeEnabled(); await button.click(); await expect(page.getByTestId("save-status")).toContainText("已保存", { timeout: 15000 }); }
async function api(page: Page, path: string, method = "GET", data?: unknown) { const response = await page.request.fetch(`${origin}/api/workspace/${path}`, { method, headers: { Origin: origin }, data }); const envelope = await response.json(); expect(response.ok(), JSON.stringify(envelope.error)).toBeTruthy(); return envelope.data; }
async function showHistory(page: Page) { if (!await page.locator(".planner-side-pad").isVisible()) await page.getByRole("button", { name: "取出拍纸本" }).click(); await page.getByRole("navigation", {name:"协作资料标签"}).getByRole("button",{name:"版本与选区",exact:true}).click(); }
async function showEditor(page: Page, narrow: boolean) { if (narrow && await page.locator(".planner-side-pad").isVisible()) await page.getByRole("button", { name: "收回 · 返回书页", exact: true }).click(); }
test("real account and no-Key image notebook: save, annotate, reopen, history, isolation", async ({ page }, testInfo) => {
  test.setTimeout(150000);
  const narrow = testInfo.project.name !== "wide";
  const username = `p_${testInfo.project.name.replace(/-/g, "_")}_${Date.now().toString(36)}`;
  const nextPassword = `${password}-updated`;
  await page.goto("/planner");
  await page.getByRole("dialog",{name:"摄影策划簿",exact:true}).getByRole("button",{name:"登录 / 注册",exact:true}).click();
  await page.getByRole("button", { name: "第一次来，注册" }).click();
  await page.getByLabel("用户名", { exact: true }).fill(username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "注册并打开" }).click();
  await page.getByRole("button", { name: "＋ 新建计划", exact: true }).click();
  await page.getByLabel("计划名称", { exact: true }).fill("午后街角与树影");
  await page.getByLabel("题材", { exact: true }).fill("街拍");
  await page.getByLabel("地点", { exact: true }).fill("南昌 · 街角");
  const theme = page.getByRole("region", { name: "主题与场景", exact: true });
  await theme.getByRole("button", { name: "＋ 文字", exact: true }).click();
  await theme.getByLabel("主题与场景 正文 1", { exact: true }).fill("等行人经过树影边缘，保留街道的留白。");
  await theme.getByText("排版与阅读顺序", { exact: true }).click();
  await theme.getByLabel("宽度 % 1", { exact: true }).fill("80");
  await theme.getByLabel("横向 % 1", { exact: true }).fill("10");
  await theme.getByRole("button", { name: "＋ 清单", exact: true }).click();
  await theme.getByRole("button", { name: "＋ 事项", exact: true }).click();
  await theme.getByLabel("事项 1", { exact: true }).fill("准备 50mm 镜头");
  await theme.getByLabel("事项 1 完成", { exact: true }).check();
  const references = page.getByRole("region", { name: "样片与灵感", exact: true });
  await references.getByText("＋ 添加图片", { exact: true }).click();
  const png = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#a9b6a1" } }).png().toBuffer();
  await references.getByLabel("references 上传原图", { exact: true }).setInputFiles({ name: "reference.png", mimeType: "image/png", buffer: png });
  await references.getByLabel("图片说明", { exact: true }).fill("树影与行人样片");
  // Explicit browser fault injection: the real raw-file request is retried with the same identity.
  let uploadIdentity: string | undefined;
  await page.route("**/api/workspace/assets", async route => { uploadIdentity = route.request().headers()["x-operation-id"]; await route.abort("failed"); }, { times: 1 });
  await references.getByRole("button", { name: "上传并加入栏目", exact: true }).click();
  await expect(references.getByText(/文件和说明已保留/)).toBeVisible();
  await expect(references.getByText(/已保留：reference.png/)).toBeVisible();
  const retryRequest = page.waitForRequest(request => request.url().endsWith("/api/workspace/assets") && request.method() === "POST");
  await references.getByRole("button", { name: "重试原图上传", exact: true }).click();
  expect((await retryRequest).headers()["x-operation-id"]).toBe(uploadIdentity);
  await expect(references.getByRole("img", { name: "树影与行人样片", exact: true })).toBeVisible();
  await references.getByLabel("样片与灵感 图旁说明 1", { exact: true }).fill("人物站在画面右侧，沿树影边缘行走。");
  await references.getByLabel("新批注文字", { exact: true }).fill("行走方向");
  await references.getByText("用键盘输入批注坐标", { exact: true }).click();
  await references.getByLabel("批注 x1", { exact: true }).fill("20");
  await references.getByLabel("批注 y1", { exact: true }).fill("30");
  await references.getByRole("button", { name: "添加直线", exact: true }).focus();
  await page.keyboard.press("Enter");
  await references.getByRole("button", { name: "添加方框", exact: true }).click();
  await references.getByRole("button", { name: "点注", exact: true }).click();
  const image = references.locator(".planner-image-surface");
  await image.scrollIntoViewIfNeeded();
  const box = (await image.boundingBox())!;
  if (testInfo.project.name === "narrow") await page.touchscreen.tap(box.x + box.width * .4, box.y + box.height * .4);
  else await page.mouse.click(box.x + box.width * .4, box.y + box.height * .4);
  await expect(references.locator(".planner-annotations li")).toHaveCount(3);
  if (testInfo.project.name === "narrow") {
    await references.getByRole("button", { name: "画线", exact: true }).click();
    await image.scrollIntoViewIfNeeded(); const touchBox = (await image.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: touchBox.x + touchBox.width * .2, y: touchBox.y + touchBox.height * .2 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: touchBox.x + touchBox.width * .7, y: touchBox.y + touchBox.height * .6 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await session.detach();
    await expect(references.locator(".planner-annotations li")).toHaveCount(4);
  }
  await references.getByRole("button", { name: "线 1", exact: true }).click();
  await references.getByLabel("编辑选中批注坐标", { exact: true }).fill("25,35\n80,80");
  await showHistory(page); await showEditor(page, narrow);
  await expect(references.getByLabel("编辑选中批注坐标", { exact: true })).toHaveValue("25,35\n80,80");
  await references.getByRole("button", { name: "应用批注坐标", exact: true }).click();
  await saved(page);
  const plans = await api(page, "plans"); const planId = plans[0].id;
  const captured = await api(page, `plans/${planId}`);
  expect(captured.blocks.find((b: { type: string; }) => b.type === "text").layout).toEqual({ x: .1, width: .8, y: 0 });
  expect(captured.annotations[0].points[0]).toEqual({ x: .25, y: .35 });
  await page.reload();
  await page.getByRole("button", { name: /午后街角与树影.*草稿/ }).click();
  await expect(page.getByLabel("计划名称", { exact: true })).toHaveValue("午后街角与树影");
  await expect(references.getByLabel("样片与灵感 图旁说明 1", { exact: true })).toHaveValue("人物站在画面右侧，沿树影边缘行走。");
  await expect(references.locator(".planner-annotations li")).toHaveCount(testInfo.project.name === "narrow" ? 4 : 3);
  // A single evidence image per viewport; screenshots are local test artifacts only.
  if (process.env.HIKARI_PLANNER_CAPTURE === testInfo.project.name) await page.screenshot({ path: testInfo.outputPath("planner-editor.png"), fullPage: false });
  await showHistory(page); await expect(page.getByRole("heading", { name: "版本与选区", exact: true })).toBeVisible();
  await showEditor(page, narrow); await page.getByLabel("计划名称", { exact: true }).fill("后来写的标题"); await saved(page);
  const titleVersion = (await api(page, `plans/${planId}`)).version;
  await page.getByLabel("题材", { exact: true }).fill("人像"); await saved(page);
  await showHistory(page);
  await page.locator(".planner-history li").filter({ has: page.getByText(`版本 ${titleVersion}`, { exact: true }) }).getByRole("button", { name: "选择性撤销", exact: true }).click();
  await showEditor(page, narrow); await expect(page.getByLabel("计划名称", { exact: true })).toHaveValue("午后街角与树影"); await expect(page.getByLabel("题材", { exact: true })).toHaveValue("人像");
  await showHistory(page);
  await page.locator(".planner-history li").filter({ hasText: "新建" }).getByRole("button", { name: "恢复此版本", exact: true }).click();
  await expect(page.getByTestId("save-status")).toContainText("已保存");
  await showEditor(page, narrow); await expect(page.getByLabel("计划名称", { exact: true })).toHaveValue("未命名计划");
  await showHistory(page);
  await page.locator(".planner-history li").filter({ hasText: `版本 ${captured.version}` }).first().getByRole("button", { name: "恢复此版本", exact: true }).click();
  await showEditor(page, narrow); await expect(references.locator(".planner-annotations li")).toHaveCount(testInfo.project.name === "narrow" ? 4 : 3);
  await page.getByLabel("查找计划", { exact: true }).fill("午后街角"); await expect(page.locator(".planner-plan-list button")).toHaveCount(1);
  await page.getByRole("dialog",{name:"摄影策划簿",exact:true}).getByRole("button", { name: "账户与模型设置", exact: true }).click();
  await expect(page.getByText("未配置模型 · 手动编辑可用", { exact: true })).toBeVisible();
  if (!narrow) {
    await page.getByLabel("服务地址", { exact: true }).fill("https://8.8.8.8/v1"); await page.getByLabel("模型名称", { exact: true }).fill("synthetic-config-only"); await page.getByLabel("API Key（每次更新需重新输入）", { exact: true }).fill("synthetic-e2e-key-not-a-credential"); await page.getByRole("button", { name: "保存配置", exact: true }).click();
    await expect(page.getByText("已配置 · 版本 1", { exact: true })).toBeVisible(); await expect(page.getByLabel("API Key（每次更新需重新输入）", { exact: true })).toHaveValue("");
    await page.route("**/api/workspace/model/probe", route => route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ data: null, error: { code: "RATE_LIMITED", message: "操作频繁，请稍后重试" } }) }), { times: 1 });
    await page.getByRole("button", { name: "检测三项能力", exact: true }).click(); await expect(page.getByText("操作频繁，请稍后重试", { exact: true })).toBeVisible(); await expect(page.getByText("文本：未检测", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "移除配置", exact: true }).click(); await expect(page.getByText("未配置模型 · 手动编辑可用", { exact: true })).toBeVisible();
  }
  await page.getByText("修改密码", { exact: true }).click();
  await page.getByLabel("当前密码", { exact: true }).fill(password); await page.getByLabel("新密码", { exact: true }).fill(nextPassword); await page.getByRole("button", { name: "更新密码", exact: true }).click(); await expect(page.getByText("密码已更新，其他会话已退出", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("hikari:planner:draft:")))).toEqual([]);
  await page.getByLabel("用户名", { exact: true }).fill(username); await page.getByLabel("密码", { exact: true }).fill(nextPassword); await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("button", { name: /午后街角与树影.*草稿/ }).click(); await expect(page.getByLabel("计划名称", { exact: true })).toHaveValue("午后街角与树影");
  await page.getByRole("button", { name: "删除计划", exact: true }).click(); await page.getByRole("button", { name: "确认删除计划", exact: true }).click(); await expect(page.getByLabel("计划名称", { exact: true })).toHaveCount(0);
  await page.getByRole("dialog",{name:"摄影策划簿",exact:true}).getByRole("button", { name: "账户与模型设置", exact: true }).click(); await page.getByText("删除账户与全部私人资料", { exact: true }).click(); await page.getByLabel("输入密码确认删除", { exact: true }).fill(nextPassword); await page.getByRole("button", { name: "永久删除账户", exact: true }).click(); await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible();
});

test("delayed writes, conflicts, pending navigation, and account isolation", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "wide", "State races are viewport independent; manual interaction already runs in all three modes"); test.setTimeout(120000);
  const username = `race_${Date.now().toString(36)}`;
  await api(page, "auth/register", "POST", { username, password });
  const first = await api(page, "plans", "POST", { id: crypto.randomUUID(), operationId: crypto.randomUUID(), baseVersion: 0, plan: { title: "第一本" } });
  const second = await api(page, "plans", "POST", { id: crypto.randomUUID(), operationId: crypto.randomUUID(), baseVersion: 0, plan: { title: "第二本" } });
  let releaseOldSession!: () => void; const oldSessionGate = new Promise<void>(resolve => { releaseOldSession = resolve; });
  let sessionHeld = false; let oldSessionFinished!: () => void; const oldSessionDone = new Promise<void>(resolve => { oldSessionFinished = resolve; });
  await page.goto("/planner"); await expect(page.locator(".planner-plan-list button")).toHaveCount(2);
  await page.route("**/api/workspace/auth/session", async route => { if (!sessionHeld) { sessionHeld = true; const response = await route.fetch(); await oldSessionGate; await route.fulfill({ response }); oldSessionFinished(); } else await route.continue(); });
  await page.evaluate(()=>dispatchEvent(new Event("focus"))); await page.getByRole("button", { name: /第一本.*草稿/ }).click();
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/workspace/plans/${first.plan.id}`, async route => { if (route.request().method() === "PATCH") { await gate; await route.continue(); } else await route.continue(); });
  await page.getByLabel("计划名称", { exact: true }).fill("提交中"); await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByTestId("save-status")).toContainText("保存中"); await page.getByLabel("计划名称", { exact: true }).fill("保存期间继续输入"); release();
  await expect(page.getByLabel("计划名称", { exact: true })).toHaveValue("保存期间继续输入"); await expect(page.getByTestId("save-status")).toContainText("已保存");
  await page.unroute(`**/api/workspace/plans/${first.plan.id}`);
  // Real server CAS conflict, no mocked plan data.
  const current = await api(page, `plans/${first.plan.id}`);
  await api(page, `plans/${first.plan.id}`, "PATCH", { baseVersion: current.version, operationId: crypto.randomUUID(), operations: [{ type: "set-field", field: "title", value: "服务器标题" }] });
  await page.getByLabel("计划名称", { exact: true }).fill("本地冲突输入"); await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("region", { name: "保存冲突", exact: true })).toBeVisible(); await expect(page.getByText("本地冲突输入", { exact: true })).toBeVisible(); await expect(page.getByRole("region", { name: "保存冲突", exact: true }).getByText("服务器标题", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "保留本页这一项", exact: true }).click(); await saved(page);
  // Opening a slow/failing resource cannot invalidate the still-mounted draft.
  let failOpen!: () => void; const openGate = new Promise<void>(resolve => { failOpen = resolve; });
  await page.route(`**/api/workspace/plans/${second.plan.id}`, async route => { await openGate; await route.abort("failed"); });
  await page.getByRole("button", { name: /第二本.*草稿/ }).click(); await page.getByLabel("计划名称", { exact: true }).fill("等待切换时输入");
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("hikari:planner:draft:")).map(k => localStorage.getItem(k)).join(""))).toContain("等待切换时输入"); failOpen();
  await expect(page.getByText("网络连接中断", { exact: true })).toBeVisible(); await saved(page); expect((await api(page, `plans/${first.plan.id}`)).title).toBe("等待切换时输入");
  await page.unroute(`**/api/workspace/plans/${second.plan.id}`);
  // A storage signal is payload-free; the actual owner is always re-read from HttpOnly session.
  const other = await context.newPage(); const secondUsername = `other_${Date.now().toString(36)}`;
  await api(other, "auth/logout", "POST"); await api(other, "auth/register", "POST", { username: secondUsername, password }); await other.goto("/planner");
  await other.evaluate(() => localStorage.setItem("hikari:planner:invalidate", crypto.randomUUID()));
  await expect(page.getByRole("button", { name: `${secondUsername} · 设置`, exact: true })).toBeVisible(); await expect(page.getByLabel("计划名称", { exact: true })).toHaveCount(0); await expect(page.locator(".planner-plan-list button")).toHaveCount(0);
  releaseOldSession(); await oldSessionDone; await page.unroute("**/api/workspace/auth/session");
  await expect(page.getByRole("button", { name: `${secondUsername} · 设置`, exact: true })).toBeVisible();
  await api(other, "auth/account", "DELETE", { password }); await api(page, "auth/login", "POST", { username, password }); await api(page, "auth/account", "DELETE", { password }); await other.close();
});
