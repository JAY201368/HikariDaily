import { test,expect,type Page,type Locator } from '@playwright/test';
import { mkdir,writeFile } from 'node:fs/promises';
import pg from 'pg';
const origin='http://localhost:3100',password='paper-interaction-test-passphrase';
async function api(page:Page,path:string,method='GET',data?:unknown){const r=await page.request.fetch(`${origin}/api/workspace/${path}`,{method,headers:{Origin:origin},data});const body=await r.json();expect(r.ok(),JSON.stringify(body.error)).toBeTruthy();return body.data;}
async function reveal(target:Locator){await target.evaluate(el=>el.dispatchEvent(new CustomEvent('paper:anchor',{bubbles:true,detail:el})));}
async function wheel(target:Locator,delta=120){await target.hover();await target.page().mouse.wheel(0,delta);}
async function finish(page:Page){await page.locator('.planner-turn-overlay').evaluateAll(nodes=>nodes.flatMap(n=>n.getAnimations({subtree:true})).forEach(a=>a.finish()));await expect(page.locator('.planner-turn-overlay')).toHaveCount(0);}
async function directory(page:Page,narrow:boolean){if(narrow)await page.getByRole('button',{name:'☷ 策划案与机位册',exact:true}).click();}
test('paper empty state, physical files and real front/back preserve live input',async({page},info)=>{
  test.setTimeout(90000);const narrow=info.project.name!=='wide',reduced=info.project.name==='reduced-motion';await mkdir('/tmp/hikari-t09-review',{recursive:true});
  await api(page,'auth/register','POST',{username:`paper_${info.project.name.replaceAll('-','_')}_${Date.now().toString(36)}`,password});
  try{
    await page.goto('/planner');const book=page.locator('.planner-writing-page>.planner-paged-paper');await expect(book).toHaveAttribute('data-pages','1');await expect(book.locator('.planner-page-turns')).toHaveCount(0);await expect(page.getByRole('button',{name:'账户与模型设置',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'搜索策划案',exact:true})).toHaveCount(1);await expect(page.locator('.planner-plan-tail:not([hidden])')).toHaveCount(0);
    const pad=page.getByRole('button',{name:'取出拍纸本',exact:true});const ratio=await pad.locator('.planner-pad-front').evaluate(el=>{return (el as HTMLElement).offsetWidth/(el as HTMLElement).offsetHeight;});expect(ratio).toBeCloseTo(2/3,2);
    await page.locator('.notebook-dialog').evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));await page.screenshot({path:`/tmp/hikari-t09-review/empty-${info.project.name}.png`});
    await directory(page,narrow);await page.getByRole('button',{name:'新建计划',exact:true}).click();const title=page.getByLabel('计划名称',{exact:true});await expect(title).toBeVisible();await title.fill('翻叶保留的标题');
    const flow=book.locator('.planner-page-window>.planner-page-flow');const identity=await flow.evaluate(el=>{el.setAttribute('data-test-identity','original');return el.getAttribute('data-test-identity');});expect(identity).toBe('original');
    const next=book.getByRole('button',{name:'策划簿下一页',exact:true}),window=book.locator('.planner-page-window');await next.click();
    if(reduced){await expect(page.locator('.planner-turn-overlay')).toHaveCount(0);}else{
      const leaf=page.locator('.planner-turn-leaf');await expect(leaf).toHaveCount(1);await leaf.evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>{a.pause();a.currentTime=330;}));
      const evidence=await leaf.evaluate(el=>({transform:getComputedStyle(el).transform,faces:el.querySelectorAll('.planner-turn-face').length,back:getComputedStyle(el.querySelector('.planner-turn-back')!).transform,hidden:getComputedStyle(el.querySelector('.planner-turn-front')!).backfaceVisibility,ids:el.querySelectorAll('[id]').length,inert:el.closest('.planner-turn-overlay')?.hasAttribute('inert'),title:(el.querySelector('input[aria-label="计划名称"]') as HTMLInputElement)?.value}));
      expect(evidence.transform).toMatch(/^matrix3d/);expect(evidence.faces).toBe(2);expect(evidence.back).toMatch(/^matrix3d/);expect(evidence.hidden).toBe('hidden');expect(evidence.ids).toBe(0);expect(evidence.inert).toBe(true);expect(evidence.title).toBe('翻叶保留的标题');
      await page.screenshot({path:`/tmp/hikari-t09-review/mid-turn-${info.project.name}.png`});
      await writeFile(`/tmp/hikari-t09-review/mid-evidence-${info.project.name}.json`,JSON.stringify(await page.locator('.planner-page-stage').first().evaluate(el=>[el,...el.querySelectorAll('.planner-turn-overlay,.planner-turn-leaf,.planner-turn-face,.planner-turn-crop')].map(n=>({cls:n.className,rect:n.getBoundingClientRect().toJSON(),style:getComputedStyle(n).cssText,transform:getComputedStyle(n).transform,opacity:getComputedStyle(n).opacity,display:getComputedStyle(n).display,backface:getComputedStyle(n).backfaceVisibility}))),null,2));
      await expect(leaf).toHaveCount(1);await finish(page);
    }
    await book.getByRole('button',{name:'策划簿上一页',exact:true}).click();
    if(!reduced){await expect(page.locator('.planner-turn-leaf.is-reverse')).toHaveCount(1);const reverse=await page.locator('.planner-turn-leaf').evaluate(el=>{el.getAnimations({subtree:true}).forEach(a=>{a.pause();a.currentTime=330;});return {matrix:getComputedStyle(el).transform,front:el.querySelector('.planner-turn-front [data-snapshot-page]')?.getAttribute('data-snapshot-page'),back:el.querySelector('.planner-turn-back [data-snapshot-page]')?.getAttribute('data-snapshot-page')};});expect(reverse.matrix).toMatch(/^matrix3d/);expect(Number(reverse.front)).toBe(narrow?1:2);expect(Number(reverse.back)).toBe(narrow?0:1);await finish(page);}
    await window.focus();await page.keyboard.press('PageDown');await finish(page);
    const current=Number(await book.getAttribute('data-page'));await wheel(window);await finish(page);const after=Number(await book.getAttribute('data-page'));expect(after).toBeGreaterThan(current);
    for(let i=0;i<8;i++)await page.mouse.wheel(0,120);await finish(page);expect(Number(await book.getAttribute('data-page'))).toBe(after);
    await page.locator('.notebook-dialog-heading').hover();await page.mouse.wheel(0,200);expect(Number(await book.getAttribute('data-page'))).toBe(after);
    await page.waitForTimeout(250);await window.hover();await page.mouse.wheel(200,10);expect(Number(await book.getAttribute('data-page'))).toBe(after);
    await reveal(title);const first=await book.getAttribute('data-page');await title.focus();await title.dispatchEvent('wheel',{deltaY:200,deltaMode:0});expect(await book.getAttribute('data-page')).toBe(first);
    await title.dispatchEvent('compositionstart');await window.dispatchEvent('wheel',{deltaY:200,deltaMode:0});expect(await book.getAttribute('data-page')).toBe(first);await title.dispatchEvent('compositionend');
    await window.dispatchEvent('wheel',{deltaY:200,ctrlKey:true});expect(await book.getAttribute('data-page')).toBe(first);
    await window.dispatchEvent('pointerdown',{pointerType:'mouse',buttons:1});await window.dispatchEvent('wheel',{deltaY:200});expect(await book.getAttribute('data-page')).toBe(first);await window.dispatchEvent('pointerup',{pointerType:'mouse'});
    await next.click();if(!reduced){await expect(page.locator('.planner-turn-overlay')).toHaveCount(1);await page.getByRole('button',{name:'合上策划簿',exact:true}).click();await expect(page.locator('.planner-turn-overlay')).toHaveCount(0);await page.locator('[data-open-notebook]').first().evaluate(el=>(el as HTMLElement).click());}
    await finish(page);await reveal(title);await expect(title).toHaveValue('翻叶保留的标题');expect(await flow.getAttribute('data-test-identity')).toBe('original');
    await pad.click();await expect(page.getByRole('dialog',{name:'独立 Agent 拍纸本',exact:true})).toBeVisible();await page.getByRole('button',{name:'收回 · 返回书页',exact:true}).click();await expect(title).toHaveValue('翻叶保留的标题');
  }finally{await api(page,'auth/account','DELETE',{password});}
});
test('independent paper stacks auto-load beyond fifty; whole-plan inbox is isolated',async({page},info)=>{
  test.skip(info.project.name!=='wide','Data pagination and counts run once, responsive paper rendering above runs all layouts');test.setTimeout(120000);
  const owner=await api(page,'auth/register','POST',{username:`stack_${Date.now().toString(36)}`,password});
  const database=process.env.HIKARI_TEST_DATABASE_URL;if(!database||database!==process.env.HIKARI_DATABASE_URL||!/test/i.test(new URL(database).pathname))throw Error('Explicit disposable test database required');const db=new pg.Pool({connectionString:database});
  try{
    const ids:string[]=[];
    for(let start=0;start<55;start+=5)await Promise.all(Array.from({length:Math.min(5,55-start)},async(_,j)=>{const n=start+j;const r=await api(page,'plans','POST',{id:crypto.randomUUID(),operationId:crypto.randomUUID(),baseVersion:0,plan:{title:`档案 ${String(n).padStart(2,'0')}`}});ids[n]=r.plan.id;await api(page,'library','POST',{action:'create',id:crypto.randomUUID(),baseVersion:0,operationId:crypto.randomUUID(),content:{kind:'spot',label:`机位 ${String(n).padStart(2,'0')}`,text:'树影旁的站位'},source:null});}));
    for(const [planId,count] of [[ids[0],55],[ids[1],3]] as const)await db.query(`INSERT INTO notifications(owner_id,id,identity,plan_id,data) SELECT $1,gen_random_uuid(),'t09:'||gen_random_uuid(),$2,jsonb_build_object('assessmentId',gen_random_uuid(),'conclusion','adjust','trigger','manual') FROM generate_series(1,$3)`,[owner.id,planId,count]);
    const assessmentId=crypto.randomUUID(),now=new Date().toISOString();const assessment={id:assessmentId,version:1,planId:ids[0],planVersion:1,generation:1,jobId:crypto.randomUUID(),trigger:'manual',triggerReason:'explicit-test-fixture',timing:'departure-unknown',schedule:{dueAt:now,startedAt:now,late:false,lateByMs:0},conclusion:'adjust',reasons:['补齐出发前的拍摄资料。'],adjustments:[],changeFromLast:null,guards:[],facts:{},evidence:{knowledge:[],private:[]},metadata:{configVersion:0,model:'explicit-paper-fixture',promptVersion:'test',rulesVersion:'test',factsVersion:'test',generatedAt:now,metrics:{durationMs:0}}};
    await db.query("INSERT INTO records(owner_id,kind,id,version,plan_id,data) VALUES($1,'assessment',$2,1,$3,$4)",[owner.id,assessmentId,ids[0],assessment]);await db.query("UPDATE notifications SET data=jsonb_set(data,'{assessmentId}',to_jsonb($3::text)) WHERE owner_id=$1 AND id=(SELECT id FROM notifications WHERE owner_id=$1 AND plan_id=$2 ORDER BY created_at DESC,id LIMIT 1)",[owner.id,ids[0],assessmentId]);
    await page.goto('/planner');const plans=page.getByRole('group',{name:'计划目录',exact:true}),spots=page.getByRole('group',{name:'机位册目录',exact:true});await expect(plans).toHaveAttribute('data-file-count','50');await expect(spots).toHaveAttribute('data-file-count','50');
    await wheel(plans);await expect(plans).toHaveAttribute('data-file-position','2');for(let i=0;i<12;i++)await page.mouse.wheel(0,110);await expect(plans).toHaveAttribute('data-file-position','2');await expect(spots).toHaveAttribute('data-file-position','1');
    let failMore=true;await page.route('**/api/workspace/plans?**',async route=>{if(failMore&&new URL(route.request().url()).searchParams.get('offset')==='50'){failMore=false;return route.fulfill({status:503,json:{error:{code:'UNAVAILABLE',message:'档案读取暂不可用'}}});}return route.continue();});
    await plans.focus();for(let i=0;i<46;i++)await page.keyboard.press('ArrowDown');await expect(plans).toContainText('档案读取暂不可用');await plans.getByRole('button',{name:'重试读取档案',exact:true}).click();await expect(plans).toHaveAttribute('data-file-count','55');
    await spots.focus();for(let i=0;i<48;i++)await page.keyboard.press('ArrowDown');await expect(spots).toHaveAttribute('data-file-count','55');await expect(plans.getByRole('slider')).toHaveCount(0);
    await page.getByRole('button',{name:/^通知/}).click();const inbox=page.getByRole('dialog',{name:'账户通知',exact:true});await expect(inbox.locator('.planner-notifications li')).toHaveCount(50);await expect(inbox).toContainText('全部策划案');
    await inbox.getByRole('button',{name:'下一页提醒',exact:true}).click();await expect(inbox.locator('.planner-notifications li')).toHaveCount(8);await inbox.getByRole('button',{name:'标为已读',exact:true}).first().click();await expect(inbox.locator('.planner-notifications li')).toHaveCount(7);await page.keyboard.press('Escape');
    await spots.locator('.is-active').click();await expect(page.getByRole('region',{name:'机位资料'})).toBeVisible();await expect(page.getByLabel('记录名称',{exact:true})).toBeHidden();
    await page.getByRole('button',{name:'搜索策划案',exact:true}).click();const search=page.getByRole('dialog',{name:'搜索策划案',exact:true});await search.getByLabel('查找计划',{exact:true}).fill('档案 00');await expect(plans).toHaveAttribute('data-file-count','1');await page.keyboard.press('Escape');await plans.locator('.is-active').click();await expect(page.getByLabel('计划名称',{exact:true})).toHaveValue('档案 00');await expect(plans).toContainText('未读评估');
    await page.getByRole('button',{name:/^通知/}).click();await inbox.getByRole('button',{name:'上一页提醒',exact:true}).click();const result=page.locator(`[data-assessment-id="${assessmentId}"]>summary`);await inbox.locator('.planner-notifications li').first().getByRole('button').first().click();await expect(inbox).not.toBeVisible();await expect(result).toBeVisible();
    await expect(page.getByRole('button',{name:/上一组|下一组/})).toHaveCount(0);
  }finally{await db.end();await api(page,'auth/account','DELETE',{password});}
});
