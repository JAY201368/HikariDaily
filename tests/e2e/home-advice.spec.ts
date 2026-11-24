import { test, expect } from '@playwright/test';
import { browserJournal, openBrowserJournal } from '../fixtures/shared-journal-browser';

test('public issue remains the same across account events and never starts private advice',async({page})=>{
  let privateCalls=0;await page.route('**/api/workspace/advice',route=>{privateCalls++;return route.fulfill({status:500,json:{error:'unexpected private generation'}});});
  const result=browserJournal();await openBrowserJournal(page,result);
  await expect(page.locator('#newspaper .dateline')).toContainText('晨刊');
  await expect(page.locator('#newspaper .dateline')).not.toContainText('第 1 期');
  await expect(page.locator('aside[aria-label="共享日刊状态"]')).toHaveText('晨刊 · 内容生成 08:00 · 天气检查 08:00');
  await page.locator('#newspaper [data-detail="sources"]').click();
  await expect(page.locator('#detail-body .journal-source-context dt').first()).toHaveText('当前期次');
  await expect(page.locator('#detail-body .journal-source-context dd').first()).toHaveText('晨刊（08:00） · 第 1 期');
  await page.keyboard.press('Escape');
  await page.evaluate(()=>window.dispatchEvent(new Event('hikari:workspace-changed')));
  for(const genre of result.journal!.body!.genres){
    await page.locator(`#newspaper [data-detail="advice-${genre.genre}"]`).click();
    await expect(page.locator('#detail-body')).toContainText(genre.advice.full);
    for(const copy of Object.values(genre.manual))await expect(page.locator('#detail-body')).toContainText(copy.full);
    await page.keyboard.press('Escape');
  }
  expect(privateCalls).toBe(0);
  await page.emulateMedia({media:'print'});
  await expect(page.locator('.full-advice-reading')).toBeVisible();
  await expect(page.locator('.full-advice-reading')).toContainText(result.journal!.body!.genres[0].manual.film.full);
});
