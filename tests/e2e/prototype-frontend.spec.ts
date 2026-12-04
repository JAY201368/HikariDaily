import { test, expect, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { deviceReadings, hourReadings, hourSentence } from '../../src/content/interpret';
import { hourRiskMarks } from '../../src/content/interpret/marks';
import { JournalReadEnvelopeSchema, type ReadableJournal } from '../../src/shared/journal-read';
import type { Location } from '../../src/domain/types';
import { selectedHourCardHtml, time } from '../../src/components/prototype-frontend/adapter';
import { browserJournal, browserJournalHtml, openBagSources, openBrowserJournal, readInstruments } from '../fixtures/shared-journal-browser';
const shots='/tmp/hikari-t10-review';
const BANNED = /窗口|本版|模型提示|US_EPA|依据置信度|暂无数据|不适用|漫射|金调|主推荐|非官方预警|不代表|不一定|不意味|不保证|不是保证|启发式|非现场|非区县实测|不随仪表|不收集微信身份|不创建订阅|仅预览文字/;
function updateHourReading(journal: ReadableJournal, index: number) {
 const hour=journal.weather.hours[index], previous=journal.weather.interpretation.hours[index];
 const reading=hourReadings(hour);
 journal.weather.interpretation.hours[index]={
  ...reading, marks:{...previous.marks,risks:hourRiskMarks(hour)},
  devices:deviceReadings(hour,reading,journal.observer.solar), sentences:hourSentence(reading,hour,hour.risks),
 };
}
async function open(page:Page,genre='landscape',result=browserJournal()){
 const route=await openBrowserJournal(page,result,genre);
 await expect(page.locator('#hour-dial')).toHaveAttribute('aria-valuetext',/^\d{2} 时，.+，.+$/);
 await expect(page.locator('#stage')).toBeAttached();
 await expect.poll(()=>page.locator('.dial-marks > line').count()).toBe(24);
 return route;
}
async function routeLocations(page:Page, first:Location) {
 const second:Location={...first,id:'geonames:1816670',name:'人工合成北京区域',administrativePath:['人工北京行政上下文']};
 await page.route('**/api/locations?*', route=>{
  const query=new URL(route.request().url()).searchParams.get('q');
  const data=query==='同名'?[first,second]:query==='北京'?[second]:[first];
  return route.fulfill({json:{data,error:null}});
 });
 return second;
}
async function readPaper(page:Page) {
 await page.locator('.site-header .brand').click();
 await expect(page.locator('#newspaper')).toBeInViewport();
}
async function openBagObject(page:Page, object:'handbook'|'subscription') {
 await readInstruments(page);
 await page.getByRole('button',{name:object==='handbook'?'从背包取出摄影手册':'从背包取出订阅单',exact:true}).click();
 const reader=page.locator('#peer-reader');
 await expect(reader).toHaveAttribute('data-object',object);
 await expect(reader).toHaveAttribute('data-phase','reading');
}
async function scene(page:Page,p:number){
 await page.evaluate(p=>{const j=document.querySelector<HTMLElement>('#journey')!;window.scrollTo({top:j.offsetTop+Number(j.dataset.readingDistance)*p,behavior:'instant'});},p);
 await expect.poll(async()=>Number(await page.locator('#stage').getAttribute('data-progress'))).toBeCloseTo(p,2);

}
async function screenshot(page:Page,name:string){await mkdir(shots,{recursive:true});const path=`${shots}/${test.info().project.name}-${name}.png`;if(!existsSync(path))await page.screenshot({path});}

test('direct prototype structure, authored assets and readable newspaper',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await open(page);
 await expect(page.locator('[data-frontend="prototype"]')).toHaveCount(1);
 await expect(page.locator('#newspaper .journal-editorial-grid > div')).toHaveCount(2);
 await expect(page.locator('.devices > button')).toHaveCount(4);
 await expect(page.locator('.devices img')).toHaveCount(3);
 await expect(page.locator('#spreads .genre-heading')).toHaveCount(3);
 await expect(page.locator('#spreads [data-diagram]')).toHaveCount(3);
 expect(await page.evaluate(()=>({fixture:'HIKARI' in window,solar:'HIKARI_SOLAR' in window}))).toEqual({fixture:false,solar:false});
 expect(await page.locator('script[src*="data.js"],script[src*="solar.js"],iframe').count()).toBe(0);
 await expect(page.locator('#newspaper .masthead')).toContainText('人工合成');
 await expect(page.locator('#newspaper .weather-box')).toBeVisible();
 await screenshot(page,'newspaper');
 await writeFile(`${shots}/${test.info().project.name}-geometry.json`,JSON.stringify(await page.locator('#newspaper').evaluate(n=>({rect:n.getBoundingClientRect().toJSON(),height:n.scrollHeight,world:document.querySelector('#world')!.getBoundingClientRect().toJSON(),viewport:innerHeight})),null,2));
 expect(errors).toEqual([]);
});

test('detail dialog keeps backdrop wheel from scrolling the page',async({page})=>{
 if(test.info().project.name!=='wide')test.skip();
 await open(page);await readInstruments(page);
 await page.locator('.light-device').click();
 const backgroundScroll=await page.evaluate(()=>scrollY);
 await expect(page.locator('#detail')).toBeVisible();
 expect(await page.locator('body').evaluate(node=>node.style.overflow)).toBe('hidden');
 await page.mouse.move(12,12);await page.mouse.wheel(0,500);
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(backgroundScroll);
 await page.locator('#close-detail').click();await expect(page.locator('#detail')).not.toBeVisible();
 expect(await page.locator('body').evaluate(node=>node.style.overflow)).toBe('');
});

test('no location has no fake weather; debounced search uses administrative context',async({page})=>{
 const result=browserJournal(), location=result.journal!.location;
 await routeLocations(page,location);
 await page.clock.setFixedTime(new Date(result.journal!.projectedAt));
 await page.route('**/api/journal/visit',route=>route.fulfill({json:{data:{registered:true},error:null}}));
 await page.route('**/api/briefing?*',route=>route.fulfill({json:{journal:result.journal,error:result.error}}));
 let searches=0;page.on('request',r=>{if(r.url().includes('/api/locations'))searches++;});
 await page.goto('/');await expect(page.getByRole('heading',{name:'日刊投递登记单'})).toBeVisible();await expect(page.locator('#newspaper')).toHaveCount(0);
 await expect(page.getByRole('searchbox',{name:'投递地点'})).toBeVisible();
 await page.getByRole('searchbox').fill('同');await page.waitForTimeout(350);expect(searches).toBe(0);
 await page.getByRole('searchbox').fill('同名');await page.waitForTimeout(180);expect(searches).toBe(0);
 await expect(page.getByRole('list',{name:'地点搜索结果'}).getByRole('button')).toHaveCount(2);
 await expect(page.locator('.results')).toContainText('人工北京行政上下文');
 await page.locator('.results button').first().click();await expect(page).toHaveURL(new RegExp(encodeURIComponent(location.id)));await expect(page.locator('#newspaper')).toBeAttached();
 await expect(page.locator('.delivery')).toHaveCount(0);
 await expect(page.locator('#newspaper')).toBeVisible();
});

test('delivery keeps failed reads on the slip and retries the selected place',async({page})=>{
 const result=browserJournal();
 await routeLocations(page,result.journal!.location);
 await page.clock.setFixedTime(new Date(result.journal!.projectedAt));
 await page.route('**/api/journal/visit',route=>route.fulfill({json:{data:{registered:true},error:null}}));
 let failed=true;
 await page.route('**/api/briefing?*',route=>failed
   ? route.fulfill({status:503,json:{journal:null,error:{code:'BRIEFING_UNAVAILABLE',message:'简报暂不可用'}}})
   : route.fulfill({json:{journal:result.journal,error:result.error}}));
 await page.goto('/');
 await page.getByRole('searchbox').fill('上海');
 await page.locator('.results button').press('Enter');
 await expect(page.locator('.delivery-slip [role=alert]')).toBeVisible();
 failed=false;
 await page.getByRole('button',{name:'重新读取'}).click();
 if(!await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)){
   await expect(page.locator('.delivery-sheet .fold-panel')).toHaveCount(4);
 }
 await expect(page.locator('.delivery')).toHaveCount(0);
 await expect(page.locator('#newspaper')).toBeFocused();
});

test('dial keyboard, buttons and touch select hours without fetching weather',async({page})=>{
 const result=browserJournal(),b=result.journal.weather;
 await open(page,'landscape',result);await readInstruments(page);
 let calls=0;page.on('request',r=>{if(r.url().includes('/api/briefing'))calls++;});
 const dial=page.locator('#hour-dial');await dial.focus();await dial.press('Home');await expect(dial).toHaveAttribute('aria-valuenow','0');
 await dial.press('ArrowLeft');await expect(dial).toHaveAttribute('aria-valuenow','23');await dial.press('ArrowRight');await expect(dial).toHaveAttribute('aria-valuenow','0');await dial.press('End');await expect(dial).toHaveAttribute('aria-valuenow','23');
 await page.locator('#next-hour').click();await expect(dial).toHaveAttribute('aria-valuenow','0');await page.locator('#prev-hour').click();await expect(dial).toHaveAttribute('aria-valuenow','23');
 const box=(await dial.boundingBox())!;const x=box.x+box.width*.84,y=box.y+box.height*.5;
 if(test.info().project.name==='narrow')await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
 await expect(dial).toHaveAttribute('aria-valuenow','6');
 await expect(page.locator('#weather-index')).toHaveText(b.interpretation.hours[6].sentences[0]);expect(calls).toBe(0);await screenshot(page,'bag');
});

test('four screens and spoken reading follow every selected hour without LCD clipping',async({page})=>{
 const result=browserJournal({variedWeather:true}),b=result.journal.weather;
 // Exercise the longest standard air label and both two/three sentence layouts.
 b.state='ready';b.interpretation.dataNote=null;
 b.interpretation.hours[12].air.label='空气对敏感人群不健康';
 b.interpretation.hours[6].light={...b.interpretation.hours[6].light,label:'蓝调时刻',short:'太阳快升起，天空是深蓝色，城市灯光还没灭；光很暗，相机要拿稳。'};
 b.interpretation.hours[18].sun.label='西北 · 刚落山，天还亮';
 b.interpretation.hours[22].wind={...b.interpretation.hours[22].wind,label:'西北风 12 级',short:'阵风 12 级 · -20°C · 湿度 100%'};
 b.interpretation.hours[12].sentences=[...b.interpretation.hours[12].sentences.slice(0,2),'这是今天最值得拍风光的时间。'];
 await openBrowserJournal(page,result);
 await expect(page.locator('#state-note')).toBeHidden();
 await readInstruments(page);
 const dial=page.locator('#hour-dial');await dial.focus();await dial.press('Home');
 const values=(h:number)=>{const r=b.interpretation.hours[h];return {'wind-label':r.wind.label,'wind-short':r.wind.short,
  'sun-label':r.sun.label,'light-label':r.light.label,'light-short':r.light.short,'sky-label':r.sky.label,
  'rain-label':r.rain.label,'visibility-label':r.visibility.label,'air-label':r.air.label};};
 for(let hour=0;hour<24;hour++){
  if(hour)await dial.press('ArrowRight');
  const r=b.interpretation.hours[hour];
  for(const [key,value] of Object.entries(values(hour)))await expect(page.locator(`.devices [data-value="${key}"]`)).toHaveText(value);
  expect(await page.locator('.reading-index').innerHTML()).toBe(selectedHourCardHtml(r));
  await expect(page.locator('.reading-index')).toHaveAttribute('aria-live','polite');
  await expect(page.locator('#weather-index')).toHaveText(r.sentences[0]);
  await expect(dial).toHaveAttribute('aria-valuetext',`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`);
  for(const node of await page.locator('.selected-time').all())await expect(node).toHaveText(`${String(hour).padStart(2,'0')}:00`);
  const angle=await page.locator('.devices .sun-dial').evaluate(n=>n.style.getPropertyValue('--sun-angle'));
  expect(angle).toBe(b.hours[hour].light.azimuth===null?'':`${b.hours[hour].light.azimuth}deg`);
  const text=await page.locator('.devices, .reading-index').allTextContents();
  expect(await page.locator('.devices .light-lcd > span').evaluate(n=>n.clientHeight/parseFloat(getComputedStyle(n).lineHeight))).toBeLessThanOrEqual(2.1);
  expect((await page.locator('.devices .lcd:not(.direction-lcd)').allTextContents()).join(' ').replaceAll('°C','')).not.toContain('°');
  expect(text.join(' ')).not.toMatch(BANNED);
  expect(text.join(' ')).not.toMatch(/m\/s|μg\/m³|PM2\.5|PM10/);
  const overflow=await page.locator('.devices .lcd, .devices .weather-card').evaluateAll(nodes=>nodes.flatMap(n=>{
   const el=n as HTMLElement;
   const bad=[el,...el.querySelectorAll<HTMLElement>('*')].filter(x=>x.scrollWidth>x.clientWidth+1||x.scrollHeight>x.clientHeight+1);
   return bad.map(x=>({class:x.className,text:x.textContent,width:[x.scrollWidth,x.clientWidth],height:[x.scrollHeight,x.clientHeight]}));
  }));
  expect(overflow,`hour ${hour} LCD content`).toEqual([]);
  expect(await page.locator('.weather-card').evaluate(n=>{
   const source=n.querySelector<HTMLElement>('.card-source')!;
   return source.offsetTop+source.offsetHeight<=n.clientHeight-parseFloat(getComputedStyle(n).paddingBottom)+1;
  }),`hour ${hour} source inside the card padding`).toBe(true);
  const geometry=await page.locator('.reading-index').evaluate(n=>{
   const summary=n.getBoundingClientRect(),state=document.querySelector('.state-line')!.getBoundingClientRect(),button=document.querySelector('.hour-details')!.getBoundingClientRect();
   const overlap=(a:DOMRect,b:DOMRect)=>Math.min(a.right,b.right)>Math.max(a.left,b.left)&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top);
   return {state:overlap(summary,state),button:overlap(summary,button),overflow:n.scrollWidth>n.clientWidth+1};
  });
  expect(geometry,`hour ${hour} summary stays clear of controls and data note`).toEqual({state:false,button:false,overflow:false});
  if(hour===12&&test.info().project.name!=='reduced-motion')await screenshot(page,'selected-hour-summary');
 }
 await expect(page.locator('.wind-lcd > *')).toHaveCount(3);await expect(page.locator('.card-grid > span')).toHaveCount(4);
 await expect(page.locator('.card-grid')).toContainText('美国标准');await expect(page.locator('.card-source')).toHaveText(`预报 · ${time(result.journal.weatherCheckedAt)}`);
 await expect(page.locator('#condition-index, #solar-index, #light-index, #hour-note')).toHaveCount(0);
 await expect(page.locator('.scene-title')).toContainText('这一小时的天气和光线');
 if(test.info().project.name!=='reduced-motion')await page.locator('#motion-toggle').click();
 await expect(page.locator('body')).toHaveClass(/static/);
 expect(await page.locator('.reading-index').innerHTML()).toBe(selectedHourCardHtml(b.interpretation.hours[23]));
 expect(await page.locator('.reading-index').evaluate(n=>n.getBoundingClientRect().bottom<=document.querySelector('.state-line')!.getBoundingClientRect().top)).toBe(true);
});

test('sources, sunset evaluation, instrument notes, Escape and return focus',async({page})=>{
 await open(page,'landscape',browserJournal({variedWeather:true}));const source=await openBagSources(page);
 await expect(page.locator('#detail')).toBeVisible();await expect(page.locator('#detail .sources-credits')).toContainText('CC BY 4.0');
 await expect(page.locator('#detail [data-source-table]')).toHaveCount(1);
 await page.keyboard.press('Escape');await expect(page.locator('#detail')).not.toBeVisible();await expect(source).toBeFocused();
 await readPaper(page);
 await page.locator('#newspaper [data-detail="sunset"]').click();await expect(page.locator('#detail .sunset-compass')).toBeVisible();await expect(page.locator('#detail')).toContainText('评价时段');await page.keyboard.press('Escape');
 await readInstruments(page);const device=page.locator('[data-device="weather"]').first();await device.focus();await device.press('Enter');
 await expect(page.locator('#detail h2')).toHaveText('天色与空气');await expect(page.locator('#detail')).not.toContainText('空气质量和能见度是两回事');
 await expect(page.locator('#detail')).toContainText('美国标准');await expect(page.locator('#detail')).toContainText('公里');
 await page.keyboard.press('Tab');await expect(page.locator('#close-detail')).toBeFocused();
 await page.keyboard.press('Escape');await expect(device).toBeFocused();
});

test('four dedicated details have isolated fields, readable trends and return focus after source switching',async({page})=>{
 const result=browserJournal({variedWeather:true}),b=result.journal.weather;
 await openBrowserJournal(page,result);await readInstruments(page);const dial=page.locator('#hour-dial');await dial.focus();await dial.press('Home');
 for(let i=0;i<12;i++)await dial.press('ArrowRight');
 const cases=[
  {kind:'wind',title:'风',included:['阵风','风向','气温','湿度','3 级发丝乱'],excluded:['PM2.5','低云','能见度','日出']},
  {kind:'direction',title:'太阳位置',included:['方位','高度','日出','日落','清晨黄金时刻','傍晚黄金时刻','清晨蓝调时刻','傍晚蓝调时刻'],excluded:['PM2.5','低云','湿度']},
  {kind:'light',title:'光线',included:['总云','低云','中云','高云',...b.interpretation.hours[12].devices.light.reference],excluded:['PM2.5','能见度','湿度','日出']},
  {kind:'weather',title:'天色与空气',included:['天色','降水概率','能见度','美国标准 AQI','PM2.5','PM10'],excluded:['低云','湿度','日出']},
 ] as const;
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 for(const c of cases){
  const device=page.locator(`.devices [data-device="${c.kind}"]`),dialog=page.locator('#detail');
  await device.focus();await device.press('Enter');await expect(dialog).toBeVisible();
  await expect(page.locator('#detail h2')).toHaveText(c.title);
  for(const text of c.included)await expect(page.locator('#detail-body')).toContainText(text);
  const content=await page.locator('#detail-body').innerText();
  for(const text of c.excluded)expect(content).not.toContain(text);
  expect(content).not.toMatch(BANNED);
  expect(content).not.toMatch(/open-meteo|有效 ·|读数来自所选小时的简报/);
  await expect(page.locator('.detail-strip > i')).toHaveCount(24);
  for(let h=0;h<24;h++){
   const cell=page.locator(`.detail-strip > [data-trend-hour="${h}"]`);
   await expect(cell).toHaveAttribute('title',`${String(h).padStart(2,'0')} 时 · ${b.interpretation.hours[h].devices[c.kind].trend.label}`);
   await expect(cell).toContainText(`${String(h).padStart(2,'0')} 时`);
  }
  await expect(page.locator('.detail-strip [aria-current="time"]')).toHaveAttribute('data-trend-hour','12');
  await expect(page.locator('.detail-trend figcaption')).toContainText('12 时');
  await expect(page.locator('.detail-strip .tl-now')).toHaveCount(1);
  expect(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
  const overflow=await page.locator('.device-fields dd, .device-meaning, .device-day, .detail-source').evaluateAll(nodes=>nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.textContent));
  expect(overflow).toEqual([]);
  await screenshot(page,`v08c-${c.kind}-readings`);
  await page.locator('.device-day').scrollIntoViewIfNeeded();await screenshot(page,`v08c-${c.kind}-trend`);
  await page.keyboard.press('Escape');await expect(device).toBeFocused();
  const source=await openBagSources(page);
  await expect(page.locator('#detail h2')).toHaveText('数据与出处');
  await expect(page.locator('#detail .sources-credits')).toContainText('署名与使用许可');
  await expect(page.locator('#close-detail')).toBeFocused();
  await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();await expect(source).toBeFocused();
  await readInstruments(page);await device.focus();await expect(device).toBeFocused();
 }
 expect(errors).toEqual([]);
});

test('genre buttons, URL, history, memory and mobile single-page reader',async({page})=>{
 const result=browserJournal();await open(page,'portrait',result);await expect(page).toHaveURL(/genre=portrait/);
 await expect(page.locator('#book-nav button[data-genre="1"]')).toHaveAttribute('aria-current','');
 const historyLength=await page.evaluate(()=>history.length);
 await openBagObject(page,'handbook');expect(await page.evaluate(()=>history.length)).toBe(historyLength);await page.locator('#book-nav button[data-genre="2"]').click();expect(await page.evaluate(()=>history.length)).toBe(historyLength+1);await expect(page).toHaveURL(/genre=street/);
 await expect(page.locator('#spreads > .spread[data-genre="2"]').first()).toContainText(result.journal!.body!.editorial!.chapters.street!.lead);await screenshot(page,'street-book');
 await page.goBack();await expect(page).toHaveURL(/genre=portrait/);await expect(page.locator('#book-nav button[data-genre="1"]')).toHaveAttribute('aria-current','');await expect(page.locator('#turn-leaf')).toBeHidden();
 if(test.info().project.name!=='wide'){
  // Chapters can span several printed spreads. Swipe across the actual chapter boundary.
  const streetStart = await page.locator('#spreads > .spread').evaluateAll(pages => pages.findIndex(n => n.getAttribute('data-genre') === '2'));
  const spreads = page.locator('#spreads');
  while (await spreads.locator(':scope > .spread[aria-hidden=false]').getAttribute('data-genre-page') !==
    await spreads.locator(':scope > .spread').nth(streetStart-1).getAttribute('data-genre-page')) {
   await page.getByRole('button',{name:'下一页',exact:true}).click();
   await expect(page.locator('#turn-leaf')).toBeHidden();
  }
  if(test.info().project.name==='narrow'){
   const session=await page.context().newCDPSession(page);
   const rect=(await spreads.boundingBox())!;
   const y=rect.y+rect.height/2;
   await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:rect.x+rect.width*.76,y}]});
   for(const portion of [.65,.55,.45,.34,.24])await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:rect.x+rect.width*portion,y}]});
   await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();
  }else {
   await page.getByRole('button',{name:'下一页',exact:true}).click();
   await expect(page.locator('#turn-leaf')).toBeHidden();
  }
  await expect(page).toHaveURL(/genre=street/);await expect(page.locator('#book-nav')).toBeVisible();
  await expect(spreads).toHaveCSS('scroll-snap-type','none');
 }
 await page.goto('/');await expect(page).toHaveURL(new RegExp(encodeURIComponent(result.journal!.location.id)));await expect(page).toHaveURL(/genre=(portrait|street)/);
});

test('subscription is local preview and untrusted text stays text',async({page})=>{
 await open(page);await openBagObject(page,'subscription');
 let mutations=0;page.on('request',r=>{if(r.method()!=='GET')mutations++;});
 const value='<img src=x onerror=alert(1)>';
 await page.locator('#place').fill(value);await page.getByRole('button',{name:'预览订阅单'}).click();
 await expect(page.locator('#registration-text')).toContainText(value);await expect(page.locator('#registration img')).toHaveCount(0);await expect(page.locator('#subscription #registration .stamp')).toHaveText('预览单');
 await page.locator('#edit-preview').click();await expect(page.locator('#place')).toBeFocused();await page.getByRole('button',{name:'预览订阅单'}).click();await page.locator('#stop-preview').click();await expect(page.locator('#subscription-status')).toContainText('已停止本次预览');expect(mutations).toBe(0);await screenshot(page,'subscription');
});

test('runtime mode switches keep focus and no duplicate DOM/listener effect on refresh',async({page})=>{
 const route=await open(page);await readInstruments(page);
 const toggle=page.locator('#motion-toggle');await toggle.click();await expect(toggle).toBeFocused();
 await route.update(browserJournal({edition:2,now:'2026-11-17T09:00:00+08:00'}));
 await expect(page.locator('#newspaper')).toHaveAttribute('data-edition','synthetic-edition-2');
 await expect(page.locator('#peer-reader')).toHaveCount(1);await expect(page.locator('.dial-marks line')).toHaveCount(24);await expect(page.locator('.discovery-leaf')).toHaveCount(0);
 await readInstruments(page);await page.locator('#hour-dial').focus();await page.locator('#hour-dial').press('Home');await page.locator('#next-hour').click();await expect(page.locator('#hour-dial')).toHaveAttribute('aria-valuenow','1');
 const ids=await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id]')].map(n=>n.id);return ids.filter((id,i)=>ids.indexOf(id)!==i);});expect(ids).toEqual([]);
 await page.emulateMedia({reducedMotion:'no-preference'});await page.emulateMedia({reducedMotion:'reduce'});await expect(page.locator('body')).toHaveClass(/static/);await expect(page.locator('#spreads .genre-heading')).toHaveCount(3);
});

test('missing/conflicting/stale/unavailable payload preserves semantics and solar',async({page})=>{
 const route=await open(page);
 for(const [index,state] of (['partial','stale','unavailable'] as const).entries()){
  const next=browserJournal({missing:state==='unavailable',edition:index+2,now:`2026-11-17T${String(9+index).padStart(2,'0')}:00:00+08:00`});
  const b=next.journal.weather;
  b.state=state;
  b.hours[0].weather.visibility={value:null,state:'missing',sourceIds:[],notes:['测试缺失能见度，不由AQI推导']};
  if(state!=='unavailable')b.hours[0].weather.temperature={value:4,state:'conflict',sourceIds:[b.sources[0].id],notes:['测试多源分歧'],alternatives:[{sourceId:b.sources[0].id,value:12}]};
  b.hours[0].light.azimuth=null;
  if(state==='stale')b.hours[12].weather.temperature.state='stale';
  b.hours[0].risks=[{code:'strong-wind',message:'测试大风风险必须醒目',start:b.hours[0].start,end:b.hours[0].end,sourceIds:[b.sources[0].id]}];
  updateHourReading(next.journal,0);
  b.interpretation.dataNote=`测试${state}：缺少风的预报`;
  b.interpretation.risks=[{code:'strong-wind',status:'future',text:'测试大风风险必须醒目',start:b.hours[23].start,end:b.hours[23].end}];
  next.journal!.body!.editorial!.frontPage.headline=`今日天气 ${state}<script>`;
  if(state==='unavailable'){next.status=503;next.error={code:'WEATHER_UNAVAILABLE',message:'测试整体不可用'};}
  JournalReadEnvelopeSchema.parse({error:next.error,journal:next.journal});
  await route.update(next);await expect(page.locator('#newspaper .headline')).toContainText(`${state}<script>`);
  await expect(page.locator('#newspaper .briefing-risk')).toContainText('测试大风风险必须醒目');
  await expect(page.locator('#newspaper .masthead .right')).toContainText(time(next.journal.observer.solar.sunrise));
  await expect(page.locator('#newspaper script')).toHaveCount(0);
  await readInstruments(page);await expect(page.locator('#state-note')).toBeVisible();await expect(page.locator('#state-note')).toHaveText(b.interpretation.dataNote!);await page.locator('#hour-dial').focus();await page.locator('#hour-dial').press('Home');await expect(page.locator('.sun-dial').first()).toHaveClass(/sun-unknown/);
  await openBagSources(page);
  await page.locator('#detail [data-source-jump="temperature"]').first().click();
  await page.locator('[data-source-cell="temperature"][data-source-hour="0"]').click();
  if(state!=='unavailable'){await expect(page.locator('#detail')).toContainText('来源分歧');await expect(page.locator('#detail')).toContainText('对比来源');}
  await page.locator('[data-source-back="table"]').click();await page.locator('[data-source-group="cloud"]').click();
  await page.locator('[data-source-cell="visibility"][data-source-hour="0"]').click();
  await expect(page.locator('#detail')).toContainText('测试缺失能见度');await page.keyboard.press('Escape');
  await expect(page.locator('#detail')).toBeHidden();

 }
});

test('native reversible fold ends in the bag and scrolling never extracts a peer',async({page})=>{
 await open(page);if(test.info().project.name==='reduced-motion')await page.locator('#motion-toggle').click();await readInstruments(page);
 for(const p of [.12,.23,.32,.39,.32,.23,.12]){
  if (test.info().project.name==='wide') await scene(page,p);
  else await page.evaluate(fraction=>scrollTo({top:document.documentElement.scrollHeight*fraction,behavior:'instant'}),p);
  await expect(page.locator('#handbook')).toHaveAttribute('data-phase','docked');await expect(page.locator('#peer-reader')).not.toBeVisible();await expect(page.locator('#subscription')).toHaveAttribute('data-phase','docked');}
 await openBagObject(page,'handbook');await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
 await page.keyboard.press('Escape');await expect(page.locator('#handbook')).toHaveAttribute('data-phase','docked');
 await openBagObject(page,'subscription');await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');await expect(page.locator('#place')).toBeEditable();
 await page.keyboard.press('Escape');await expect(page.locator('#subscription')).toHaveAttribute('data-phase','docked');
});

test('the visible newspaper hands off in place and both hinges reverse continuously',async({page})=>{
 await open(page);
 if(test.info().project.name==='reduced-motion')await page.locator('#motion-toggle').click();
 const compact=test.info().project.name!=='wide';
 if (compact) {
  const bag = page.locator('#instruments'), paper = page.locator('#newspaper');
  const openBag = paper.locator('[data-mobile-open-bag]');
  await page.evaluate(()=>scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
  await expect(openBag).toBeInViewport();
  await expect(bag).toBeHidden();
  await expect(page.locator('.site-footer')).toBeHidden();
  const unfold = page.getByRole('button',{name:'↑ 展开报纸',exact:true});
  for (const trigger of [unfold,page.locator('.mobile-folded-paper')]) {
    await openBag.press('Enter');
    await expect(unfold).toBeFocused();
    await expect(page.locator('.bag-mobile-canvas')).toBeInViewport();
    await expect(paper).toBeHidden();
    await trigger.click();
    await expect(paper).toBeFocused();
    await expect(paper.locator('.mast-title')).toBeInViewport();
    await expect(bag).toBeHidden();
  }
  return;
 }
 const flow=await page.locator('body').evaluate(n=>n.classList.contains('flow-paper'));
 const handoff=await page.locator('#journey').evaluate((n,fromFlow)=>(n as HTMLElement).offsetTop+(fromFlow?0:Number((n as HTMLElement).dataset.readingDistance)*.035),compact||flow);
 async function at(y:number){await page.evaluate(y=>scrollTo({top:y,behavior:'instant'}),y);await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));}
 await at(handoff-1);await expect(page.locator('#newspaper')).not.toHaveAttribute('inert','');
 const before=(await page.locator('#newspaper').boundingBox())!;
 await at(handoff+1);await expect(page.locator('#newspaper')).toHaveAttribute('inert','');await expect(page.locator('#folding')).toBeVisible();
 const after=(await page.locator('#folding .newspaper').first().boundingBox())!;
 for(const key of ['x','y','width','height'] as const)expect(Math.abs(after[key]-before[key]),key).toBeLessThan(3);
 await screenshot(page,'handoff');
 const first=compact?.08:flow?.14:.09,pause=compact?.135:flow?.20:.158,second=compact?.18:flow?.25:.22;
 await scene(page,first);
 const firstPose=await page.locator('#paper-object').getAttribute('style');
 // A late window.load rebuilds the panels while their source is already hidden.
 await page.evaluate(()=>dispatchEvent(new Event('load')));
 await expect(page.locator('#folding .newspaper').first()).toHaveCSS('visibility','visible');
 const firstAngle=await page.locator('.fold-panel.right').first().evaluate(n=>parseFloat(n.style.transform.slice(8)));
 expect(firstAngle).toBeLessThan(0);expect(firstAngle).toBeGreaterThan(-180);
 expect(await page.locator('.fold-row.lower').evaluate(n=>n.style.transform)).toBe('rotateX(0deg)');
 await scene(page,pause);expect(await page.locator('.fold-panel.right').first().evaluate(n=>n.style.transform)).toBe('rotateY(-180deg)');expect(await page.locator('.fold-row.lower').evaluate(n=>n.style.transform)).toBe('rotateX(0deg)');
 await scene(page,second);expect(await page.locator('.fold-panel.right').first().evaluate(n=>n.style.transform)).toBe('rotateY(-180deg)');
 const secondAngle=await page.locator('.fold-row.lower').evaluate(n=>parseFloat(n.style.transform.slice(8)));expect(secondAngle).toBeGreaterThan(0);expect(secondAngle).toBeLessThan(180);
 await scene(page,first);expect(await page.locator('#paper-object').getAttribute('style')).toBe(firstPose);
 await at(handoff-1);const reverse=(await page.locator('#newspaper').boundingBox())!;for(const key of ['x','y','width','height'] as const)expect(Math.abs(reverse[key]-before[key])).toBeLessThan(1);
 await scene(page,first);await page.setViewportSize(compact?{width:390,height:900}:{width:1440,height:860});
 await page.waitForTimeout(180);await expect.poll(async()=>Number(await page.locator('#stage').getAttribute('data-progress'))).toBeCloseTo(first,2);await expect(page.locator('#folding')).toBeVisible();
});

test('a long editorial scrolls directly into the full-sheet overview before folding',async({page})=>{
 test.skip(test.info().project.name!=='wide','Desktop newspaper overview');
 const result=browserJournal();
 const front=result.journal!.body!.editorial!.frontPage;
 for (let i=0;i<3;i++) front.paragraphs[i]='清晨先沿江岸看天际线，等亮处移到桥面再开始取景。'.repeat(7);
 const b=result.journal.weather;
 b.interpretation.risks=[{code:'heavy-rain',status:'future',text:'20–21 时雨势较大（最大 6.2 毫米/小时）',start:b.hours[20].start,end:b.hours[21].end}];
 const route=await open(page,'landscape',result);
 const paper=page.locator('#newspaper');
 await expect(paper.locator('.headline h2')).toHaveText(front.headline);
 await expect(paper.locator('.briefing-risk')).toContainText('6.2 毫米');
 await expect(paper.locator('.journal-dispatch p')).toHaveText(front.paragraphs);
 expect(await paper.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
 await expect(page.locator('body')).toHaveClass(/flow-paper/);
 const handoff=await page.locator('#journey').evaluate(n=>(n as HTMLElement).offsetTop);
 async function at(y:number){await page.evaluate(y=>scrollTo({top:y,behavior:'instant'}),y);await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));}
 await at(handoff-25);const reading=(await paper.boundingBox())!;
 await at(handoff);const before=(await paper.boundingBox())!;
 expect(reading.y-before.y).toBeCloseTo(25,0);
 const {height,width}=page.viewportSize()!;
 expect(before.y+before.height).toBeCloseTo(height-64,0);

 const sheet=page.locator('#folding');
 await page.mouse.move(60,height/2);
 await page.mouse.wheel(0,24);
 await expect(sheet).toBeVisible();
 await expect.poll(async()=>(await sheet.boundingBox())!.width).toBeLessThan(before.width-10);
 const firstHinge=page.locator('.fold-panel.right').first();
 const secondHinge=page.locator('.fold-row.lower');
 const expectFlat=async()=>{
  await expect(firstHinge).toHaveCSS('transform','matrix(1, 0, 0, 1, 0, 0)');
  await expect(secondHinge).toHaveCSS('transform','matrix(1, 0, 0, 1, 0, 0)');
 };
 await expectFlat();
 await scene(page,.04);const shrinking=(await sheet.boundingBox())!;
 await expectFlat();
 await scene(page,.09);const overview=(await sheet.boundingBox())!;
 await expectFlat();
 expect(overview.width).toBeLessThan(shrinking.width);
 expect(Math.abs(overview.height-before.height*overview.width/before.width)).toBeLessThan(1);
 expect(overview.x+overview.width/2).toBeCloseTo(width/2,0);
 expect(overview.y).toBeGreaterThan((await page.locator('.site-header').boundingBox())!.height);
 expect(overview.y+overview.height).toBeLessThan((await page.locator('#scroll-caption').boundingBox())!.y);
 await scene(page,.097);expect(await sheet.boundingBox()).toEqual(overview);
 await scene(page,.14);await expect(firstHinge).not.toHaveCSS('transform','matrix(1, 0, 0, 1, 0, 0)');
 await expect(secondHinge).toHaveCSS('transform','matrix(1, 0, 0, 1, 0, 0)');
 await scene(page,.09);expect(await sheet.boundingBox()).toEqual(overview);await expectFlat();
 await scene(page,.04);expect(await sheet.boundingBox()).toEqual(shrinking);
 await at(handoff);await expect(paper).not.toHaveAttribute('inert','');expect(await paper.boundingBox()).toEqual(before);

 await scene(page,.04);
 await route.update(browserJournal({edition:2,now:'2026-11-17T09:00:00+08:00'}));
 await expect(paper).toHaveAttribute('data-edition','synthetic-edition-2');
 await expect.poll(async()=>Number(await page.locator('#stage').getAttribute('data-progress'))).toBeCloseTo(.04,3);
 await expectFlat();

 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(page.locator('body')).toHaveClass(/static/);
 await expect(sheet).toBeHidden();
 await expect(paper).not.toHaveAttribute('inert','');
});

test('manual stays anchored through local paper wheel and both printed turns',async({page})=>{
 await open(page);await openBagObject(page,'handbook');await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
 const book=page.locator('#handbook'),anchor=(await book.boundingBox())!,scroll=await page.evaluate(()=>scrollY);
 for(const i of [1,2,1,0]){
  await page.locator(`#book-nav [data-genre="${i}"]`).click();
  await expect(page.locator('#turn-leaf')).toBeHidden();
  expect((await book.boundingBox())!.x).toBeCloseTo(anchor.x,1);expect(await page.evaluate(()=>scrollY)).toBe(scroll);
  const paper=page.locator(`#spreads>.spread[data-genre="${i}"]>.book-page`);
  for(const n of await paper.all())expect(await n.evaluate(n=>({scroll:n.scrollTop,content:n.scrollHeight,height:n.clientHeight}))).toEqual({scroll:0,content:await n.evaluate(n=>n.clientHeight),height:await n.evaluate(n=>n.clientHeight)});
 }
 const next=page.locator('#spreads > .spread').nth(1);
 await page.locator('#spreads').dispatchEvent('wheel',{deltaY:120});
 await expect(page.locator('#turn-leaf')).toBeHidden();await expect(next).toHaveAttribute('aria-hidden','false');
 const selectedUrl=page.url();await page.waitForTimeout(230);
 await page.locator('#spreads').dispatchEvent('wheel',{deltaY:120,ctrlKey:true});
 await page.locator('#spreads').dispatchEvent('wheel',{deltaX:180,deltaY:10});
 await expect(next).toHaveAttribute('aria-hidden','false');expect(page.url()).toBe(selectedUrl);
});

test('no-script reading keeps the hourly sources reachable from the printed edition',async({browser})=>{
 const result=browserJournal();
 const context=await browser.newContext({javaScriptEnabled:false,viewport:{width:1440,height:900}});
 try{
  const page=await context.newPage();
  await page.setContent(browserJournalHtml(result));
  const raw=page.locator('noscript .sources-static');
  await expect(raw.locator('details[id^="hour-"]')).toHaveCount(24);
  for(let h=0;h<24;h++)await expect(page.locator(`#hour-${h}`)).toHaveCount(1);
  await raw.locator('#hour-0 > summary').click();
  await raw.locator('#hour-0 > details').filter({has:page.getByText('参考 AQI',{exact:true})}).locator('summary').click();
  await expect(raw.locator('#hour-0')).toContainText('参考 AQI');
 }finally{await context.close();}
});

test('changing location folds the reading copy back into the mailbox',async({page})=>{
 await open(page);
 const reduced=await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
 await page.locator('.header-location').click();
 const returning=page.locator('.delivery.returning');
 if(!reduced){
  await expect(returning.locator('.delivery-sheet .fold-panel')).toHaveCount(4);
  await expect(returning.locator('.delivery-stage')).toHaveAttribute('inert','');
  await expect(returning.locator('.mailbox .delivery-packet')).toBeHidden();
 }
 await expect(returning).toHaveCount(0);
 await expect(page.locator('#newspaper')).toHaveCount(0);
 await expect(page.getByRole('searchbox',{name:'投递地点'})).toBeEditable();
 await expect(page.locator('.mailbox .delivery-packet')).toBeVisible();
 await expect(page.locator('.delivery-sheet')).toHaveCount(0);
});

test('late place responses are ignored and failed refreshes preserve the open handbook',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const initial=browserJournal();const location=initial.journal!.location;
 const second=await routeLocations(page,location);
 await open(page,'landscape',initial);await readInstruments(page);
 let release!:()=>void;const held=new Promise<void>(done=>{release=done;});let started=false;
 await page.route('**/api/briefing?*',async route=>{
  if(new URL(route.request().url()).searchParams.get('place')!==second.id)return route.fallback();
  started=true;await held;
  await route.fulfill({status:503,json:{journal:null,error:{code:'BRIEFING_UNAVAILABLE',message:'第二个地点的延迟响应'}}}).catch(()=>{});
 });
 async function select(query:string){
  await page.getByRole('button',{name:'选择拍摄地点'}).click();
  await expect(page.locator('.delivery.returning')).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'日刊投递登记单'})).toBeVisible();
  await expect(page.locator('.mailbox')).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByRole('searchbox',{name:'投递地点'}).fill(query);
  await page.locator('.results button').click();
 }
 await select('北京');await expect.poll(()=>started).toBe(true);await expect(page.locator('#newspaper')).toHaveCount(0);
 await select('上海');await expect(page.locator('.delivery')).toHaveCount(0);await expect(page.locator('#newspaper')).toContainText(location.name);await expect(page.locator('#newspaper .masthead')).toBeInViewport();release();
 await expect(page.locator('section[role="alert"]')).toHaveCount(0);
 await openBagObject(page,'handbook');
 let refreshFailed=true;
 await page.route('**/api/briefing?*',route=>refreshFailed ? route.fulfill({status:502,contentType:'text/html',body:'<html>Bad gateway</html>'}) : route.fallback());
 await page.clock.setFixedTime(new Date(Date.parse(initial.journal!.projectedAt)+61_000));
 await page.evaluate(()=>{dispatchEvent(new Event('scroll'));dispatchEvent(new Event('focus'));});
 const notice=page.getByRole('status').filter({hasText:'简报更新失败'});
 await expect(notice).toBeVisible();
 await expect(notice.locator('time')).toHaveAttribute('datetime',initial.journal.projectedAt);
 await expect(page.locator('#newspaper')).toContainText(location.name);
 await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
 refreshFailed=false;
 await page.clock.setFixedTime(new Date(Date.parse(initial.journal!.projectedAt)+66_000));
 await page.evaluate(()=>dispatchEvent(new Event('focus')));
 await expect(notice).toHaveCount(0);
 await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
 await page.keyboard.press('Escape');
 await expect(page.locator('#peer-reader')).toBeHidden();
 refreshFailed=true;
 await page.clock.setFixedTime(new Date(Date.parse(initial.journal!.projectedAt)+127_000));
 await page.evaluate(()=>dispatchEvent(new Event('focus')));
 await expect(notice).toBeVisible();
 refreshFailed=false;
 await page.getByRole('button',{name:'重新读取',exact:true}).click();
 await expect(notice).toHaveCount(0);
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 expect(errors).toEqual([]);
});

test('shared minute checks pause when hidden and open the next Shanghai date at midnight',async({page})=>{
 const now='2026-11-17T23:56:30+08:00';
 const today=browserJournal({now}), tomorrow=browserJournal({date:'2026-11-18',now:'2026-11-18T00:00:00+08:00',status:'data-only'});
 const place=today.journal!.location.id;
 await page.clock.install({time:new Date(Date.parse(now)-1000)});
 await page.clock.pauseAt(new Date(now));
 await page.addInitScript(place=>localStorage.setItem('hikari-daily.preferences.v1',JSON.stringify({place,genre:'landscape'})),place);
 let calls=0,visits=0;
 await page.route('**/api/journal/visit',route=>{visits++;return route.fulfill({json:{data:{registered:true},error:null}});});
 await page.route('**/api/briefing?*',async route=>{
  const current=await page.evaluate(()=>Date.now());
  const result=current<Date.parse('2026-11-18T00:00:00+08:00')?today:tomorrow;
  calls++;await route.fulfill({status:result.status,json:{error:result.error,journal:result.journal}});
 });
 await page.goto('/');await expect(page.locator('#newspaper .dateline')).toContainText('2026-11-17');
 async function visibility(value:string){await page.evaluate(value=>{Object.defineProperty(document,'visibilityState',{configurable:true,value});document.dispatchEvent(new Event('visibilitychange'));},value);}
 await visibility('hidden');await page.clock.runFor(120_000);expect(calls).toBe(1);
 await visibility('visible');await expect.poll(()=>calls).toBe(2);
 await page.clock.runFor(60_000);await expect.poll(()=>calls).toBe(3);
 await page.clock.runFor(30_000);await expect(page.locator('#newspaper .dateline')).toContainText('2026-11-18');
 await expect(page.locator('#spreads > .spread').first()).toContainText('2026-11-18');
 expect(visits).toBe(1);
});

test('24-column hourly matrix uses projected time, readable marks, plain details and a sticky keyboard scroll region',async({page})=>{
 if(test.info().project.name==='wide')await page.setViewportSize({width:1440,height:900});
 const result=browserJournal({now:'2026-11-17T09:30:00+08:00'}),b=result.journal.weather;
 b.hours[10].risks=[{code:'strong-wind',start:b.hours[10].start,end:b.hours[10].end,message:'raw-secret-risk',sourceIds:['raw-secret-id']}];
 b.hours[23].risks=[{code:'strong-wind',start:b.hours[23].start,end:b.hours[23].end,message:'raw-secret-risk',sourceIds:['raw-secret-id']}];
 for(const hour of [10,23])updateHourReading(result.journal,hour);
 JournalReadEnvelopeSchema.parse({journal:result.journal,error:result.error});
 await openBrowserJournal(page,result);
 await expect(page.locator('#newspaper .sky-timeline .tl-now')).toHaveAttribute('title','现在 09:30');await readInstruments(page);
 const dial=page.locator('#hour-dial');await dial.focus();await dial.press('End');
 const trigger=page.locator('.hour-details');await trigger.focus();await trigger.press('Enter');
 const table=page.locator('.hours-matrix'),region=page.locator('.hours-scroll'),dialog=page.locator('#detail');
 await expect(table.locator('caption')).toHaveText('今天24小时的天气和光线');
 await expect(table.locator('thead th[scope="col"]')).toHaveCount(25);
 await expect(table.locator('thead button')).toHaveCount(24);
 for(const metric of ['sky','temperature','rain','wind','light'])await expect(table.locator(`[data-metric="${metric}"] td`)).toHaveCount(24);
 await expect(table.locator('[aria-current="time"]')).toHaveAttribute('data-hour','9');
 await expect(table.locator('[data-hour="9"] .hour-now')).toHaveText('现在');
 await expect(table.locator('[data-hour="9"] .hour-recommendation')).toHaveAttribute('title','主推时段 · 风光、人像、街拍');
 await expect(table.locator('[data-hour="10"] .hour-risk')).toHaveAttribute('title','风很大');
 await expect(table.locator('thead .hour-past')).toHaveCount(9);
 await expect(table.locator('thead .hour-selected')).toHaveAttribute('data-hour','23');
 await expect(page.locator('#detail-body')).toContainText(`${result.journal.localDate} · 北京时间 · 天气为预报，光线为推算`);
 const text=await table.innerText();expect(text).not.toMatch(BANNED);expect(text).not.toMatch(/raw-secret|open-meteo|有效 ·|对比来源|来源分歧/);
 await expect(region).toHaveAttribute('tabindex','0');await expect(region).toHaveAttribute('aria-label','今天24小时的天气和光线');
 expect(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
 if(test.info().project.name==='wide'){
  expect(await region.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
  await expect(table.locator('thead th[data-hour="0"]')).toBeInViewport();
  await expect(table.locator('thead th[data-hour="23"]')).toBeInViewport();
 }
 await region.focus();await expect(region).toBeFocused();
 const first=table.locator('tbody th').first(),before=(await first.boundingBox())!.x;
 if(test.info().project.name!=='wide')await page.keyboard.press('ArrowRight');
 const keyboardLeft=await region.evaluate(n=>n.scrollLeft);
 if(test.info().project.name!=='wide')await region.evaluate(n=>n.scrollTo({left:n.scrollWidth,behavior:'instant'}));
 const after=(await first.boundingBox())!.x;expect(Math.abs(after-before)).toBeLessThan(1);
 const contrast=await table.locator('tbody td.hour-past').evaluateAll(nodes=>{
  const luminance=(rgb:string)=>{const c=rgb.match(/[\d.]+/g)!.slice(0,3).map(Number).map(v=>{const x=v/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return c[0]*.2126+c[1]*.7152+c[2]*.0722;};
  return nodes.map(n=>{const fg=luminance(getComputedStyle(n).color),bg=luminance(getComputedStyle(n.closest('table')!).backgroundColor);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);});
 });expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5);
 await mkdir(shots,{recursive:true});
 await writeFile(`${shots}/${test.info().project.name}-t04-geometry.json`,JSON.stringify({stickyBefore:before,stickyAfter:after,keyboardScrollLeft:keyboardLeft,minimumPastTextContrast:Math.min(...contrast),region:await region.evaluate(n=>({width:n.clientWidth,scrollWidth:n.scrollWidth})),dialog:await dialog.evaluate(n=>({height:n.clientHeight,scrollHeight:n.scrollHeight}))},null,2));
 await expect(table.locator('td .hour-recommendation,td .hour-risk,details')).toHaveCount(0);
 const button=table.locator('[data-hour="9"] .hour-open'),reading=page.locator('#hour-reading');
 const selected=await dial.getAttribute('aria-valuenow');
 await button.press('Enter');
 await expect(reading.locator('h3')).toHaveText('09:00');
 await expect(reading).toContainText(`${result.journal.location.name} · 北京时间`);
 await expect(reading.locator('.hour-note')).toContainText('晴空下，阳光直落');
 await expect(reading.locator('.hour-meta')).toContainText('云量 20%');
 expect(await reading.innerText()).not.toMatch(BANNED);
 expect(await reading.innerText()).not.toMatch(/raw-secret|open-meteo|data-field|对比来源|有效 ·/);
 await button.press('ArrowRight');
 await expect(reading.locator('h3')).toHaveText('10:00');
 await expect(table.locator('rect.hour-selected')).toHaveAttribute('x','10');
 await expect(dial).toHaveAttribute('aria-valuenow',selected!);
 const lens=page.locator('.hour-loupe');
 const dialogBounds=await dialog.boundingBox();
 const tableBounds=await table.boundingBox();
 const lensY=()=>lens.evaluate(el=>el.getBoundingClientRect().top-el.parentElement!.getBoundingClientRect().top);
 const baseline=await lensY();
 const box=(await lens.boundingBox())!;
 const target=(await table.locator('[data-hour="11"]').boundingBox())!;
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
 await page.mouse.down();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2-10);
 expect((await lensY())-baseline).toBeCloseTo(-10,0);
 await expect(reading.locator('h3')).toHaveText('10:00');
 await page.mouse.move(target.x+target.width/2+5,box.y+box.height/2+40,{steps:5});
 expect((await lensY())-baseline).toBeCloseTo(14,0);
 await expect(reading.locator('h3')).toHaveText('11:00');
 expect(await dialog.boundingBox()).toEqual(dialogBounds);
 expect(await table.boundingBox()).toEqual(tableBounds);
 await page.mouse.up();
 await expect(table.locator('th.hour-selected')).toHaveAttribute('data-hour','11');
 await expect(table.locator('[aria-current="time"]')).toHaveAttribute('data-hour','9');
 await expect.poll(async()=>Math.abs((await lens.boundingBox())!.x+box.width/2-target.x-target.width/2)).toBeLessThan(1);
 await expect.poll(async()=>Math.abs((await lensY())-baseline)).toBeLessThan(.1);
 await screenshot(page,'hour-loupe');
 if(test.info().project.name==='narrow'){
  const client=await page.context().newCDPSession(page);
  const start=(await lens.boundingBox())!,bounds=(await region.boundingBox())!;
  const y=start.y+start.height/2;
  await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start.x+start.width/2,y}]});
  await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:bounds.x+bounds.width-8,y:y-12}]});
  await expect(reading.locator('h3')).toHaveText('23:00');
  expect((await lensY())-baseline).toBeCloseTo(-12,0);
  await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect.poll(async()=>Math.abs((await lensY())-baseline)).toBeLessThan(.1);
  await client.detach();
 }
 await page.keyboard.press('Home');
 await expect(reading.locator('h3')).toHaveText('00:00');
 await page.keyboard.press('End');
 await expect(reading.locator('h3')).toHaveText('23:00');
 await page.keyboard.press('Escape');await expect(trigger).toBeFocused();
});

test('physical handbook keeps its shell and correct double-sided leaf at print scale',async({page})=>{
 await open(page);await openBagObject(page,'handbook');await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
 await expect(page.locator('#book-cover')).toBeAttached();
 const surfaces=await page.locator('.paper-stack').evaluateAll(ns=>ns.map(n=>({clipped:!!n.closest('#spreads'),shadow:getComputedStyle(n).boxShadow})));
 expect(surfaces).toHaveLength(2);for(const n of surfaces){expect(n.clipped).toBe(false);expect(n.shadow).not.toBe('none');}
 const reader=page.locator('#peer-reader');
 const spreads=reader.locator('#spreads > .spread');
 const first=spreads.nth(0),next=spreads.nth(1);
 const leaf=reader.locator('#turn-leaf');
 async function turn(forward:boolean){
  const button=reader.getByRole('button',{name:(forward?'下一':'上一')+(test.info().project.name==='wide'?'对开':'页'),exact:true});
  if(test.info().project.name==='reduced-motion'){await button.click();await expect(leaf).toBeHidden();return;}
  // The real click starts the animation synchronously. Pause in the first
  // mutation callback so slow machines inspect the same intermediate frame.
  const sampleTime=test.info().project.name==='wide'?210:170;
  await leaf.evaluate((node,sampleTime)=>{
   const observer=new MutationObserver(()=>{
    const animation=node.getAnimations()[0];
    if(!animation)return;
    observer.disconnect();animation.pause();animation.currentTime=sampleTime;
   });
   observer.observe(node,{attributes:true,attributeFilter:['style']});
  },sampleTime);
  await button.click();
  await expect(leaf).toBeVisible();
  await expect.poll(()=>leaf.evaluate(node=>node.getAnimations()[0]?.playState)).toBe('paused');
  if(test.info().project.name==='wide'){
   const front=leaf.locator('.leaf-front > .book-page');
   const back=leaf.locator('.leaf-back > .book-page');
   const originalFront=first.locator('.book-page').last();
   const originalBack=next.locator('.book-page').first();
   const size=(node:HTMLElement)=>({width:node.offsetWidth,height:node.offsetHeight});
   expect(await first.evaluate(size)).toEqual({width:920,height:610});
   expect(await leaf.evaluate(size)).toEqual({width:460,height:610});
   // The desktop reader zoom rounds the upper and lower borders to device pixels.
   // The printed faces must keep the dimensions of their corresponding resting pages.
   expect(await front.evaluate(size)).toEqual(await originalFront.evaluate(size));
   expect(await back.evaluate(size)).toEqual(await originalBack.evaluate(size));
   expect(await front.textContent()).toBe(await originalFront.textContent());
   expect(await back.textContent()).toBe(await originalBack.textContent());
  }else{
   expect(await leaf.evaluate(n=>[n.clientWidth,n.clientHeight])).toEqual(await reader.locator('#spreads').evaluate(n=>[n.clientWidth,n.clientHeight]));
   expect(await leaf.locator('.leaf-front > .spread > .book-page').count()).toBe(1);
   expect(await leaf.locator('.leaf-front > .spread').textContent()).toBe(await first.textContent());
   expect(await leaf.locator('.leaf-back > .spread').textContent()).toBe(await next.textContent());
   expect(await leaf.evaluate(n=>getComputedStyle(n).transformOrigin)).toMatch(/^0px /);
  }
  expect(await leaf.locator('button,a').evaluateAll(ns=>ns.every(n=>(n as HTMLElement).tabIndex===-1&&!!n.closest('[inert]')))).toBe(true);
  await leaf.evaluate(n=>n.getAnimations()[0].play());
  await expect(leaf).toBeHidden();
 }
 await turn(true);await expect(next).toHaveAttribute('aria-hidden','false');
 const genre=await next.getAttribute('data-genre');
 await expect(reader.locator(`#book-nav [data-genre="${genre}"]`)).toHaveAttribute('aria-current','');
 await turn(false);await expect(first).toHaveAttribute('aria-hidden','false');
});

function portraitJournal() {
  const result = browserJournal();
  const journal = result.journal!, timeline = journal.body!.timeline;
  const instant = (clock: string) => journal.localDate + 'T' + clock + ':00.000+08:00';
  journal.observer.solar.sunrise = instant('06:50');
  journal.observer.solar.occurrences!.sunrise = [instant('06:50')];
  const original = timeline.windows.find(w => w.genre === 'landscape' && w.status === 'ongoing')!;
  const adjacent = {...original, id: 'synthetic-adjacent', range: {start:instant('06:25'),end:instant('08:00')},
    remainingRange:null, remainingMinutes:0, selection:'record' as const, status:'past' as const};
  original.range = {start: instant('08:00'), end: instant('12:00')};
  original.remainingRange = original.range;
  original.remainingMinutes = 240;
  timeline.windows.push(adjacent);
  const short = timeline.windows.find(w => w.genre === 'street' && w.status === 'past')!;
  short.range = {start:instant('06:25'), end:instant('06:35')};
  for (const w of [short, adjacent, original]) w.segments = [{...w.segments![0], range:w.range}];
  journal.projection!.windows = timeline.windows;
  return result;
}

async function captureIos(page: Page, name: string) {
  if (page.viewportSize()?.width === 390) await page.screenshot({
    path: '/tmp/hikari-ios-fix-' + name + '.png', style: 'nextjs-portal {visibility:hidden!important}',
  });
}

for (const [width, height] of [[360,640], [375,667], [390,844], [430,932]]) {
 test(`portrait paper, instruments and readers at ${width}×${height}`, async ({page}, info) => {
  test.skip(info.project.name !== 'narrow', 'Portrait touch viewport matrix');
  await page.setViewportSize({width,height});
  const result = portraitJournal();
  const sun = result.journal!.body!.sunset;
  const frame = result.journal!.modelDetails!.sunset.sequence[0];
  sun.peak = {score:.7,azimuthRange:[250,280],elevationRange:[5,20],pressureHpa:500,frameId:frame.id,at:frame.at,level:4,frameScore:.6};
  await page.route('**/api/workspace/auth/session', route => route.fulfill({json:{data:{id:'mobile-photo',username:'摄影师',email:'photo@example.com'},error:null}}));
  await page.route('**/api/workspace/model', route => route.fulfill({json:{data:{configured:false,version:0},error:null}}));
  await open(page,'landscape',result);
  await expect(page.locator('body')).toHaveClass(/mobile-portrait/);
  const fits = () => page.evaluate(() => [document.documentElement,document.body].every(n => n.scrollWidth <= innerWidth));
  expect(await fits()).toBe(true);
  const toolbar = page.locator('.site-header');
  await expect(toolbar).toHaveCSS('position','relative');
  expect((await toolbar.boundingBox())!.height).toBe(54);
  for (const selector of ['.brand','.header-location','#motion-toggle','.header-account']) {
    const box = (await toolbar.locator(selector).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(54);
  }
  const paper = page.locator('#newspaper');
  const bars = await paper.locator('.tl-opp-bar').count();
  for (const key of ['morning','daytime','evening']) {
    const tab=paper.locator(`[data-paper-period="${key}"]`);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-pressed','true');
    const visibleBars=paper.locator('.tl-opp-bar:visible');
    await expect(paper.locator('.tl-opp-mobile-chips')).toHaveCount(0);
    await expect(paper.locator('.tl-opp-bar')).toHaveCount(bars);
    if (!await visibleBars.count()) { await expect(paper.locator('.tl-period-empty')).toBeVisible(); continue; }
    for (const row of await paper.locator('.tl-opp-row:visible').all()) {
      const marks = row.locator('.tl-opp-coords[aria-hidden=true] span');
      expect(await marks.count()).toBeGreaterThan(0);
      const rowBars = row.locator('.tl-opp-bar:visible');
      if (await rowBars.count() === 1) {
        const bar = rowBars.first(), clock = (await bar.getAttribute('data-clock'))!;
        const span = await bar.evaluate(n=>parseFloat(n.style.width));
        await expect(marks).toHaveText(span >= 28 ? clock.split('–') : [clock]);
      }
      const bounds = (await row.boundingBox())!;
      let right = bounds.x;
      for (const mark of await marks.all()) {
        const box = (await mark.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(right - .1);
        expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width + .1);
        right = box.x + box.width;
      }
    }
    const targets = key === 'morning' ? ['06:25–08:00','08:00–12:00','06:25–06:35'] : [await visibleBars.first().getAttribute('data-clock')];
    if (key === 'morning') {
      const seam = paper.locator('.tl-opp-row').filter({has:page.locator('[data-clock="06:25–08:00"]')});
      await expect(seam.locator('.tl-opp-bar:visible')).toHaveCount(2);
      await expect(seam.locator('.tl-opp-coords span')).toHaveText(['06:25','08:00','12:00']);
      await expect(paper.locator('.tl-opp-coords span').filter({hasText:'06:25–06:35'})).toHaveCount(1);
      await paper.locator('.journal-timeline').evaluate(n=>n.scrollIntoView({block:'start',behavior:'instant'}));
      await captureIos(page,'timeline');
    }
    for (const clock of targets) {
      const bar = paper.locator(`.tl-opp-bar:visible[data-clock="${clock}"]`).first();
      await bar.tap();
      await expect(page.locator('#detail')).toBeVisible();
      await page.locator('#close-detail').tap();
      await expect(bar).toBeFocused();
      await expect(bar).toHaveCSS('outline-style','none');
      if (clock === '06:25–06:35') {
        expect(await bar.evaluate(n=>Math.round(parseFloat(getComputedStyle(n,'::after').width)))).toBeGreaterThanOrEqual(44);
        const label = paper.locator('.tl-opp-coords span').filter({hasText:clock});
        const box = (await label.boundingBox())!;
        await page.touchscreen.tap(box.x + 3, box.y + box.height / 2);
        await expect(page.locator('#detail')).toBeVisible();
        await page.locator('#close-detail').tap();
        await expect(bar).toBeFocused();
      }
    }
  }
  const order = await paper.locator('.journal-dispatch,.journal-atlas>section,.journal-book-guide').evaluateAll(nodes =>
    nodes.sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top).map(n=>n.querySelector('h3')!.textContent));
  expect(order).toEqual(['今日总编手记','今日光线','晚霞观察','外拍手册导览']);
  const compass = (await paper.locator('.sunset-compass').boundingBox())!;
  const elevation = (await paper.locator('.sunset-elevation').boundingBox())!;
  expect(compass.x + compass.width).toBeLessThanOrEqual(elevation.x);
  expect(elevation.x + elevation.width).toBeLessThan(width);
  expect(compass.y + compass.height).toBeCloseTo(elevation.y + elevation.height,0);
  await paper.locator('[data-mobile-open-bag]').click();
  await expect(page.locator('.mobile-unfold-trigger')).toBeFocused();
  const canvas=page.locator('.bag-mobile-canvas');
  await expect(canvas).toBeInViewport({ratio:.95});
  expect(await toolbar.evaluate(n=>n.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
  expect(await page.locator('#spreads > .journal-spread').count()).toBeGreaterThanOrEqual(9);
  const footer = page.locator('.site-footer');
  await expect(footer).toBeVisible();
  expect(await footer.evaluate(n=>Math.abs(document.documentElement.scrollHeight - scrollY - n.getBoundingClientRect().bottom))).toBeLessThanOrEqual(24);
  await expect(page.locator('#folding')).toBeEmpty();
  const pulls=await canvas.locator('.planner-pull,.handbook-pull,.subscription-pull').evaluateAll(nodes=>nodes.map(n=>{
    const r=n.getBoundingClientRect();
    return {width:r.width,height:r.height,left:r.left,right:r.right,top:r.top,bottom:r.bottom,
      hit:n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))};
  }));
  expect(pulls).toHaveLength(3);
  pulls.forEach((a,i)=>{
    expect(a.hit).toBe(true);expect(Math.min(a.width,a.height)).toBeGreaterThanOrEqual(44);
    expect(a.left).toBeGreaterThanOrEqual(0);expect(a.right).toBeLessThanOrEqual(width);
    for (const b of pulls.slice(i+1)) expect(Math.max(a.left-b.right,b.left-a.right,a.top-b.bottom,b.top-a.bottom)).toBeGreaterThanOrEqual(8);
  });
  const cells=page.locator('.bag-mobile-readouts button');
  const boxes=await cells.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
  expect(boxes).toHaveLength(4);expect(boxes[0].y).toBe(boxes[1].y);expect(boxes[0].x).toBe(boxes[2].x);expect(boxes[2].y).toBeGreaterThan(boxes[0].y);
  await cells.first().click();await expect(page.locator('#detail h2')).toHaveText('风');
  await page.locator('#close-detail').click();await expect(cells.first()).toBeFocused();
  const sunCell = cells.filter({hasText:'太阳位置'}), close = page.locator('#close-detail');
  await page.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
  await captureIos(page,'watch-footer');
  await sunCell.tap();
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS('outline-style','none');
  await captureIos(page,'detail-open');
  await close.tap();
  await expect(sunCell).toBeFocused();
  await expect(sunCell).toHaveCSS('outline-style','none');
  await captureIos(page,'readout-closed');
  await page.keyboard.press('Tab');
  await expect(page.locator('html')).toHaveAttribute('data-input-modality','keyboard');
  await expect(page.locator(':focus')).toHaveCSS('outline-style','solid');
  const dial=page.locator('#hour-dial');
  for (const surface of [dial,page.locator('.watch-case')]) {
    const box = (await surface.boundingBox())!;
    expect(Math.abs(box.width-box.height)).toBeLessThanOrEqual(1);
  }
  await dial.press('End');
  await expect(cells.first().locator('strong')).toHaveText(result.journal.weather.interpretation.hours[23].wind.label);
  await dial.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  const gesture = await page.context().newCDPSession(page);
  const dialBox=(await dial.boundingBox())!, x=dialBox.x+dialBox.width/2,y=dialBox.y+dialBox.height/2;
  const before=await page.evaluate(()=>scrollY);
  await gesture.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  for (const delta of [10,30,55,80]) await gesture.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+delta}]});
  await expect.poll(()=>page.evaluate(()=>scrollY)).toBeLessThan(before-10);
  // Subscribe while the finger is still down, after native scrolling has begun.
  const scrolled = page.evaluate(()=>new Promise<void>(resolve=>document.addEventListener('scrollend',()=>resolve(),{once:true})));
  await gesture.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await scrolled;
  await expect(dial).toHaveAttribute('aria-valuenow','23');
  await dial.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  const ring=(await dial.boundingBox())!;
  const arc = async (radius: number, hours: number[]) => {
    const top = await page.evaluate(()=>scrollY);
    for (const [index,h] of hours.entries()) {
      const theta = h * Math.PI / 12;
      const x = ring.x + ring.width * (.5 + radius * Math.sin(theta));
      const y = ring.y + ring.height * (.5 - radius * Math.cos(theta));
      await gesture.send('Input.dispatchTouchEvent',{type:index ? 'touchMove' : 'touchStart',touchPoints:[{x,y}]});
      await expect(dial).toHaveAttribute('aria-valuenow',String(h));
      await expect(dial).toHaveClass(/dragging/);
    }
    await gesture.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await expect(dial).not.toHaveClass(/dragging/);
    expect(await page.evaluate(()=>scrollY)).toBe(top);
  };
  await arc(.35,[6,8,10,12,14,16,18]);
  await arc(.17,[18,16,14,12,10,8,6,8,10,12]);
  await gesture.detach();
  await page.locator('.hour-details').click();
  const region=page.locator('.hours-scroll');
  expect(await region.evaluate(n=>n.scrollLeft)).toBeGreaterThan(400);
  await page.locator('[data-jump-hour="00"]').click();await expect.poll(()=>region.evaluate(n=>n.scrollLeft)).toBeLessThan(3);
  await page.locator('[data-jump-hour="selected"]').click();await expect.poll(()=>region.evaluate(n=>n.scrollLeft)).toBeGreaterThan(400);
  await page.locator('#close-detail').click();
  await page.locator('#now-hour').click();await expect(dial).toHaveAttribute('aria-valuenow','8');
  await page.locator('.subscription-pull').click();
  await expect(page.locator('.mobile-peer-top h2')).toBeFocused();
  await page.locator('.mobile-peer-top button').click();await expect(page.locator('.subscription-pull')).toBeFocused();
  await page.locator('.mobile-folded-paper').click();
  await expect(paper.locator('.mast-title')).toBeInViewport();
  await paper.locator('[data-detail="timeline"]').click();
  const toggle=page.locator('#detail .detail-toc-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await toggle.click();await page.locator('#detail .detail-toc-link').last().click();
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await page.locator('#close-detail').click();
  await toolbar.getByRole('button',{name:'账户菜单'}).click();
  await page.getByRole('button',{name:'账户设置'}).click();
  const account=page.locator('.workspace-account-dialog');
  await expect(account.locator('.account-entry').first()).toHaveCSS('flex-direction','column');
  await account.getByRole('button',{name:'模型',exact:true}).click();
  await expect(account.locator('input').first()).toHaveCSS('font-size','16px');
  expect(await fits()).toBe(true);
 });
}

test('portrait projection restores the day and fits tablet and desktop widths', async ({page}, info)=>{
 test.skip(info.project.name !== 'narrow','Exercise live breakpoint changes once');
 await open(page);
 const paper=page.locator('#newspaper');
 await paper.locator('[data-paper-period="evening"]').click();
 for (const width of [768,900,1023,1024,1440]) {
  await page.setViewportSize({width,height:900});
  await expect(page.locator('body')).not.toHaveClass(/mobile-portrait/);
  await expect(page.locator('.site-header.daily-header')).toHaveCSS('position','fixed');
  await expect(paper.locator('.tl-opp-coords')).toHaveCount(0);
  await expect(paper.locator('.tl-opp-bar[hidden]')).toHaveCount(0);
  await expect(paper.locator('.tl-ticks span')).toHaveText(['00','06','12','18','24']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect(paper.locator('.tl-period-bar')).toBeHidden();
 }
 await page.setViewportSize({width:390,height:844});
 await expect(page.locator('body')).toHaveClass(/mobile-portrait/);
 await expect(paper.locator('[data-paper-period="evening"]')).toHaveAttribute('aria-pressed','true');
});

test('tablet matrix keeps touch-size hours and scrolls within the sheet', async ({page},info)=>{
 test.skip(info.project.name!=='wide','Check tablet and desktop in a single browser');
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.setViewportSize({width:820,height:900});
 await openBrowserJournal(page);
 await readInstruments(page);
 const trigger=page.locator('.hour-details');
 await trigger.press('Enter');
 const matrix=page.locator('.hours-matrix'),scroll=page.locator('.hours-scroll');
 await expect(matrix.locator('.hour-open')).toHaveCount(24);
 for(const button of await matrix.locator('.hour-open').all()){
  const {width,height}=(await button.boundingBox())!;
  expect(width).toBeGreaterThanOrEqual(44);expect(height).toBeGreaterThanOrEqual(44);
 }
 await expect(matrix.locator('thead th').first()).toHaveCSS('position','sticky');
 await expect(page.locator('.hours-mobile-instruction')).toBeVisible();
 await page.locator('[data-jump-hour="18"]').click();
 expect(await scroll.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0);
 expect(await page.locator('#detail').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await page.setViewportSize({width:1440,height:900});
 await expect(page.locator('.hours-mobile-instruction')).toBeHidden();
 expect(await scroll.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});
