import { test, expect } from '@playwright/test';
import { browserJournal, openBagSources, openBrowserJournal, openChapterEvidence } from '../fixtures/shared-journal-browser';

test('public issue remains the same across account events and never starts private advice',async({page})=>{
  let privateCalls=0;await page.route('**/api/workspace/advice',route=>{privateCalls++;return route.fulfill({status:500,json:{error:'unexpected private generation'}});});
  const result=browserJournal();await openBrowserJournal(page,result);
  await expect(page.locator('#newspaper .dateline')).toContainText('晨刊');
  await expect(page.locator('#newspaper .dateline')).not.toContainText('第 1 期');
  await expect(page.locator('aside[aria-label="共享日刊状态"]')).toHaveText('晨刊 · 内容生成 08:00 · 天气检查 08:00');
  await openBagSources(page);
  await expect(page.locator('#detail-body .journal-source-context dt').first()).toHaveText('当前期次');
  await expect(page.locator('#detail-body .journal-source-context dd').first()).toHaveText('晨刊（08:00） · 第 1 期');
  await page.keyboard.press('Escape');
  await page.locator('.site-header .brand').click();
  await expect(page.locator('#newspaper')).toBeInViewport();
  await page.evaluate(()=>window.dispatchEvent(new Event('hikari:workspace-changed')));
  for(const genre of result.journal!.body!.genres){
    await openChapterEvidence(page, genre.genre);
    await expect(page.locator('#detail-body')).toContainText('相关时段');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('#peer-reader')).toBeHidden();
    const guide=page.locator(`#newspaper [data-genre-target="${genre.genre}"]`);
    await expect(guide).toBeFocused();
    await expect(guide).toBeInViewport();
  }
  expect(privateCalls).toBe(0);
  await page.emulateMedia({media:'print'});
  await expect(page.locator('.full-advice-reading')).toBeVisible();
  await expect(page.locator('.full-advice-reading')).toContainText('相关时段');
});
