import { test, expect, type Page, type Locator } from "@playwright/test";
const origin="http://localhost:3100",password="planner-test-passphrase-2026";
async function api(page:Page,path:string,method="GET",data?:unknown){const response=await page.request.fetch(`${origin}/api/workspace/${path}`,{method,headers:{Origin:origin},data});const body=await response.json();expect(response.ok(),JSON.stringify(body.error)).toBeTruthy();return body.data;}
async function reveal(target:Locator){await target.evaluate(el=>el.dispatchEvent(new CustomEvent('paper:anchor',{bubbles:true,detail:el})));}
async function directory(page:Page,narrow:boolean){if(narrow)await page.getByRole('button',{name:'☷ 策划案与机位册',exact:true}).click();}
async function save(page:Page,version:number){await page.getByRole('button',{name:'保存版本',exact:true}).click();await expect(page.getByTestId('save-status')).toContainText(`已保存版本 ${version}`);}
test('explicit whole-plan versions, draft recovery and history preserve later input',async({page},info)=>{
  const narrow=info.project.name!=='wide';await api(page,'auth/register','POST',{username:`version_${info.project.name.replaceAll('-','_')}_${Date.now().toString(36)}`,password});
  try{
    await page.goto('/planner');await directory(page,narrow);await page.getByRole('button',{name:'＋ 新建计划',exact:true}).click();
    await expect(page.getByLabel('计划名称',{exact:true})).toBeVisible();await page.locator('.notebook-dialog').evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));if(info.project.name==='wide')await page.screenshot({path:'/tmp/hikari-t08-loose-leaf/blank-book-wide.png'});await page.getByLabel('计划名称',{exact:true}).fill('树影记录');
    const section=page.getByRole('region',{name:'主题与场景',exact:true});const add=section.getByRole('button',{name:'＋ 场景',exact:true});await reveal(add);await add.click();
    const body=section.getByRole('textbox',{name:'主题与场景 正文 1',exact:true});await reveal(body);await body.fill('等待行人经过树影边缘。');
    await expect.poll(async()=>(await api(page,'plans'))[0]?.unsaved).toBe(true);const id=(await api(page,'plans'))[0].id;
    expect((await api(page,`plans/${id}/draft`)).saved.version).toBe(0);await save(page,1);await expect(page.getByRole('button',{name:'保存版本',exact:true})).toHaveCount(0);
    await page.getByLabel('计划名称',{exact:true}).fill('后来写的标题');await save(page,2);const genre=page.getByLabel('题材',{exact:true});await reveal(genre);await genre.fill('人像');await save(page,3);
    const history=page.getByRole('heading',{name:'版本与选区',exact:true});await reveal(history);
    const revision=page.locator('.planner-history li').filter({has:page.getByText('版本 2',{exact:true})});const undo=revision.getByRole('button',{name:'选择性撤销',exact:true});await reveal(undo);await undo.click();
    await expect(page.getByLabel('计划名称',{exact:true})).toHaveValue('树影记录');await expect(genre).toHaveValue('人像');expect((await api(page,`plans/${id}`)).version).toBe(3);await save(page,4);
    const title=page.getByLabel('计划名称',{exact:true});await reveal(title);await title.fill('重新打开的草稿');await expect.poll(async()=>(await api(page,`plans/${id}/draft`)).plan.title).toBe('重新打开的草稿');await page.reload();await directory(page,narrow);await page.locator('.planner-plan-list button').filter({hasText:'重新打开的草稿'}).click();await expect(title).toHaveValue('重新打开的草稿');expect((await api(page,`plans/${id}`)).version).toBe(4);
    await page.getByRole('button',{name:'删除计划',exact:true}).click();await page.getByRole('button',{name:'确认删除计划',exact:true}).click();await expect(title).toHaveCount(0);
  }finally{await api(page,'auth/account','DELETE',{password});}
});
test('in-flight commit and genuine draft CAS conflict retain later local input',async({page},info)=>{
  test.skip(info.project.name!=='wide','State race runs once; paper layout is covered in all projects');
  await api(page,'auth/register','POST',{username:`commit_${Date.now().toString(36)}`,password});
  try{
    const plan=(await api(page,'plans','POST',{id:crypto.randomUUID(),baseVersion:0,operationId:crypto.randomUUID(),plan:{title:'原计划'}})).plan;
    await page.goto('/planner');await page.locator('.planner-plan-list button').click();let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);
    await page.route(`**/api/workspace/plans/${plan.id}/commit`,async route=>{await gate;await route.continue();});
    const title=page.getByLabel('计划名称',{exact:true});await title.fill('提交快照');await page.getByRole('button',{name:'保存版本',exact:true}).click();await expect(page.getByTestId('save-status')).toContainText('保存中');await title.fill('在途期间后来输入');release();await expect(page.getByTestId('save-status')).toContainText('已保存版本 2');await expect(title).toHaveValue('在途期间后来输入');await page.unroute(`**/api/workspace/plans/${plan.id}/commit`);
    await save(page,3);const remote=await api(page,`plans/${plan.id}/draft`);const content=Object.fromEntries(Object.entries(remote.plan).filter(([key])=>!["id","version","generation","createdAt","updatedAt"].includes(key)));await api(page,`plans/${plan.id}/draft`,'PUT',{baseVersion:remote.saved.version,baseDraftVersion:remote.draftVersion,operationId:crypto.randomUUID(),content:{...content,title:'服务器标题'}});
    await title.fill('本页冲突标题');await page.getByRole('button',{name:'保存版本',exact:true}).click();const conflicts=page.getByRole('region',{name:'保存冲突',exact:true});await expect(conflicts).toContainText('服务器标题');await reveal(conflicts.getByRole('heading',{name:'选择要保留的内容',exact:true}));await page.screenshot({path:'/tmp/hikari-t08-loose-leaf/conflict-book-wide.png'});const local=conflicts.getByRole('button',{name:'保留本页这一项',exact:true});await reveal(local);await local.click();await save(page,4);expect((await api(page,`plans/${plan.id}`)).title).toBe('本页冲突标题');
  }finally{await api(page,'auth/account','DELETE',{password});}
});
