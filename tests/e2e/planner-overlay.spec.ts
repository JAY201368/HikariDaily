import { expect, test } from '@playwright/test';

test.skip(process.env.HIKARI_SOURCE_MODE !== 'fixture', 'Explicit fixture weather required');

test('planner page grows and closes from the surrounding background', async ({ page }) => {
  if (test.info().project.name === 'wide') await page.setViewportSize({ width: 1920, height: 960 });
  await page.goto('/?place=geonames:1796236');
  await expect(page.locator('.dial-marks line')).toHaveCount(24);
  await page.locator('.notebook-object').evaluate(el => (el as HTMLButtonElement).click());
  const dialog = page.locator('.notebook-dialog');
  await expect(dialog).toHaveAttribute('data-phase', 'reading');
  await expect(dialog).toBeFocused();
  await expect(dialog.locator('.notebook-dialog-heading')).toHaveCount(0);

  const paper = await dialog.locator('.planner-welcome-page').boundingBox();
  expect(paper).not.toBeNull();
  expect(paper!.y).toBeGreaterThan(75);
  if (test.info().project.name === 'wide') {
    expect(paper!.width).toBeGreaterThan(850);
    expect(paper!.height).toBeGreaterThan(750);
  } else {
    expect(paper!.height).toBeGreaterThan(650);
  }
  await dialog.locator('.planner-welcome-page').click({ position: { x: 10, y: 10 } });
  await expect(dialog).toHaveAttribute('data-phase', 'reading');
  await dialog.click({ position: { x: 5, y: 5 } });
  await expect(dialog).not.toBeVisible();

  await page.locator('.notebook-object').evaluate(el => (el as HTMLButtonElement).click());
  await expect(dialog).toHaveAttribute('data-phase', 'reading');
  await page.mouse.click(2, 2);
  await expect(dialog).not.toBeVisible();
});
