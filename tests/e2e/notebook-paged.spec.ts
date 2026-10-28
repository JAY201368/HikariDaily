import { test, expect, type Page, type Locator } from "@playwright/test";
import sharp from "sharp";
const origin="http://localhost:3100", password="paged-notebook-test-password";
async function api(page:Page,path:string,method="GET",data?:unknown) { const response=await page.request.fetch(`${origin}/api/workspace/${path}`,{method,headers:{Origin:origin},data});const body=await response.json();expect(response.ok(),JSON.stringify(body.error)).toBeTruthy();return body.data; }
async function reveal(page:Page,target:Locator,paper:Locator=page.locator('.planner-writing-page>.planner-paged-paper')) {
  await target.evaluate(el=>el.dispatchEvent(new CustomEvent('paper:anchor',{bubbles:true,detail:el})));
  try { await expect.poll(async()=>{const a=await target.boundingBox(),b=await paper.locator('.planner-page-window').boundingBox();return !!a&&!!b&&a.x>=b.x-2&&a.x<b.x+b.width;}).toBeTruthy(); } catch(error) { console.log('paper geometry',await target.evaluate(el=>{const paper=el.closest('.planner-paged-paper')!,v=paper.querySelector('.planner-page-window')!;return {target:Array.from(el.getClientRects()).map(r=>({x:r.x,width:r.width,y:r.y,height:r.height})),window:v.getBoundingClientRect().toJSON(),page:paper.getAttribute('data-page'),pages:paper.getAttribute('data-pages'),scrollLeft:v.scrollLeft,scrollWidth:v.scrollWidth,active:document.activeElement?.getAttribute('aria-label')};}));throw error; }
}
test("measured book pages, continuous draft, modal pad, catalogue and original image gestures",async({page},info)=>{
  test.setTimeout(150000);
  const narrow=info.project.name!=="wide", blockId=crypto.randomUUID(), username=`page_${info.project.name.replaceAll('-','_')}_${Date.now().toString(36)}`;
  await api(page,"auth/register","POST",{username,password});
  try {
    const plan=(await api(page,"plans","POST",{id:crypto.randomUUID(),baseVersion:0,operationId:crypto.randomUUID(),plan:{title:"树影与街道",blocks:[{id:blockId,section:"theme",type:"text",order:0,layout:{x:0,y:0,width:1},text:"等待树影经过街角。"}]}})).plan;
    const spot=await api(page,"library","POST",{action:"create",id:crypto.randomUUID(),baseVersion:0,operationId:crypto.randomUUID(),content:{kind:"spot",label:"树下机位",text:"向北的小路，保留右侧树影。",location:{name:"街角树下",latitude:null,longitude:null},direction:null},source:null});
    expect(spot.status).toBe("adopted");
    await page.goto("/planner");
    if(narrow)await page.getByRole('button',{name:'☷ 策划案与机位册',exact:true}).click();
    await page.locator('.planner-plan-list button').filter({hasText:'树影与街道'}).click();
    const paper=page.locator('.planner-writing-page>.planner-paged-paper');
    await expect(paper).toHaveAttribute('data-visible-pages',narrow?'1':'2');
    const firstCount=Number(await paper.getAttribute('data-pages'));
    const aesthetic=page.getByRole('textbox',{name:'审美目标',exact:true});await reveal(page,aesthetic);
    const longText='保留自然光下的树影、街角行人与暖色墙面。不要省略这份拍摄记录。'.repeat(150);
    await aesthetic.fill(longText);
    await expect.poll(async()=>Number(await paper.getAttribute('data-pages'))).toBeGreaterThan(firstCount);
    await expect(aesthetic).toHaveText(longText);
    const rects=await aesthetic.evaluate(el=>Array.from(el.getClientRects()).map(r=>({x:r.x,y:r.y,h:r.height})));
    expect(new Set(rects.map(r=>Math.round(r.x))).size).toBeGreaterThan(2);
    expect((await api(page,`plans/${plan.id}`)).version).toBe(1);
    // Real composition events keep the active plaintext node and its selection through reflow.
    await aesthetic.evaluate(el=>{el.focus();el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'}));el.textContent+='中文组合';const r=document.createRange();r.selectNodeContents(el);r.collapse(false);getSelection()?.removeAllRanges();getSelection()?.addRange(r);el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'中文组合'}));});
    await expect.poll(async()=>(await api(page,`plans/${plan.id}/draft`)).plan.aesthetic).toBe(longText+'中文组合');
    await aesthetic.evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文组合'})));
    await expect(aesthetic).toHaveText(longText+'中文组合');
    await aesthetic.evaluate(el=>{el.focus();const text=el.firstChild!;getSelection()?.setBaseAndExtent(text,11,text,26);});
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    const selectedBefore=await aesthetic.evaluate(()=>({anchor:getSelection()?.anchorOffset,focus:getSelection()?.focusOffset,text:getSelection()?.toString()}));
    const pageBefore=await paper.getAttribute('data-page');
    await page.getByRole('button',{name:'取出拍纸本',exact:true}).click();
    const pad=page.getByRole('dialog',{name:'独立 Agent 拍纸本',exact:true});await expect(pad).toBeVisible();
    await expect(page.locator('.planner-book-interior')).toHaveAttribute('inert','');
    const question=pad.getByRole('textbox',{name:'给 Agent 的问题',exact:true});
    const dialogue=pad.locator('.planner-agent-conversation>.planner-paged-paper');await reveal(page,question,dialogue);
    await question.fill('怎样安排这份树影计划？'.repeat(150));
    await expect.poll(async()=>Number(await dialogue.getAttribute('data-pages'))).toBeGreaterThan(1);
    await expect(pad.locator('.planner-agent-settings')).not.toContainText('出发前再看一遍');
    await expect(pad.getByRole('button',{name:'发送本轮',exact:true})).toBeDisabled();
    await page.keyboard.press('Escape');await expect(pad).not.toBeVisible();
    expect(await aesthetic.evaluate(()=>({anchor:getSelection()?.anchorOffset,focus:getSelection()?.focusOffset,text:getSelection()?.toString()}))).toEqual(selectedBefore);await expect(paper).toHaveAttribute('data-page',pageBefore!);
    await expect(aesthetic).toHaveText(longText+'中文组合');
    await page.getByRole('button',{name:'取出拍纸本',exact:true}).click();await expect(question).toHaveText('怎样安排这份树影计划？'.repeat(150));
    await reveal(page,pad.getByRole('button',{name:'放弃未发送输入',exact:true}),dialogue);await pad.getByRole('button',{name:'放弃未发送输入',exact:true}).click();
    await pad.getByRole('button',{name:'收回 · 返回书页',exact:true}).click();
    // A catalogue click only reads the record; reuse is a distinct action.
    if(narrow)await page.getByRole('button',{name:'☷ 策划案与机位册',exact:true}).click();
    await page.locator('.planner-spot-list button').filter({hasText:'树下机位'}).click();
    const record=page.getByRole('textbox',{name:'记录正文',exact:true});await expect(record).toHaveText('向北的小路，保留右侧树影。');
    expect((await api(page,`plans/${plan.id}/draft`)).plan.location).toBeNull();
    const reuse=page.getByRole('button',{name:'复用到当前计划',exact:true});await reveal(page,reuse);await reuse.click();
    await expect.poll(async()=>(await api(page,`plans/${plan.id}/draft`)).plan.location?.name).toBe('街角树下');
    if(narrow)await page.getByRole('button',{name:'☷ 策划案与机位册',exact:true}).click();
    await page.locator('.planner-plan-list .planner-file-top').click();
    // Full original bytes and request identity survive a failure and pad close/reopen.
    const section=page.getByRole('region',{name:'样片与灵感',exact:true});await reveal(page,section.getByRole('heading',{name:'样片与灵感',exact:true}));
    await section.getByText('＋ 添加图片',{exact:true}).click();
    const file=section.getByLabel('references 上传原图',{exact:true});await reveal(page,file);
    const png=await sharp({create:{width:600,height:400,channels:3,background:'#a9b6a1'}}).png().toBuffer();
    await file.setInputFiles({name:'original.png',mimeType:'image/png',buffer:png});
    const caption=section.getByRole('textbox',{name:'图片说明',exact:true});await reveal(page,caption);await caption.fill('树影原图');
    let identity:string|undefined;await page.route('**/api/workspace/assets',async route=>{identity=route.request().headers()['x-operation-id'];await route.abort('failed');},{times:1});
    const upload=section.getByRole('button',{name:'上传并加入栏目',exact:true});await reveal(page,upload);await upload.click();
    const retry=section.getByRole('button',{name:'重试原图上传',exact:true});await reveal(page,retry);await expect(retry).toBeEnabled();
    await page.getByRole('button',{name:'取出拍纸本',exact:true}).click();await pad.getByRole('button',{name:'收回 · 返回书页',exact:true}).click();
    const retried=page.waitForRequest(r=>r.url().endsWith('/api/workspace/assets')&&r.method()==='POST');await retry.click();expect((await retried).headers()['x-operation-id']).toBe(identity);
    const surface=section.locator('.planner-image-surface');await expect(surface).toBeVisible();await reveal(page,surface);
    const line=section.getByRole('button',{name:'画线',exact:true});await reveal(page,line);await line.click();await reveal(page,surface);
    const box=(await surface.boundingBox())!;
    if(info.project.name==='narrow'){const session=await page.context().newCDPSession(page);await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width*.2,y:box.y+box.height*.2}]});await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.x+box.width*.7,y:box.y+box.height*.7}]});await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();}
    else{await page.mouse.move(box.x+box.width*.2,box.y+box.height*.2);await page.mouse.down();await page.mouse.move(box.x+box.width*.7,box.y+box.height*.7);await page.mouse.up();}
    await expect(section.locator('.planner-annotations li')).toHaveCount(1);
    for(const name of ['点注','方框']){const tool=section.getByRole('button',{name,exact:true});await reveal(page,tool);await tool.click();await surface.focus();await page.keyboard.press('Enter');}
    await expect(section.locator('.planner-annotations li')).toHaveCount(3);
    await section.getByRole('button',{name:'选取',exact:true}).click();const annotation=section.getByRole('button',{name:'选取批注 1',exact:true});await annotation.focus();await page.keyboard.press('ArrowRight');
    const resize=section.getByRole('button',{name:'缩放批注 se',exact:true});await resize.focus();await page.keyboard.press('Shift+ArrowDown');
    await page.getByRole('button',{name:'保存版本',exact:true}).click();await expect(page.getByTestId('save-status')).toContainText('已保存版本 2');
    const saved=await api(page,`plans/${plan.id}`);expect(saved.annotations).toHaveLength(3);expect(saved.annotations[0].points[0].x).toBeCloseTo(.21,1);
    const original=await page.request.get(`${origin}/api/workspace/assets/${saved.blocks.find((b:{type:string})=>b.type==='image').assetId}`);expect(Buffer.compare(await original.body(),png)).toBe(0);
    await page.getByRole('button',{name:/^案尾.*↓$/}).click();await expect(page.getByRole('heading',{name:'出发前再看一遍',exact:true})).toBeVisible();
    await reveal(page,page.getByRole('button',{name:'＋ 新建反馈',exact:true}));await page.getByRole('button',{name:'＋ 新建反馈',exact:true}).click();
    const observation=page.getByRole('textbox',{name:'实际光线、天气与观察',exact:true});await reveal(page,observation);await observation.fill('下午树影移动，行人从画面右侧经过。'.repeat(90));
    await reveal(page,page.getByRole('button',{name:'保存反馈',exact:true}));await page.getByRole('button',{name:'保存反馈',exact:true}).click();
    await expect(page.getByRole('region',{name:'拍后反馈',exact:true})).toContainText('反馈已保存');
    await page.getByRole('button',{name:'合上策划簿',exact:true}).click();await page.locator('.header-planner').click();await expect(observation).toContainText('下午树影移动');
    await page.locator(".notebook-dialog").evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));await reveal(page,surface);await page.screenshot({path:`/tmp/hikari-t08-loose-leaf/paged-${info.project.name}.png`});
    await page.getByRole('button',{name:'取出拍纸本',exact:true}).click();await page.screenshot({path:`/tmp/hikari-t08-loose-leaf/pad-${info.project.name}.png`});
    await pad.getByRole('button',{name:'收回 · 返回书页',exact:true}).click();
  } finally { await api(page,'auth/account','DELETE',{password}); }
});
