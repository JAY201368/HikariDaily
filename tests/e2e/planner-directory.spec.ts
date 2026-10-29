import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {planContentSchema} from '../../src/domain/workspace/plans';
import {libraryContentSchema} from '../../src/domain/workspace/library';

test('directory cover flow and independent tool sheets preserve context',async({page},info)=>{
  await mkdir('/tmp/hikari-directory-review',{recursive:true});
  const now=new Date().toISOString(),owner={id:randomUUID(),username:'explicit_directory_fixture'};
  const plans=Array.from({length:55},(_,i)=>({...planContentSchema.parse({title:`树影计划 ${i}`}),id:randomUUID(),version:1,generation:1,createdAt:now,updatedAt:now,unreadAssessmentCount:0}));
  const spots=Array.from({length:55},(_,i)=>({id:randomUUID(),version:1,content:libraryContentSchema.parse({kind:'spot',label:`窗边机位 ${i}`,text:'窗边树影，沿侧光布置主体。'}),status:'adopted',origin:'user-record',evidence:[],planId:null,mergedInto:null,mergedSources:[],ownPhotos:[],ownEvidence:[],generation:null,createdAt:now,updatedAt:now}));
  let fail=false,read=false;
  await page.route('**/api/workspace/**',async route=>{
    const u=new URL(route.request().url()),path=u.pathname.split('/api/workspace/')[1];let data:unknown=[];
    if(path==='auth/session')data=owner;
    else if(path==='model')data={version:0,capabilities:{text:'unavailable',image:'unavailable',tools:'unavailable'}};
    else if(path==='plans'){if(fail){fail=false;return route.fulfill({status:503,json:{error:{message:'档案读取暂不可用'}}});}const filtered=plans.filter(p=>p.title.includes(u.searchParams.get('search')||''));data=filtered.slice(Number(u.searchParams.get('offset')),Number(u.searchParams.get('offset'))+50);}
    else if(path==='library'){if(u.searchParams.has('id'))data=spots.find(s=>s.id===u.searchParams.get('id'));else{const filtered=u.searchParams.get('kind')==='place'?[]:spots.filter(p=>p.content.label.includes(u.searchParams.get('query')||''));data=filtered.slice(Number(u.searchParams.get('offset')),Number(u.searchParams.get('offset'))+50);}}
    else if(path==='notifications'){if(route.request().method()==='PATCH'){read=true;data={};}else data=read&&u.searchParams.get('unread')==='1'?[]:[{id:randomUUID(),planId:plans[0].id,assessmentId:randomUUID(),conclusion:'adjust',trigger:'manual',createdAt:now,readAt:read?now:null}];}
    return route.fulfill({json:{data}});
  });
  await page.goto('/planner');await expect(page.locator('.notebook-dialog')).toHaveAttribute('data-phase','reading');
  if(info.project.name!=='wide')await page.getByRole('button',{name:'☷ 策划案与机位册',exact:true}).click();
  const tools=page.getByRole('group',{name:'档案工具'}),plansFlow=page.getByRole('group',{name:'计划目录',exact:true}),spotsFlow=page.getByRole('group',{name:'机位册目录',exact:true});
  await expect(plansFlow).toHaveAttribute('data-file-count','50');await expect(spotsFlow).toHaveAttribute('data-file-count','50');await expect(tools.getByRole('button')).toHaveCount(4);await expect(page.getByRole('slider')).toHaveCount(0);
  await plansFlow.hover();await page.mouse.wheel(0,120);await expect(plansFlow).toHaveAttribute('data-file-position','2');await expect(spotsFlow).toHaveAttribute('data-file-position','1');
  await plansFlow.focus();for(let i=0;i<47;i++)await page.keyboard.press('ArrowDown');await expect(plansFlow).toHaveAttribute('data-file-count','55');
  await expect(plansFlow.locator('.planner-file-top')).toHaveCount(5);
  const neighbour=plansFlow.locator('.planner-file-top:not(.is-active)').first();expect(await neighbour.evaluate(el=>getComputedStyle(el).transform)).toContain('matrix');
  await plansFlow.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
  if(info.project.name==='narrow') {await spotsFlow.evaluate(node=>{const t=new Touch({identifier:1,target:node,clientX:60,clientY:150});node.dispatchEvent(new TouchEvent('touchstart',{touches:[t],bubbles:true}));node.dispatchEvent(new TouchEvent('touchend',{changedTouches:[new Touch({identifier:1,target:node,clientX:60,clientY:60})],bubbles:true}));});await expect(spotsFlow).toHaveAttribute('data-file-position','2');}
  await page.screenshot({path:`/tmp/hikari-directory-review/directory-${info.project.name}.png`});
  await tools.getByRole('button',{name:'搜索',exact:true}).click();const search=page.getByRole('dialog',{name:'搜索档案',exact:true});await expect(search.getByLabel('查找计划',{exact:true})).toBeFocused();await page.screenshot({path:`/tmp/hikari-directory-review/search-${info.project.name}.png`});
  await search.getByLabel('查找计划',{exact:true}).fill('树影计划 12');await expect(plansFlow).toHaveAttribute('data-file-count','1');
  await search.getByRole('button',{name:'机位册',exact:true}).click();await search.getByLabel('查找机位',{exact:true}).fill('窗边机位 13');await expect(spotsFlow).toHaveAttribute('data-file-count','1');await page.keyboard.press('Escape');await expect(tools.getByRole('button',{name:'搜索',exact:true})).toBeFocused();await expect(page.locator('.notebook-dialog')).toHaveAttribute('data-phase','reading');
  await tools.getByRole('button',{name:'搜索',exact:true}).click();await expect(search.getByLabel('查找机位',{exact:true})).toHaveValue('窗边机位 13');await page.keyboard.press('Escape');
  await spotsFlow.locator('.is-active').click();await expect(page.getByRole('heading',{name:'窗边机位 13',exact:true})).toBeVisible();
  if(info.project.name!=='wide')await page.getByRole('button',{name:'☷ 策划案与机位册',exact:true}).click();
  await tools.getByRole('button',{name:'档案',exact:true}).click();const archive=page.getByRole('dialog',{name:'私人档案',exact:true});await expect(archive.getByRole('heading',{name:'私人资料库',exact:true})).toBeVisible();await archive.getByRole('button',{name:'＋ 私人记忆',exact:true}).click();await archive.getByLabel('记录名称',{exact:true}).fill('保留这份输入');await page.screenshot({path:`/tmp/hikari-directory-review/archive-${info.project.name}.png`});await page.keyboard.press('Escape');
  await tools.getByRole('button',{name:'档案',exact:true}).click();await expect(archive.getByLabel('记录名称',{exact:true})).toHaveValue('保留这份输入');await page.keyboard.press('Escape');
  await tools.getByRole('button',{name:/^通知/}).click();const inbox=page.getByRole('dialog',{name:'账户通知',exact:true});await expect(inbox.getByRole('button',{name:'标为已读',exact:true})).toBeVisible();await inbox.getByRole('button',{name:'标为已读',exact:true}).click();await expect(inbox.getByText('没有未读提醒',{exact:true})).toBeVisible();await page.screenshot({path:`/tmp/hikari-directory-review/inbox-${info.project.name}.png`});await page.mouse.click(2,2);await expect(inbox).not.toBeVisible();await expect(page.locator('.notebook-dialog')).toHaveAttribute('data-phase','reading');
  fail=true;await tools.getByRole('button',{name:'搜索',exact:true}).click();await search.getByRole('button',{name:'策划案',exact:true}).click();await search.getByLabel('查找计划',{exact:true}).fill('不存在');await expect(plansFlow).toContainText('档案读取暂不可用');await page.keyboard.press('Escape');await plansFlow.getByRole('button',{name:'重试读取档案',exact:true}).click();await expect(plansFlow).toContainText('还没有计划');
});
