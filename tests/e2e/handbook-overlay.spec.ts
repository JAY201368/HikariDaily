import { expect, test } from '@playwright/test';

test.skip(process.env.HIKARI_SOURCE_MODE !== 'fixture', 'Explicit fixture weather required');

test('handbook fills the reading layer and closes from its background', async ({ page }) => {
  await page.goto('/?place=geonames:1796236');
  await page.locator('#newspaper [data-nav="book"]').click();

  const reader = page.locator('#peer-reader');
  await expect(reader).toHaveAttribute('data-phase', 'reading');
  await expect(reader.locator('.peer-toolbar')).toBeHidden();
  await expect(page.locator('#book-nav [aria-current]')).toBeFocused();

  if (test.info().project.name === 'wide') {
    const book = await page.locator('#spreads').boundingBox();
    const navigation = await page.locator('#book-nav').boundingBox();
    expect(book).not.toBeNull();
    expect(navigation).not.toBeNull();
    expect(book!.width).toBeGreaterThan(1000);
    expect(book!.y).toBeGreaterThan(80);
    expect(navigation!.y + navigation!.height).toBeLessThan(950);
  }

  await page.locator('.peer-surface').click({ position: { x: 5, y: 5 } });
  await expect(reader).not.toBeVisible();
  await expect(page.locator('#newspaper [data-nav="book"]')).toBeFocused();
});
