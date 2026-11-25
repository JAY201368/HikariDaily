import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { openBrowserJournal } from '../fixtures/shared-journal-browser';

test('T04 prints each genre on one illustrated spread with a single final entry', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  await openBrowserJournal(page);
  await page.locator('#newspaper [data-nav="book"]').click();
  await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase', 'reading');
  const spreads=page.locator('#spreads>.journal-spread');
  await expect(spreads).toHaveCount(3);
  for (const [index,genre] of ['landscape','portrait','street'].entries()) {
    const spread=spreads.nth(index);
    await expect(spread).toHaveAttribute('aria-hidden','false');
    const left=spread.locator('.book-page').first(), right=spread.locator('.book-page').last();
    await expect(left.locator('.journal-manual-part h3')).toHaveText(['时机','用光','取景']);
    await expect(left.locator('.journal-page-link')).toHaveCount(0);
    await expect(right.locator('.journal-manual-part h3')).toHaveText(['操作',/^胶片/,'备选']);
    await expect(right.locator('.diagram')).toHaveAttribute('data-diagram',genre==='landscape'?'horizon':genre);
    await expect(right.locator('.journal-page-link')).toHaveAttribute('data-detail',`advice-${genre}`);
    await expect(right.locator('.film-can').first()).toBeVisible();
    await expect.poll(() => right.locator('.film-can').evaluateAll(images => images.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
    for (const face of [left,right]) {
      await expect(face).toHaveCSS('overflow','clip');
      await expect(face.locator('.page-running')).toContainText('2026-11-17 · 晨刊');
      expect(await face.evaluate(node=>{
        const body=node.querySelector<HTMLElement>('.journal-page-content')!;
        const bottom=node.querySelector<HTMLElement>('.journal-page-link')??node.querySelector<HTMLElement>('.page-number')!;
        return bottom.offsetTop-body.offsetTop-body.offsetHeight;
      })).toBeGreaterThanOrEqual(10);
    }
    if (process.env.HIKARI_T04_CAPTURE && genre !== 'street') {
      const directory='temp/stage05-t04-desktop';
      await mkdir(directory,{recursive:true});
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path:`${directory}/handbook-${genre}-1440x900.png`, animations:'disabled', style:'nextjs-portal { visibility: hidden !important; }' });
    }
    if (genre !== 'street') {
      await page.locator('#book-nav #next-page').press('Enter');
      await expect(page.locator('#turn-leaf')).toBeHidden();
    }
  }
  const entry=spreads.nth(2).locator('.journal-page-link');
  await entry.press('Enter');
  await expect(page.locator('#detail')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
});

test('handbook fills the reading layer and closes from its background', async ({ page }) => {
  await openBrowserJournal(page);
  await page.locator('#newspaper [data-nav="book"]').click();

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
  await expect(page.locator('#newspaper [data-nav="book"]')).toBeFocused();
});

test('closing carries the selected left page and paper stack with the cover', async ({ page }) => {
  test.skip(test.info().project.name !== 'wide', 'Double-page closing motion');
  await openBrowserJournal(page);
  const reader = page.locator('#peer-reader');
  for (const genre of [0, 1, 2]) {
    await page.locator('#newspaper [data-nav="book"]').click();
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
