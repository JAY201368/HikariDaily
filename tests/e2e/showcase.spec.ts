import { expect, test, type Page } from '@playwright/test';
import { copyFile, mkdir } from 'node:fs/promises';
import sharp from 'sharp';
import editorial from '../../src/content/showcase/editorial.json' with {type: 'json'};

const desktop = { width: 1440, height: 900 };
const capture = process.env.HIKARI_STAGE06_CAPTURE === '1';
const evidence = 'temp/stage06-t04-showcase';
test.use({ viewport: desktop });

async function screenshot(page: Page, name: string) {
  if (!capture) return;
  await mkdir(evidence, {recursive: true});
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(img => img.currentSrc && img.loading !== 'lazy').map(img => img.decode()));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await page.screenshot({path: `${evidence}/${name}.png`, animations: 'disabled', style: 'nextjs-portal {visibility:hidden !important}'});
}

test('Shanghai exhibits use the published pages and generate their three desktop posters', async ({page}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/showcase/demo?view=journey');
  const paper = page.locator('#newspaper');
  await expect(paper.locator('.headline h2')).toHaveText(editorial.frontPage.headline);
  await expect(paper.locator('.journal-dispatch p')).toHaveText(editorial.frontPage.paragraphs);
  await expect(page.locator('body')).toHaveAttribute('data-showcase-view','journey');
  await expect(page.locator('#stage')).toHaveAttribute('data-progress', /\d/);
  await screenshot(page, 'journey');
  await paper.locator('.journal-editorial-grid').scrollIntoViewIfNeeded();
  await screenshot(page, 'journal-columns');

  await page.goto('/showcase/demo?view=handbook');
  await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  const spreads = page.locator('#spreads > .journal-spread[data-genre="0"]');
  await expect(spreads.first().locator('.chapter-lead')).toHaveText(editorial.chapters.landscape!.lead);
  await screenshot(page, 'handbook');
  // The final spread can be padded on its right. Move to the spread containing the film.
  const film = spreads.locator('.journal-film-card');
  const filmSpread = Number(await film.evaluate(node => node.closest<HTMLElement>('.spread')!.dataset.genrePage));
  for (let turn = 0; turn < filmSpread; turn++) {
    await page.locator('#peer-reader #book-nav').getByRole('button', {name: '下一对开'}).click();
    await expect(page.locator('#turn-leaf')).toBeHidden();
  }
  await expect(film).toBeVisible();
  await expect(film.locator('.film-can').first()).toHaveAttribute('src', '/films/illustrated/kodak-ultramax-400.webp');
  await screenshot(page, 'handbook-film');

  await page.goto('/showcase/demo?view=planner');
  const planner = page.locator('.demo-planner-inline .shooting-reader-host[data-ready="true"]');
  const entry = planner.locator('#spread .plan-entry').filter({hasText: '江边的午后'});
  await expect(entry).toBeVisible();
  await expect(page.locator('#newspaper')).toHaveCount(0);
  await screenshot(page, 'planner');
  await entry.click();
  await expect(planner.locator('#spread textarea[data-field="intent"]').first()).toBeEditable();
  await screenshot(page, 'planner-writing');
  expect(errors).toEqual([]);

  if (capture) {
    const views = ['journey','handbook','planner'];
    await Promise.all(views.map(view => sharp(`${evidence}/${view}.png`).webp({quality: 90}).toFile(`${evidence}/${view}.webp`)));
    for (const view of views) await copyFile(`${evidence}/${view}.webp`, `public/showcase/${view}.webp`);
  }
});

test('the exhibition folds the newspaper and opens the same illustrated chapters', async ({page}) => {
  test.setTimeout(120_000);
  await page.goto('/showcase');
  const journey = page.frameLocator('.exhibit-journey iframe');
  await expect(page.locator('.exhibit-journey')).toHaveAttribute('data-ready','true');
  await expect(journey.locator('#newspaper .headline h2')).toHaveText(editorial.frontPage.headline);
  await screenshot(page,'exhibition');
  await page.getByRole('navigation',{name:'展示章节'}).getByRole('link',{name:'背包',exact:true}).click();
  await expect(journey.locator('#instruments')).toHaveAttribute('aria-hidden','false');
  await expect(page.getByRole('heading',{level:1})).toHaveText('随身仪表');
  await screenshot(page,'exhibition-bag');
  await page.getByRole('navigation',{name:'展示章节'}).getByRole('link',{name:'手册',exact:true}).click();
  const handbook = page.frameLocator('.exhibit-handbook iframe');
  await expect(page.locator('.exhibit-handbook')).toHaveAttribute('data-ready','true');
  await expect(handbook.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
  await expect(page.locator('.exhibit-handbook')).toBeInViewport({ratio: 0.99});
  await handbook.locator('#peer-reader #book-nav').getByRole('button',{name:'人像'}).click();
  await expect(handbook.locator('#turn-leaf')).toBeHidden();
  await expect(handbook.locator('#spreads .spread[aria-hidden="false"] .chapter-lead')).toHaveText(editorial.chapters.portrait!.lead);
  await screenshot(page,'exhibition-handbook');

  const navigation = page.getByRole('navigation', {name:'展示章节'});
  await navigation.getByRole('link', {name:'日报', exact:true}).click();
  await page.getByRole('button', {name:'减少动态'}).click();
  await expect(journey.locator('body')).toHaveClass(/\bstatic\b/);
  await navigation.getByRole('link', {name:'出刊'}).click();
  await expect(page.getByRole('heading', {name:'日刊如何出刊'})).toBeInViewport();
  await navigation.getByRole('link', {name:'背包', exact:true}).click();
  await expect(page.locator('.exhibit-journey')).toBeInViewport({ratio:0.95});
  await expect(journey.locator('#instruments')).toHaveAttribute('aria-hidden','false');
});

test('the no-script exhibition keeps all three poster surfaces', async ({browser, baseURL}) => {
  const context = await browser.newContext({javaScriptEnabled:false, viewport:desktop, baseURL});
  try {
    const page = await context.newPage();
    await page.goto('/showcase');
    for (const view of ['journey','handbook','planner']) {
      const exhibit = page.locator(`.exhibit-${view}`);
      await expect(exhibit.getByRole('img')).toBeVisible();
      await expect(exhibit.getByRole('img')).toHaveCSS('background-image',new RegExp(`showcase/${view}\\.webp`));
      await expect(exhibit.locator('iframe')).toBeHidden();
    }
  } finally { await context.close(); }
});
