import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {planContentSchema} from '../../src/domain/workspace/plans';
import {libraryContentSchema} from '../../src/domain/workspace/library';

test('plan archive fills the index and manages spots from the plan location',async({page},info)=>{
  test.skip(info.project.name!=='wide','Desktop layout only per current user requirements');
  const now=new Date().toISOString(),owner={id:randomUUID(),username:'explicit_directory_fixture'};
  const plans=Array.from({length:55},(_,i)=>({...planContentSchema.parse({title:`树影计划 ${i}`}),id:randomUUID(),version:1,generation:1,createdAt:now,updatedAt:now,unreadAssessmentCount:0}));
  const spots=Array.from({length:55},(_,i)=>({id:randomUUID(),version:1,content:libraryContentSchema.parse({kind:'spot',label:`窗边机位 ${i}`,text:'窗边树影，沿侧光布置主体。',location:{name:`窗边 ${i}`,latitude:null,longitude:null}}),status:'adopted',origin:'user-record',evidence:[],planId:null,mergedInto:null,mergedSources:[],ownPhotos:[],ownEvidence:[],generation:null,createdAt:now,updatedAt:now}));
  let draft={plan:plans[0],saved:plans[0],baseVersion:1,draftVersion:0,contributions:[],updatedAt:now},fail=false,reused=false;
  await page.route('**/api/workspace/**',async route=>{
    const req=route.request(),u=new URL(req.url()),path=u.pathname.split('/api/workspace/')[1];let data:unknown=[];
    if(path==='auth/session')data=owner;
    else if(path==='model')data={version:0,capabilities:{text:'unavailable',image:'unavailable',tools:'unavailable'}};
    else if(path==='plans'){const filtered=plans.filter(p=>p.title.includes(u.searchParams.get('search')||''));data=filtered.slice(Number(u.searchParams.get('offset')),Number(u.searchParams.get('offset'))+50);}
    else if(path.startsWith('plans/')&&path.endsWith('/draft')){if(req.method()==='PUT'){draft={...draft,plan:{...draft.plan,...req.postDataJSON().content},draftVersion:draft.draftVersion+1};}data=draft;}
    else if(path.endsWith('/agent'))data={turns:[]};
    else if(path.endsWith('/assessments'))data={assessments:[],jobs:[],prerequisites:[],page:{nextAssessmentBeforeId:null,nextJobBeforeId:null},planVersion:1,generation:1,configVersion:0,effectiveEnabled:false};
    else if(path==='library'){
      if(req.method()==='POST'&&req.postDataJSON().action==='reuse'){reused=true;draft={...draft,plan:{...draft.plan,location:{name:'窗边 13',latitude:null,longitude:null,placeId:null,spotId:spots[13].id}},draftVersion:draft.draftVersion+1};data={...draft,diff:[],conflicts:[]};}
      else if(u.searchParams.has('id'))data=spots.find(s=>s.id===u.searchParams.get('id'));
      else {if(fail&&u.searchParams.get('kind')==='spot'){fail=false;return route.fulfill({status:503,json:{error:{message:'机位读取暂不可用'}}});}const filtered=u.searchParams.get('kind')==='place'?[]:spots.filter(p=>p.content.label.includes(u.searchParams.get('query')||''));data=filtered.slice(Number(u.searchParams.get('offset')),Number(u.searchParams.get('offset'))+50);}
    }
    return route.fulfill({json:{data}});
  });
  await page.goto('/planner');await expect(page.locator('.notebook-dialog')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('.planner-handwritten-brand')).toHaveText('Hikari Daily');
  await expect(page.locator('.planner-empty-page')).not.toContainText('下一次出发');
  if(info.project.name!=='wide')await page.getByRole('button',{name:'☷ 策划档案库',exact:true}).click();
  await expect(page.locator('.planner-directory>h2')).toHaveText('策划档案库');
  await expect(page.locator('.planner-spot-catalogue')).toHaveCount(0);
  const flow=page.getByRole('group',{name:'计划目录',exact:true});await expect(flow).toHaveAttribute('data-file-count','50');
  const sizing=await page.locator('.planner-plan-list').evaluate(el=>({bottom:el.getBoundingClientRect().bottom,parent:el.parentElement!.getBoundingClientRect().bottom,height:el.getBoundingClientRect().height,total:el.parentElement!.getBoundingClientRect().height}));expect(sizing.parent-sizing.bottom).toBeLessThan(30);expect(sizing.height/sizing.total).toBeGreaterThan(.55);
  await flow.focus();for(let i=0;i<48;i++)await page.keyboard.press('ArrowDown');await expect(flow).toHaveAttribute('data-file-count','55');
  await page.screenshot({path:`/tmp/hikari-archive-${info.project.name}.png`});
  await page.getByRole('button',{name:'搜索策划案',exact:true}).click();const search=page.getByRole('dialog',{name:'搜索策划案',exact:true});await search.getByLabel('查找计划',{exact:true}).fill('树影计划 0');await search.getByRole('button',{name:/树影计划 0/}).click();
  const picker=page.getByRole('button',{name:'选择地点与机位 ↗',exact:true});await picker.evaluate(el=>el.dispatchEvent(new CustomEvent('paper:anchor',{bubbles:true,detail:el})));await picker.click();
  const menu=page.getByRole('dialog',{name:'选择地点与机位',exact:true});await expect(menu.getByLabel('查找机位',{exact:true})).toBeFocused();
  await menu.getByRole('button',{name:'继续加载机位资料',exact:true}).click();await expect(menu.getByRole('button',{name:'选用此机位',exact:true})).toHaveCount(55);
  fail=true;await menu.getByLabel('查找机位',{exact:true}).fill('窗边机位 13');await expect(menu).toContainText('机位读取暂不可用');await menu.getByRole('button',{name:'重试查找机位',exact:true}).click();await expect(menu.getByRole('button',{name:'选用此机位',exact:true})).toHaveCount(1);
  await page.screenshot({path:`/tmp/hikari-locations-${info.project.name}.png`});
  await menu.getByRole('button',{name:'选用此机位',exact:true}).click();await expect.poll(()=>reused).toBe(true);await expect(menu).toContainText('已将机位复用到当前计划');await page.keyboard.press('Escape');await expect(picker).toBeFocused();await expect(page.getByLabel('地点',{exact:true})).toHaveValue('窗边 13');await expect(page.getByTestId('save-status')).toContainText('已保存版本 1');
  await picker.click();await menu.getByRole('button',{name:'＋ 新建机位',exact:true}).click();const archive=page.getByRole('dialog',{name:'私人档案',exact:true});await expect(archive.getByLabel('记录类型',{exact:true})).toHaveValue('spot');await archive.getByLabel('记录名称',{exact:true}).fill('新机位草稿');await page.keyboard.press('Escape');await expect(picker).toBeFocused();await picker.click();await menu.getByRole('button',{name:'管理机位 ↗',exact:true}).click();await expect(archive.getByLabel('记录名称',{exact:true})).toHaveValue('新机位草稿');await page.mouse.click(2,2);await expect(archive).not.toBeVisible();await expect(picker).toBeFocused();
});
