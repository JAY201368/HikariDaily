import { test, expect } from '@playwright/test';
test('ordinary no-location entry needs no upstream data and offers an accessible inline search',async({page})=>{
 const upstream:string[]=[];page.on('request',request=>{if(/open-meteo|api.met.no/.test(request.url()))upstream.push(request.url());});
 await page.goto('/');await expect(page.getByRole('heading',{name:'日刊投递登记单'})).toBeVisible();await expect(page.locator('#newspaper')).toHaveCount(0);await expect(page.locator('#hour-dial')).toHaveCount(0);
 await page.getByRole('button',{name:'选择拍摄地点'}).click();await expect(page.getByRole('searchbox',{name:'投递地点'})).toBeFocused();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 const box=await page.locator('.mailbox-front').boundingBox(), slip=await page.locator('.delivery-slip').boundingBox();
 if(page.viewportSize()!.width<768) expect(box!.y+box!.height-slip!.y).toBeGreaterThan(box!.height*.30);
 else expect(slip!.x).toBeGreaterThan(box!.x+box!.width);
 expect(upstream).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
