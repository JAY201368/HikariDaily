import { expect, test, type Page } from '@playwright/test';
import { bookHtml } from '../../src/components/daily-journal/adapter';
import { paginateJournalHandbook } from '../../src/components/daily-journal/interactions/handbook-pagination';
import { browserJournal, captureStage06, openBrowserJournal } from '../fixtures/shared-journal-browser';
import { checkPaperCorners } from '../fixtures/paper-drag';

async function capturePocketBook(page: Page, name: string) {
  if (process.env.HIKARI_P2_CAPTURE === '1') {
    await page.screenshot({path:`/tmp/hikari-p2-${name}.png`, style:'nextjs-portal { visibility: hidden !important }'});
  }
}

async function desktopChapterGuide(page: Page, genre: string) {
  await expect(page.locator('.dial-marks > line')).toHaveCount(24);
  const guide=page.locator(`#newspaper [data-genre-target="${genre}"]`);
  // Centering this link can carry the tall newspaper past its folding point.
  await guide.evaluate(link=>link.scrollIntoView({block:'end',behavior:'instant'}));
  return guide;
}

test('the newspaper guide opens each illustrated chapter and preserves every section and the matched stock', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  const result=browserJournal();
  await openBrowserJournal(page,result);
  for (const [index,genre] of (['landscape','portrait','street'] as const).entries()) {
    const guide=await desktopChapterGuide(page,genre);
    await guide.press('Enter');
    await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
    const spreads=page.locator(`#spreads > .journal-spread[data-genre="${index}"]`);
    const opening=spreads.first().locator('.book-page').first();
    await expect(spreads.first()).toHaveAttribute('aria-hidden','false');
    const chapter=result.journal!.body!.editorial!.chapters[genre]!;
    await expect(opening.locator('.chapter-lead')).toHaveText(chapter.lead);
    await expect(opening.locator('.diagram')).toHaveAttribute('data-diagram',genre==='landscape'?'horizon':genre);
    const chip=opening.locator('[data-detail^="window-"]').first();
    if(await chip.count()) {
      await chip.press('Enter');
      await expect(page.locator('#detail .detail-status').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(chip).toBeFocused();
    }
    if (index === 0 && test.info().project.name === 'wide') await capturePocketBook(page,'desktop-1440');
    await captureStage06(page,`handbook-${genre}-opening`);
    await expect(spreads.locator('.journal-manual-part h3')).toHaveText(chapter.sections.map(s=>s.heading));
    await expect(spreads.locator('.journal-page-link')).toHaveCount(1);
    for (let i=1; i<await spreads.count(); i++) {
      await page.locator('#peer-reader #book-nav').getByRole('button',{name:'下一对开'}).press('Enter');
      await expect(page.locator('#turn-leaf')).toBeHidden();
    }
    const film=spreads.last().locator('.journal-film-card');
    await expect(film).toBeVisible();
    await expect(film).toContainText(chapter.film.note);
    await expect(film.locator('.journal-film-row strong')).toHaveText(`${chapter.film.type} · ${chapter.film.sensitivity}`);
    const stock=film.getByRole('img',{name:'Kodak ULTRAMAX 400'});
    await expect(stock).toBeVisible();
    await expect.poll(()=>stock.evaluate(image=>(image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await captureStage06(page,`handbook-${genre}-film`);
    const entry=spreads.last().locator('.journal-page-link');
    await entry.press('Enter');
    const detail = page.locator('#detail');
    await expect(detail.getByRole('heading', { level:2 })).toHaveText(`${['风光','人像','街拍'][index]} · 气象依据与参考知识`);
    await expect(detail.locator('.detail-toc-link')).toHaveText(['相关时段','参考知识']);
    await expect(detail.locator('.window-schedule-table .schedule-rating').first()).toBeAttached();
    await page.keyboard.press('Escape');
    await expect(entry).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(guide).toBeFocused();
  }
});

for (const mode of ['disabled','pre-morning','preparing','pending'] as const) {
  test(`prints the ${mode} chapter state on paper with the data illustration`, async ({page}) => {
    await page.setViewportSize({width:1440,height:900});
    const result=browserJournal(mode==='pending' ? {} : mode==='preparing' ? {status:'preparing'} :
      {status:'data-only',editorialDisabled:mode==='disabled',now:mode==='pre-morning'?'2026-11-17T03:00:00+08:00':undefined});
    if(mode==='pending') {
      const editorial=result.journal!.body!.editorial!;
      editorial.chapters.portrait=null;
      editorial.pendingGenres=['portrait'];
    }
    await openBrowserJournal(page,result);
    const guide=await desktopChapterGuide(page,'portrait');
    if(mode!=='pending') {
      await expect(page.locator('#newspaper .journal-dispatch .column-title')).toHaveText('今日总编手记');
      await expect(page.locator('#newspaper .journal-dispatch .editorial-notice')).toBeVisible();
      await expect(page.locator('#newspaper .journal-candidates')).toHaveCount(0);
    }
    await captureStage06(page,`newspaper-${mode}`);
    await guide.click();
    await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
    const spread=page.locator('#spreads > .journal-spread[aria-hidden="false"]');
    await expect(spread.locator('.chapter-candidates')).toBeVisible();
    await expect(spread.locator('.diagram')).toHaveAttribute('data-diagram','portrait');
    await expect(spread.locator('.editorial-notice')).toContainText({pending:'本篇待补印',disabled:'站点尚未启用 AI',preparing:'正在准备','pre-morning':'08:00'}[mode]);
    await expect(spread.locator('.journal-film-card')).toHaveCount(0);
    await expect(spread.locator('.journal-page-link')).toBeVisible();
    await captureStage06(page,`handbook-${mode}`);
  });
}

test('handbook fills the reading layer and closes from its background', async ({ page }) => {
  await openBrowserJournal(page);
  await page.locator('#newspaper [data-genre-target="landscape"]').click();

  const reader = page.locator('#peer-reader');
  await expect(reader).toHaveAttribute('data-phase', 'reading');
  await expect(reader.locator('.peer-toolbar')).toBeHidden();
  const navigation = reader.locator('#book-nav');
  const current = navigation.locator('[aria-current]');
  const inactive = navigation.locator('[data-genre]:not([aria-current])').first();
  await expect(current).toBeFocused();
  await expect(current).toHaveCSS('color', 'rgb(248, 240, 220)');
  await expect(current).toHaveCSS('border-bottom-color', 'rgb(227, 154, 116)');
  await expect(inactive).toHaveCSS('color', 'rgba(245, 236, 215, 0.72)');
  await inactive.hover();
  await expect(inactive).toHaveCSS('color', 'rgb(255, 248, 232)');

  if (test.info().project.name === 'wide') {
    const book = await page.locator('#spreads').boundingBox();
    const navBounds = await navigation.boundingBox();
    expect(book).not.toBeNull();
    expect(navBounds).not.toBeNull();
    expect(book!.width).toBeGreaterThan(1000);
    expect(book!.y).toBeGreaterThan(80);
    expect(navBounds!.y + navBounds!.height).toBeLessThan(950);
  }

  await page.locator('.peer-surface').click({ position: { x: 5, y: 5 } });
  await expect(reader).not.toBeVisible();
  await expect(page.locator('#newspaper [data-genre-target="landscape"]')).toBeFocused();
});

test('closing carries the selected left page and paper stack with the cover', async ({ page }) => {
  test.skip(test.info().project.name !== 'wide', 'Double-page closing motion');
  await openBrowserJournal(page);
  const reader = page.locator('#peer-reader');
  for (const genre of [0, 1, 2]) {
    await (await desktopChapterGuide(page,'landscape')).click();
    await expect(reader).toHaveAttribute('data-phase', 'reading');
    await page.locator(`#book-nav [data-genre="${genre}"]`).click();
    await expect(page.locator('#turn-leaf')).toBeHidden();
    const heading = await page.locator(`#spreads > .spread[data-genre="${genre}"] .genre-heading`).textContent();
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('[data-close-peer]')!.click();
      for (const selector of ['#book-cover', '.shell-left', '.paper-stack-left']) {
        const animation = document.querySelector(selector)!.getAnimations()[0];
        animation.pause();
        animation.currentTime = 60;
      }
    });
    await expect(page.locator('.cover-back .genre-heading')).toHaveText(heading!);
    await expect(page.locator('#spreads')).toHaveCSS('clip-path', 'inset(0px 0px 0px 50%)');
    const motion = await page.evaluate(() => ['#book-cover', '.shell-left', '.paper-stack-left'].map(selector => {
      const node = document.querySelector(selector)!;
      return { transform: getComputedStyle(node).transform, time: node.getAnimations()[0].currentTime };
    }));
    expect(motion.every(item => item.time === 60)).toBe(true);
    expect(motion[1].transform).toBe(motion[2].transform);
    expect(motion[0].transform).not.toBe('matrix(1, 0, 0, 1, 0, 0)');
    if (genre === 2) await page.screenshot({ path: '/tmp/hikari-handbook-closing.png' });
    await page.evaluate(() => {
      for (const selector of ['#book-cover', '.shell-left', '.paper-stack-left']) {
        document.querySelector(selector)!.getAnimations()[0].finish();
      }
    });
    await expect(reader).not.toBeVisible();
    await expect(page.locator('#handbook')).toHaveAttribute('data-phase', 'docked');
  }
});

for (const [width,height] of [[375,667],[390,844]]) {
  for (const mode of ['published','pending','data-only'] as const) {
    test(`pocket book prints every ${mode} page at ${width}×${height}`, async ({page},info) => {
      test.skip(info.project.name !== 'narrow', 'Single-page touch layout');
      await page.setViewportSize({width,height});
      const result=browserJournal({status:mode==='data-only'?'data-only':'published'});
      if (mode==='pending') {
        result.journal!.body!.editorial!.chapters.portrait=null;
        result.journal!.body!.editorial!.pendingGenres=['portrait'];
      }
      await openBrowserJournal(page,result);
      const guide=page.locator('#newspaper [data-genre-target="landscape"]');
      await guide.click();
      const reader=page.locator('#peer-reader');
      await expect(reader).toHaveAttribute('data-phase','reading');
      const frame=await reader.locator('.shell-right').boundingBox();
      const surface=await reader.locator('.peer-surface').boundingBox();
      expect(frame!.y).toBeGreaterThanOrEqual(surface!.y);
      expect(frame!.y+frame!.height).toBeLessThanOrEqual(surface!.y+surface!.height);
      const controls=reader.locator('.mobile-peer-top button,#book-nav button');
      await expect(controls).toHaveCount(6);
      for (const button of await controls.all()) {
        await expect(button).toBeInViewport({ratio:1});
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      const spreads=reader.locator('#spreads > .spread');
      const total=await spreads.count();
      for (const [i,g] of (['landscape','portrait','street'] as const).entries()) {
        const chapter=spreads.and(page.locator(`[data-genre="${i}"]`));
        const authored=result.journal!.body!.editorial?.chapters[g];
        await expect(chapter.locator('.journal-page-link')).toHaveCount(1);
        await expect(chapter.last().locator('.journal-page-link')).toHaveCount(1);
        await expect(chapter.locator('.diagram svg')).toHaveCount(1);
        if (authored) {
          await expect(chapter.locator('.journal-manual-part h3')).toHaveText(authored.sections.map(s=>s.heading));
          expect(await chapter.locator('.journal-manual-part p').allTextContents().then(ps=>ps.join('')))
            .toEqual(authored.sections.flatMap(s=>s.paragraphs).join(''));
          await expect(chapter.last().locator('.journal-film-card img')).toHaveCount(1);
        } else {
          await expect(chapter.locator('.editorial-notice')).toContainText(mode==='pending'?'本篇待补印':'天气与摄影数据版');
        }
      }
      for (let i=0;i<total;i++) {
        if (i) {
          await reader.getByRole('button',{name:'下一页',exact:true}).click();
          await expect(reader.locator('#turn-leaf')).toBeHidden();
        }
        const spread=spreads.nth(i), face=spread.locator(':scope > .book-page');
        await expect(face).toHaveCount(1);
        await expect(face).toBeInViewport({ratio:1});
        await expect(reader.locator('.book-page-counter')).toHaveText(`${i+1} / ${total}`);
        const geometry=await face.evaluate(page=>{
          const rect=page.getBoundingClientRect();
          const number=page.querySelector('.page-number')!.getBoundingClientRect();
          const link=page.querySelector('.journal-page-link')?.getBoundingClientRect();
          const blocks=[...page.querySelectorAll('.journal-page-content > *, .diagram svg, .journal-film-card img')];
          return {
            overflow:Math.max(page.scrollWidth-page.clientWidth,page.scrollHeight-page.clientHeight),
            outside:blocks.filter(el=>{
              const r=el.getBoundingClientRect();
              return r.top<rect.top-1 || r.left<rect.left-1 || r.right>rect.right+1 || r.bottom>(link?.top??number.top)-1;
            }).map(el=>el.className),
            linkFits:!link || link.height>=44 && link.bottom<number.top,
            orphan:!!page.querySelector('.journal-manual-part:has(h3):not(:has(p))'),
          };
        });
        expect(geometry,`printed face ${i+1}`).toEqual({overflow:0,outside:[],linkFits:true,orphan:false});
        if (mode==='published' && await spread.getAttribute('data-genre')==='0') {
          if (i===0) {
            await expect(face.locator('.diagram')).toBeVisible();
            await capturePocketBook(page,`${width}-opening`);
          } else if (await face.locator('.journal-film-card').count()) {
            await capturePocketBook(page,`${width}-film`);
          } else if (i===1 && width===390) await capturePocketBook(page,'390-body');
        }
        if (mode==='data-only' && width===390 && await spread.getAttribute('data-genre')==='2' && await face.locator('.editorial-notice').count())
          await capturePocketBook(page,'390-data-only');
      }
      await reader.locator('.mobile-peer-top button').click();
      await expect(guide).toBeFocused();
    });
  }
}

test('handbook corner drag previews, rolls back and turns exactly one sheet', async ({page}) => {
  await openBrowserJournal(page);
  await (await desktopChapterGuide(page, 'landscape')).press('Enter');
  const reader = page.locator('#peer-reader');
  await expect(reader).toHaveAttribute('data-phase','reading');
  const spread = reader.locator('#spreads');
  await checkPaperCorners(page, spread, reader.locator('#turn-leaf'), spread.locator('.spread[aria-hidden=false] .book-page'));
});

test('pocket book arbitrates touch, jumps directly by chapter and restores the same passage',async ({page},info)=>{
  test.skip(info.project.name==='wide','Single-page reader');
  const result=browserJournal();
  const route=await openBrowserJournal(page,result);
  const guide=page.locator('#newspaper [data-genre-target="landscape"]');
  await guide.click();
  const reader=page.locator('#peer-reader'), leaf=reader.locator('#turn-leaf');
  await expect(reader).toHaveAttribute('data-phase','reading');
  const current=reader.locator('#spreads > .spread[aria-hidden=false]');
  if (info.project.name==='narrow') {
    const session=await page.context().newCDPSession(page);
    const swipe=async(x:number,y:number,dx:number,dy:number)=>{
      await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      for (const t of [.3,.6,1]) await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*t,y:y+dy*t}]});
      await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await expect(leaf).toBeHidden();
    };
    await swipe(245,380,-120,0);await expect(current).toHaveAttribute('data-genre-page','1');
    await swipe(10,350,120,0);await expect(current).toHaveAttribute('data-genre-page','1');
    await swipe(120,380,125,0);await expect(current).toHaveAttribute('data-genre-page','0');
    await swipe(190,370,-5,100);await expect(current).toHaveAttribute('data-genre-page','0');
    await session.detach();
  }
  const portrait=reader.locator('#book-nav [data-genre="1"]');
  const animating=await portrait.evaluate((button: HTMLButtonElement)=>{
    button.click();
    const motion=document.querySelector('#turn-leaf')!.getAnimations()[0];
    if (motion) {motion.pause();motion.currentTime=115;}
    return motion?.effect?.getTiming().duration ?? 0;
  });
  expect(animating).toBe(info.project.name==='narrow'?320:0);
  if (animating) {
    await expect(reader.locator('.mobile-peer-top h2')).toHaveText('外拍手册 · 风光');
    await expect(reader.locator('.book-page-counter')).toHaveText(/^1 \/ /);
    await expect(leaf.locator('.leaf-front .genre-heading h2')).toHaveText('风光');
    await expect(leaf.locator('.leaf-back .genre-heading h2')).toHaveText('人像');
    await capturePocketBook(page,'390-midturn');
    await leaf.evaluate(n=>n.getAnimations()[0].finish());
  }
  await expect(leaf).toBeHidden();
  await expect(reader.locator('.mobile-peer-top h2')).toHaveText('外拍手册 · 人像');
  await reader.locator('#next-page').click();
  await expect(leaf).toBeHidden();
  const copy=await current.locator('[data-copy-id]').first().evaluate(n=>({id:n.dataset.copyId!,offset:Number(n.dataset.copyOffset??0)}));
  async function expectPassage() {
    await expect(current).toHaveAttribute('data-genre','1');
    const fragments=await current.locator(`[data-copy-id="${copy.id}"]`).evaluateAll(nodes=>nodes.map(n=>({
      start:Number(n.dataset.copyOffset??0),length:n.textContent!.length,
    })));
    expect(fragments.some(f=>f.start<=copy.offset && copy.offset<f.start+f.length)).toBe(true);
  }
  const stablePage=(await current.elementHandle())!;
  const stableHeight=await stablePage.evaluate(n=>n.clientHeight);
  await page.setViewportSize({width:390,height:824});
  await page.waitForTimeout(150); // Allow the resize debounce to fire.
  expect(await stablePage.evaluate(n=>n.isConnected && n.clientHeight)).toBe(stableHeight);
  for (const [w,h] of [[375,667],[390,844],[844,390],[390,844],[1440,900],[390,844]]) {
    const previous=(await current.elementHandle())!;
    await page.setViewportSize({width:w,height:h});
    await expect.poll(()=>previous.evaluate(n=>n.isConnected)).toBe(false);
    await expect.poll(()=>current.locator('.book-page').count()).toBe(w>=768?2:1);
    if (w<768) await expect.poll(()=>current.evaluate(n=>n.clientWidth)).toBe(w-44);
    await expectPassage();
  }
  await route.update(browserJournal({edition:2,now:'2026-11-17T09:00:00+08:00'}));
  await expect(page.locator('#newspaper')).toHaveAttribute('data-edition','synthetic-edition-2');
  await expect(reader).toHaveAttribute('data-phase','reading');
  await expectPassage();
  await reader.locator('.mobile-peer-top button').click();
  await expect(guide).toBeFocused();
});

test('single-face printing preserves long leads, unbroken sentences, a prose-ending chapter and data-only issues',async({page},info)=>{
  test.skip(info.project.name !== 'narrow','Narrow paper measurement');
  await page.setViewportSize({width:375,height:667});
  const result=browserJournal();
  await openBrowserJournal(page,result);
  await expect(page.locator('body')).toHaveClass(/mobile-portrait/);
  const lead='沿着江岸向西走。'.repeat(100);
  const sentence='把树枝放在画面边缘'.repeat(75)+'。';
  const printed=page.locator('#print-sample');
  await page.evaluate(({html,lead,sentence})=>{
    const sample=document.createElement('div');
    sample.id='print-sample';
    sample.innerHTML=html;
    const chapter=sample.firstElementChild!;
    chapter.querySelector('.chapter-lead')!.textContent=lead;
    chapter.querySelector('.journal-manual-part p')!.textContent=sentence;
    chapter.querySelector('.journal-film-card')!.remove();
    sample.replaceChildren(chapter);
    document.body.append(sample);
  },{html:bookHtml(result.journal),lead,sentence});
  await printed.evaluate(paginateJournalHandbook,{pagesPerSpread:1 as const});
  const paragraphs=[['.chapter-lead',lead],['[data-copy-id="landscape:section-0-0"]',sentence]];
  for(const [selector,source] of paragraphs){
    const fragments=await printed.locator(selector).evaluateAll(nodes=>nodes.map(n=>({text:n.textContent!,offset:Number(n.dataset.copyOffset)})));
    expect(fragments.length).toBeGreaterThan(1);
    let offset=0;
    for(const fragment of fragments){
      expect(fragment.offset).toBe(offset);
      expect(fragment.text).toBe(source.slice(offset,offset+fragment.text.length));
      if(selector==='.chapter-lead')expect(fragment.text).toMatch(/。$/);
      offset+=fragment.text.length;
    }
    expect(offset).toBe(source.length);
  }
  await expect(printed.locator('.journal-page-link')).toHaveCount(1);
  await expect(printed.locator('.spread').last().locator('.journal-page-link')).toHaveCount(1);
  await printed.evaluate((node,html)=>{node.innerHTML=html;},bookHtml(browserJournal({status:'data-only'}).journal));
  await printed.evaluate(paginateJournalHandbook,{pagesPerSpread:1 as const});
  for (const genre of ['0', '1', '2']) {
    const spreads = printed.locator(`:scope > .spread[data-genre="${genre}"]`);
    await expect(spreads.locator('.editorial-notice')).toContainText('天气与摄影数据版');
    await expect(spreads.locator('.journal-page-link')).toHaveCount(1);
    const pages = await spreads.evaluateAll(nodes => nodes.map(n => [n.dataset.genrePage, n.querySelectorAll(':scope > .book-page').length]));
    expect(pages).toEqual(pages.map((_, i) => [String(i), 1]));
  }
});
