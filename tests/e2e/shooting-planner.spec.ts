import { expect, test, type Locator, type Page } from '@playwright/test';

import { riversideNotebook, samplePhotoId } from '../fixtures/riverside-notebook';
import { checkPaperCorners } from '../fixtures/paper-drag';
import { browserJournal, openBrowserJournal, readInstruments } from '../fixtures/shared-journal-browser';

const planner = (page: Page) => page.locator('.shooting-reader-host');
const paper = (page: Page) => planner(page).locator('#spread');

async function openBagPlanner(page: Page) {
  await readInstruments(page);
  await page.locator('.planner-pull').click();
  await expect(page.locator('.shooting-reader')).toHaveAttribute('data-phase','reading');
  await expect(paper(page).locator('[data-action=new]')).toBeVisible();
}
test('clips an excerpt, places it in a new plan and reopens the inline snapshot', async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await openBrowserJournal(page,browserJournal());
  await page.locator('#newspaper [data-clip=dispatch]').click();
  await page.locator('.clip-notice').getByText('立即插入').click();
  await page.locator('.clip-stack [data-new]').click();
  await paper(page).locator('[data-field=intent]').first().click();
  await page.locator('.clip-notice').getByText('插入短链接').click();
  await paper(page).locator('.citation-hit').first().click();
  await expect(page.locator('.clip-detail')).toContainText('今日总编手记');
  await page.locator('.clip-head [data-act=close]').click();
  await page.reload();
  await openBagPlanner(page);
  await paper(page).locator('button[data-open]').filter({hasText:'今日总编手记'}).click();
  await expect(paper(page).locator('.citation-hit').first()).toBeVisible();
  await expect(paper(page)).not.toContainText('天气引用');
});

test('clips the selected instrument hour and keeps the reader open', async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await openBrowserJournal(page,browserJournal({status:'data-only'}),'street');
  await readInstruments(page);
  await page.locator('#hour-dial').press('End');
  const device=page.locator('body.mobile-portrait [data-mobile-device="weather"]');
  await (await device.count()?device:page.locator('.devices [data-device="weather"]')).click();
  await page.locator('#detail [data-clip="weather|23"]').click();
  await page.locator('.clip-notice').getByText('剪贴夹',{exact:true}).click();
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator('.clip-sheet')).toContainText('23 时气象记录卡');
  await page.locator('.clip-sheet [data-act=manage]').click();
  await page.locator('.clip-detail textarea').fill('江边拍摄');
  await page.locator('.clip-detail input[name=tag]').fill('雨天');
  await page.locator('.clip-detail button[type=submit]').click();
  await expect(page.locator('.clip-sheet')).toContainText('江边拍摄');
  await expect(page.locator('.clip-sheet')).toContainText('雨天');
});

async function openSampleDirectory(page: Page) {
  await page.route('**/__test-planner-storage', route => route.fulfill({ contentType: 'text/html', body: '' }), {times:1});
  await page.goto('/__test-planner-storage');
  await page.evaluate(async ({notebook,assetId}) => {
    const photo = await fetch('/textures/riverside-film.webp').then(response => {
      if (!response.ok) throw new Error('Unable to load the sample photo');
      return response.blob();
    });
    await new Promise<void>((resolve,reject) => {
      const request = indexedDB.open('hikari-shooting-planner', 2);
      request.onupgradeneeded = () => {
        for (const store of ['notebooks','assets','settings','operations']) {
          if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
        }
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['notebooks','assets','settings'],'readwrite');
        tx.objectStore('notebooks').put({notebook,revision:0,operationId:null,clock:1,pending:false,editId:'sample'},'guest');
        tx.objectStore('assets').put(photo,`guest:${assetId}`);
        tx.objectStore('settings').delete('view:guest');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }, {notebook:riversideNotebook,assetId:samplePhotoId});
  await openBrowserJournal(page);
  await openBagPlanner(page);
}
async function openSample(page: Page) {
  await openSampleDirectory(page);
  await paper(page).locator('[data-open]').click();
  await expect(planner(page).locator('.turning-leaf')).toHaveCount(0);
}
test('schedule time remains 24-hour outside the native editor and keeps the page stable', async ({page})=>{
  await page.emulateMedia({ reducedMotion:'reduce' });
  await openSample(page);
  const book=planner(page);
  await book.locator('[data-section="安排"]').click();
  const trigger=book.getByRole('button',{name:'拍摄时间 14:30',exact:true});
  const row=paper(page).locator('.schedule-entry:has([data-inline-key="schedule/walk/time"])');
  const rowHeight=(await row.boundingBox())!.height;
  const counter=await book.locator('#page-counter').textContent();
  if(page.viewportSize()!.width>=768){
    await book.locator('#back-button').press('Tab');
    await book.locator('#back-button').focus();
    await expect(book.locator('#back-button')).toHaveCSS('color','rgb(245, 236, 215)');
    await expect(book.locator('#back-button')).toHaveCSS('outline-color','rgb(241, 214, 146)');
  }
  await trigger.press('Enter');
  const input=row.locator('input[type=time]');
  await expect(input).toBeFocused();
  expect((await input.boundingBox())!.width).toBeGreaterThanOrEqual(118);
  await input.fill('17:45');
  expect((await row.boundingBox())!.height).toBeCloseTo(rowHeight,0);
  await input.press('Enter');
  const edited=book.getByRole('button',{name:'拍摄时间 17:45',exact:true});
  await expect(edited).toBeFocused();
  await expect(input).toBeHidden();
  await expect(book.locator('#page-counter')).toHaveText(counter!);
  await edited.press('Enter');
  await input.press('Escape');
  await expect(edited).toBeFocused();
  await edited.press('Control+z');
  await expect(trigger).toBeVisible();
  await trigger.press('Control+Shift+z');
  await expect(edited).toBeVisible();
  await edited.press('Enter');
  const nextTime=book.getByRole('button',{name:'拍摄时间 15:30',exact:true});
  await nextTime.focus();
  await expect(input).toBeHidden();
  await expect(nextTime).toBeFocused();
});
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function checkLeaf(page: Page) {
  const body = paper(page).locator('.page-body');
  await expect(body).toHaveCount(1);
  expect(await body.evaluate(n => ({ x: n.scrollWidth - n.clientWidth, y: n.scrollHeight - n.clientHeight }))).toEqual({ x: 0, y: 0 });
}
async function hitHeight(locator: Locator) {
  for (const button of await locator.all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
}

test('notebook fits its paper at each portrait size and preserves the reading position across the breakpoint', async ({page}) => {
  test.skip(test.info().project.name !== 'narrow');
  for (const [width, height] of [[360,640], [375,667], [390,844], [430,932]]) {
    await page.setViewportSize({ width, height });
    await openSample(page);
    await fits(page);
    const book = planner(page);
    const tabs = book.locator('#section-tabs button');
    await expect(tabs).toHaveText(['概况','安排','参考','笔记']);
    await hitHeight(tabs);
    const leaf = await paper(page).boundingBox();
    for (const tab of await tabs.all()) {
      const bounds = (await tab.boundingBox())!;
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(leaf!.y + 5);
    }
    await hitHeight(book.locator('#thumb-toggle,#next-page,#previous-page'));
    await expect(book.locator('#thumb-toggle')).toBeInViewport();
    const next = book.locator('#next-page');
    for (;;) {
      await checkLeaf(page);
      if (await next.isDisabled()) break;
      await next.click();
    }
    await book.locator('#thumb-toggle').click();
    await expect(book.locator('#thumbnail-strip')).toBeInViewport({ ratio: 1 });
    await book.locator('#thumbnail-strip button').first().click();
    await expect(book.locator('#page-counter')).toHaveText(/^1 \/ /);
  }
  await planner(page).locator('[data-section="参考"]').click();
  await page.setViewportSize({width:768,height:900});
  await expect(paper(page).locator('.page')).toHaveCount(2);
  await expect(paper(page).locator('[data-annotate]').first()).toBeVisible();
  await page.setViewportSize({width:767,height:900});
  await expect(paper(page).locator('.page')).toHaveCount(1);
  await expect(paper(page).locator('[data-annotate]').first()).toBeVisible();
});

test('continuous writing preserves the control through IME, paste and keyboard resize, then restores the caret page', async ({page}) => {
  test.skip(test.info().project.name === 'wide');
  await openSample(page);
  const book = planner(page);
  await book.locator('[data-section="笔记"]').click();
  await expect(book.locator('[data-section="笔记"]')).toHaveAttribute('aria-current', 'true');
  const counter = await book.locator('#page-counter').innerText();
  const visibleText = await paper(page).locator('[data-field="notes"]').inputValue();
  await paper(page).locator('[data-field="notes"]').click();
  const control = book.locator('[data-mobile-editor=open] textarea');
  await expect(control).toBeFocused();
  await expect(control).toHaveValue(visibleText);
  await expect(control).toHaveCSS('font-size','16px');
  const original = await control.elementHandle();
  await control.evaluate((n:HTMLTextAreaElement) => n.setSelectionRange(n.value.length,n.value.length));
  await control.dispatchEvent('compositionstart');
  await page.keyboard.insertText('晨光');
  await control.dispatchEvent('compositionend', {data:'晨光'});
  const pasted = '\n长椅、栏杆与树影。'.repeat(90);
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.evaluate(text => navigator.clipboard.writeText(text), pasted);
  await control.press('ControlOrMeta+v');
  await expect(control).toHaveValue(visibleText + '晨光' + pasted);
  await page.setViewportSize({width:390,height:560});
  expect(await control.evaluate((n, original) => n === original, original)).toBe(true);
  await expect(book.locator('#page-counter')).toHaveText(counter);
  await expect(book.locator('#mobile-writing-done')).toBeInViewport({ratio:1});
  await book.locator('#mobile-writing-done').click();
  const fragment = paper(page).locator('[data-field="notes"]');
  await expect(fragment).toHaveAttribute('data-end', String((visibleText+'晨光'+pasted).length));
  await page.setViewportSize({width:390,height:844});
  await fragment.click();
  await expect(control).toHaveValue(visibleText+'晨光'+pasted);
  await control.press('Escape');
  await expect(control).toHaveCount(0);
  await checkLeaf(page);
});

test('planner opens from the bag, creates and finds a plan and returns focus to the pull', async ({page}) => {
  test.skip(test.info().project.name === 'wide');
  const pull = page.locator('.planner-pull');
  await openBrowserJournal(page);
  await openBagPlanner(page);
  const book = planner(page);
  const heading = paper(page).getByRole('heading',{name:'目录'});
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCSS('outline-style','none');
  await expect(book.locator('.planner-app')).toHaveAttribute('data-input-modality','pointer');
  await page.keyboard.press('Tab');
  await expect(book.locator('.planner-app')).toHaveAttribute('data-input-modality','keyboard');
  await expect(book.locator(':focus').last()).toHaveCSS('outline-style','solid');
  await page.keyboard.press('Shift+Tab');
  await expect(paper(page).locator('[data-plan-search]')).not.toBeFocused();
  await fits(page);
  await paper(page).locator('[data-action=new]').click();
  const title = '周末沿着黄浦江的街巷拍摄建筑与午后的人像';
  await book.locator('[name=title]').fill(title);
  await book.locator('#writing-form [type=submit]').click();
  await book.locator('[data-section=安排]').click();
  await paper(page).locator('[data-action=add-checklist]').click();
  await paper(page).locator('[data-field=label]').click();
  await book.locator('#mobile-writing-control').fill('备用胶片');
  await book.locator('#mobile-writing-done').click();
  await paper(page).locator('[data-check]').check();
  await expect(paper(page).locator('[data-check]')).toBeChecked();
  await paper(page).locator('[data-remove-checklist]').click();
  await expect(paper(page).locator('[data-check]')).toHaveCount(0);
  await book.locator('[data-section=笔记]').click();
  await paper(page).locator('[data-action=add-page]').click();
  await paper(page).locator('[data-field=text]').click();
  await book.locator('#mobile-writing-control').fill('晚霞的江岸');
  await book.locator('#mobile-writing-done').click();
  await paper(page).locator('[data-remove-extra]').click();
  await book.locator('#confirm-done').click();
  await book.locator('#toast [data-action=undo]').click();
  await expect(paper(page).locator('[data-field=text]')).toHaveValue('晚霞的江岸');
  await book.locator('#back-button').click();
  const search = paper(page).locator('[data-plan-search]');
  await search.fill('晚霞');
  await expect(search).toBeFocused();
  expect(await search.evaluate((n:HTMLInputElement)=>n.selectionStart)).toBe(2);
  const entry = paper(page).locator('[data-open]');
  await expect(entry.locator('strong')).toHaveText(title);
  await expect(entry.locator('mark')).toHaveText('晚霞');
  await entry.click();
  await expect(paper(page).locator('[data-field=text]')).toHaveClass(/search-match/);
  await book.locator('#mobile-close').click();
  await expect(pull).toBeFocused();
  await expect(pull).toHaveCSS('outline-style','none');
});

test('photo gestures discard interrupted strokes and crops, and map zoomed positions into the saved image', async ({page}) => {
  test.skip(test.info().project.name === 'wide');
  await openSample(page);
  const book = planner(page);
  await book.locator('[data-section=参考]').click();
  await paper(page).locator('[data-annotate]').first().click();
  const dialog = book.locator('#annotation-dialog');
  expect(await dialog.boundingBox()).toMatchObject({x:0,y:0,width:390,height:844});
  await hitHeight(dialog.locator('.annotation-tools button'));
  const canvas = dialog.locator('canvas');
  async function point(type: string, id: number, x: number, y: number) {
    await canvas.dispatchEvent(type,{ pointerId:id, pointerType:'touch', isPrimary:id===1, button:0, clientX:x,clientY:y });
  }
  const bounds = (await canvas.boundingBox())!, mid = bounds.y + bounds.height/2;
  for (const tool of ['pen','crop']) {
    await dialog.locator(`[data-tool=${tool}]`).click();
    await point('pointerdown',1,135,mid);
    await point('pointermove',1,150,mid+40);
    await point('pointercancel',1,150,mid+40);
    await expect(dialog.locator('#annotation-undo')).toBeDisabled();
  }
  await dialog.locator('[data-tool=pen]').click();
  await point('pointerdown',1,150,mid); await point('pointermove',1,160,mid+4);
  await point('pointerdown',2,230,mid); await point('pointermove',2,333,mid);
  await point('pointerup',2,333,mid); await point('pointerup',1,160,mid+4);
  await expect(dialog.locator('#annotation-undo')).toBeDisabled();
  expect((await canvas.boundingBox())!.width).toBeGreaterThan(bounds.width);
  await dialog.locator('[data-tool=pan]').click();
  await point('pointerdown',1,150,mid); await point('pointermove',1,125,mid); await point('pointerup',1,125,mid);
  await expect(dialog.locator('#annotation-undo')).toBeDisabled();
  await dialog.locator('[data-tool=rectangle]').click();
  const zoomed = (await canvas.boundingBox())!;
  const x1=zoomed.x+zoomed.width*.4, x2=zoomed.x+zoomed.width*.55;
  const y1=zoomed.y+zoomed.height*.4, y2=zoomed.y+zoomed.height*.55;
  await point('pointerdown',1,x1,y1); await point('pointermove',1,x2,y2); await point('pointerup',1,x2,y2);
  await expect(dialog.locator('#annotation-undo')).toBeEnabled();
  await dialog.locator('#annotation-done').click();
  await expect(paper(page).locator('.photo-meta')).toContainText('2 条批注');
  await paper(page).locator('[data-annotate]').first().click();
  // Reopening resets the view transform. The new rectangle remains at its normalized original-image corner.
  const ink = await canvas.evaluate((node: HTMLCanvasElement) => {
    const ctx = node.getContext('2d')!;
    const pixels = ctx.getImageData(Math.floor(node.width*.4)-3,Math.floor(node.height*.4)-3,7,7).data;
    return pixels.some((r,i)=>i%4===0 && r > pixels[i+2]+45);
  });
  expect(ink).toBe(true);
});

test('long directory entries flow across leaves and the native search input survives filtering', async ({page}) => {
  test.skip(test.info().project.name !== 'narrow');
  await page.setViewportSize({width:360,height:640});
  await openSampleDirectory(page);
  const book = planner(page);
  const longTitle = '江岸步行与建筑摄影'.repeat(28);
  await paper(page).locator('[data-manage-plan]').click();
  await book.locator('#manage-title').fill(longTitle);
  await book.locator('#manage-save').click();
  let fullTitle = '';
  for (;;) {
    await checkLeaf(page);
    fullTitle += await paper(page).locator('.plan-entry strong').innerText();
    if (await book.locator('#next-page').isDisabled()) break;
    await book.locator('#next-page').click();
  }
  expect(fullTitle).toBe(longTitle);
  const search = paper(page).locator('[data-plan-search]');
  await search.focus();
  const native = await search.elementHandle();
  await search.fill('江岸');
  await expect(search).toBeFocused();
  expect(await search.evaluate((n, original) => n === original, native)).toBe(true);
  await expect(book.locator('#page-counter')).toHaveText(/^目录 1 \/ [2-9]/);
});

test('planner corner drag previews, rolls back and turns exactly one sheet', async ({page}) => {
  await openSample(page);
  await checkPaperCorners(page, paper(page), planner(page).locator('.turning-leaf'), paper(page).locator('.page'));
});

test('planner leaf turns around its left edge and reduced motion replaces the page immediately', async ({page}) => {
  test.skip(test.info().project.name === 'wide');
  await openSample(page);
  const book = planner(page);
  for (const forward of [true,false]) {
    const motion = await book.evaluate((host, advance) => {
      const root = host.shadowRoot!;
      const indicator = () => [root.getElementById('page-counter')!.textContent,
        ...Array.from(root.querySelectorAll('[data-section][aria-current=true]'), tab => tab.textContent)];
      const before = indicator();
      root.querySelector<HTMLButtonElement>(advance ? '#next-page' : '#previous-page')!.click();
      const leaf = root.querySelector<HTMLElement>('.turning-leaf');
      if (!leaf) return null;
      const effect = leaf.getAnimations()[0].effect as KeyframeEffect;
      return { before, after:indicator(), width:leaf.offsetWidth, paperWidth:root.getElementById('book')!.offsetWidth,
        origin:getComputedStyle(leaf).transformOrigin.split(' ')[0], duration:effect.getTiming().duration,
        frames:effect.getKeyframes().map(frame => frame.transform) };
    },forward);
    if (test.info().project.name === 'reduced-motion') expect(motion).toBeNull();
    else {
      expect(motion).toMatchObject({origin:'0px',duration:340,frames:forward ? ['rotateY(0deg)','rotateY(-180deg)'] : ['rotateY(-180deg)','rotateY(0deg)']});
      expect(motion!.width).toBe(motion!.paperWidth);
      if (forward) expect(motion!.after).toEqual(motion!.before);
    }
  }
});

test('the application saves mobile edits and uploads locally across a navigation', async ({page}) => {
  test.skip(test.info().project.name !== 'narrow');
  await openBrowserJournal(page);
  const book = planner(page);
  const openBagBook = async () => {
    await openBagPlanner(page);
    await expect(paper(page).locator('[data-plan-search]')).not.toBeFocused();
  };
  await openBagBook();
  await paper(page).locator('[data-action=new]').click();
  await book.locator('#writing-form [name=title]').fill('我的桥边计划');
  await book.locator('#writing-form [type=submit]').click();
  await paper(page).locator('[data-field=date]').fill('2026-11-29');
  await book.locator('[data-section=安排]').click();
  await paper(page).locator('[data-action=add-schedule]').click();
  await paper(page).getByRole('button', {name:'拍摄时间 未设置', exact:true}).click();
  await paper(page).locator('[data-field=time]').fill('15:30');
  await paper(page).locator('[data-field=time]').press('Enter');
  await book.locator('[data-section=参考]').click();
  const chooser = page.waitForEvent('filechooser');
  await paper(page).locator('[data-action=upload]').click();
  await (await chooser).setFiles('public/textures/riverside-film.webp');
  await expect(paper(page).locator('.photo-card')).toBeVisible();
  await expect(book.locator('#mobile-save-status')).toContainText('已保存到本机');
  await book.locator('#mobile-close').click();
  await expect(page.locator('.planner-pull')).toBeFocused();
  await page.goto('/');
  await openBagBook();
  await paper(page).locator('[data-open]').filter({hasText:'我的桥边计划'}).click();
  await book.locator('[data-section=概况]').click();
  await expect(paper(page).locator('[data-field=date]')).toHaveValue('2026-11-29');
  await book.locator('[data-section=安排]').click();
  await expect(paper(page).locator('[data-field=time]')).toHaveValue('15:30');
  await book.locator('[data-section=参考]').click();
  await expect(paper(page).locator('.photo-card img')).toHaveAttribute('src',/^blob:/);
});

test('drags a clip across sections into captions and new preparation rows',async ({page})=>{
  test.skip(test.info().project.name!=='wide');
  const errors:string[]=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.emulateMedia({reducedMotion:'reduce'});
  await openSampleDirectory(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.shooting-reader')).toBeHidden();
  await page.locator('#newspaper [data-clip=dispatch]').click();
  await openBagPlanner(page);
  await paper(page).locator('[data-open]').first().click();
  const book=planner(page);
  await book.locator('#clip-toggle').click();
  const panel=page.locator('.clip-stack');
  const grip=panel.locator('.clip-grip');
  const move=async (target:Locator)=>{
    const box=(await target.boundingBox())!;
    await page.mouse.move(box.x+box.width/2, box.y+box.height/2,{steps:9});
  };
  await expect(grip).toBeVisible();
  await expect.poll(async()=> (await book.locator('#book').boundingBox())!.x).toBeGreaterThan((await panel.boundingBox())!.x+(await panel.boundingBox())!.width);
  await move(grip);await page.mouse.down();
  await move(book.locator('[data-section=参考]'));
  await expect(paper(page).locator('.photo-button')).toBeVisible();
  await move(paper(page).locator('.photo-button'));await page.mouse.up();
  await expect(paper(page).locator('[data-field=caption]')).toHaveValue(/今日总编手记$/);
  await expect(panel).toBeVisible();
  await expect(book.locator('#toast')).toContainText('转为原文');
  await book.locator('#toast').getByText('转为原文').click();
  await expect(paper(page).locator('[data-field=caption]').first()).not.toHaveValue(/今日总编手记$/);
  await book.locator('#toast [data-action=undo]').click();
  await book.locator('[data-section=安排]').click();
  if (!await paper(page).locator('[data-action=add-checklist]').count()) await book.locator('#next-page').click();
  await move(grip);await page.mouse.down();
  await move(paper(page).locator('[data-action=add-checklist]'));await page.mouse.up();
  await expect(paper(page).locator('[data-field=label]').last()).toHaveValue('今日总编手记');
  await expect(panel).toContainText('已用 2 处');
  await book.locator('[data-section=概况]').click();
  const intent=paper(page).locator('[data-field=intent]').first();
  const before=await intent.inputValue();
  await move(grip);await page.mouse.down();await move(intent);
  await expect(page.locator('.clip-caret')).toBeVisible();
  await page.keyboard.press('Escape');await page.mouse.up();
  await expect(intent).toHaveValue(before);
  await expect(panel).toBeVisible();
  await expect(page.locator('.clip-notice')).toBeHidden();
  await move(grip);await page.mouse.down();await move(intent);await page.mouse.up();
  await expect(intent).toHaveValue(/今日总编手记/);
  await expect(panel).toContainText('已用 3 处');
  await page.setViewportSize({width:1024,height:768});
  await expect.poll(async()=> (await book.locator('#book').boundingBox())!.x).toBeGreaterThan((await panel.boundingBox())!.x+(await panel.boundingBox())!.width);
  const tab=await book.locator('[data-section=参考]').boundingBox();
  expect(tab!.x+tab!.width).toBeLessThanOrEqual(1024);
  await paper(page).locator('.citation-hit').first().click();
  await expect(panel.locator('.clip-detail')).toContainText('今日总编手记');
  expect(errors).toEqual([]);
});

test('clips selected words, associates existing text and removes only the loose paper',async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  const errors:string[]=[];
  page.on('pageerror',err=>errors.push(err.message));
  await openSampleDirectory(page);
  const book=planner(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.shooting-reader')).toBeHidden();
  if(page.viewportSize()!.width<768) await page.locator('.mobile-unfold-trigger').click();
  const paragraph=page.locator('#newspaper .journal-dispatch p').first();
  await paragraph.scrollIntoViewIfNeeded();
  const selected=await paragraph.evaluate(el=>{
    const range=document.createRange();range.setStart(el.firstChild!,0);range.setEnd(el.firstChild!,7);
    window.getSelection()!.removeAllRanges();window.getSelection()!.addRange(range);return range.toString();
  });
  await page.locator('.clip-selection [data-clip=selection]').click();
  await openBagPlanner(page);
  await paper(page).locator('[data-open]').first().click();
  const mobile=page.viewportSize()!.width<768;
  const field=paper(page).locator('[data-field=intent]').first();
  await field.click();
  const editor=mobile?book.locator('#mobile-writing-control'):field;
  await editor.evaluate((el:HTMLTextAreaElement)=>el.setSelectionRange(0,4));
  await book.locator(mobile?'#mobile-insert-clip':'#insert-clip').click();
  await expect(page.locator('.clip-sheet')).toContainText(selected);
  await expect(page.locator('.clip-stack')).toBeInViewport();
  await page.locator('.clip-stack [data-act=associate]').click();
  if (mobile) await book.locator('#mobile-writing-done').click();
  await expect(paper(page).locator('.citation-hit').first()).toBeVisible();
  await expect(field).toHaveValue(riversideNotebook.plans[0].intent);
  if(mobile) await book.locator('#mobile-clips').click();
  await page.locator('.clip-sheet [data-act=manage]').click();
  await page.locator('.clip-stack [data-act=remove]').click();
  await page.locator('.clip-stack [data-act=close]').click();
  await paper(page).locator('.citation-hit').first().click();
  await expect(page.locator('.clip-detail')).toContainText(selected);
  expect(errors).toEqual([]);
});

test('keeps handbook and window clippings separate, opens brass clip on the bag', async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await openBrowserJournal(page);
  await page.locator('#newspaper [data-genre-target=portrait]').click();
  const handbook=page.locator('#peer-reader[data-phase=reading]');
  await handbook.locator('#spreads > .spread [data-clip="chapter|portrait"]:visible').first().click();
  await handbook.locator('.clip-notice').getByText('剪贴夹',{exact:true}).click();
  await expect(handbook.locator('.clip-sheet')).toContainText('人像专栏');
  await handbook.locator('[data-act=close]').click();
  await page.keyboard.press('Escape');
  await expect(handbook).toBeHidden();
  await page.locator('#newspaper .window-time-chip[data-detail^=window]:visible').first().click();
  await page.locator('#detail [data-clip^=window]').click();
  await page.locator('#detail .clip-access').click();
  await expect(page.locator('#detail .clip-sheet')).toHaveCount(2);
  await page.locator('#detail [data-act=close]').click();
  await page.locator('#close-detail').click();
  await readInstruments(page);
  await page.locator('.clip-bag').scrollIntoViewIfNeeded();
  await page.locator('.clip-bag').click();
  await expect(page.locator('.clip-sheet')).toHaveCount(2);
});

test('compares a saved reading with the same hour and updates only on request',async ({page})=>{
  test.skip(test.info().project.name!=='wide');
  await page.emulateMedia({reducedMotion:'reduce'});
  const first=browserJournal();
  const route=await openBrowserJournal(page,first);
  await readInstruments(page);
  await page.locator('#hour-dial').press('End');
  await page.locator('.devices [data-device=wind]').click();
  await page.locator('#detail [data-clip="wind|23"]').click();
  await page.locator('#close-detail').click();
  const next=browserJournal({edition:2,now:'2026-11-17T09:00:00+08:00'});
  next.journal.weather.interpretation.hours[23].devices.wind.fields[0].value='8.6 m/s';
  await route.update(next);
  await expect(page.locator('#newspaper')).toHaveAttribute('data-edition','synthetic-edition-2');
  await readInstruments(page);
  await page.locator('#hour-dial').press('Home');
  await page.locator('.clip-bag').click();
  await page.locator('.clip-alert').click();
  await expect(page.locator('.clip-detail > p').first()).not.toContainText('8.6 m/s');
  await expect(page.locator('.clip-changes')).toContainText('8.6 m/s');
  await page.locator('.clip-changes [data-act=update]').click();
  await expect(page.locator('.clip-sheet')).toContainText('8.6 m/s');
  await expect(page.locator('.clip-alert')).toHaveCount(0);
});
