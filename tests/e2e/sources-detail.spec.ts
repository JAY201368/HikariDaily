import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { browserJournal, openBagSources, openBrowserJournal } from '../fixtures/shared-journal-browser';

test('source tables, evidence, return state and real mouse entry',async({page},info)=>{
 const result=browserJournal(),b=result.journal.weather;
 b.hours[0].weather.temperature={value:null,state:'missing',sourceIds:[],notes:['测试缺失气温']};
 const cloudConflicts=[3,4,5,7,8,9,10,11,12,13,14,15,21,22,23];
 for(const hour of cloudConflicts)
  b.hours[hour].weather.cloudTotal={value:48,state:'conflict',sourceIds:[b.sources[0].id],notes:[`时段差值 ${hour} 个百分点`]};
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
 await expect(dialog.locator('[data-detail-section="credits"]')).toHaveCSS('border-top-width','1px');
 await expect(dialog.locator('.sources-credits a[target="_blank"][rel="noreferrer"]')).toHaveCount(4);
 await expect(dialog.locator('.source-table--plain thead th')).toHaveCount(3);
 const cloudRow=dialog.locator('.source-table--plain tbody tr').filter({
  has:page.getByRole('rowheader',{name:'总云量',exact:true}),
  hasText:'来源分歧',
 });
 await expect(cloudRow).toHaveCount(1);
 await expect(cloudRow).toContainText('共 15 小时 · 来源分歧');
 await expect(cloudRow.getByRole('button')).toHaveText(['03:00–06:00 →','07:00–16:00 →','21:00–00:00（次日） →']);
 if(info.project.name!=='wide'){
  const errata=dialog.locator('.source-table-scroll:has(.source-table--plain)');
  expect(await errata.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  for(const control of await dialog.locator('.paper-action,.table-open-btn,.sources-credits a').all())
   expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
 }
 await mkdir('/tmp/hikari-sources-tables',{recursive:true});
 await page.screenshot({path:`/tmp/hikari-sources-tables/${info.project.name}-overview.png`});
 const jump=cloudRow.getByRole('button',{name:'07:00–16:00 →'});
 await expect(jump).toHaveCSS('border-top-width','0px');
 if(info.project.name==='wide'){
  await jump.hover();
  await expect(jump).toHaveCSS('color','rgb(148, 59, 45)');
 }
 await jump.click();
 await expect(dialog.locator('[data-source-cell="cloudTotal"][data-source-hour="7"]')).toBeFocused();
 await dialog.locator('.dialog-top [data-source-back="overview"]').click();
 await expect(jump).toBeFocused();
 await page.screenshot({path:`/tmp/hikari-sources-tables/${info.project.name}-errata.png`});
 await dialog.locator('[data-source-jump="temperature"]').first().click();
 await expect(dialog.locator('tbody tr')).toHaveCount(24);
 const toolbar=dialog.locator('.source-toolbar');
 await expect(toolbar.locator('[data-source-group]')).toHaveCount(5);
 await expect(toolbar.locator('.source-tools [data-source-filter]')).toHaveText('仅看异常小时');
 await expect(toolbar.locator('[data-source-group="weather"]')).toHaveCSS('border-bottom-color','rgb(148, 59, 45)');
 await expect(dialog.locator('[data-source-row="0"] .source-risk-badge')).toHaveText('⚠ 风险');
 await expect(dialog.locator('.dialog-top')).toHaveCSS('position','sticky');
 await expect(dialog.locator('.source-risk-badge')).toHaveCSS('font-size','11px');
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
 await expect.poll(async()=>{
  const head=await dialog.locator('thead th').first().boundingBox(),bar=await dialog.locator('.dialog-top').boundingBox();
  return Math.abs(head!.y-bar!.y-bar!.height);
 }).toBeLessThan(2);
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

test('the colophon keeps its heading and restores source record focus inside the drawer',async({page},info)=>{
 await page.setViewportSize({width:info.project.use.viewport!.width,height:520});
 const result=browserJournal(),b=result.journal.weather;
 b.sources[0].id='open-meteo-gfs';b.sources[1].id='open-meteo-cams';
 const route=await openBrowserJournal(page,result);
 const opener=await openBagSources(page);
 const parent=page.locator('#detail'),record=parent.locator('.source-record');
 const header=parent.locator('.dialog-top'),before=(await header.boundingBox())!.y;
 await parent.evaluate(n=>{n.scrollTop=160;});
 expect(Math.abs((await header.boundingBox())!.y-before)).toBeLessThan(1);
 await expect(header).toHaveCSS('position','sticky');
 await expect(page.locator('#source-record')).toHaveCount(0);

 await expect(parent.locator('.sources-catalog thead th')).toHaveCount(4);
 await expect(parent.locator('.sources-catalog')).not.toContainText('上游发布');
 await expect(parent.locator('.sources-status-ok').first()).toHaveCSS('border-top-width','0px');
 await expect(parent.locator('.sources-catalog td:last-child').first()).toHaveCSS('font-variant-numeric','tabular-nums');
 await expect(opener).toHaveCSS('color','rgb(81, 75, 63)');
 await expect(page.locator('.site-footer span')).toHaveCSS('font-size','11px');
 if(info.project.name==='wide'){
  const source=parent.getByRole('button',{name:'常规天气与云量 →'});
  await expect(source).toHaveCSS('color','rgb(39, 37, 31)');
  await parent.locator('[data-toc-target="providers"]').click();
  const heading=parent.getByRole('heading',{name:'来源状态'});
  await expect(heading).toBeFocused();
  const section=parent.locator('[data-detail-section="providers"]');
  await expect.poll(async()=>{
   const target=await section.boundingBox(),bar=await header.boundingBox();
   return Math.abs(target!.y-bar!.y-bar!.height-14);
  }).toBeLessThan(2);
 }
 for(let i=0;i<b.sources.length;i++){
  const name=parent.locator(`[data-source-record="${i}"]`);
  await name.evaluate(button=>button.scrollIntoView({block:'center',behavior:'instant'}));
  const top=await parent.evaluate(n=>n.scrollTop);
  await name.click();await expect(record).toBeVisible();
  await expect(header).toContainText('来源详情');
  await expect(record.locator('h2')).toHaveText(b.sources[i].provider);
  await expect(record.locator('h2')).toBeFocused();
  await expect(record).toContainText(b.sources[i].dataset);await expect(record).toContainText(b.sources[i].id);
  await expect(record).toContainText(b.sources[i].model??'未提供');
  await expect(record).toContainText('适用时段');await expect(record).toContainText('原生分辨率');
  expect(await parent.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
  const back=parent.getByRole('button',{name:'← 返回来源说明'});
  await page.keyboard.press('Tab');await expect(record.getByRole('link')).toBeFocused();
  await page.keyboard.press('Tab');await expect(back).toBeFocused();
  if(i===0){
   await mkdir('/tmp/hikari-sources-tables',{recursive:true});
   await page.screenshot({path:`/tmp/hikari-sources-tables/${info.project.name}-record.png`});
  }
  await back.press('Enter');
  await expect(record).not.toBeVisible();await expect(parent).toBeVisible();await expect(name).toBeFocused();
  expect(await parent.evaluate(n=>n.scrollTop)).toBe(top);
 }
 await parent.evaluate(n=>{n.scrollTop=n.scrollHeight;});
 await expect(parent.locator('[aria-current="location"]')).toHaveAttribute('data-toc-target','credits');
 for(const close of ['escape','button']){
  await parent.locator('[data-source-record="0"]').click();
  await expect(record).toBeVisible();
  if(close==='escape')await page.keyboard.press('Escape');else await parent.getByRole('button',{name:'关闭',exact:true}).click();
  await expect(parent).not.toBeVisible();await expect(opener).toBeFocused();
  if(close==='escape')await opener.click();
 }
 if(info.project.name==='wide'){
  await opener.click();
  await parent.getByRole('button',{name:'常规天气与云量 →'}).click();
  const refreshed=browserJournal({edition:2,now:'2026-11-17T09:00:00+08:00'});
  refreshed.journal.weather.sources=b.sources.slice().reverse();
  await route.update(refreshed);
  await expect(page.locator('#newspaper')).toHaveAttribute('data-edition','synthetic-edition-2');
  await expect(record).toContainText('open-meteo-gfs');
  await parent.getByRole('button',{name:'← 返回来源说明'}).click();
  await expect(parent.locator('[data-source-record="1"]')).toBeFocused();
 }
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
