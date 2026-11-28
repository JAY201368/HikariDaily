import { expect, test } from '@playwright/test';
import { openBrowserJournal } from '../fixtures/shared-journal-browser';

test('subscription is centered, keeps its form and closes from the background', async ({ page }) => {
  await openBrowserJournal(page);
  const opener = page.locator('.subscription-pull');
  const reader = page.locator('#peer-reader');
  await expect(opener).toBeAttached();
  await page.evaluate(() => window.dispatchEvent(new Event('hikari:peer-dock')));
  await opener.click();
  await expect(reader).toHaveAttribute('data-phase', 'reading');
  await expect(reader.locator('.peer-toolbar')).toBeHidden();
  const mobile=page.viewportSize()!.width<768;
  await expect(mobile?reader.locator('.mobile-peer-top h2'):page.locator('#place')).toBeFocused();
  await expect(page.getByLabel('晨刊 08:00')).toBeChecked();

  const paper = await page.locator('#subscription').boundingBox();
  const viewport = page.viewportSize()!;
  expect(paper).not.toBeNull();
  expect(Math.abs(paper!.x + paper!.width / 2 - viewport.width / 2)).toBeLessThan(2);
  if(mobile) {
    expect(paper!.width).toBe(viewport.width);
    await expect(reader.locator('.mobile-peer-top button')).toBeInViewport();
  } else {
  expect(Math.abs(paper!.y + paper!.height / 2 - viewport.height / 2)).toBeLessThan(2);
  expect(paper!.x).toBeGreaterThan(16);
  if (test.info().project.name === 'wide') expect(paper!.width).toBe(760);
  }

  await page.locator('#place').fill('南昌');
  await page.getByLabel('午刊 14:00').check();
  await page.locator('#subscription button[type="submit"]').click();
  await expect(page.locator('#registration')).toBeVisible();
  await expect(page.locator('#registration-text')).toContainText('南昌 · 14:00 北京时间');
  await expect(reader).toHaveAttribute('data-phase', 'reading');
  if(mobile) await reader.locator('.mobile-peer-top button').click();
  else await reader.locator('.peer-surface').click({ position: { x: 5, y: 5 } });
  await expect(reader).not.toBeVisible();
  await expect(opener).toBeFocused();

  await opener.click();
  await expect(reader).toHaveAttribute('data-phase', 'reading');
  await expect(page.locator('#place')).toHaveValue('南昌');
  await expect(page.getByLabel('午刊 14:00')).toBeChecked();
  await expect(page.locator('#registration')).toBeVisible();
  await expect(page.locator('#registration-text')).toContainText('南昌 · 14:00 北京时间');
  await page.keyboard.press('Escape');
  await expect(reader).not.toBeVisible();
  await expect(opener).toBeFocused();
});
