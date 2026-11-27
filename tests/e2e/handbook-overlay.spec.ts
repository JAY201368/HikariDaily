import { expect, test } from '@playwright/test';
import { browserJournal, captureStage06, openBrowserJournal } from '../fixtures/shared-journal-browser';

test('the newspaper guide opens each illustrated chapter and preserves every section and the matched stock', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  const result=browserJournal();
  await openBrowserJournal(page,result);
  for (const [index,genre] of (['landscape','portrait','street'] as const).entries()) {
    const guide=page.locator(`#newspaper [data-genre-target="${genre}"]`);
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
    await expect(page.locator('#detail .detail-toc-link')).toHaveText(['相关时段','目标模型评估','参考知识']);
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
    const guide=page.locator('#newspaper [data-genre-target="portrait"]');
    await guide.scrollIntoViewIfNeeded();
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
    await page.locator('#newspaper [data-genre-target="landscape"]').click();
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
