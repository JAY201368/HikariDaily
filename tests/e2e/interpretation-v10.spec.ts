import { mkdir } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { browserJournal, openBrowserJournal } from '../fixtures/shared-journal-browser';

async function captureNewspaper(page: Page, state: string) {
  if (!process.env.HIKARI_T02_CAPTURE) return;
  const directory = 'temp/stage05-t02-desktop';
  await mkdir(directory, { recursive: true });
  const footer = page.locator('#newspaper .paper-footer');
  if (await footer.evaluate(node => node.getBoundingClientRect().bottom > innerHeight - 25)) {
    await footer.evaluate(node => scrollBy({ top: node.getBoundingClientRect().bottom - innerHeight + 35, behavior: 'instant' }));
  }
  await expect(footer).toBeInViewport();
  await expect(page.locator('#newspaper .sky-timeline')).toBeInViewport();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.screenshot({
    path: `${directory}/newspaper-${state}-1440x900.png`,
    animations: 'disabled',
    style: 'nextjs-portal { visibility: hidden !important; }',
  });
}

test('shared edition has three columns, aligned tracks, real sunset and window keyboard navigation', async ({ page }) => {
  await page.setViewportSize({width:1440,height:900});
  const result=browserJournal();const route=await openBrowserJournal(page,result);
  await expect(page.locator('#newspaper .headline h2')).toHaveText(result.journal!.body!.headline.short);
  await expect(page.locator('#newspaper .journal-columns>.column-title')).toHaveCount(0);
  await expect(page.locator('#newspaper .journal-columns>section')).toHaveCount(3);
  await expect(page.locator('#newspaper .column-title')).toHaveText(['今日光线','拍摄提案','晚霞观察']);
  const geometry=await page.locator('#newspaper').evaluate(node=>({width:node.clientWidth,scroll:node.scrollWidth,columns:getComputedStyle(node.querySelector('.journal-columns')!).gridTemplateColumns}));
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.width+1);expect(geometry.columns.split(' ')).toHaveLength(3);
  const newspaper=page.locator('#newspaper');
  await expect(newspaper.locator('.sky-timeline + .tl-opportunities')).toBeVisible();
  await expect(newspaper.locator('.tl-opp-bar')).toHaveCount(result.journal!.body!.timeline.windows.length);
  await expect(newspaper.locator('.sky-timeline .tl-opp-bar')).toHaveCount(0);
  await expect(newspaper.locator('.tl-solar-callout')).toHaveCount(4);
  await expect(newspaper.locator('.tl-legend')).toContainText('表盘选时');
  await expect(newspaper.locator('.light-mini-table .light-night')).toHaveCount(1);
  await expect(newspaper.locator('.weather-box-metrics dt')).toHaveText(['风况','远景','空气']);
  await expect(newspaper.locator('.genre-trigger')).toHaveText(['风光','人像','街拍']);
  await expect(newspaper.locator('.genre-summary .state-pill').first()).toHaveCSS('color','rgb(61, 99, 71)');
  const tracks=await newspaper.locator('.tl-light,.tl-sky,.tl-ticks,.tl-opp-row').evaluateAll(nodes=>nodes.map(node=>{
    const {left,right}=node.getBoundingClientRect();return {left,right};
  }));
  for(const track of tracks)expect(track).toEqual(tracks[0]);
  const tickHeights=await newspaper.locator('.tl-ticks span').evaluateAll(nodes=>nodes.map(node=>node.clientHeight));
  expect(new Set(tickHeights).size).toBe(1);

  await captureNewspaper(page,'active');
  const window= newspaper.locator('.tl-opp-bar').first();
  await window.focus();await page.keyboard.press('Enter');
  await expect(page.locator('#detail')).toBeVisible();await expect(page.locator('#detail-body')).toContainText('预报时段与粒度');
  await page.keyboard.press('Escape');await expect(window).toBeFocused();
  const card = newspaper.locator('.journal-window').first();
  await card.focus();await page.keyboard.press('Enter');
  await expect(page.locator('#detail')).toBeVisible();
  await route.update(browserJournal({edition:2,now:'2026-11-17T00:02:00Z'}));
  await expect(page.locator('[data-frontend="prototype"]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#detail')).toBeVisible();
  await page.keyboard.press('Escape');await expect(card).toBeFocused();
  await page.locator('#newspaper [data-detail="sunset"]').click();
  const records = page.locator('#detail-body .detail-tech').filter({hasText:'模型方法与技术记录'});
  await expect(records).toHaveJSProperty('open', false);
  await expect(records).toContainText(result.journal!.modelDetails!.sunset.modelVersion);
  await expect(page.locator('#detail-body')).toContainText('方向与时间变化');
});

test('edition refresh retains detail, reading anchor, hour and handbook page', async ({ page }) => {
  const initial=browserJournal();const route=await openBrowserJournal(page,initial);
  await page.locator('#newspaper [data-nav="book"]').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await page.locator('#book-nav [data-genre="1"]').click();await expect(page.locator('#turn-leaf')).toBeHidden();
  const full=page.locator('#spreads>.spread[data-genre="1"] [data-detail="advice-portrait"]').last();
  await full.click();await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator('#detail-body .note')).toContainText('晨刊');
  await page.locator('#detail-body [data-copy-id="portrait:operation"]').scrollIntoViewIfNeeded();
  const top=await page.locator('#detail').evaluate(n=>n.scrollTop);
  await route.update(browserJournal({edition:2,now:'2026-11-17T06:00:00Z'}));
  await expect(page.locator('[data-frontend="prototype"]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator('#detail-body .note')).toContainText('午刊');
  await expect(page.locator('#detail-body .note')).not.toContainText('晨刊');
  await expect(page.locator('#spreads>.spread[aria-hidden="false"] .page-running').first()).toContainText('2026-11-17 · 午刊');
  expect(await page.locator('#detail').evaluate(n=>n.scrollTop)).toBeGreaterThan(top-120);
  await expect(page.locator('body')).toHaveCSS('overflow','hidden');
  await page.keyboard.press('Escape');await expect(full).toBeFocused();
  await page.keyboard.press('Escape');await expect(page.locator('#peer-reader')).not.toBeVisible();
});

test('long manual short paragraphs continue across physical paper without losing text',async({page})=>{
  const result=browserJournal();
  const body=result.journal!.body!;
  for(const part of Object.values(body.genres[0].manual))part.short='先选定主体，沿着建筑边缘调整站位，观察画面里物体的间隔。'.repeat(17);
  body.genres[0].manual.film.short='光'.repeat(1200);
  const route=await openBrowserJournal(page,result);await page.locator('#newspaper [data-nav="book"]').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  const spreads=page.locator('#spreads>.spread');expect(await spreads.count()).toBeGreaterThan(3);
  for(const part of Object.values(body.genres[0].manual)){
    const text=await page.locator(`#spreads [data-copy-id="${part.id}"] p`).allTextContents();
    expect(text.join('')).toContain(part.short);
  }
  const bounds=await page.locator('#spreads>.spread>.book-page').evaluateAll(nodes=>nodes.map(n=>{const p=n as HTMLElement;const spread=p.parentElement!;const display=spread.style.display;spread.style.setProperty('display','grid','important');const f=p.querySelector<HTMLElement>('.page-number')!;const c=p.querySelector<HTMLElement>('.journal-page-content')!;const bounds={width:p.clientWidth,scroll:p.scrollWidth,clear:c.offsetTop+c.offsetHeight<=f.offsetTop-10,content:c.offsetTop+c.offsetHeight,footer:f.offsetTop};spread.style.removeProperty('display');spread.style.display=display;return bounds;}));
  for(const b of bounds){expect(b.scroll).toBeLessThanOrEqual(b.width+1);expect(b.clear,JSON.stringify(b)).toBe(true);}
  await page.locator('#book-nav #next-page').click();await expect(page.locator('#turn-leaf')).toBeHidden();
  const continuation=await page.locator('#spreads>.spread[aria-hidden="false"]').getAttribute('data-genre-page');
  const next=browserJournal({edition:2,now:'2026-11-17T00:02:00Z'});next.journal!.body!.genres[0].manual=structuredClone(body.genres[0].manual);
  await route.update(next);await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('#spreads>.spread[aria-hidden="false"]')).toHaveAttribute('data-genre-page',continuation!);
  await page.locator('#book-nav [data-genre="2"]').click();await expect(page.locator('#book-nav [data-genre="2"]')).toHaveAttribute('aria-current','');
});

for(const scenario of [
  {name:'preparing',options:{status:'preparing' as const}},
  {name:'foundation',options:{status:'foundation' as const}},
  {name:'updating',options:{status:'updating' as const}},
  {name:'retained-edition',options:{backgroundUpdating:true}},
  {name:'partial-missing',options:{partial:true}},
  {name:'weather-failed',options:{missing:true}},
  {name:'no-opportunity',options:{noOpportunity:true}},
  {name:'past',options:{now:'2026-11-17T15:00:00Z'}},
])test(`desktop state ${scenario.name}`,async({page})=>{
  const result=browserJournal(scenario.options);await openBrowserJournal(page,result);
  if(result.data){await expect(page.locator('#newspaper')).toBeVisible();await expect(page.locator('#newspaper')).toContainText(scenario.name==='retained-edition'?'后台正在检查或更新':result.journal!.localDate);}
  else await expect(page.getByRole('alert')).toBeVisible();
});

test('post-sunset edition collapses the window groups and keeps the sunset compass',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await openBrowserJournal(page,browserJournal({now:'2026-11-17T15:00:00Z'}));
  const paper=page.locator('#newspaper');
  await expect(paper.locator('.journal-window-groups')).toHaveCount(0);
  await expect(paper.locator('.journal-window-empty')).toContainText('今日自然光时段已结束');
  await expect(paper.locator('.journal-window-empty [data-detail="timeline"]')).toBeVisible();
  await expect(paper.locator('.genre-summary .state-pill[data-state-tone="muted"]')).toHaveText(Array(3).fill('今日已结束'));
  await expect(paper.locator('.genre-summary .state-pill').first()).toHaveCSS('color','rgb(104, 99, 85)');
  await expect(paper.locator('.opportunity-muted')).toHaveText('资料不足');
  await expect(paper.locator('.sunset-compass .compass-sunset')).toBeVisible();
  await expect(paper.locator('.sunset-compass .compass-sector')).toHaveCount(0);
  await captureNewspaper(page,'post-sunset');
});

test('dial selection persists on the newspaper through the fold transition',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await openBrowserJournal(page);
  const selected=page.locator('#newspaper [data-timeline-selected]');
  await expect(selected).toHaveAttribute('data-selected-hour','08:00（表盘所选）');
  const now=await page.locator('#newspaper .tl-now').getAttribute('style');
  const scrollToProgress = (progress:number) => page.locator('#journey').evaluate((journey:HTMLElement,progress)=>{
    scrollTo({top:journey.offsetTop+Number(journey.dataset.readingDistance)*progress,behavior:'instant'});
  },progress);
  await scrollToProgress(.15);
  await expect(page.locator('#folding')).toBeVisible();
  await scrollToProgress(.46);
  await expect(page.locator('#instruments')).toHaveAttribute('aria-hidden','false');
  const dial=page.locator('#hour-dial');
  await expect(dial).toBeInViewport();
  await dial.focus();await dial.press('ArrowRight');await dial.press('ArrowRight');
  await expect(dial).toHaveAttribute('aria-valuenow','10');
  await page.locator('.site-header [data-nav="paper"]').click();
  await expect(selected).toBeVisible();
  await expect(selected).toHaveAttribute('title','10:00（表盘所选）');
  await expect(selected).toHaveAttribute('style','left: 43.75%;');
  await expect(page.locator('#newspaper .tl-now')).toHaveAttribute('style',now!);
  await captureNewspaper(page,'dial-synced');
});

test('reduced motion uses full desktop paper, keyboard selection and complete manual',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});await openBrowserJournal(page);
  await expect(page.locator('body')).toHaveClass(/static/);
  await page.locator('#hour-dial').focus();await page.keyboard.press('End');await expect(page.locator('#hour-dial')).toHaveAttribute('aria-valuenow','23');
  await page.locator('#newspaper [data-nav="book"]').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('#book-nav [aria-current]')).toBeFocused();
  await page.keyboard.press('Escape');await expect(page.locator('#newspaper [data-nav="book"]')).toBeFocused();
});

test('empty location and across-day replacement keep explicit state',async({page})=>{
  await page.goto('/');await expect(page.getByRole('heading',{name:'尚未选择地点'})).toBeVisible();
  const route=await openBrowserJournal(page);
  await page.locator('#newspaper [data-detail="advice-landscape"]').click();
  const next=browserJournal({date:'2026-11-18',now:'2026-11-18T00:00:00Z',status:'preparing'});
  await route.update(next);
  await expect(page.locator('[data-frontend="prototype"]')).toHaveAttribute('data-journal-projected-at',next.journal!.projectedAt);
  await expect(page.locator('#detail')).not.toBeVisible();await expect(page.locator('#newspaper')).toContainText('2026-11-18');
  await expect(page.locator('#newspaper')).toContainText('首期日刊正在准备');
});

test('no-script exports complete shared text, time records and sources',async({browser})=>{
  const {browserJournalHtml}=await import('../fixtures/shared-journal-browser');
  const {readFileSync}=await import('node:fs');
  const result=browserJournal();const html=browserJournalHtml(result);
  const context=await browser.newContext({javaScriptEnabled:false,viewport:{width:1440,height:1000}});
  const page=await context.newPage();
  await page.route('**/synthetic-journal',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${readFileSync('src/app/globals.css','utf8')}</style></head><body class="static"><header class="site-header">人工合成共享日刊 · 无脚本阅读</header>${html}</body></html>`}));
  await page.goto('http://127.0.0.1:3100/synthetic-journal');
  await expect(page.locator('noscript').getByRole('heading',{name:'静态阅读说明'})).toBeVisible();
  for(const genre of result.journal!.body!.genres)for(const copy of Object.values(genre.manual))await expect(page.locator('.static-reading')).toContainText(copy.full);
  await expect(page.locator('.static-reading')).toContainText('内容生成');await expect(page.locator('.static-reading')).toContainText('天气检查');
  await expect(page.locator('.static-reading')).toContainText('署名与使用许可');
  await page.locator('#newspaper [data-detail="advice-portrait"]').click();await expect(page).toHaveURL(/#static-advice-portrait$/);
  await expect(page.locator('#static-advice-portrait')).toBeInViewport();
  await context.close();
});

test('historical accepted real issue reads in all paper and handbook outlets',async({page})=>{
  test.skip(!process.env.HIKARI_T12_HISTORICAL_SNAPSHOT,'Explicit approved historical content path required');
  const {browserJournalArchive}=await import('../fixtures/shared-journal-browser');
  const result=browserJournalArchive(process.env.HIKARI_T12_HISTORICAL_SNAPSHOT!);
  expect(result.error).toBeNull();await openBrowserJournal(page,result);
  await expect(page.locator('#newspaper .headline h2')).toHaveText(result.journal!.body!.headline.short);
  await page.locator('#newspaper [data-nav="book"]').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  for(const [index,genre] of result.journal!.body!.genres.entries()){
    await page.locator(`#book-nav [data-genre="${index}"]`).click();await expect(page.locator('#turn-leaf')).toBeHidden();
    for(const copy of Object.values(genre.manual))expect((await page.locator(`#spreads [data-copy-id="${copy.id}"] p`).allTextContents()).join('')).toContain(copy.short);
    const visible=page.locator('#spreads>.spread[aria-hidden="false"]');
    expect(await visible.locator('.book-page').evaluateAll(nodes=>nodes.every(n=>{const c=n.querySelector<HTMLElement>('.journal-page-content')!,link=n.querySelector<HTMLElement>('.journal-page-link')!;return c.offsetTop+c.offsetHeight<=link.offsetTop;}))).toBe(true);
    await visible.locator(`[data-detail="advice-${genre.genre}"]`).first().click();
    for(const copy of Object.values(genre.manual))await expect(page.locator('#detail-body')).toContainText(copy.full);
    await page.keyboard.press('Escape');
  }
});

test('source table and nested hourly detail retain their identity across an edition',async({page})=>{
  const route=await openBrowserJournal(page);
  await page.locator('#newspaper [data-detail="sources"]').click();await page.locator('#detail [data-source-table]').click();
  await page.locator('#detail [data-source-cell="temperature"][data-source-hour="8"]').click();
  await route.update(browserJournal({edition:2,now:'2026-11-17T00:02:00Z'}));
  await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#detail-body h2')).toContainText('气温');
  await page.locator('#detail [data-source-back="table"]').click();await expect(page.locator('#detail-body h2')).toContainText('24 小时数据表');
  await page.keyboard.press('Escape');await expect(page.locator('#newspaper [data-detail="sources"]')).toBeFocused();
  await page.locator('#newspaper .sky-timeline').click();await page.locator('#detail [data-hour-detail="8"]').click();
  await route.update(browserJournal({edition:3,now:'2026-11-17T00:04:00Z'}));
  await expect(page.locator('#hour-detail')).toBeVisible();await expect(page.locator('#hour-detail-title')).toContainText('08:00');
  await page.keyboard.press('Escape');await expect(page.locator('#detail [data-hour-detail="8"]')).toBeFocused();
});

test('explicit synthetic sunset direction and ongoing wait use the public model fields',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  const result=browserJournal({now:'2026-11-17T08:50:00Z'}),journal=result.journal!,sunset=journal.body!.sunset;
  const frame=journal.modelDetails!.sunset.sequence[0];
  const extent={solidAngleSr:.4,skyFraction:.12,sectors:[{azimuthRange:[250,280] as [number,number],elevationRange:[5,20] as [number,number]}]};
  sunset.state='assessed';sunset.overall={...sunset.overall,level:4,score:.6,coverageFraction:1,activeMinutes:25,extent};
  sunset.peak={score:.7,azimuthRange:[250,280],elevationRange:[5,20],pressureHpa:500,frameId:frame.id,at:frame.at,level:5,frameScore:.6};
  sunset.copy={...sunset.copy,short:'人工合成方向与等待展示样例。',full:'人工合成方向与等待展示样例，保留逐帧方向和剩余时间。',factIds:[]};
  sunset.windows=[{id:'synthetic-sunset-display',range:{start:'2026-11-17T16:40:00+08:00',end:'2026-11-17T17:10:00+08:00'},frameIds:[frame.id],level:4,qualification:'eligible',blockers:[],status:'ongoing',remainingRange:{start:'2026-11-17T16:50:00+08:00',end:'2026-11-17T17:10:00+08:00'},remainingMinutes:20,waitingValue:'worthwhile',extent,remainingLevel:4,remainingExtent:extent}];
  sunset.selection={state:'available',windowIds:['synthetic-sunset-display'],waitingWindowIds:[],activeWindowIds:['synthetic-sunset-display'],recordWindowIds:[]};
  Object.assign(journal.projection!.sunset,{state:sunset.state,windows:sunset.windows,selection:sunset.selection});
  await openBrowserJournal(page,result);await expect(page.locator('#newspaper .sun-column')).toContainText('4 / 5 · 较高');
  await expect(page.locator('#newspaper .sun-column')).toContainText('250–280°');
  await expect(page.locator('#newspaper .sunset-compass .compass-sector')).toBeVisible();
  await expect(page.locator('#newspaper .sunset-elevation')).toHaveAccessibleName(/5–20°/);
  await captureNewspaper(page,'sunset-assessed');
  await page.locator('#newspaper [data-detail="sunset"]').click();
  await expect(page.locator('#detail-body')).toContainText('剩余 16:50–17:10，20 分钟');
  await expect(page.locator('#detail-body')).toContainText('值得等待');
});
