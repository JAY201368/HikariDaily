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

test('location search retries the same text from Enter and the error button', async ({page})=>{
 const queries:string[]=[];
 await page.route('**/api/locations?*',route=>{
  queries.push(new URL(route.request().url()).searchParams.get('q')!);
  return queries.length<3?route.fulfill({status:503}):route.fulfill({json:{data:[],error:null}});
 });
 await page.goto('/');
 const input=page.getByRole('searchbox',{name:'投递地点'});
 await input.fill('南昌');
 const error=page.getByText('地点搜索暂不可用。',{exact:true});
 await expect(error).toBeVisible();
 await input.press('Enter');
 await expect.poll(()=>queries.length).toBe(2);
 await expect(error).toBeVisible();
 const retry=page.getByRole('button',{name:'重试',exact:true});
 if(page.viewportSize()!.width<768)expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
 await retry.click();
 await expect(page.getByRole('status').filter({hasText:'没有找到城市或区县'})).toBeVisible();
 await expect(input).toHaveValue('南昌');
 expect(queries).toEqual(['南昌','南昌','南昌']);
});

test('auth return has an actionable error link', async ({page})=>{
 await page.goto('/auth/return?error=email_not_verified');
 const link=page.getByRole('link',{name:'返回原页面'});
 await expect(link).toBeVisible();
 expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
 await expect(link).toHaveAttribute('href',/\/$/);
});
