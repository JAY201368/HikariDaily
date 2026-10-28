import { test, expect, type Page, type BrowserContext, type Locator } from "@playwright/test";
import { spawn } from "node:child_process";
import sharp from "sharp";
test.use({ actionTimeout: 15000 });
const origin = "http://localhost:3100", password = "planner-collaboration-test-password";
async function api(page: Page, path: string, method = "GET", data?: unknown) {
  const response = await page.request.fetch(`${origin}/api/workspace/${path}`, { method, headers: { Origin: origin }, data });
  const value = await response.json(); expect(response.ok(), JSON.stringify(value.error)).toBeTruthy(); return value.data;
}
async function bridge(context: BrowserContext, input: Record<string, unknown>) {
  const token = (await context.cookies()).find(c => c.name === "hikari_session")!.value;
  return new Promise<{ data?: unknown; error?: { code?: string; message?: string }; status?: number }>((resolve, reject) => {
    const child = spawn(process.execPath, ["--conditions=react-server", "--import", "tsx", "tests/fixtures/workspace/planner-model-bridge.ts"], { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    const output: Buffer[] = [], errors: Buffer[] = []; const timer = setTimeout(() => { child.kill(); reject(Error("Explicit test bridge timed out")); }, 30000);
    child.stdout.on("data", chunk => { output.push(chunk); }); child.stderr.on("data", chunk => { errors.push(chunk); });
    child.on("error", reject); child.on("close", code => { clearTimeout(timer); if (code) reject(Error(Buffer.concat(errors).toString("utf8"))); else { try { resolve(JSON.parse(Buffer.concat(output).toString("utf8"))); } catch { reject(Error("Invalid explicit bridge output")); } } });
    child.stdin.end(JSON.stringify({ token, ...input }));
  });
}
async function reveal(target:Locator){await target.evaluate(el=>el.dispatchEvent(new CustomEvent('paper:anchor',{bubbles:true,detail:el})));}
async function click(target:Locator){await reveal(target);await target.click();}
async function fill(target:Locator,value:string){await reveal(target);await target.fill(value);if(await target.getAttribute("contenteditable")==="plaintext-only")await expect(target).toHaveText(value);}
async function side(page:Page,_narrow:boolean,editor:boolean){const pad=page.getByRole('dialog',{name:'独立 Agent 拍纸本',exact:true});if(editor&&await pad.isVisible())await pad.getByRole('button',{name:'收回 · 返回书页',exact:true}).click();if(!editor&&!await pad.isVisible())await page.getByRole('button',{name:'取出拍纸本',exact:true}).click();}
async function saved(page:Page){await side(page,false,true);const committed=page.waitForResponse(r=>r.url().endsWith('/commit')&&r.request().method()==='POST');await page.getByRole('button',{name:'保存版本',exact:true}).click();expect((await committed).ok()).toBe(true);await expect(page.getByTestId('save-status')).toHaveText(/^已保存 ·/);}
async function tab(page:Page,name:string){if(name==='Agent'){await side(page,false,false);return;}await side(page,false,true);const title=({'版本与选区':'版本与选区','评估与任务':'出发前再看一遍','拍后反馈':'拍完之后','私人库':'私人资料库'} as Record<string,string>)[name];await reveal(page.getByRole('heading',{name:title,exact:true}));}
test("real services: Agent, assessments, feedback memory and place lifecycle", async ({ page, context }, info) => {
  test.skip(info.project.name !== "wide", "The full data lifecycle runs once; narrow/reduced mounted context is checked separately");
  test.setTimeout(90000);
  const username = `collab_${Date.now().toString(36)}`;
  await api(page, "auth/register", "POST", { username, password });
  try {
  expect((await bridge(context, { action: "configure" })).error).toBeUndefined();
  const start = new Date(Date.now() + 86400000), assetId = crypto.randomUUID(), blockId = crypto.randomUUID(), annotationId = crypto.randomUUID();
  const bytes = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#b9c2ad" } }).png().toBuffer();
  const upload = await page.request.post(`${origin}/api/workspace/assets`, { headers: { Origin: origin, "Content-Type": "image/png", "x-asset-id": assetId, "x-operation-id": crypto.randomUUID(), "x-base-version": "0" }, data: bytes }); expect(upload.ok()).toBeTruthy();
  const created = await api(page, "plans", "POST", { id: crypto.randomUUID(), baseVersion: 0, operationId: crypto.randomUUID(), plan: { title: "协作实证计划", genre: "portrait", location: { name: "私人窗边", latitude: 28.68, longitude: 115.85 }, departureAt: new Date(+start - 3600000).toISOString(), shootStart: start.toISOString(), shootEnd: new Date(+start + 3600000).toISOString(), blocks: [{ id: blockId, type: "image", section: "references", order: 0, layout: { x: 0, y: 0, width: 1 }, text: "窗边人物样片", assetId }], annotations: [{ id: annotationId, assetId, type: "note", points: [{ x: .5, y: .5 }], text: "主体位置" }] } });
  const planId = created.plan.id;
  await page.route("**/api/workspace/plans/*/agent", async route => {
    if (route.request().method() !== "POST") return route.continue(); const input = route.request().postDataJSON();
    const concurrent = input.action === "turn" && input.input.question.includes("并发");
    const result = await bridge(context, { action: "agent", planId, input, longReply:true, ...(concurrent ? { variant: "concurrent", delayMs: 2200 } : {}) });
    await route.fulfill({ status: result.error ? result.status || 422 : 200, contentType: "application/json", body: JSON.stringify(result) });
  });
  await page.route("**/api/workspace/plans/*/assessments", async route => { if (route.request().method() !== "POST") return route.continue(); const r = await bridge(context, { action: "assessment", planId, input: route.request().postDataJSON() }); await route.fulfill({ status: r.error ? r.status || 422 : 200, contentType: "application/json", body: JSON.stringify(r) }); });
  await page.route("**/api/workspace/plans/*/feedback", async route => { const body = route.request().method() === "POST" ? route.request().postDataJSON() : null; if (body?.action !== "extract") return route.continue(); const r = await bridge(context, { action: "extract", planId, input: body.input }); await route.fulfill({ status: r.error ? r.status || 422 : 200, contentType: "application/json", body: JSON.stringify(r) }); });
    await page.goto('/planner');await page.locator('.planner-plan-list button').filter({hasText:'协作实证计划'}).click();
    const annotation=page.getByRole('button',{name:'点注 1',exact:true});await click(annotation);await tab(page,'Agent');
    const agent=page.getByRole('region',{name:'Agent 协作'}),settings=agent.locator('.planner-agent-settings');await expect(settings).toContainText('当前图上批注与图片');
    const mode=agent.getByLabel('本轮方式');await reveal(mode);await mode.selectOption('apply');await click(agent.getByText(/本轮写入授权/));const allowed=agent.getByLabel('允许修改计划名称',{exact:true});await reveal(allowed);await allowed.check();
    await fill(agent.getByLabel('给 Agent 的问题'),'按选中样片批注修改名称，审美作为建议。');await click(agent.getByRole('button',{name:'发送本轮',exact:true}));
    await expect(page.getByLabel('计划名称',{exact:true})).toHaveValue('窗边树影计划');expect((await api(page,`plans/${planId}`)).version).toBe(1);
    await expect(agent.getByText('图像分析：已执行 · 已分析 1 张')).toBeVisible();
    const accept=agent.getByRole('button',{name:'明确采纳全部待采纳修改',exact:true});await click(accept);await expect(page.getByRole('textbox',{name:'审美目标',exact:true})).toHaveText('保留窗边柔和侧光与背景层次');expect((await api(page,`plans/${planId}`)).version).toBe(1);
    await reveal(agent.locator('.planner-turns>li').first().getByRole('heading'));await page.screenshot({path:'/tmp/hikari-t08-loose-leaf/pad-configured-reply-wide.png'});
    await saved(page);expect((await api(page,`plans/${planId}`)).version).toBe(2);
    await tab(page,'版本与选区');const history=page.locator('.planner-history li').filter({has:page.getByText('版本 2',{exact:true})});await click(history.getByRole('button',{name:'选择性撤销',exact:true}));await expect(page.getByRole('textbox',{name:'审美目标',exact:true})).toHaveText('');expect((await api(page,`plans/${planId}`)).version).toBe(2);await saved(page);
    await tab(page,'Agent');await fill(agent.getByLabel('给 Agent 的问题'),'并发修改名称');const concurrentResponse=page.waitForResponse(r=>r.url().endsWith('/agent')&&r.request().method()==='POST');await click(agent.getByRole('button',{name:'发送本轮',exact:true}));await side(page,false,true);await fill(page.getByLabel('计划名称',{exact:true}),'人工并发保留');await side(page,false,false);await concurrentResponse;await expect(agent.getByRole('button',{name:'发送本轮',exact:true})).toBeVisible({timeout:15000});await expect(page.getByLabel('计划名称',{exact:true})).toHaveValue('人工并发保留');await click(agent.getByRole('button',{name:'放弃未发送输入',exact:true}));await saved(page);
    await tab(page,'评估与任务');const assessments=page.getByRole('region',{name:'评估与任务'});await fill(assessments.getByLabel('提前评估间隔（分钟，由你选择）'),'60');const enabled=assessments.getByLabel('启用自动拍前评估');await reveal(enabled);await enabled.check();await saved(page);await expect(assessments).toContainText('当前有效后台任务已安排');await click(assessments.getByRole('button',{name:'立即手动复核',exact:true}));await expect(assessments).toContainText('手动复核请求已记录');
    await page.locator('.planner-notifications>summary').click();await expect(page.locator('.planner-notifications li')).toHaveCount(1);await page.getByRole('button',{name:'标为已读',exact:true}).click();await expect(page.locator('.planner-notifications li')).toHaveCount(0);
    await tab(page,'拍后反馈');const feedback=page.getByRole('region',{name:'拍后反馈'});await click(feedback.getByRole('button',{name:'＋ 新建反馈',exact:true}));await fill(feedback.getByLabel('实际光线、天气与观察'),'这次窗边拍摄保留了柔和背景。');await click(feedback.getByRole('button',{name:/附上计划图片 1/}));await click(feedback.getByRole('button',{name:'保存反馈',exact:true}));await expect(feedback).toContainText('反馈已保存');const analyze=feedback.getByLabel('分析成片 1');await reveal(analyze);await analyze.check();await click(feedback.getByRole('button',{name:'提取待采纳候选',exact:true}));await expect(feedback).toContainText('已保存 1 条待采纳候选');
    await tab(page,'私人库');const library=page.getByRole('region',{name:'私人资料库'});await click(library.getByRole('button',{name:/窗边成片观察 · 私人记忆 · 待采纳/}));await click(library.getByRole('button',{name:'明确采纳候选',exact:true}));await expect(library).toContainText('模型推断（采纳后仍为推断）');
    await tab(page,'Agent');await fill(agent.getByLabel('给 Agent 的问题'),'请引用我的窗边成片观察，再讨论计划。');const thirdResponse=page.waitForResponse(r=>r.url().endsWith('/agent')&&r.request().method()==='POST');await click(agent.getByRole('button',{name:'发送本轮',exact:true}));await thirdResponse;await expect.poll(async()=>(await api(page,`plans/${planId}/agent`)).turns.length).toBe(3);await expect(agent.getByRole('button',{name:'发送本轮',exact:true})).toBeVisible({timeout:15000});expect((await api(page,`plans/${planId}/agent`)).turns.at(-1).result.evidence.private.some((e:{content:{label:string}})=>e.content.label==='窗边成片观察')).toBe(true);await click(agent.getByRole('button',{name:'放弃未发送输入',exact:true}));
    await tab(page,'拍后反馈');await fill(feedback.getByLabel('实际光线、天气与观察'),'纠正：背景受光比原记录更硬。');await click(feedback.getByRole('button',{name:'保存反馈',exact:true}));await tab(page,'私人库');await click(library.getByRole('button',{name:'刷新私人库',exact:true}));await expect(library.getByRole('button',{name:/窗边成片观察 · 私人记忆/})).toHaveCount(0);
    await tab(page,'Agent');await fill(agent.getByLabel('给 Agent 的问题'),'来源纠正后重新讨论');const corrected=page.waitForResponse(r=>r.url().endsWith('/agent')&&r.request().method()==='POST');await click(agent.getByRole('button',{name:'发送本轮',exact:true}));await corrected;expect((await api(page,`plans/${planId}/agent`)).turns.at(-1).result.evidence.private).toEqual([]);await click(agent.getByRole('button',{name:'放弃未发送输入',exact:true}));
    await tab(page,'私人库');await click(library.getByRole('button',{name:'＋ 地点',exact:true}));await fill(library.getByLabel('记录名称',{exact:true}),'江边台阶');await fill(library.getByLabel('位置描述',{exact:true}),'江边台阶');await click(library.getByRole('button',{name:'保存私人记录',exact:true}));await expect(library).toContainText('私人记录已保存');
    const source=await api(page,'library','POST',{action:'create',id:crypto.randomUUID(),baseVersion:0,operationId:crypto.randomUUID(),content:{kind:'place',label:'台阶来源',text:'台阶另一份记录'}});await click(library.getByRole('button',{name:'刷新私人库',exact:true}));const merge=library.getByLabel('合并来源',{exact:true});await reveal(merge);await merge.selectOption(source.id);await click(library.getByRole('button',{name:'确认合并所选两个版本',exact:true}));await expect(library).toContainText('合并来源：台阶来源');const beforeReuse=(await api(page,`plans/${planId}`)).version;await click(library.getByRole('button',{name:'复用到当前计划',exact:true}));await expect(page.getByLabel('地点',{exact:true})).toHaveValue('江边台阶');expect((await api(page,`plans/${planId}`)).version).toBe(beforeReuse);
    const place=(await api(page,'library?kind=place&status=adopted')).find((e:{content:{label:string}})=>e.content.label==='江边台阶');await click(library.getByRole('button',{name:'查看版本与来源历史',exact:true}));await expect(library).toContainText('版本 2 ·');await click(library.getByRole('button',{name:'＋ 具体机位',exact:true}));await fill(library.getByLabel('记录名称',{exact:true}),'栏杆内侧');const parent=library.getByLabel('所属地点',{exact:true});await reveal(parent);await parent.selectOption(place.id);await click(library.getByText('适用条件 · 未选表示不限',{exact:true}));const rain=library.getByLabel('预报有降水',{exact:true});await reveal(rain);await rain.check();await click(library.getByRole('button',{name:'保存私人记录',exact:true}));await fill(library.getByLabel('记录正文',{exact:true}),'站在栏杆内侧，保留前景边缘。');await click(library.getByRole('button',{name:'保存私人记录',exact:true}));const spot=(await api(page,'library?kind=spot&status=adopted'))[0];expect(spot.content.location.latitude).toBeNull();expect(spot.content.direction).toBeNull();expect(spot.content.conditions.weather).toEqual(['rain-forecast']);
    await click(library.getByRole('button',{name:'新建计划并复用此地点',exact:true}));await expect(page.getByLabel('地点',{exact:true})).toHaveValue('栏杆内侧');expect((await api(page,'plans')).find((p:{id:string})=>p.id!==planId).version).toBe(0);await page.getByLabel('查找计划',{exact:true}).fill('人工并发保留');await page.locator('.planner-plan-list button').filter({hasText:'人工并发保留'}).click();await tab(page,'私人库');await click(library.getByRole('button',{name:/栏杆内侧 · 具体机位 · 已采纳/}));await click(library.getByRole('button',{name:'撤回记录',exact:true}));await expect(library.getByRole('button',{name:/栏杆内侧 · 具体机位 · 已撤回/})).toHaveCount(1);await click(library.getByRole('button',{name:'删除私人记录',exact:true}));await expect(library.getByRole('button',{name:/栏杆内侧 · 具体机位/})).toHaveCount(0);
    const model=await api(page,'model');await api(page,'model','DELETE',{baseVersion:model.version});await page.reload();await page.getByLabel('查找计划',{exact:true}).fill('人工并发保留');await page.locator('.planner-plan-list button').filter({hasText:'人工并发保留'}).click();await tab(page,'Agent');await expect(agent.locator('.planner-turns>li')).toHaveCount(4);await fill(agent.getByLabel('给 Agent 的问题'),'无 Key 时不调用模型');await expect(agent.getByRole('button',{name:'发送本轮',exact:true})).toBeDisabled();await click(agent.getByRole('button',{name:'放弃未发送输入',exact:true}));await tab(page,'拍后反馈');await click(feedback.getByRole('button',{name:'＋ 新建反馈',exact:true}));await fill(feedback.getByLabel('实际光线、天气与观察'),'无模型配置仍可保存反馈');await click(feedback.getByRole('button',{name:'保存反馈',exact:true}));await expect(feedback).toContainText('反馈已保存');

  } finally { await bridge(context, { action: "cleanup" }); await api(page, "auth/account", "DELETE", { password }); }
});

test("mounted collaboration input survives narrow and reduced-motion side switches", async ({ page }, info) => {
  test.skip(info.project.name === "wide", "Wide full lifecycle already verifies both visible sides");
  await api(page, "auth/register", "POST", { username: `switch_${info.project.name.replaceAll("-", "_")}_${Date.now().toString(36)}`, password });
  try {
    await page.goto("/planner");await page.getByRole("button",{name:"☷ 策划案与机位册",exact:true}).click();await page.getByRole("button", { name: "＋ 新建计划", exact: true }).click();await page.getByLabel("计划名称",{exact:true}).fill("手机上下文");await saved(page);await side(page, true, false);
    await page.getByLabel("给 Agent 的问题").fill("保留这段尚未发送的问题"); await tab(page, "拍后反馈"); await page.getByRole("button", { name: "＋ 新建反馈", exact: true }).click(); await page.getByLabel("实际光线、天气与观察").fill("这段反馈尚未保存");
    await side(page, true, true); await page.getByRole("textbox", { name: "计划名称", exact: true }).fill("手机人工输入"); await side(page, true, false); await expect(page.getByLabel("实际光线、天气与观察")).toHaveText("这段反馈尚未保存"); await tab(page, "Agent"); await expect(page.getByLabel("给 Agent 的问题")).toHaveText("保留这段尚未发送的问题");
    await side(page,true,true);await page.getByRole("button",{name:"☷ 策划案与机位册",exact:true}).click();await page.getByRole("button", { name: "＋ 新建计划", exact: true }).click(); await expect(page.getByText(/请先保存或明确放弃协作侧输入/)).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if(process.env.HIKARI_PLANNER_CAPTURE === info.project.name) await page.screenshot({path:info.outputPath("planner-collaboration.png")});
  } finally { await api(page, "auth/account", "DELETE", { password }); }
});

test("record-scoped uploads and explicit library version conflicts retain both inputs", async ({ page }, info) => {
  test.skip(info.project.name !== "wide", "Record lifecycle race runs once against real persistence");
  const username = `record_race_${Date.now().toString(36)}`;
  await api(page, "auth/register", "POST", { username, password });
  try {
    const plan = (await api(page, "plans", "POST", { id: crypto.randomUUID(), baseVersion: 0, operationId: crypto.randomUUID(), plan: { title: "记录边界" } })).plan;
    const content = { kind: "memory", memoryType: "observation", label: "记录A", text: "初始记录" };
    const a = await api(page, "library", "POST", { action: "create", id: crypto.randomUUID(), baseVersion: 0, operationId: crypto.randomUUID(), content });
    await api(page, "library", "POST", { action: "create", id: crypto.randomUUID(), baseVersion: 0, operationId: crypto.randomUUID(), content: { ...content, label: "记录B" } });
    for (const observations of ["反馈A", "反馈B"]) await api(page, `plans/${plan.id}/feedback`, "POST", { action: "save", input: { id: crypto.randomUUID(), baseVersion: 0, operationId: crypto.randomUUID(), feedback: { planVersion: 1, observations } } });
    await page.goto("/planner"); await page.getByLabel("查找计划",{exact:true}).fill("记录边界"); await page.locator(".planner-plan-list button").filter({ hasText: "记录边界" }).click(); await expect(page.getByRole("textbox",{name:"计划名称",exact:true})).toHaveValue("记录边界");
    const image = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#aabbaa" } }).png().toBuffer();
    for (const name of ["私人库", "拍后反馈"]) {
      await tab(page, name); const panel = page.getByRole("region", { name: name === "私人库" ? "私人资料库" : name });
      await panel.getByRole("button", { name: name === "私人库" ? /记录A ·/ : /反馈A/ }).click();
      await panel.getByLabel("上传私人照片", { exact: true }).setInputFiles({ name: "scoped.png", mimeType: "image/png", buffer: image });
      let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
      await page.route("**/api/workspace/assets", async route => { await gate; await route.continue(); }, { times: 1 });
      await panel.getByRole("button", { name: "上传照片", exact: true }).click();
      try { await expect(panel.getByRole("button", { name: name === "私人库" ? /记录B ·/ : /反馈B/ })).toBeDisabled(); } finally { release(); } await expect(panel.getByText("原图已上传，请保存所属记录", { exact: true })).toBeVisible();
      await panel.getByRole("button", { name: name === "私人库" ? "保存私人记录" : "保存反馈", exact: true }).click();
      await expect(panel.getByText(name === "私人库" ? "私人记录已保存" : /反馈已保存/, { exact: name === "私人库" })).toBeVisible();
      await panel.getByRole("button", { name: name === "私人库" ? /记录B ·/ : /反馈B/ }).click(); await expect(panel.locator(".planner-photo-list img")).toHaveCount(0);
    }
    await tab(page, "私人库"); const library = page.getByRole("region", { name: "私人资料库" }); await library.getByRole("button", { name: /记录A ·/ }).click();
    await library.getByLabel("记录正文", { exact: true }).fill("本页未保存的内容");
    const current = await api(page, `library?kind=memory&id=${a.id}`);
    await api(page, "library", "PATCH", { action: "update", kind: "memory", id: a.id, baseVersion: current.version, operationId: crypto.randomUUID(), content: { ...current.content, text: "另一端保存的内容" } });
    await library.getByRole("button", { name: "刷新私人库", exact: true }).click(); await expect(library.getByRole("region", { name: "私人记录版本差异" })).toBeVisible();
    await expect(library.getByLabel("记录正文", { exact: true })).toHaveText("本页未保存的内容"); await expect(library.getByRole("button", { name: "保存私人记录", exact: true })).toBeDisabled();
    await library.getByRole("button", { name: "明确保留本页内容，准备重新保存", exact: true }).click(); await library.getByRole("button", { name: "保存私人记录", exact: true }).click(); await expect(library.getByText("私人记录已保存", { exact: true })).toBeVisible();
    expect((await api(page, `library?kind=memory&id=${a.id}`)).content.text).toBe("本页未保存的内容");
    const next = (await api(page,"plans","POST",{id:crypto.randomUUID(),baseVersion:0,operationId:crypto.randomUUID(),plan:{title:"稍后打开"}})).plan;
    await page.getByLabel("查找计划",{exact:true}).fill("稍后打开"); await expect(page.locator(".planner-plan-list button")).toHaveText(/稍后打开/);
    let releaseOpen!:()=>void; const openGate=new Promise<void>(resolve=>{releaseOpen=resolve;});
    await page.route(`**/api/workspace/plans/${next.id}`,async route=>{await openGate;await route.continue();},{times:1});
    await page.locator(".planner-plan-list button").click(); await tab(page,"Agent"); await page.getByLabel("给 Agent 的问题",{exact:true}).fill("等待开页时新输入的问题"); releaseOpen();
    await expect(page.getByText(/请先保存或明确放弃协作侧输入/)).toBeVisible(); await expect(page.getByRole("textbox",{name:"计划名称",exact:true})).toHaveValue("记录边界"); await expect(page.getByLabel("给 Agent 的问题",{exact:true})).toHaveText("等待开页时新输入的问题");

  } finally { await api(page, "auth/account", "DELETE", { password }); }
});
