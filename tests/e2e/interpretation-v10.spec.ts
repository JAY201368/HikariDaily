import { readFileSync } from 'node:fs';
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

async function captureDetail(page: Page, state: string) {
  if (process.env.HIKARI_T03_CAPTURE !== '1' && process.env.HIKARI_T03_CAPTURE !== state) return;
  const directory = 'temp/stage05-t03-desktop';
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${directory}/detail-${state}-1440x900.png`,
    animations: 'disabled',
    style: 'nextjs-portal { visibility: hidden !important; }',
  });
}

async function captureT04(page: Page, state: string) {
  if (!process.env.HIKARI_T04_CAPTURE) return;
  const directory = 'temp/stage05-t04-desktop';
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${directory}/${state}-1440x900.png`,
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
  await expect(page.locator('#detail-body .detail-header .note')).toContainText('晨刊');
  await page.locator('#detail-body [data-copy-id="portrait:operation"]').scrollIntoViewIfNeeded();
  const top=await page.locator('#detail').evaluate(n=>n.scrollTop);
  const updated=browserJournal({edition:2,now:'2026-11-17T06:00:00Z'});
  updated.journal!.body!.genres[1].manual.film.short='光'.repeat(1200);
  await route.update(updated);
  await expect(page.locator('[data-frontend="prototype"]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator('#detail-body .detail-header .note')).toContainText('午刊');
  await expect(page.locator('#detail-body .detail-header .note')).not.toContainText('晨刊');
  await expect(page.locator('#spreads>.spread[aria-hidden="false"] .page-running').first()).toContainText('2026-11-17 · 午刊');
  await expect(page.locator('#spreads>.spread[aria-hidden="false"]')).not.toHaveAttribute('data-genre-page','0');
  expect(await page.locator('#detail').evaluate(n=>n.scrollTop)).toBeGreaterThan(top-120);
  await expect(page.locator('body')).toHaveCSS('overflow','hidden');
  await page.keyboard.press('Escape');await expect(full).toBeFocused();
  await page.keyboard.press('Escape');await expect(page.locator('#peer-reader')).not.toBeVisible();
});

test('long manual short paragraphs continue across physical paper without losing text',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  const result=browserJournal();
  const body=result.journal!.body!;
  for(const part of Object.values(body.genres[0].manual))part.short='先选定主体，沿着建筑边缘调整站位，观察画面里物体的间隔。'.repeat(17);
  body.genres[0].manual.film.short='光'.repeat(1200);
  const route=await openBrowserJournal(page,result);await page.locator('#newspaper [data-nav="book"]').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  const spreads=page.locator('#spreads>.spread');expect(await spreads.count()).toBeGreaterThan(3);
  for(const part of Object.values(body.genres[0].manual)){
    const text=await page.locator(`#spreads [data-copy-id="${part.id}"] p`).allTextContents();
    expect(text.join('')).toBe(part.short);
    if (part !== body.genres[0].manual.film) for (const fragment of text.slice(0, -1)) expect(fragment).toMatch(/。$/);
  }
  const landscape = page.locator('#spreads>.spread[data-genre="0"]');
  await expect(landscape.locator('.diagram')).toHaveCount(1);
  await expect(landscape.locator('.journal-film-part .film-cans')).toHaveCount(1);
  await expect(landscape.locator('.journal-film-part').first().locator('.film-cans')).toHaveCount(1);
  await expect(landscape.locator('.journal-page-link')).toHaveCount(1);
  await expect(landscape.nth(-1).locator('.journal-page-link')).toHaveCount(1);
  const bounds=await page.locator('#spreads>.spread>.book-page').evaluateAll(nodes=>nodes.map(n=>{
    const face=n as HTMLElement, spread=face.parentElement!, style=spread.getAttribute('style');
    spread.style.setProperty('display','grid','important');
    const footer=face.querySelector<HTMLElement>('.page-number')!;
    const bottom=face.querySelector<HTMLElement>('.journal-page-link')??footer;
    const content=face.querySelector<HTMLElement>('.journal-page-content')!;
    const bounds={width:face.clientWidth,scroll:face.scrollWidth,content:content.offsetTop+content.offsetHeight,bottom:bottom.offsetTop,
      footer:footer.offsetTop,height:face.clientHeight,scrollHeight:face.scrollHeight};
    if(style===null)spread.removeAttribute('style');else spread.setAttribute('style',style);
    return bounds;
  }));
  for(const b of bounds){
    expect(b.scroll).toBeLessThanOrEqual(b.width+1);
    expect(b.scrollHeight).toBeLessThanOrEqual(b.height+1);
    expect(b.content,JSON.stringify(b)).toBeLessThanOrEqual(Math.min(b.footer,b.bottom)-10);
  }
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
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});await openBrowserJournal(page);
  await expect(page.locator('body')).toHaveClass(/static/);
  await page.locator('#hour-dial').focus();await page.keyboard.press('End');await expect(page.locator('#hour-dial')).toHaveAttribute('aria-valuenow','23');
  await expect(page.locator('.reading-card-grid')).toContainText('天黑');
  await expectDialCardCentered(page);
  await page.locator('#newspaper [data-nav="book"]').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('#book-nav [aria-current]')).toBeFocused();
  await page.keyboard.press('Escape');await expect(page.locator('#newspaper [data-nav="book"]')).toBeFocused();
});

async function expectDialCardCentered(page: Page) {
  const card = page.locator('.reading-card');
  await expect(card).toBeVisible();
  const geometry = await card.evaluate(node => {
    const center = (rect: DOMRect) => rect.left + rect.width / 2;
    const dial = document.querySelector('#hour-dial')!.getBoundingClientRect();
    const card = node.getBoundingClientRect();
    return { offset: Math.abs(center(dial) - center(card)), gap: card.top - dial.bottom, width: card.width, viewport: innerHeight, bottom:card.bottom };
  });
  expect(geometry.offset).toBeLessThan(1);
  expect(geometry.gap).toBeGreaterThan(0);
  expect(geometry.width).toBeGreaterThan(260);
  expect(geometry.bottom).toBeLessThan(geometry.viewport);
}

test('T04 desktop matrix and dial retain selection, keyboard scrolling and nested focus', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  const result=browserJournal({variedWeather:true});
  await openBrowserJournal(page,result);
  const paper=page.locator('#newspaper');
  await expect(paper.locator('.journal-columns')).toBeVisible();
  await captureT04(page,'newspaper-final');
  await page.locator('#journey').evaluate((journey:HTMLElement)=>{
    scrollTo({top:journey.offsetTop+Number(journey.dataset.readingDistance)*.46,behavior:'instant'});
  });
  await expect(page.locator('#instruments')).toHaveAttribute('aria-hidden','false');
  const dial=page.locator('#hour-dial');
  await expect(dial).toBeInViewport();
  await dial.press('ArrowRight');
  await expect(dial).toHaveAttribute('aria-valuenow','9');
  const r=result.data!.interpretation.hours[9];
  await expect(page.locator('.reading-card-grid dt')).toHaveText(['光线','远景','风况','空气']);
  await expect(page.locator('.reading-card-grid dd')).toHaveText([r.light.label,r.visibility.label,r.wind.label,'对敏感人群不健康']);
  await expect(page.locator('#weather-index')).toHaveText(r.sentences[0]);
  await expect(page.locator('.reading-card-note')).toHaveText(r.sentences.slice(1).join(''));
  await dial.blur();
  await expectDialCardCentered(page);
  if (process.env.HIKARI_T04_CAPTURE) {
    await page.locator('#instruments .devices img, .bag-art').evaluateAll(async nodes => {
      await Promise.all(nodes.map(async node => {
        if (node instanceof HTMLImageElement) return node.decode();
        const background=getComputedStyle(node).backgroundImage.match(/^url\("(.*)"\)$/)?.[1];
        if (background) {
          const image=new Image();
          image.src=background;
          await image.decode();
        }
      }));
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    });
  }
  await captureT04(page,'bag-dial-card');

  const trigger=page.locator('.hour-details');
  await trigger.click();
  const dialog=page.locator('#detail');
  const matrix=dialog.locator('.hours-matrix'), region=dialog.locator('.hours-scroll');
  await expect(dialog).toHaveCSS('width','1020px');
  await expect(matrix.locator('thead button time')).toHaveText(Array.from({length:24},(_,i)=>String(i).padStart(2,'0')));
  await expect(matrix.locator('tbody th')).toHaveText(['天色','气温','气温走势','降水','风力','光线']);
  await expect(dialog.locator('.hours-constant-summary')).toContainText('对敏感人群不健康（美国标准）');
  await expect(matrix.locator('[aria-current="time"]')).toHaveAttribute('data-hour','8');
  await expect(matrix.locator('th.hour-selected')).toHaveAttribute('data-hour','9');
  await expect(matrix.locator('.hours-temp-curve')).toBeVisible();
  expect(new Set(await matrix.locator('.hours-temp-curve ellipse').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('cy')))).size).toBeGreaterThan(1);
  await expect(matrix.locator('.hours-light-cell .lt-night').first()).toBeVisible();
  const alignment=await matrix.evaluate(node=>{
    const hours=[...node.querySelectorAll('th[data-hour]')];
    const dots=[...node.querySelectorAll('ellipse')];
    const center=(box:DOMRect)=>box.left+box.width/2;
    return Math.max(...hours.map((hour,i)=>Math.abs(center(hour.getBoundingClientRect())-center(dots[i].getBoundingClientRect()))));
  });
  expect(alignment).toBeLessThan(1);
  await captureT04(page,'hours-matrix');
  const sticky=matrix.locator('thead th').first(), stickyBefore=(await sticky.boundingBox())!.x;
  await region.focus();
  await region.press('ArrowRight');
  await expect.poll(()=>region.evaluate(node=>node.scrollLeft)).toBeGreaterThan(0);
  await region.evaluate(node=>node.scrollTo({left:node.scrollWidth,behavior:'instant'}));
  expect((await sticky.boundingBox())!.x).toBeCloseTo(stickyBefore,0);
  const chosen=matrix.locator('[data-hour-detail="20"]');
  await chosen.click();
  const popup=page.locator('#hour-detail');
  await expect(popup.locator('h2')).toHaveText('20:00 的天气与光线');
  await expect(page.locator('#close-hour-detail')).toBeFocused();
  await captureT04(page,'hours-detail-popup');
  const scroll=await region.evaluate(node=>node.scrollLeft);
  await page.keyboard.press('Escape');
  await expect(chosen).toBeFocused();
  expect(await region.evaluate(node=>node.scrollLeft)).toBe(scroll);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  await dial.press('End');
  for (const kind of ['direction','light'] as const) {
    const device=page.locator(`#instruments [data-device="${kind}"]`);
    await device.click();
    const meaning=dialog.locator('.device-meaning');
    await expect(meaning).toContainText(kind==='direction'?'街灯和橱窗':'灯光和夜景');
    await expect(meaning).not.toContainText(result.data!.interpretation.hours[23].sun.detail);
    await expect(meaning).not.toContainText(/柔光：|硬光：|忽明忽暗：/);
    await captureT04(page,`device-${kind}-night`);
    await page.keyboard.press('Escape');
    await expect(device).toBeFocused();
  }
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
  const result=browserJournal();const html=browserJournalHtml(result);
  const context=await browser.newContext({javaScriptEnabled:false,viewport:{width:1440,height:1000}});
  const page=await context.newPage();
  await page.route('**/synthetic-journal',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${readFileSync('src/app/globals.css','utf8')}</style></head><body class="static"><header class="site-header">人工合成共享日刊 · 无脚本阅读</header>${html}</body></html>`}));
  await page.goto('http://127.0.0.1:3100/synthetic-journal');
  await expect(page.locator('noscript').getByRole('heading',{name:'静态阅读说明'})).toBeVisible();
  for(const genre of result.journal!.body!.genres)for(const copy of Object.values(genre.manual))await expect(page.locator('.static-reading')).toContainText(copy.full);
  await expect(page.locator('.static-reading')).toContainText('内容生成');await expect(page.locator('.static-reading')).toContainText('天气检查');
  await expect(page.locator('.static-reading')).toContainText('署名与使用许可');
  await expect(page.locator('.static-reading .detail-toc').first()).toBeHidden();
  await expect(page.locator('.static-reading .timeline-filters')).toBeHidden();
  await expect(page.locator('#static-sources [href="#static-hours"]')).toBeVisible();
  await page.locator('#static-timeline [data-detail^="window-"]:visible').first().click();
  await expect(page).toHaveURL(/#static-window-/);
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
    const link=visible.locator(`[data-detail="advice-${genre.genre}"]`);
    const genreSpreads=page.locator(`#spreads>.spread[data-genre="${index}"]`);
    for (let i=0, count=await genreSpreads.count();i<count;i++) {
      expect(await visible.locator('.book-page').evaluateAll(nodes=>nodes.every(n=>{
        const content=n.querySelector<HTMLElement>('.journal-page-content')!;
        const bottom=n.querySelector<HTMLElement>('.journal-page-link')??n.querySelector<HTMLElement>('.page-number')!;
        return content.offsetTop+content.offsetHeight<=bottom.offsetTop-10;
      }))).toBe(true);
      if (await link.count()) break;
      await page.locator('#book-nav #next-page').click();
      await expect(page.locator('#turn-leaf')).toBeHidden();
    }
    await link.click();
    for(const copy of Object.values(genre.manual))await expect(page.locator('#detail-body')).toContainText(copy.full);
    await page.keyboard.press('Escape');
  }
});

test('source table and nested hourly detail retain their identity across an edition',async({page})=>{
  const route=await openBrowserJournal(page);
  await page.locator('#newspaper [data-detail="sources"]').click();
  const dialog = page.locator('#detail');
  const forward = dialog.locator('[data-source-table]');
  await dialog.locator('[data-toc-target="providers"]').click();
  await forward.scrollIntoViewIfNeeded();
  await expect.poll(() => dialog.evaluate(node => node.scrollTop)).toBeGreaterThan(100);
  const overviewTop = await dialog.evaluate(node => node.scrollTop);
  await forward.click();
  const temperature = dialog.locator('[data-source-cell="temperature"][data-source-hour="8"]');
  await temperature.click();
  await route.update(browserJournal({edition:2,now:'2026-11-17T00:02:00Z'}));
  await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#detail-body h2')).toContainText('气温');
  await dialog.locator('[data-source-back="table"]').click();await expect(page.locator('#detail-body h2')).toContainText('24 小时数据表');
  await expect(temperature).toBeFocused();
  await dialog.locator('[data-source-back="overview"]').click();
  await expect(forward).toBeFocused();
  expect(Math.abs(await dialog.evaluate(node => node.scrollTop) - overviewTop)).toBeLessThan(2);
  await page.keyboard.press('Escape');await expect(page.locator('#newspaper [data-detail="sources"]')).toBeFocused();
  await page.locator('#newspaper .sky-timeline').click();await page.locator('#detail [data-hour-detail="8"]').click();
  await route.update(browserJournal({edition:3,now:'2026-11-17T00:04:00Z'}));
  await expect(page.locator('#hour-detail')).toBeVisible();await expect(page.locator('#hour-detail-title')).toContainText('08:00');
  await page.keyboard.press('Escape');await expect(page.locator('#detail [data-hour-detail="8"]')).toBeFocused();
});

test('explicit synthetic sunset direction and ongoing wait use the public model fields',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  const result=browserJournal({now:'2026-11-17T08:50:00Z'}),journal=result.journal!,sunset=journal.body!.sunset;
  const model = journal.modelDetails!.sunset;
  const frame = model.sequence[0];
  const azimuths: [number, number][] = [[190,220],[220,250],[250,280],[280,310],[310,340]];
  const scores = [
    [null, null, .003, .004, .0005, null, null, null],
    [null, .003, .007, .06, .02, .003, .001, null],
    [.003, .025, .18, .32, .42, .24, .07, .004],
    [null, .006, .11, .245, .29, .165, .10, .008],
    [null, null, .002, .018, .05, .02, .006, null],
  ];
  const start = Date.parse('2026-11-17T16:30:00+08:00');
  const minute = (offset: number) => new Date(start + offset * 60_000).toISOString();
  model.sequence = Array.from({ length: 8 }, (_, index) => ({
    ...frame, id: index ? `t03-assessed-frame-${index}` : frame.id,
    at: minute(index * 5 + 2), range: { start: minute(index * 5), end: minute((index + 1) * 5) },
    level: ([1,2,3,4,5,4,3,2] as const)[index], score: scores[2][index], coverageFraction: .9,
    directions: azimuths.map((azimuthRange, row) => ({
      ...frame.directions[0], azimuthRange, score: scores[row][index],
      coverageFraction: scores[row][index] === null ? 0 : .9,
    })),
  }));
  const peakFrame = model.sequence[4];
  sunset.evaluationRanges = [{ start:minute(0), end:minute(40) }];
  journal.projection!.sunset.evaluationRanges = sunset.evaluationRanges;
  const extent={solidAngleSr:.4,skyFraction:.12,sectors:[{azimuthRange:[250,280] as [number,number],elevationRange:[5,20] as [number,number]}]};
  sunset.state='assessed';sunset.overall={...sunset.overall,level:4,score:.6,coverageFraction:1,activeMinutes:25,extent};
  sunset.peak={score:.7,azimuthRange:[250,280],elevationRange:[5,20],pressureHpa:500,frameId:peakFrame.id,at:peakFrame.at,level:5,frameScore:.6};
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
  const dialog = page.locator('#detail');
  await expect(dialog.locator('.detail-kpi-grid > div')).toHaveCount(4);
  await expect(dialog.locator('.sunset-elevation')).toBeVisible();
  await dialog.locator('[data-toc-target="heatmap"]').click();
  const heatmap = dialog.locator('.sunset-heatmap');
  await expect(heatmap.locator('th[scope="col"]')).toHaveCount(9);
  await expect(heatmap.locator('tbody tr')).toHaveCount(5);
  await expect(dialog.locator('[data-detail-section="heatmap"] details')).toHaveCount(0);
  const cells = heatmap.locator('[data-hm-info]');
  const inspected = cells.nth(20);
  await inspected.focus();
  const readout = '16:52 · 250–280° 西 · 着色强度 很高 · 覆盖率 90%';
  await expect(dialog.locator('[data-heatmap-readout]')).toHaveText(readout);
  await expect(inspected).toHaveAccessibleName(readout);
  await expect(inspected).toHaveAttribute('title', readout);
  const technical = dialog.locator('[data-detail-section="technical"] > details');
  await expect(technical).toHaveJSProperty('open', false);
  const unknown = heatmap.locator('button.hm-tone-unknown').first();
  await unknown.hover();
  await expect(dialog.locator('[data-heatmap-readout]')).toContainText('着色强度 未知');
  await inspected.click();
  await expect(inspected).toHaveClass(/is-inspected/);
  await expect(dialog.locator('[data-toc-target="heatmap"]')).toHaveAttribute('aria-current', 'location');
  await expect(dialog.locator('[data-heatmap-readout]')).toBeInViewport();
  await captureDetail(page, 'sunset-heatmap');
  await technical.locator(':scope > summary').click();
  await expect(technical).toContainText('着色强度分级阈值');
  const scoresRecord = technical.locator('details').filter({ hasText: '逐帧方位分值' });
  await expect(scoresRecord).toHaveJSProperty('open', false);
  await scoresRecord.locator('summary').click();
  const scoreTable = scoresRecord.getByRole('table', { name: '逐帧方位分值' });
  await expect(scoreTable).toBeVisible();
  await expect(scoreTable.getByRole('cell', { name: '0.42', exact: true })).toBeVisible();
  await expect(dialog.locator('pre')).toHaveCount(0);
});

test('T03 consolidates 25 unknown sunset frames on the reading sheet', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  const result = browserJournal({ now:'2026-11-17T08:50:00Z' });
  const model = result.journal!.modelDetails!.sunset;
  const first = model.sequence[0];
  const start = Date.parse('2026-11-17T16:16:00+08:00');
  const at = (index: number) => new Date(start + index * 276_000).toISOString();
  model.sequence = Array.from({ length:25 }, (_, index) => ({
    ...first, id: `t03-unknown-${index}`, at: at(index + .5), range: { start:at(index), end:at(index + 1) },
    score:null, level:null, coverageFraction:0, qualification:'unknown',
    directions:first.directions.map(direction => ({ ...direction, score:null, coverageFraction:0 })),
  }));
  const evaluationRanges = [{ start:at(0), end:at(25) }];
  const sunset = result.journal!.body!.sunset;
  sunset.evaluationRanges = evaluationRanges;
  sunset.copy.full = '16:16—18:11 的晚霞整体着色资料不足。用建筑轮廓作前景，让天空成为画面的留白。';
  result.journal!.projection!.sunset.evaluationRanges = evaluationRanges;
  await openBrowserJournal(page, result);
  await page.locator('#newspaper [data-detail="sunset"]').click();
  const dialog = page.locator('#detail');
  await expect(dialog).toHaveCSS('width', '980px');
  await expect(dialog.locator('.detail-toc')).toHaveCSS('position', 'sticky');
  await expect(dialog.locator('.detail-kpi-grid > div')).toHaveCount(4);
  const banner = dialog.locator('.sunset-heatmap-empty');
  await expect(banner).toHaveCount(1);
  await expect(banner).toContainText('16:16–18:11');
  await expect(banner).toContainText('气象风险资料不足');
  await expect(dialog.locator('.sunset-heatmap,[data-detail-section="heatmap"] details')).toHaveCount(0);
  await expect(dialog.locator('.detail-main details[open]')).toHaveCount(0);
  await expect(banner).toBeInViewport();
  await captureDetail(page, 'sunset-unknown');
});

test('T03 filters both timeline groups and keeps the selection on issue refresh', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  const withPortraitChanges = (now: string, edition: number) => {
    const result = browserJournal({ now, edition });
    const { timeline, fusion } = result.journal!.body!;
    const early = timeline.windows.filter(w => w.genre === 'portrait' && Date.parse(w.range.start) < Date.parse('2026-11-17T07:00:00+08:00'))
      .sort((a, b) => Date.parse(a.range.start) - Date.parse(b.range.start));
    const reasons = new Map(early.map((w, i) => [w.id, `人物与背景留出 ${i + 1} 米，给轮廓光留出空间。`]));
    fusion.windowDecisions = fusion.windowDecisions!.map(decision =>
      ({ ...decision, reason: reasons.get(decision.windowId) ?? decision.reason }));
    return result;
  };
  const result = withPortraitChanges('2026-11-17T09:05:00Z', 1);
  const route = await openBrowserJournal(page, result);
  const opener = page.locator('#newspaper [data-detail="timeline"]');
  await opener.click();
  const dialog = page.locator('#detail');
  const past = dialog.locator('.timeline-past-group');
  const active = dialog.locator('[data-detail-section="active"]');
  await expect(past).toHaveJSProperty('open', false);
  await expect(past.locator('summary')).toBeInViewport();
  await captureDetail(page, 'timeline');
  const portraits = dialog.locator('[data-timeline-genre="portrait"]');
  await portraits.press('Enter');
  await expect(portraits).toHaveAttribute('aria-pressed', 'true');
  await expect(active.locator('[data-timeline-filter-empty]')).toBeVisible();
  await past.locator('summary').click();
  const visibleRows = past.locator('tbody tr:not([hidden])');
  await expect(visibleRows).toHaveCount(3);
  await expect(portraits).toContainText('(3)');
  const ids = await visibleRows.locator('.table-open-btn').evaluateAll(buttons => buttons.flatMap(button =>
    button.getAttribute('data-detail')!.replace(/^windows?-/, '').split(',')));
  expect(ids.sort()).toEqual(result.journal!.body!.timeline.windows.filter(w => w.status === 'past' && w.genre === 'portrait').map(w => w.id).sort());
  for (const row of await past.locator('tbody tr:not([hidden])').all()) await expect(row).toHaveAttribute('data-window-genre', 'portrait');
  await route.update(withPortraitChanges('2026-11-17T09:06:00Z', 2));
  await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(portraits).toHaveAttribute('aria-pressed', 'true');
  await expect(past).toHaveJSProperty('open', true);
  const entry = visibleRows.locator('.table-open-btn[data-detail^="windows-"]').first();
  await dialog.locator('.detail-evidence > summary').click();
  await entry.scrollIntoViewIfNeeded();
  const before = await dialog.evaluate(node => node.scrollTop);
  await entry.press('Enter');
  await expect(dialog.getByRole('heading', { name:'拍摄安排' })).toBeVisible();
  await expect(dialog.locator('[data-detail-section="overview"]')).toContainText('人物与背景留出 1–2 米');
  const segments = dialog.locator('[data-detail-section="segments"] details');
  const segmentTable = segments.getByRole('table', { name:'包含子时段', includeHidden:true });
  await expect(segments).toHaveJSProperty('open', false);
  await expect(segmentTable).toBeHidden();
  await segments.locator('summary').click();
  await expect(segmentTable).toBeVisible();
  await expect(segmentTable.locator('tbody tr')).toHaveCount(2);
  await captureDetail(page, 'grouped-window');
  const technical = dialog.locator('[data-detail-section="technical"] details');
  const forecast = technical.getByRole('table', { name:'预报时段与粒度', includeHidden:true });
  await expect(technical).toHaveJSProperty('open', false);
  await technical.getByText('预报时段与粒度', { exact:true }).click();
  await expect(forecast).toBeVisible();
  await expect(forecast.locator('tbody tr')).toHaveCount(14);
  await expect(forecast.getByRole('row', { name:/云量（850、500 hPa）.*06:00–08:00（3 个时点）/u })).toHaveCount(1);
  await expect(technical.getByRole('heading', { name:/涉及序列/u })).toHaveCount(0);
  expect(await dialog.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(await dialog.evaluate(node => node.clientWidth) + 1);
  await captureDetail(page, 'grouped-window-coverage');
  const back = dialog.locator('.dialog-top #detail-back');
  await expect(back).toHaveText('← 返回拍摄时段');
  await expect(dialog.locator('.dialog-top span')).toHaveText('逐光 · 时段详情');
  await route.update(withPortraitChanges('2026-11-17T09:07:00Z', 3));
  await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-3');
  await back.press('Enter');
  await expect(portraits).toHaveAttribute('aria-pressed', 'true');
  await expect(past).toHaveJSProperty('open', true);
  await expect(dialog.locator('.detail-evidence')).toHaveJSProperty('open', true);
  await expect(entry).toBeFocused();
  expect(Math.abs(await dialog.evaluate(node => node.scrollTop) - before)).toBeLessThan(2);
  await expect(back).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('detail Back restores the goal chip that opened the window', async ({ page }) => {
  await openBrowserJournal(page);
  const opener = page.locator('#newspaper [data-detail="advice-landscape"]');
  await opener.click();
  const dialog = page.locator('#detail');
  const chip = dialog.locator('.window-time-chip').first();
  await chip.press('Enter');
  await expect(dialog.getByRole('heading', { name:'拍摄安排' })).toBeVisible();
  const back = dialog.locator('.dialog-top #detail-back');
  await expect(back).toHaveText('← 返回风光建议');
  await back.click();
  await expect(chip).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('T03 keeps native detail scrolling, a sticky directory and manual sub-anchors', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  await page.emulateMedia({ reducedMotion:'reduce' });
  const result = browserJournal({ now:'2026-11-17T09:05:00Z' });
  const body = result.journal!.body!;
  const landscape = body.genres.find(genre => genre.genre === 'landscape')!;
  const fieldcraft = JSON.parse(readFileSync('src/content/knowledge/original-fieldcraft.v1.json', 'utf8')) as
    typeof import('../../src/content/knowledge/original-fieldcraft.v1.json');
  body.knowledge = fieldcraft.chunks.slice(0, 2).map(chunk => ({
    key:chunk.id, entry:{ ...chunk, source:fieldcraft.source } as typeof body.knowledge[number]['entry'],
    genre:'landscape', opportunityIds:[], windowIds:[],
  }));
  landscape.advice.knowledgeKeys = body.knowledge.map(item => item.key);
  const radiationSeries = result.journal!.observer!.series.find(series => series.field === 'shortwaveRadiation')!;
  const dayStart = Date.parse(result.data!.hours[0].start);
  for (const sample of radiationSeries.samples) {
    if (sample.value === null || !sample.validRange) continue;
    const hour = (Date.parse(sample.validRange.end) - dayStart) / 3_600_000 - .5;
    sample.value = hour >= 7 && hour <= 17 ? Math.round(580 * Math.sin(Math.PI * (hour - 7) / 10)) : 0;
  }
  for (const [index, hour] of result.data!.hours.entries()) {
    hour.weather.cloudLow = { ...hour.weather.cloudTotal, value:index < 10 ? 14 : index < 17 ? 36 : 62 };
  }
  await openBrowserJournal(page, result);
  const dialog = page.locator('#detail');
  const launch = (kind: string) => page.locator(`#newspaper [data-detail="${kind}"]`).click();
  await launch('overview');
  const stages = dialog.locator('[data-detail-section="stages"]');
  const radiation = dialog.locator('[data-detail-section="radiation"]');
  await expect(stages.locator('tr[aria-current="time"]')).toHaveCount(1);
  await expect(radiation.locator('svg')).toBeVisible();
  await expect(radiation.locator('table')).toBeVisible();
  await dialog.locator('[data-toc-target="stages"]').press('Enter');
  await expect(stages.getByRole('heading')).toBeFocused();
  await expect(dialog.locator('[data-toc-target="stages"]')).toHaveAttribute('aria-current', 'location');
  await expect(radiation.locator('svg')).toHaveAccessibleName(/短波辐射与低云量/);
  await expect(radiation.locator('svg')).toBeInViewport();
  await stages.getByRole('heading').blur();
  await captureDetail(page, 'overview-light');
  await radiation.evaluate(node => {
    const dialog = node.closest('dialog')!;
    dialog.scrollTop += node.getBoundingClientRect().top - dialog.getBoundingClientRect().top - 14;
  });
  await expect(dialog.locator('[data-toc-target="radiation"]')).toHaveAttribute('aria-current','location');
  const geometry = await dialog.evaluate(node => {
    const toc = node.querySelector('.detail-toc')!;
    return {
      inset:toc.getBoundingClientRect().top - node.getBoundingClientRect().top,
      expectedInset:node.clientTop + parseFloat(getComputedStyle(node).paddingTop) + parseFloat(getComputedStyle(toc).top),
      scroll:node.scrollTop, main:node.querySelector('.detail-main')!.scrollTop, pageWidth:node.clientWidth, contents:node.scrollWidth,
    };
  });
  expect(geometry.scroll).toBeGreaterThan(0);
  expect(geometry.inset).toBeCloseTo(geometry.expectedInset, 0);
  expect(geometry.main).toBe(0);
  expect(geometry.contents).toBeLessThanOrEqual(geometry.pageWidth + 1);

  await page.keyboard.press('Escape');
  await launch('advice-landscape');
  await expect(dialog.locator('.detail-toc-sub button')).toHaveCount(6);
  await expect(dialog.locator('.window-schedule-table').first()).toBeInViewport();
  await expect(dialog.locator('.detail-evidence').first()).toHaveJSProperty('open', false);
  await captureDetail(page, 'advice-landscape');
  const scrollHeight = await dialog.evaluate(node => node.scrollHeight);
  if (process.env.HIKARI_T03_CAPTURE) console.info(`T03 landscape detail scrollHeight: ${scrollHeight}px (1440×900, synthetic issue with two knowledge references)`);
  expect(scrollHeight).toBeLessThan(33437);
  await dialog.locator('[data-toc-target="manual-operation"]').press('Enter');
  await expect(dialog.locator('[data-copy-id="landscape:operation"] h4')).toBeFocused();
  await expect(dialog.locator('[data-copy-id="landscape:operation"]')).toBeInViewport();
  await dialog.locator('[data-toc-target="knowledge"]').click();
  await expect(dialog.locator('.knowledge-list > li')).toHaveCount(2);
  await expect(dialog.locator('.knowledge-attribution')).toBeInViewport();
  await expect(dialog.locator('.knowledge-attribution')).toContainText('CC BY 4.0');
  await expect(dialog.locator('.detail-evidence').first()).toBeInViewport();
  await captureDetail(page, 'advice-landscape-references');
});

test('T03 sources keeps the issue row and nested source record focus', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  const result = browserJournal();
  await openBrowserJournal(page, result);
  await page.locator('#newspaper [data-detail="sources"]').click();
  const dialog = page.locator('#detail');
  await expect(dialog.locator('[data-detail-section="edition"]')).toContainText('晨刊（08:00） · 第 1 期');
  await expect(dialog.locator('.sources-catalog thead th')).toHaveCount(4);
  await captureDetail(page, 'sources');
  const row = dialog.locator('[data-source-record]').first();
  await row.scrollIntoViewIfNeeded();
  const top = await dialog.evaluate(node => node.scrollTop);
  await row.click();
  await expect(page.locator('#source-record')).toBeVisible();
  await expect(page.locator('#close-source-record')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  expect(await dialog.evaluate(node => node.scrollTop)).toBe(top);
  const technical = dialog.locator('[data-detail-section="technical"] > details');
  await expect(technical).toHaveJSProperty('open', false);
  await technical.locator('summary').click();
  const series = technical.getByRole('table', { name: '观测点预报序列' });
  await expect(series).toBeVisible();
  await expect(series.getByRole('row', { name: /总短波辐射.*前一小时平均.*有效 24/ })).toBeVisible();
  await expect(dialog.locator('pre')).toHaveCount(0);
});
