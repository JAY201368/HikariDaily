import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { spawn } from "node:child_process";
import { homeBaseBriefing } from "../fixtures/workspace/home-advice";
import type { AdviceEnhancementResult } from "../../src/domain/workspace/advice";
test.skip(!process.env.HIKARI_TEST_DATABASE_URL||process.env.HIKARI_SOURCE_MODE!=="fixture","Explicit isolated database and weather fixtures required");
const origin="http://localhost:3100",password="home-advice-isolated-test-password";
async function api(page:Page,path:string,method="GET",data?:unknown){const r=await page.request.fetch(`${origin}/api/workspace/${path}`,{method,headers:{Origin:origin},data});const body=await r.json();expect(r.ok(),JSON.stringify(body.error)).toBe(true);return body.data;}
async function bridge(context:BrowserContext,input:Record<string,unknown>){
  const token=(await context.cookies()).find(c=>c.name==="hikari_session")!.value;
  return new Promise<{data:AdviceEnhancementResult;error?:unknown}>((resolve,reject)=>{
    const child=spawn(process.execPath,["--conditions=react-server","--import","tsx","tests/fixtures/workspace/planner-model-bridge.ts"],{env:process.env,stdio:["pipe","pipe","pipe"]});
    const output:Buffer[]=[],errors:Buffer[]=[];const timeout=setTimeout(()=>{child.kill();reject(Error("Explicit advice bridge timed out"));},30000);
    child.stdout.on("data",chunk=>output.push(chunk));child.stderr.on("data",chunk=>errors.push(chunk));child.on("error",reject);child.on("close",code=>{clearTimeout(timeout);if(code)reject(Error(Buffer.concat(errors).toString("utf8")));else {try{resolve(JSON.parse(Buffer.concat(output).toString("utf8")));}catch{reject(Error("Invalid bridge result"));}}});child.stdin.end(JSON.stringify({token,...input}));
  });
}
test("same real advice service result in newspaper/manual/full reading, then notebook entry without Key",async({page,context},info)=>{
  test.setTimeout(90000);const base=homeBaseBriefing();let calls=0,advice:AdviceEnhancementResult|undefined;
  await api(page,"auth/register","POST",{username:`home_${info.project.name.replaceAll("-","_")}_${Date.now().toString(36)}`,password});
  try{
    expect((await bridge(context,{action:"configure"})).error).toBeUndefined();
    await page.clock.setFixedTime(new Date(base.generatedAt));
    await page.addInitScript(place=>localStorage.setItem("hikari-daily.preferences.v1",JSON.stringify({place,genre:"landscape"})),base.location.id);
    await page.route("**/api/briefing?*",route=>route.fulfill({json:{data:base,error:null}}));
    await page.route("**/api/workspace/advice",async route=>{calls++;const result=await bridge(context,{action:"advice",base});expect(result.error).toBeUndefined();advice=result.data;await route.fulfill({json:{data:result.data,error:null}});});
    await page.goto("/");await expect(page.getByRole("status").filter({hasText:"AI 摄影建议已更新"})).toBeVisible();
    expect(calls).toBe(1);expect(advice!.enhancement.landscape.status).toBe("generated");
    for(const g of ["landscape","portrait","street"] as const)await expect(page.locator(`#newspaper .genre-summary .genre-${base.interpretation.genres[g].status}`).filter({hasText:advice!.enhancement[g].short!.newspaper})).toHaveCount(1);
    await expect(page.locator(".header-planner")).toBeInViewport();
    await page.locator('.site-header nav [data-nav="book"]').click();
    for(const [i,g] of (["landscape","portrait","street"] as const).entries()){
      await page.locator(`#book-nav button[data-genre="${i}"]`).click();const spread=page.locator(`#spreads>.spread[data-genre="${i}"]`),n=advice!.enhancement[g].full!;
      await expect(spread.locator(".plan li").first().locator("p")).toHaveText(n.light.short);
      const bounds=await spread.locator(":scope>.book-page").evaluateAll(nodes=>nodes.map(node=>{const p=node as HTMLElement,f=p.querySelector<HTMLElement>(".page-number")!;return {clear:[...p.children].filter(c=>c!==f).every(c=>(c as HTMLElement).offsetTop+(c as HTMLElement).offsetHeight<=f.offsetTop+1),height:p.clientHeight,content:p.scrollHeight,overflow:getComputedStyle(p).overflowY};}));
      for(const p of bounds){expect(p.clear,`${g} footer`).toBe(true);expect(p.content).toBeLessThanOrEqual(p.height+1);expect(p.overflow).toBe("visible");}
      await spread.locator(`[data-detail="advice-${g}"]`).click();const full=page.locator("#detail-body");
      for(const facet of Object.values(n))await expect(full).toContainText(facet.text);
      await expect(full).toContainText(base.advice[g].film.type);await full.getByText("构图的依据",{exact:true}).click();await expect(full).toContainText("CC BY 4.0");await page.keyboard.press("Escape");
    }
    if(info.project.name!=="reduced-motion")await page.locator("#motion-toggle").click();
    await expect(page.locator(".full-advice-reading")).toBeVisible();await expect(page.locator('.full-advice-reading [data-advice-genre="landscape"]')).toContainText(advice!.enhancement.landscape.full!.composition.text);
    expect(calls).toBe(1);const config=await api(page,"model");await api(page,"model","DELETE",{baseVersion:config.version});
    await page.evaluate(()=>window.dispatchEvent(new StorageEvent("storage",{key:"hikari:planner:invalidate",newValue:"changed"})));
    await expect(page.locator(".advice-status")).toContainText("当前为规则建议");await expect(page.locator('.full-advice-reading [data-advice-origin="model"]')).toHaveCount(0);expect(calls).toBe(1);
    if(process.env.HIKARI_HOME_CAPTURE===info.project.name)await page.locator(".notebook-section").screenshot({path:info.outputPath("notebook-entry.png")});
    await page.locator(".notebook-object").click();await expect(page).toHaveURL(/\/planner/);await expect(page.getByRole("button",{name:"＋ 新建计划",exact:true})).toBeVisible();
  } finally {await bridge(context,{action:"cleanup"});await api(page,"auth/account","DELETE",{password});}
});
