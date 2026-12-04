import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { browserJournal, openBagSources, openBrowserJournal } from '../fixtures/shared-journal-browser';

test('source tables, evidence, return state and real mouse entry',async({page},info)=>{
 const result=browserJournal(),b=result.journal.weather;
 b.hours[0].weather.temperature={value:null,state:'missing',sourceIds:[],notes:['测试缺失气温']};
 const {start,end}=b.hours[0];
 b.hours[0].risks=[{code:'strong-wind',message:'测试阵风',start,end,sourceIds:[b.sources[0].id]}];
 await openBrowserJournal(page,result);
 const opener=await openBagSources(page);
 const dialog=page.locator('#detail');
 await expect(dialog.getByRole('heading',{name:'数据与出处',exact:true})).toBeVisible();
 await expect(dialog.locator('.sources-entry')).toHaveCount(b.sources.length);
 await expect(dialog.locator('.sources-raw-hours,.sources-method,.sources-solar')).toHaveCount(0);
 await expect(dialog.locator('[data-source-table]')).toHaveCount(1);
 await expect(dialog.locator('.sources-credits')).toContainText('CC BY 4.0');
 await expect(dialog.locator('.sources-credits details,.sources-credits summary')).toHaveCount(0);
 await mkdir('/tmp/hikari-sources-tables',{recursive:true});
 await page.screenshot({path:`/tmp/hikari-sources-tables/${info.project.name}-overview.png`});
 const jump=dialog.locator('[data-source-jump]').first();
 if(await jump.count()){
  const key=await jump.getAttribute('data-source-jump');await jump.click();
  await expect(dialog.locator(`[data-source-cell="${key}"]`).first()).toBeVisible();
  await dialog.locator('.dialog-top [data-source-back="overview"]').click();await expect(jump).toBeFocused();
 }
 await dialog.locator('[data-source-jump="temperature"]').first().click();
 await expect(dialog.locator('tbody tr')).toHaveCount(24);
 const toolbar=dialog.locator('.source-toolbar');
 await expect(toolbar.locator('[data-source-group]')).toHaveCount(5);
 await expect(toolbar.locator('.source-tools [data-source-filter]')).toHaveText('仅看异常小时');
 await expect(toolbar.locator('[data-source-group="weather"]')).toHaveCSS('border-bottom-color','rgb(148, 59, 45)');
 await expect(dialog.locator('[data-source-row="0"] .source-risk-badge')).toHaveText('⚠ 风险');
 await expect(dialog.locator('.dialog-top')).toHaveCSS('position',info.project.name==='wide'?'static':'sticky');
 if(info.project.name==='wide'){
  const groups=await toolbar.locator('.source-groups').boundingBox(),tools=await toolbar.locator('.source-tools').boundingBox();
  expect(groups!.x+groups!.width).toBeLessThan(tools!.x);
  expect(Math.abs(groups!.y+groups!.height/2-tools!.y-tools!.height/2)).toBeLessThan(10);
 }
 await dialog.locator('[data-source-group="wind"]').click();
 const region=dialog.locator('.source-table-scroll');
 await region.evaluate(n=>{n.scrollLeft=120;});
 const left=await region.evaluate(n=>n.scrollLeft);
 const cell=dialog.locator('[data-source-cell="windFrom"][data-source-hour="9"]');
 await cell.focus();await cell.press('Enter');
 await expect(dialog).toContainText('采用值');await expect(dialog).toContainText('来源对比');
 await dialog.locator('.dialog-top [data-source-back="table"]').click();
 await expect(cell).toBeFocused();expect(await region.evaluate(n=>n.scrollLeft)).toBe(left);
 await expect(dialog.locator('[data-source-group="wind"]')).toHaveAttribute('aria-pressed','true');
 await dialog.locator('[data-source-filter]').click();
 await expect(dialog.locator('[data-source-filter]')).toHaveAttribute('aria-pressed','true');
 await dialog.locator('[data-source-locate]').click();await expect(dialog.locator('[data-source-filter]')).toHaveAttribute('aria-pressed','false');
 await dialog.locator('[data-source-group="cloud"]').click();
 expect(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
 const first=dialog.locator('tbody th').first();
 await first.scrollIntoViewIfNeeded();const x=(await first.boundingBox())!.x;
 await region.evaluate(n=>{n.scrollLeft=180;});expect(Math.abs((await first.boundingBox())!.x-x)).toBeLessThan(1);
 await mkdir('/tmp/hikari-sources-tables',{recursive:true});
 await page.screenshot({path:`/tmp/hikari-sources-tables/${info.project.name}-table.png`});
 await dialog.evaluate(n=>{n.scrollTop+=650;});
 await expect.poll(async()=>{const head=await dialog.locator('thead th').first().boundingBox(),box=await dialog.boundingBox();const inset=info.project.name==='wide'?0:(await dialog.locator('.dialog-top').boundingBox())!.height;return Math.abs(head!.y-box!.y-inset);}).toBeLessThan(2);
 await dialog.locator('[data-source-group="light"]').click();
 await dialog.locator('[data-source-cell="light"]').first().click();
 await expect(dialog).toContainText('风险及其来源');
 await page.screenshot({path:`/tmp/hikari-sources-tables/${info.project.name}-evidence.png`});
 await dialog.locator('[data-source-back="table"]').click();
 await dialog.locator('[data-source-back="overview"]').click();await expect(dialog.locator('[data-source-jump="temperature"]').first()).toBeFocused();
 await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();await expect(opener).toBeFocused();
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(page.locator('body')).toHaveClass(/\bstatic\b/);
 const footer=page.locator('.site-footer [data-detail="sources"]');
 if(info.project.use.isMobile){
  await footer.scrollIntoViewIfNeeded();
  // Chromium's emulated visual viewport can pan independently at the end of the page.
  const point=await footer.evaluate(link=>{
   const rect=link.getBoundingClientRect(),viewport=window.visualViewport!;
   return {x:rect.left+rect.width/2-viewport.offsetLeft,y:rect.top+rect.height/2-viewport.offsetTop};
  });
  await page.mouse.click(point.x,point.y);
 }else await footer.click();
 await expect(dialog).toBeVisible();
 await page.keyboard.press('Escape');await expect(footer).toBeFocused();
});

test('source-name popup keeps metadata readable and returns to its row',async({page},info)=>{
 await page.setViewportSize({width:info.project.use.viewport!.width,height:520});
 const result=browserJournal(),b=result.journal.weather;
 await openBrowserJournal(page,result);
 await openBagSources(page);
 const parent=page.locator('#detail'),popup=page.locator('#source-record');
 const header=parent.locator('.dialog-top'),before=(await header.boundingBox())!.y;
 await parent.evaluate(n=>{n.scrollTop=160;});
 expect(Math.abs((await header.boundingBox())!.y-(before-(info.project.name==='wide'?160:0)))).toBeLessThan(1);
 await expect(header).toHaveCSS('position',info.project.name==='wide'?'static':'sticky');

 await expect(parent.locator('.sources-catalog thead th')).toHaveCount(4);
 await expect(parent.locator('.sources-catalog')).not.toContainText('上游发布');
 await expect(parent.locator('.sources-catalog details')).toHaveCount(0);
 for(let i=0;i<b.sources.length;i++){
  const name=parent.locator(`[data-source-record="${i}"]`);await name.scrollIntoViewIfNeeded();
  const top=await parent.evaluate(n=>n.scrollTop);
  await name.click();await expect(popup).toBeVisible();
  await expect(popup.locator('h2')).toHaveText(b.sources[i].provider);
  await expect(popup).toContainText(b.sources[i].dataset);await expect(popup).toContainText(b.sources[i].id);
  await expect(popup).toContainText(b.sources[i].model??'未提供');
  await expect(popup).toContainText('适用时段');await expect(popup).toContainText('原生分辨率');
  expect(await popup.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
  await expect(page.locator('#close-source-record')).toBeFocused();
  if(i===0){
   const heading=popup.locator('.dialog-top'),start=(await heading.boundingBox())!.y;
   const amount=await popup.evaluate(n=>{n.scrollTop=100;return n.scrollTop;});
   expect(amount).toBeGreaterThan(0);expect(Math.abs((await heading.boundingBox())!.y-(start-(info.project.name==='wide'?amount:0)))).toBeLessThan(1);
   await expect(heading).toHaveCSS('position',info.project.name==='wide'?'static':'sticky');await popup.evaluate(n=>{n.scrollTop=0;});
  }

  await page.keyboard.press('Tab');await expect(popup.getByRole('link')).toBeFocused();
  await page.keyboard.press('Tab');await expect(page.locator('#close-source-record')).toBeFocused();
  if(i===0){await mkdir('/tmp/hikari-source-popup',{recursive:true});await page.screenshot({path:`/tmp/hikari-source-popup/${info.project.name}.png`});}
  if(i%2)await popup.getByRole('button',{name:'关闭来源详情'}).click();else await page.keyboard.press('Escape');
  await expect(popup).not.toBeVisible();await expect(parent).toBeVisible();await expect(name).toBeFocused();
  expect(await parent.evaluate(n=>n.scrollTop)).toBe(top);
 }
 await page.keyboard.press('Escape');await expect(parent).not.toBeVisible();
});

test('the source table uses one Tab stop with row and column navigation',async({page},info)=>{
 await openBrowserJournal(page);
 await openBagSources(page);
 const dialog=page.locator('#detail');
 const trigger=dialog.locator('[data-source-table]');
 await trigger.click();
 const table=dialog.locator('[data-source-group-table="weather"]');
 const active=table.locator('[data-source-cell][tabindex="0"]');
 const locate=dialog.locator('[data-source-locate]');
 if(info.project.name!=='wide'){
  await expect(dialog.locator('.source-scroll-hint')).toBeVisible();
  expect((await locate.boundingBox())!.height).toBeGreaterThanOrEqual(44);
 }
 await locate.focus();
 await page.keyboard.press('Tab');
 await expect(active).toBeFocused();
 await expect(active).toHaveAttribute('data-source-cell','temperature');
 await page.keyboard.press('Control+Home');
 await expect(active).toHaveAttribute('data-source-hour','0');
 await page.keyboard.press('ArrowRight');
 await expect(active).toHaveAttribute('data-source-cell','humidity');
 await page.keyboard.press('ArrowDown');
 await expect(active).toHaveAttribute('data-source-hour','1');
 await expect(active).toHaveAttribute('data-source-cell','humidity');
 await page.keyboard.press('End');
 await expect(active).toHaveAttribute('data-source-cell','precipitationProbability');
 if(info.project.name!=='wide'){
  const caption=await table.locator('caption').boundingBox();
  const region=await dialog.locator('.source-table-scroll').boundingBox();
  expect(caption!.x).toBeCloseTo(region!.x,0);
 }
 await page.keyboard.press('Control+End');
 await expect(active).toHaveAttribute('data-source-hour','23');
 await page.keyboard.press('ArrowDown');
 await expect(active).toHaveAttribute('data-source-hour','23');
 await page.keyboard.press('Tab');
 await expect(dialog.getByRole('heading',{name:'本组来源与口径'})).toBeFocused();
 await page.keyboard.press('Shift+Tab');
 await expect(active).toBeFocused();
 await page.keyboard.press('Shift+Tab');
 await expect(locate).toBeFocused();
 await page.keyboard.press('Tab');
 await expect(active).toBeFocused();
 await page.keyboard.press('Enter');
 await dialog.locator('[data-source-back="table"]').click();
 await expect(active).toBeFocused();
 await expect(active).toHaveAttribute('data-source-hour','23');
 await locate.click();
 await expect(active).toBeFocused();
 await expect(active).toHaveAttribute('data-source-cell','temperature');
 await expect(active).toHaveCount(1);
});
