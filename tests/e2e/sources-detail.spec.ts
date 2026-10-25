import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import type { Briefing } from '../../src/domain/types';

test.skip(process.env.HIKARI_SOURCE_MODE!=='fixture','Requires explicit fixture mode and location preload');

test('source reading sheet preserves audit details and fits the reading viewport',async({page,request},info)=>{
 const b=(await (await request.get('/api/briefing?place=geonames:1796236')).json()).data as Briefing;
 await page.goto('/?place=geonames:1796236');
 await expect(page.locator('.dial-marks > line')).toHaveCount(24);
 const opener=page.locator('.site-footer [data-detail="sources"]');
 await opener.focus();await opener.press('Enter');
 const sheet=page.locator('#detail .sources-sheet');
 await expect(sheet.getByRole('heading',{name:'来源、更新时间与缺失说明'})).toBeVisible();
 await expect(sheet.locator('.sources-context')).toContainText(b.localDate);
 await expect(sheet.locator('.sources-entry')).toHaveCount(b.sources.length);
 await expect(sheet.locator('.sources-raw-hours')).not.toHaveAttribute('open');
 await expect(sheet.locator('.sources-diagnostics')).not.toHaveAttribute('open');
 await expect(sheet.locator('.sources-context')).toContainText('北京时间');
 await mkdir('/tmp/hikari-sources-review',{recursive:true});
 await page.screenshot({path:`/tmp/hikari-sources-review/${info.project.name}-overview.png`});
 const first=sheet.locator('.sources-source-details').first();
 await first.locator('summary').focus();await page.keyboard.press('Enter');
 await expect(first).toHaveAttribute('open','');
 await expect(first).toContainText(b.sources[0].id);
 await expect(first).toContainText('上游发布');
 const diagnostics=sheet.locator('.sources-diagnostics');
 if(b.warnings.length){
  await diagnostics.locator('summary').click();
  for(const warning of new Set(b.warnings))await expect(diagnostics).toContainText(warning);
  await diagnostics.locator('summary').click();
 }
 await sheet.locator('.sources-method summary').click();
 await expect(sheet.locator('.sources-method')).toContainText('US_EPA');
 await sheet.locator('.sources-raw-hours > summary').click();
 await expect(sheet.locator('.sources-raw-hours > section')).toHaveCount(24);
 expect(await sheet.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
 expect(await page.locator('#detail').evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
 await sheet.locator('.sources-raw-hours > summary').click();
 await first.scrollIntoViewIfNeeded();
 await page.screenshot({path:`/tmp/hikari-sources-review/${info.project.name}-details.png`});
 await page.keyboard.press('Escape');await expect(page.locator('#detail')).not.toBeVisible();
 await expect(opener).toBeFocused();
});
