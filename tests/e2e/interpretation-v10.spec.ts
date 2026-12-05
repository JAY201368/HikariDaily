import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { browserJournal, captureStage06, openBagSources, openBrowserJournal, openChapterEvidence } from '../fixtures/shared-journal-browser';

async function captureNewspaper(page: Page, state: string) {
  await captureStage06(page, `newspaper-${state}`);
  if (!process.env.HIKARI_T02_CAPTURE) return;
  const directory = 'temp/stage05-t02-desktop';
  await mkdir(directory, { recursive: true });
  const footer = page.locator('#newspaper .paper-footer');
  if (await footer.count()) {
    if (await footer.evaluate(node => node.getBoundingClientRect().bottom > innerHeight - 25)) {
      await footer.evaluate(node => scrollBy({ top: node.getBoundingClientRect().bottom - innerHeight + 35, behavior: 'instant' }));
    }
    await expect(footer).toBeInViewport();
  }
  await expect(page.locator('#newspaper .sky-timeline')).toBeInViewport();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.screenshot({
    path: `${directory}/newspaper-${state}-1440x900.png`,
    animations: 'disabled',
    style: 'nextjs-portal { visibility: hidden !important; }',
  });
}

async function captureDetail(page: Page, state: string) {
  await captureStage06(page, `detail-${state}`);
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

test('shared edition has two editorial columns, aligned tracks, real sunset and window keyboard navigation', async ({ page }) => {
  await page.setViewportSize({width:1440,height:900});
  const result=browserJournal();const route=await openBrowserJournal(page,result);
  await expect(page.locator('#newspaper .headline h2')).toHaveText(result.journal!.body!.editorial!.frontPage.headline);
  const columns=page.locator('#newspaper .journal-editorial-grid');
  await expect(columns.locator(':scope > div')).toHaveCount(2);
  await expect(columns.locator('.column-title')).toHaveText(['今日总编手记','外拍手册导览','今日光线','晚霞观察']);
  const geometry=await columns.evaluate(node=>{
    const [left,right] = getComputedStyle(node).gridTemplateColumns.split(' ').map(parseFloat);
    return {width:node.clientWidth,scroll:node.scrollWidth,ratio:left/(left+right)};
  });
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.width+1);
  expect(geometry.ratio).toBeCloseTo(.6,1);
  const newspaper=page.locator('#newspaper');
  await expect(newspaper.locator('.sky-timeline + .tl-opportunities')).toBeVisible();
  await expect(newspaper.locator('.tl-opp-bar')).toHaveCount(result.journal!.body!.timeline.windows.length);
  await expect(newspaper.locator('.sky-timeline .tl-opp-bar')).toHaveCount(0);
  await expect(newspaper.locator('.tl-solar-callout')).toHaveCount(4);
  await expect(newspaper.locator('.tl-legend')).toContainText('表盘选时');
  await expect(newspaper.locator('.light-mini-table .light-night')).toHaveCount(1);
  await expect(newspaper.locator('.weather-box-metrics dt')).toHaveText(['风况','远景','空气']);
  await expect(newspaper.locator('.journal-guide-head strong')).toHaveText(['风光','人像','街拍']);
  await expect(newspaper.locator('.journal-book-guide .state-pill').first()).toHaveCSS('color','rgb(61, 99, 71)');
  const tracks=await newspaper.locator('.tl-light,.tl-sky,.tl-ticks,.tl-opp-row').evaluateAll(nodes=>nodes.map(node=>{
    const {left,right}=node.getBoundingClientRect();return {left,right};
  }));
  for(const track of tracks)expect(track).toEqual(tracks[0]);
  const tickHeights=await newspaper.locator('.tl-ticks span').evaluateAll(nodes=>nodes.map(node=>node.clientHeight));
  expect(new Set(tickHeights).size).toBe(1);

  await captureNewspaper(page,'active');
  if(process.env.HIKARI_STAGE06_CAPTURE){await columns.scrollIntoViewIfNeeded();await captureStage06(page,'newspaper-columns');}
  const window= newspaper.locator('.tl-opp-bar').first();
  await window.focus();await page.keyboard.press('Enter');
  await expect(page.locator('#detail')).toBeVisible();
  const windowSheet = page.locator('#detail-body .detail-window-sheet');
  await expect(windowSheet.locator('.detail-window-meta > .detail-status')).toBeVisible();
  await expect(windowSheet.locator('.detail-window-meta > .detail-window-model')).toBeVisible();
  const windowLead = windowSheet.locator('.detail-window-lead');
  await expect(windowLead).toBeVisible();
  await expect(windowLead).toHaveCSS('border-left-width', '0px');
  await expect(windowSheet).not.toContainText('技术记录');
  const windowId=await window.getAttribute('data-window-id');
  const detailWindow=result.journal!.body!.timeline.windows.find(item=>item.id===windowId)!;
  const hourIndex=result.journal.weather.hours.findIndex(hour=>Date.parse(hour.start)<Date.parse(detailWindow.range.end)&&Date.parse(hour.end)>Date.parse(detailWindow.range.start));
  const weatherReading=result.journal.weather.interpretation.hours[hourIndex];
  const detailKpis=page.locator('#detail-body [data-detail-section="conditions"] .detail-kpi-grid');
  await expect(detailKpis.locator(':scope > div')).toHaveCount(4);
  await expect(detailKpis).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(detailKpis).not.toContainText('未知 · 未知');
  await expect(detailKpis).toContainText(weatherReading.sky.label);
  await expect(detailKpis).toContainText(weatherReading.wind.label);
  await expect(detailKpis).toContainText(weatherReading.air.label);
  await expect(detailKpis).toContainText('°C');
  await expect(detailKpis).not.toContainText(/阵风 \d+(?:\.\d+)? m\/s/u);
  await page.keyboard.press('Escape');await expect(window).toBeFocused();
  const guideChip = newspaper.locator('.journal-guide-windows .window-time-chip').first();
  const guideKey = await guideChip.getAttribute('data-detail');
  await expect(newspaper.locator(`.tl-opp-bar[data-detail="${guideKey}"]`)).toHaveCount(1);
  await guideChip.evaluate(chip => chip.scrollIntoView({ block: 'nearest', behavior: 'instant' }));
  await expect(guideChip).toBeInViewport();
  await guideChip.press('Enter');
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator('#detail-body .detail-kpi-grid')).toHaveCount(1);
  await route.update(browserJournal({edition:2,now:'2026-11-17T00:02:00Z'}));
  await expect(page.locator('[data-frontend="prototype"]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#detail')).toBeVisible();
  await page.keyboard.press('Escape');await expect(guideChip).toBeFocused();
  await page.locator('#newspaper [data-detail="sunset"]').click();
  await expect(page.locator('#detail-body')).not.toContainText('主要判断理由');
  await expect(page.locator('#detail-body')).not.toContainText('技术记录');
  await expect(page.locator('#detail-body')).toContainText('方向与时间变化');
});

test('edition refresh retains detail, reading anchor, hour and handbook page', async ({ page }) => {
  const initial=browserJournal();const route=await openBrowserJournal(page,initial);
  const full=await openChapterEvidence(page,'portrait');
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator('#detail-body .detail-header .note')).toContainText('晨刊');
  if (page.viewportSize()!.width<768) await page.locator('#detail .detail-toc-toggle').click();
  await page.locator('#detail-body [data-toc-target="knowledge"]').click();
  const top=await page.locator('#detail').evaluate(n=>n.scrollTop);
  const updated=browserJournal({edition:2,now:'2026-11-17T06:00:00Z'});
  updated.journal!.body!.editorial!.chapters.portrait!.film.note='光'.repeat(140);
  await route.update(updated);
  await expect(page.locator('[data-frontend="prototype"]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator('#detail-body .detail-header .note')).toContainText('午刊');
  await expect(page.locator('#detail-body .detail-header .note')).not.toContainText('晨刊');
  await expect(page.locator('#spreads>.spread[aria-hidden="false"] .page-running').first()).toContainText('2026-11-17 · 午刊');
  await expect(page.locator('#spreads>.spread[aria-hidden="false"] .journal-page-link')).toHaveAttribute('data-detail','advice-portrait');
  expect(await page.locator('#detail').evaluate(n=>n.scrollTop)).toBeGreaterThan(top-120);
  await expect(page.locator('body')).toHaveCSS('overflow','hidden');
  await page.keyboard.press('Escape');await expect(full).toBeFocused();
  await page.keyboard.press('Escape');await expect(page.locator('#peer-reader')).not.toBeVisible();
});

test('long manual short paragraphs continue across physical paper without losing text',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  const result=browserJournal();
  const body=result.journal!.body!;
  const chapter=body.editorial!.chapters.landscape!;
  chapter.lead='沿着江岸留出前景，让后方建筑形成清晰层次。';
  chapter.film.note='在中间调保留皮肤与远景建筑的层次。'.repeat(12).slice(0,180);
  chapter.sections=[
    {heading:'云层下的江岸',paragraphs:['沿着岸线调整机位。'.repeat(20),'绕开近处的护栏。'.repeat(16)]},
    {heading:'框住远处的建筑',paragraphs:['让明暗交界处穿过取景框。'.repeat(16)]},
    {heading:'从街口收束视线',paragraphs:['选择通透的背景，在边缘留出余量。'.repeat(20)]},
  ];
  const last=chapter.sections[2].paragraphs;
  const otherLength=chapter.lead.length+chapter.film.note.length+chapter.sections.flatMap(s=>s.paragraphs).slice(0,-1).join('').length;
  last[0]=last[0].repeat(2).slice(0,950-otherLength);
  expect(otherLength+last[0].length).toBe(950);
  const route=await openBrowserJournal(page,result);await page.locator('#newspaper [data-genre-target="landscape"]').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  const spreads=page.locator('#spreads>.spread');expect(await spreads.count()).toBeGreaterThan(3);
  const printed=await page.locator('#spreads>.spread[data-genre="0"] .journal-manual-part p').allTextContents();
  expect(printed.join('')).toBe(chapter.sections.flatMap(s=>s.paragraphs).join(''));
  const landscape = page.locator('#spreads>.spread[data-genre="0"]');
  await expect(landscape.locator('.diagram')).toHaveCount(1);
  await expect(landscape.locator('.journal-film-card .film-cans')).toHaveCount(1);
  await expect(landscape.locator('.journal-film-card p')).toHaveText(chapter.film.note);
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
  await captureStage06(page,'handbook-long-continuation');
  const continuation=await page.locator('#spreads>.spread[aria-hidden="false"]').getAttribute('data-genre-page');
  const next=browserJournal({edition:2,now:'2026-11-17T00:02:00Z'});next.journal!.body!.editorial!.chapters.landscape=structuredClone(chapter);
  await route.update(next);await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('#spreads>.spread[aria-hidden="false"]')).toHaveAttribute('data-genre-page',continuation!);
  await page.locator('#book-nav [data-genre="2"]').click();await expect(page.locator('#book-nav [data-genre="2"]')).toHaveAttribute('aria-current','');
});

for(const scenario of [
  {name:'preparing',options:{status:'preparing' as const}},
  {name:'data-only',options:{status:'data-only' as const}},
  {name:'updating',options:{status:'updating' as const}},
  {name:'retained-edition',options:{backgroundUpdating:true}},
  {name:'partial-missing',options:{partial:true}},
  {name:'weather-failed',options:{missing:true}},
  {name:'no-opportunity',options:{noOpportunity:true}},
  {name:'past',options:{now:'2026-11-17T15:00:00Z'}},
])test(`desktop state ${scenario.name}`,async({page})=>{
  const result=browserJournal(scenario.options);await openBrowserJournal(page,result);
  await expect(page.locator('#newspaper')).toBeVisible();
  await expect(page.locator('#newspaper')).toContainText(result.journal.localDate);
  if (result.error) await expect(page.getByRole('alert')).toContainText(result.error.code);
});

test('post-sunset edition opens the finished schedule and keeps the sunset compass',async({page}, info)=>{
  await page.setViewportSize({width:1440,height:900});
  await openBrowserJournal(page,browserJournal({now:'2026-11-17T15:00:00Z'}));
  const paper=page.locator('#newspaper');
  await expect(paper.locator('.journal-window-groups')).toHaveCount(0);
  await expect(paper.locator('.journal-window-empty')).toContainText('今日自然光时段已结束');
  await expect(paper.locator('.journal-window-empty [data-detail="timeline"]')).toBeVisible();
  await expect(paper.locator('.journal-book-guide .state-pill[data-state-tone="muted"]')).toHaveText(Array(3).fill('今日已结束'));
  await expect(paper.locator('.journal-book-guide .state-pill').first()).toHaveCSS('color','rgb(104, 99, 85)');
  await expect(paper.locator('.opportunity-muted')).toHaveText('资料不足');
  await expect(paper.locator('.sunset-compass .compass-sunset')).toBeVisible();
  await expect(paper.locator('.sunset-compass .compass-sector')).toHaveCount(0);
  await captureNewspaper(page,'post-sunset');

  const width = info.project.name === 'narrow' ? 360 : info.project.name === 'reduced-motion' ? 430 : 1440;
  if (width < 768) {
    await page.setViewportSize({width,height:844});
    await expect(page.locator('body')).toHaveClass(/mobile-portrait/);
  }
  await paper.locator('.journal-window-empty [data-detail="timeline"]').click();
  const dialog = page.locator('#detail');
  await expect(dialog.locator('.timeline-schedule-status')).toContainText(/今日可拍时段均已结束。明早清晨蓝调 \d\d:\d\d/u);
  await expect(dialog.locator('[data-detail-section="active"], .timeline-past-group, .detail-toc-toggle')).toHaveCount(0);
  await expect(dialog.locator('[data-detail-section="past"] h3')).toHaveText(/今日已结束 共 \d+ 段/u);
  const daytime = dialog.locator('[data-timeline-period="daytime"]');
  await daytime.click();
  await expect(daytime).toHaveAttribute('aria-pressed', 'true');
  expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  if (width < 768) {
    const boxes = await dialog.locator('.timeline-filter-bar button:visible').evaluateAll(
      buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    expect(new Set(boxes.map(box => box.top)).size).toBe(2);
    expect(boxes.every(box => box.height >= 44)).toBe(true);
  }
  await captureDetail(page, `timeline-evening-${width}`);
  await dialog.locator('[data-timeline-toolbar-reset]').click();
  await expect(dialog.locator('[data-timeline-period="all"]')).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name:'关闭', exact:true }).click();
  await expect(dialog).toBeHidden();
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
  await captureStage06(page,'folding');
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
  await page.locator('#newspaper [data-genre-target="landscape"]').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('#book-nav [aria-current]')).toBeFocused();
  await page.keyboard.press('Escape');await expect(page.locator('#newspaper [data-genre-target="landscape"]')).toBeFocused();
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

test('T04 desktop matrix and dial retain selection, keyboard selection and inline focus', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  const result=browserJournal({variedWeather:true});
  await openBrowserJournal(page,result);
  const paper=page.locator('#newspaper');
  await expect(paper.locator('.journal-editorial-grid')).toBeVisible();
  await captureT04(page,'newspaper-final');
  await page.locator('#journey').evaluate((journey:HTMLElement)=>{
    scrollTo({top:journey.offsetTop+Number(journey.dataset.readingDistance)*.46,behavior:'instant'});
  });
  await expect(page.locator('#instruments')).toHaveAttribute('aria-hidden','false');
  const dial=page.locator('#hour-dial');
  await expect(dial).toBeInViewport();
  await dial.press('ArrowRight');
  await expect(dial).toHaveAttribute('aria-valuenow','9');
  const r=result.journal.weather.interpretation.hours[9];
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
  await expect(dialog).toHaveCSS('width','1160px');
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
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  expect(await region.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await expect(matrix.locator('thead th[data-hour="0"]')).toBeInViewport();
  await expect(matrix.locator('thead th[data-hour="23"]')).toBeInViewport();
  await region.focus();
  await region.press('ArrowRight');
  expect((await sticky.boundingBox())!.x).toBeCloseTo(stickyBefore,0);
  const chosen=matrix.locator('[data-hour-detail="20"]');
  await chosen.click();
  await expect(dialog.locator('#hour-detail-title')).toHaveText('20:00');
  await expect(chosen).toBeFocused();
  await expect(chosen).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  await dial.press('End');
  for (const kind of ['direction','light'] as const) {
    const device=page.locator(`#instruments [data-device="${kind}"]`);
    await device.click();
    const meaning=dialog.locator('.device-meaning');
    await expect(meaning).toContainText(kind==='direction'?'街灯和橱窗':'街灯、橱窗和车流拍夜景');
    await expect(meaning).not.toContainText(result.journal.weather.interpretation.hours[23].sun.detail);
    await expect(meaning).not.toContainText(/柔光：|硬光：|忽明忽暗：/);
    await captureT04(page,`device-${kind}-night`);
    await page.keyboard.press('Escape');
    await expect(device).toBeFocused();
  }
});

test('empty location and across-day replacement keep explicit state',async({page})=>{
  await page.goto('/');await expect(page.getByRole('heading',{name:'日刊投递登记单'})).toBeVisible();
  const route=await openBrowserJournal(page);
  await page.locator('#newspaper [data-detail="overview"]').click();
  const next=browserJournal({date:'2026-11-18',now:'2026-11-18T00:00:00Z',status:'preparing'});
  await route.update(next);
  await expect(page.locator('[data-frontend="prototype"]')).toHaveAttribute('data-journal-projected-at',next.journal!.projectedAt);
  await expect(page.locator('#detail')).not.toBeVisible();await expect(page.locator('#newspaper')).toContainText('2026-11-18');
  await expect(page.locator('#newspaper')).toContainText('本期总编手记与外拍专栏正在准备');
});

test('no-script exports complete shared text, time records and sources',async({browser})=>{
  const {browserJournalHtml}=await import('../fixtures/shared-journal-browser');
  const result=browserJournal();const html=browserJournalHtml(result);
  const context=await browser.newContext({javaScriptEnabled:false,viewport:{width:1440,height:1000}});
  const page=await context.newPage();
  await page.route('**/synthetic-journal',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${readFileSync('src/app/globals.css','utf8')}</style></head><body class="static"><header class="site-header">人工合成共享日刊 · 无脚本阅读</header>${html}</body></html>`}));
  await page.goto('http://127.0.0.1:3100/synthetic-journal');
  await expect(page.locator('noscript').getByRole('heading',{name:'静态阅读说明'})).toBeVisible();
  for(const chapter of Object.values(result.journal!.body!.editorial!.chapters))await expect(page.locator('.static-reading')).toContainText(chapter!.film.note);
  await expect(page.locator('.static-reading')).toContainText('内容生成');await expect(page.locator('.static-reading')).toContainText('天气检查');
  await expect(page.locator('.static-reading')).toContainText('署名与使用许可');
  await expect(page.locator('.static-reading .detail-toc').first()).toBeHidden();
  await expect(page.locator('.static-reading .timeline-filters')).toBeHidden();
  await expect(page.locator('#static-sources [href="#static-hours"]')).toBeVisible();
  const advice = page.locator('#static-advice-landscape');
  await expect(advice.getByRole('heading', { name:'风光 · 气象依据与参考知识' })).toBeVisible();
  await expect(advice.locator('.schedule-rating').first()).toBeAttached();
  await advice.locator('.schedule-slot-chip:visible').first().click();
  await expect(page).toHaveURL(/#static-windows?-/);
  await page.locator('#static-timeline [data-detail^="window-"]:visible').first().click();
  await expect(page).toHaveURL(/#static-window-/);
  await page.locator('#newspaper [data-genre-target="portrait"]').click();await expect(page).toHaveURL(/#static-chapter-portrait$/);
  await expect(page.locator('#static-chapter-portrait')).toBeInViewport();
  await context.close();
});

test('source table and inline hourly detail retain their identity across an edition',async({page})=>{
  const route=await openBrowserJournal(page);
  const source = await openBagSources(page);
  const dialog = page.locator('#detail');
  const forward = dialog.locator('[data-source-table]');
  if (page.viewportSize()!.width<768) await dialog.locator('.detail-toc-toggle').click();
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
  await page.keyboard.press('Escape');await expect(source).toBeFocused();
  await page.locator('.site-header .brand').click();
  await expect(page.locator('#newspaper')).toBeInViewport();
  await page.locator('#newspaper .sky-timeline').click();await page.locator('#detail [data-hour-detail="10"]').click();
  await route.update(browserJournal({edition:3,now:'2026-11-17T00:04:00Z'}));
  await expect(page.locator('#hour-reading')).toBeVisible();await expect(page.locator('#hour-detail-title')).toContainText('10:00');
  await expect(page.locator('#detail [data-hour-detail="10"]')).toHaveAttribute('aria-pressed','true');
});

test('explicit synthetic sunset direction and ongoing wait use the public model fields',async({page}, testInfo)=>{
  const narrow = testInfo.project.name !== 'wide';
  await page.setViewportSize(narrow ? {width:360,height:800} : {width:1440,height:900});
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
    unknowns: ['受光云位置超出高度场空间支持'],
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
  sunset.windows=[{id:'synthetic-sunset-display',range:{start:'2026-11-17T16:40:00+08:00',end:'2026-11-17T17:10:00+08:00'},frameIds:[frame.id],level:4,qualification:'eligible',blockers:[],status:'ongoing',remainingRange:{start:'2026-11-17T16:50:00+08:00',end:'2026-11-17T17:10:00+08:00'},remainingMinutes:20,waitingValue:'worthwhile',extent,remainingLevel:4,remainingExtent:extent}];
  sunset.selection={state:'available',windowIds:['synthetic-sunset-display'],waitingWindowIds:[],activeWindowIds:['synthetic-sunset-display'],recordWindowIds:[]};
  Object.assign(journal.projection!.sunset,{state:sunset.state,windows:sunset.windows,selection:sunset.selection});
  journal.body!.risks = [{ ...sunset.evaluationRanges[0], code: 'air-quality', sourceIds: [],
    message: '空气不健康（美国标准 AQI 268），户外别久留。' }];
  journal.projection!.risks = journal.body!.risks;
  await openBrowserJournal(page,result);await expect(page.locator('#newspaper .sun-column')).toContainText('4 / 5 · 较高');
  await expect(page.locator('#newspaper .sun-column')).toContainText('250–280°');
  await expect(page.locator('#newspaper .sunset-compass .compass-sector')).toBeVisible();
  await expect(page.locator('#newspaper .sunset-elevation')).toHaveAccessibleName(/5–20°/);
  await captureNewspaper(page,'sunset-assessed');
  const opener = page.locator('#newspaper [data-detail="sunset"]');
  if (!narrow) {
    // Bring the link just inside the reading viewport without scrolling past the paper's fold point.
    await opener.evaluate(node => scrollBy({ top: Math.max(0, node.getBoundingClientRect().bottom - innerHeight + 12), behavior: 'instant' }));
    await expect(opener).toBeInViewport({ratio:1});
  }
  await opener.click();
  await expect(page.locator('#detail-body')).toContainText('剩余 16:50–17:10，20 分钟');
  await expect(page.locator('#detail-body')).toContainText('值得等待');
  const dialog = page.locator('#detail');
  await expect(dialog.locator('.detail-risk-item')).toBeInViewport({ratio:1});
  await expect(dialog.locator('.detail-risk-item time')).toHaveText('16:30–17:10');
  await expect(dialog.locator('.sunset-wait-primary')).toBeInViewport({ratio:1});
  await expect(dialog.locator('.sunset-wait-primary')).toContainText('该时段全程有空气质量提示');
  await expect(dialog.locator('.sunset-wait-direction')).toHaveText('局部峰值 16:52 · 西 250–280° · 仰角 5–20°');
  await expect(dialog.locator('.detail-kpi-grid > div')).toHaveCount(5);
  await expect(dialog.locator('.sunset-elevation')).toBeVisible();
  if (narrow) {
    const instruments = dialog.locator('.sunset-instruments');
    const compass = await instruments.locator('.sunset-compass').boundingBox();
    const elevation = await instruments.locator('.sunset-elevation-svg').boundingBox();
    expect(elevation!.x).toBeGreaterThan(compass!.x + compass!.width);
    await expect(dialog.locator('.detail-toc-toggle')).toHaveAttribute('aria-expanded', 'false');
  }
  await captureDetail(page, narrow ? 'sunset-opening-mobile' : 'sunset-opening');
  if (narrow) await dialog.locator('.detail-toc-toggle').click();
  await dialog.locator('[data-toc-target="heatmap"]').click();
  const heatmap = dialog.locator('.sunset-heatmap');
  await expect(heatmap.locator('th[scope="col"]')).toHaveCount(9);
  await expect(heatmap.locator('tbody tr')).toHaveCount(5);
  await expect(dialog.locator('[data-detail-section="heatmap"] details')).toHaveCount(0);
  const cells = heatmap.locator('[data-hm-info]');
  const inspected = cells.nth(20);
  const caption = dialog.locator('[data-heatmap-readout]');
  await expect(caption).toBeInViewport({ratio:1});
  await expect(heatmap.locator('button[tabindex="0"]')).toHaveCount(1);
  if (narrow) {
    await expect(cells.first()).toHaveCSS('min-height', '44px');
    await cells.first().tap();
    await expect(cells.first()).toHaveAttribute('aria-pressed', 'true');
    expect(await dialog.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(360);
  }
  await inspected.focus();
  const readout = '16:52 · 250–280° 西 · 着色强度 很高 · 覆盖率 90%';
  await expect(caption).toHaveText(readout);
  await expect(inspected).toHaveAccessibleName(readout);
  await expect(inspected).toHaveAttribute('title', readout);
  await expect(dialog.locator('[data-toc-target="evidence"], [data-detail-section="evidence"]')).toHaveCount(0);
  await expect(dialog).not.toContainText('技术记录');
  await page.keyboard.press('ArrowRight');
  await expect(cells.nth(21)).toBeFocused();
  await expect(caption).toContainText('16:57');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(inspected).toHaveClass(/is-inspected/);
  await expect(inspected).toHaveAttribute('aria-pressed', 'true');
  await expect(heatmap.locator('button[tabindex="0"]')).toHaveCount(1);
  if (!narrow) {
    await heatmap.locator('button.hm-tone-unknown').first().hover();
    await expect(caption).toContainText('着色强度 未知');
    await caption.hover();
    await expect(caption).toHaveText(readout);
  }
  await expect(dialog.locator('[data-toc-target="heatmap"]')).toHaveAttribute('aria-current', 'location');
  await expect(caption).toHaveText(readout);
  await expect(caption).toBeInViewport();
  await captureDetail(page, narrow ? 'sunset-heatmap-mobile' : 'sunset-heatmap-review');
  await expect(dialog.locator('.detail-main > .detail-data-note:last-child')).toHaveText('数据说明远方受光云层位置超出高空预报覆盖范围。');
  await expect(dialog.locator('pre')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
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
  result.journal!.projection!.sunset.evaluationRanges = evaluationRanges;
  await openBrowserJournal(page, result);
  await page.locator('#newspaper [data-detail="sunset"]').click();
  const dialog = page.locator('#detail');
  await expect(dialog).toHaveCSS('width', '980px');
  await expect(dialog.locator('.detail-toc')).toHaveCSS('position', 'sticky');
  await expect(dialog.locator('.detail-kpi-grid > div')).toHaveCount(5);
  const banner = dialog.locator('.sunset-heatmap-empty');
  await expect(banner).toHaveCount(1);
  await expect(banner).toContainText('16:16–18:11');
  await expect(banner).toContainText('气象风险资料不足');
  await expect(dialog.locator('.sunset-heatmap,[data-detail-section="heatmap"] details')).toHaveCount(0);
  await expect(dialog.locator('.detail-main details[open]')).toHaveCount(0);
  await expect(dialog.locator('.sunset-empty-lead')).toBeInViewport();
  await dialog.locator('[data-toc-target="heatmap"]').click();
  await expect(banner).toBeInViewport();
  await captureDetail(page, 'sunset-unknown-review');
});

test('T03 filters both timeline groups and keeps the selection on issue refresh', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  const portraitEdition = (now: string, edition: number) =>
    browserJournal({ now, edition, aqiByHour: { 7: 151, 8: 158 } });
  const result = portraitEdition('2026-11-17T09:05:00Z', 1);
  const route = await openBrowserJournal(page, result);
  const opener = page.locator('#newspaper [data-detail="timeline"]');
  await opener.click();
  const dialog = page.locator('#detail');
  const topRisk = dialog.locator('.detail-main > .timeline-filter-bar:first-child + .detail-risk-list[role="note"]');
  await expect(topRisk).toBeInViewport();
  await expect(topRisk.locator('p.detail-risk-item')).toContainText('07:00–09:00 空气不健康（美国标准 AQI 151–158）');
  await expect(topRisk.locator('ul, li')).toHaveCount(0);
  const bars = await page.locator('#newspaper .tl-opp-bar').evaluateAll(nodes =>
    nodes.map(node => [node.getAttribute('data-detail'), node.getAttribute('data-window-id')]).sort());
  const chips = await dialog.locator('.schedule-slot-chip').evaluateAll(nodes =>
    nodes.map(node => [node.getAttribute('data-detail'), node.getAttribute('data-window-id')]).sort());
  expect(chips).toEqual(bars);
  expect(new Set(bars.map(([key]) => key)).size).toBe(bars.length);
  const past = dialog.locator('.timeline-past-group');
  const active = dialog.locator('[data-detail-section="active"]');
  await expect(dialog.locator('.detail-toc, [data-detail-section="overview"], [data-detail-section="past"] h3')).toHaveCount(0);
  await expect(dialog.locator('.timeline-header-meta')).toContainText('共 9 段');
  await expect(dialog.locator('.dialog-top')).toHaveCSS('position', 'sticky');
  await expect(dialog.getByRole('button', { name:'关闭', exact:true }).locator('svg')).toHaveAttribute('stroke-width', '1.5');
  await expect(active.locator('.schedule-reason-risk').first()).toContainText('07:00–09:00 AQI 151–158');
  await expect(active.locator('.schedule-reason').first()).not.toContainText('户外别久留');
  await expect(past).toHaveJSProperty('open', false);
  await expect(past.locator('summary')).toBeInViewport();
  await captureDetail(page, 'timeline');
  const singleRow = active.locator('tr[data-single-slot]').first();
  const single = singleRow.locator('.schedule-slot-chip');
  expect(await single.evaluate(node => {
    const arrow = node.querySelector('.schedule-slot-arrow')!.getBoundingClientRect();
    return arrow.left >= node.querySelector('time')!.getBoundingClientRect().right &&
      arrow.right <= node.getBoundingClientRect().right;
  })).toBe(true);
  await singleRow.getByRole('rowheader').click();
  await expect(dialog.locator('.detail-window-strip')).toBeVisible();
  await dialog.locator('#detail-back').press('Enter');
  await expect(single).toBeFocused();
  await single.press('Enter');
  await dialog.locator('#detail-back').press('Enter');
  await expect(single).toBeFocused();

  await past.locator('summary').click();
  await dialog.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect.poll(() => dialog.evaluate(node => {
    const bar = node.querySelector('.timeline-filter-bar')!.getBoundingClientRect();
    const header = node.querySelector('.dialog-top')!.getBoundingClientRect();
    const top = node.getBoundingClientRect().top + node.clientTop;
    return node.scrollTop > 0 && Math.abs(header.top - top) <= 1 && Math.abs(bar.top - header.bottom) <= 1;
  })).toBe(true);
  const [genreTop, periodTop] = await dialog.locator('.timeline-filters button:first-child, .timeline-period-filters button:first-child').evaluateAll(
    nodes => nodes.map(node => node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2));
  expect(Math.abs(genreTop - periodTop)).toBeLessThan(2);

  const portraits = dialog.locator('[data-timeline-genre="portrait"]');
  await portraits.press('Enter');
  await expect(portraits).toHaveAttribute('aria-pressed', 'true');
  const empty = active.locator('[data-timeline-filter-empty]');
  await expect(empty).toBeVisible();
  await empty.getByRole('button', { name:'重置筛选' }).click();
  const allGenres = dialog.locator('[data-timeline-genre="all"]');
  await expect(allGenres).toBeFocused();
  await expect(dialog.locator('[data-timeline-toolbar-reset]')).toBeHidden();
  await portraits.press('Enter');
  await expect(dialog.locator('[data-timeline-filter-status]')).toContainText('共 3 段');
  await expect(past.getByRole('table').first()).toBeInViewport();
  expect(await dialog.locator('.schedule-slots-cell:visible').evaluateAll(cells => cells.every(cell => {
    const bounds = cell.getBoundingClientRect();
    return [...cell.querySelectorAll('.schedule-slot-chip')].every(chip => chip.getBoundingClientRect().right <= bounds.right);
  }))).toBe(true);
  const visibleRows = past.locator('tbody tr:not([hidden])');
  await expect(visibleRows.locator('.schedule-slot-chip')).toHaveCount(3);
  await expect(portraits).toContainText('(3)');
  const ids = await visibleRows.locator('.schedule-slot-chip').evaluateAll(buttons => buttons.flatMap(button =>
    button.getAttribute('data-detail')!.replace(/^windows?-/, '').split(',')));
  expect(ids.sort()).toEqual(result.journal!.body!.timeline.windows.filter(w => w.status === 'past' && w.genre === 'portrait').map(w => w.id).sort());
  for (const row of await past.locator('tbody tr:not([hidden])').all()) await expect(row).toHaveAttribute('data-window-genre', 'portrait');
  const morning = dialog.locator('[data-timeline-period="morning"]');
  await morning.click();
  await expect(morning).toHaveAttribute('aria-pressed', 'true');
  await route.update(portraitEdition('2026-11-17T09:06:00Z', 2));
  await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
  await expect(portraits).toHaveAttribute('aria-pressed', 'true');
  await expect(morning).toHaveAttribute('aria-pressed', 'true');
  await expect(past).toHaveJSProperty('open', true);
  const early = result.journal!.body!.timeline.windows.find(w => w.genre === 'portrait' && w.segments!.length > 1 && w.riskIntervals!.length)!;
  const entry = visibleRows.locator(`.schedule-slot-chip[data-detail="window-${early.id}"]`);
  const openPast = dialog.locator('.timeline-past-group');
  await expect(openPast).toHaveJSProperty('open', true);
  await entry.scrollIntoViewIfNeeded();
  const before = await dialog.evaluate(node => node.scrollTop);
  await entry.press('Enter');
  await expect(dialog.locator('.detail-window-strip')).toBeVisible();
  await expect(dialog.locator('.detail-risk-list')).toHaveCount(1);
  const risk = dialog.locator('[data-detail-section="overview"] .detail-risk-list[role="note"]');
  await expect(risk.locator('p.detail-risk-item')).toContainText('户外健康提示 · 07:00–09:00 空气不健康（美国标准 AQI 151–158）');
  await expect(risk.locator('ul')).toHaveCount(0);
  const segments = dialog.locator('[data-detail-section="segments"]');
  const segmentTable = segments.getByRole('table', { name:'包含子时段', includeHidden:true });
  await expect(segments.locator('details')).toHaveCount(0);
  await expect(segmentTable).toBeVisible();
  await expect(segmentTable.locator('tbody tr')).toHaveCount(2);
  await captureDetail(page, 'grouped-window');
  await expect(dialog.locator('[data-detail-section="conditions"] .detail-kpi-grid')).toHaveCount(1);
  const evidence = dialog.locator('[data-detail-section="evidence"]');
  await expect(evidence).toHaveCount(0);
  await expect(dialog.locator('[data-toc-target="evidence"]')).toHaveCount(0);
  await expect(dialog).not.toContainText('技术记录');
  expect(await dialog.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(await dialog.evaluate(node => node.clientWidth) + 1);
  await captureDetail(page, 'grouped-window-coverage');
  const back = dialog.locator('.dialog-top #detail-back');
  await expect(back).toHaveText('← 返回拍摄时段');
  await expect(dialog.locator('.dialog-top span')).toHaveText('逐光 · 时段详情');
  const longEdition = portraitEdition('2026-11-17T09:07:00Z', 3);
  const longJournal = longEdition.journal!;
  const longWindows = longJournal.body!.timeline.windows;
  const longWindow = longWindows.find(w => w.id === early.id)!;
  const dataGap = '远方受光云层位置超出高空预报覆盖范围';
  longWindow.segments![0].unknowns.push('受光云位置超出高度场空间支持');
  longWindow.segments = longWindow.segments!.flatMap(segment => {
    const start = Date.parse(segment.range.start), duration = Date.parse(segment.range.end) - start;
    const boundary = (index: number) => new Date(start + Math.round(index * duration / 3)).toISOString();
    return Array.from({ length: 3 }, (_, i) => ({ ...segment, range: { start: boundary(i), end: boundary(i + 1) } }));
  });
  longJournal.projection!.windows = longWindows;
  await route.update(longEdition);
  await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-3');
  const disclosure = segments.locator('details.detail-segments-disclosure');
  const summary = disclosure.locator('summary');
  await expect(summary).toHaveText('展开全部 6 个子时段明细', { useInnerText: true });
  await expect(disclosure).toHaveJSProperty('open', false);
  await expect(disclosure).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(disclosure).toHaveCSS('border-top-width', '0px');
  await expect(segmentTable).toBeHidden();
  await expect(evidence).toHaveCount(0);
  const dataNote = dialog.locator('.detail-main > .detail-data-note:last-child');
  await expect(dataNote).toContainText(dataGap);
  await expect(dataNote).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(dataNote).toHaveCSS('border-top-width', '1px');
  await expect(segmentTable).not.toContainText(dataGap);
  await captureDetail(page, 'window-disclosure');
  await summary.press('Enter');
  await expect(summary).toBeFocused();
  await expect(summary).toHaveText('收起全部 6 个子时段明细', { useInnerText: true });
  await expect(summary).toHaveCSS('border-bottom-width', '1px');
  await expect(segmentTable).toBeVisible();
  await expect(segmentTable.locator('tbody tr')).toHaveCount(6);
  await back.press('Enter');
  await expect(portraits).toHaveAttribute('aria-pressed', 'true');
  await expect(morning).toHaveAttribute('aria-pressed', 'true');
  await expect(past).toHaveJSProperty('open', true);
  await expect(dialog.locator('.timeline-past-group')).toHaveJSProperty('open', true);
  await expect(entry).toBeFocused();
  expect(Math.abs(await dialog.evaluate(node => node.scrollTop) - before)).toBeLessThan(2);
  await expect(back).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('slot detail fits the first screen and returns from the selected weather hour', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'narrow') await page.setViewportSize({ width: 360, height: 800 });
  const result = browserJournal({ now: '2026-11-17T00:58:00Z', aqiByHour: { 8: 151, 9: 158 } });
  const window = result.journal.body.timeline.windows.find(w => w.status === 'ongoing' && w.segments!.length >= 6)!;
  const blocked = result.journal.body.timeline.windows.find(w => w.genre === 'portrait' && w.status === 'ongoing')!;
  Object.assign(blocked, { qualification: 'blocked', blockers: ['预报阵风超过10.7米/秒，暂停推荐该时段。'] });
  result.journal.projection.windows = result.journal.body.timeline.windows;
  await openBrowserJournal(page, result);
  const opener = page.locator(`#newspaper .tl-opp-bar[data-window-id="${window.id}"]`);
  await opener.press('Enter');
  const dialog = page.locator('#detail');
  const timeline = dialog.getByRole('img', { name: /08:00–10:00 健康提示.*08:58 当前北京时间/u });
  await expect(timeline).toBeInViewport();
  await expect(dialog.locator('.detail-toc, [data-detail-section="overview"] h3')).toHaveCount(0);
  await expect(dialog.locator('.detail-window-lead')).toHaveCSS('font-size', '20px');
  expect(await timeline.locator('.detail-strip-ticks time:visible').evaluateAll(nodes =>
    nodes.every((node, i) => i === 0 || nodes[i - 1].getBoundingClientRect().right < node.getBoundingClientRect().left))).toBe(true);
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await captureDetail(page, `slot-${testInfo.project.name}`);

  const summary = dialog.locator('.detail-segments-disclosure > summary');
  await expect(summary.locator('.disclosure-closed')).toBeVisible();
  await expect(summary.locator('.disclosure-open')).toBeHidden();
  if (page.viewportSize()!.width < 768) expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await summary.press('Enter');
  await expect(summary.locator('.disclosure-closed')).toBeHidden();
  await expect(summary.locator('.disclosure-open')).toBeVisible();
  await expect(summary).toHaveCSS('outline-width', '2px');
  await expect(dialog.locator('tr[aria-current="time"]')).toContainText('AQI 151');
  expect(await dialog.evaluate(node => node.querySelector('.detail-data-table')!.getBoundingClientRect().right <= node.getBoundingClientRect().right)).toBe(true);
  const exit = dialog.getByRole('link', { name: '查看逐时气象明细 →' });
  await exit.press('Enter');
  await expect(dialog.getByRole('heading', { name: '24 小时天气与光线' })).toBeVisible();
  const hour = Number(window.range.start.slice(11, 13));
  await expect(dialog.locator(`[data-hour-detail="${hour}"]`)).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: '← 返回时段详情' }).press('Enter');
  await expect(exit).toBeFocused();
  await expect(summary.locator('.disclosure-open')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await page.locator(`#newspaper .tl-opp-bar[data-window-id="${blocked.id}"]`).press('Enter');
  await expect(dialog.locator('[data-strip-base="blocked"]')).toBeInViewport();
  await expect(dialog.locator('.detail-risk-item').first()).toContainText('预报阵风超过10.7米/秒');
  await expect(dialog.locator('.detail-window-meta [data-state-tone="good"]')).toHaveCount(0);
  await captureDetail(page, `slot-blocked-${testInfo.project.name}`);
});

test('advice time links and full-row clicks restore the same focus on Back', async ({ page }) => {
  await openBrowserJournal(page);
  const opener = await openChapterEvidence(page,'landscape');
  const dialog = page.locator('#detail');
  const row = dialog.locator('.window-schedule-table tr[data-single-slot]:visible').first();
  const chip = row.locator('.window-time-chip');
  await row.getByRole('rowheader').click();
  await expect(dialog.locator('.detail-window-strip')).toBeVisible();
  const back = dialog.locator('.dialog-top #detail-back');
  await expect(back).toHaveText('← 返回风光气象依据');
  await back.click();
  await expect(chip).toBeFocused();
  await chip.press('Enter');
  await expect(dialog.locator('.detail-window-strip')).toBeVisible();
  await back.click();
  await expect(chip).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('T03 keeps native detail scrolling, sticky headers and knowledge anchors', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  await page.emulateMedia({ reducedMotion:'reduce' });
  const result = browserJournal({ now:'2026-11-17T09:05:00Z' });
  const body = result.journal!.body!;
  const fieldcraft = JSON.parse(readFileSync('src/content/knowledge/original-fieldcraft.v1.json', 'utf8')) as
    typeof import('../../src/content/knowledge/original-fieldcraft.v1.json');
  body.knowledge = fieldcraft.chunks.slice(0, 2).map(chunk => ({
    key:chunk.id, entry:{ ...chunk, source:fieldcraft.source } as typeof body.knowledge[number]['entry'],
    genre:'landscape', opportunityIds:[], windowIds:[],
  }));
  body.editorial!.frontPage.knowledgeKeys = [body.knowledge[0].key];
  body.editorial!.chapters.landscape!.knowledgeKeys = body.knowledge.map(item => item.key);
  const radiationSeries = result.journal!.observer!.series.find(series => series.field === 'shortwaveRadiation')!;
  const dayStart = Date.parse(result.journal.weather.hours[0].start);
  for (const sample of radiationSeries.samples) {
    if (sample.value === null || !sample.validRange) continue;
    const hour = (Date.parse(sample.validRange.end) - dayStart) / 3_600_000 - .5;
    sample.value = hour >= 7 && hour <= 17 ? Math.round(580 * Math.sin(Math.PI * (hour - 7) / 10)) : 0;
  }
  for (const [index, hour] of result.journal.weather.hours.entries()) {
    hour.weather.cloudLow = { ...hour.weather.cloudTotal, value:index < 10 ? 14 : index < 17 ? 36 : 62 };
  }
  await openBrowserJournal(page, result);
  const dialog = page.locator('#detail');
  const launch = (kind: string) => page.locator(`#newspaper [data-detail="${kind}"]`).click();
  await launch('overview');
  await expect(dialog.locator('.detail-telemetry-summary, [data-toc-target="evidence"], [data-detail-section="evidence"]')).toHaveCount(0);
  await expect(dialog.locator('[data-toc-target="knowledge"]')).toHaveText('参考知识');
  await expect(dialog.locator('[data-detail-section="knowledge"] .knowledge-list > li')).toHaveCount(1);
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
    const header = dialog.querySelector('.dialog-top')!;
    dialog.scrollTop += node.getBoundingClientRect().top - header.getBoundingClientRect().bottom - 14;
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
  await openChapterEvidence(page, 'landscape');
  await expect(dialog.locator('.dialog-top')).toHaveCSS('position', 'sticky');
  await expect(dialog.locator('.detail-toc-link')).toHaveText(['相关时段','参考知识']);
  await expect(dialog.locator('.window-schedule-table').first()).toBeInViewport();
  const columns = await dialog.locator('.window-schedule-table').first().locator('thead th').evaluateAll(ths =>
    ths.map(th => Math.round(100 * th.getBoundingClientRect().width / th.closest('table')!.getBoundingClientRect().width)));
  expect(columns).toEqual([22,24,54]);
  const timeLink = dialog.locator('.schedule-slot-chip').first();
  await expect(timeLink).toHaveCSS('border-top-width', '0px');
  await expect(timeLink.locator('time')).toHaveCSS('text-decoration-line', 'underline');
  await expect(dialog.locator('[data-toc-target="evidence"], [data-detail-section="evidence"]')).toHaveCount(0);
  await captureDetail(page, 'advice-landscape');
  const knowledgeToc = dialog.locator('[data-toc-target="knowledge"]');
  await expect(dialog.locator('[data-detail-section="knowledge"] h3')).toBeInViewport();
  await knowledgeToc.press('Enter');
  await expect(dialog.locator('.knowledge-list > li')).toHaveCount(2);
  await expect(dialog.locator('.knowledge-attribution')).toBeInViewport();
  await expect(dialog.locator('.knowledge-attribution')).toContainText('CC BY 4.0');
  await expect(dialog.locator('[data-detail-section="knowledge"] h3')).toBeFocused();
  const attribution = dialog.locator('.knowledge-attribution a');
  await expect(attribution).toHaveCSS('text-decoration-line', 'underline');
  await expect(attribution).toHaveText('CC BY 4.0 ↗');
  await expect(attribution).toHaveAttribute('rel', 'noreferrer noopener');
  await captureDetail(page, 'advice-landscape-references');
});

test('mobile advice keeps opaque sticky bars, touch targets and keyboard focus rings', async ({ page }, info) => {
  test.skip(info.project.name === 'wide', 'Portrait drawer');
  const result = browserJournal({ now:'2026-11-17T09:05:00Z' });
  const body = result.journal.body!;
  const fieldcraft = JSON.parse(readFileSync('src/content/knowledge/original-fieldcraft.v1.json', 'utf8')) as
    typeof import('../../src/content/knowledge/original-fieldcraft.v1.json');
  body.knowledge = fieldcraft.chunks.slice(0, 2).map(chunk => ({
    key:chunk.id, entry:{ ...chunk, source:fieldcraft.source } as typeof body.knowledge[number]['entry'],
    genre:'landscape', opportunityIds:[], windowIds:[],
  }));
  body.editorial!.chapters.landscape!.knowledgeKeys = body.knowledge.map(item => item.key);
  await openBrowserJournal(page, result);
  await openChapterEvidence(page, 'landscape');
  const dialog = page.locator('#detail');
  const header = dialog.locator('.dialog-top');
  const toc = dialog.locator('.detail-toc');
  const toggle = toc.locator('.detail-toc-toggle');
  const summary = dialog.locator('.timeline-past-group summary');
  for (const control of [toggle, summary, dialog.locator('.window-time-chip:visible').first(),
      dialog.locator('.knowledge-attribution a'), dialog.locator('[data-collect-planner]')]) {
    await expect(control).toBeVisible();
    expect(await control.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  for (const bar of [header, toc]) {
    await expect(bar).toHaveCSS('position', 'sticky');
    await expect(bar).toHaveCSS('background-color', 'rgb(238, 230, 212)');
  }
  // Tab reaches the native disclosure without adding a second tab stop to its schedule rows.
  await dialog.locator('.window-time-chip:visible').last().focus();
  await page.keyboard.press('Tab');
  await expect(summary).toBeFocused();
  await expect(summary).toHaveCSS('outline-color', 'rgb(148, 59, 45)');
  await expect(summary).toHaveCSS('outline-style', 'solid');
  await summary.press('Enter');
  await expect(dialog.locator('.timeline-past-group')).toHaveJSProperty('open', true);
  await toggle.press('Enter');
  await page.keyboard.press('Tab');
  const firstAnchor = toc.locator('.detail-toc-link').first();
  await expect(firstAnchor).toBeFocused();
  await expect(firstAnchor).toHaveCSS('outline-offset', '-2px');
  await expect(firstAnchor).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  const heading = dialog.locator('[data-detail-section="knowledge"] h3');
  await expect(heading).toBeFocused();
  await expect.poll(() => heading.evaluate(node =>
    node.getBoundingClientRect().top - node.closest('dialog')!.querySelector('.detail-toc')!.getBoundingClientRect().bottom))
    .toBeGreaterThanOrEqual(0);
  if (process.env.HIKARI_T03_CAPTURE === 'advice-mobile' && info.project.name === 'narrow') {
    await page.screenshot({ path:'/tmp/hikari-advice-mobile.png', animations:'disabled' });
  }
});

test('T03 sources keeps the issue row and restores focus from the source record', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  const result = browserJournal();
  await openBrowserJournal(page, result);
  await openBagSources(page);
  const dialog = page.locator('#detail');
  await expect(dialog.locator('[data-detail-section="edition"]')).toContainText('晨刊（08:00） · 第 1 期');
  await expect(dialog.locator('.sources-catalog thead th')).toHaveCount(4);
  await captureDetail(page, 'sources');
  const row = dialog.locator('[data-source-record]').first();
  await row.scrollIntoViewIfNeeded();
  const top = await dialog.evaluate(node => node.scrollTop);
  await row.click();
  await expect(dialog.locator('.source-record')).toBeVisible();
  await expect(dialog.locator('#detail-title')).toBeFocused();
  await dialog.getByRole('button',{name:'← 返回来源说明'}).click();
  await expect(row).toBeFocused();
  expect(await dialog.evaluate(node => node.scrollTop)).toBe(top);
  for (const section of ['edition','providers','gaps','credits']) await expect(dialog.locator(`[data-detail-section="${section}"]`)).toHaveCount(1);
  await expect(dialog.locator('[data-detail-section="knowledge"], [data-toc-target="knowledge"]')).toHaveCount(0);
  await expect(dialog).not.toContainText('参考知识');
  await expect(dialog.locator('[data-detail-section="credits"] .sources-credits')).toContainText('CC BY 4.0');
  await expect(dialog).not.toContainText('观测点预报序列');
  await expect(dialog).not.toContainText('1000–100 hPa');
  await expect(dialog).not.toContainText('技术记录');
  await expect(dialog.locator('pre')).toHaveCount(0);
});
