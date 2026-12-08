import { test, expect, type Page } from '@playwright/test';
import { browserJournal, openBrowserJournal, readInstruments } from '../fixtures/shared-journal-browser';
/** Install before an action: pause its real animation in the phase mutation's
 * microtask, after synchronous animation creation, before another frame runs. */
async function stopAtPhase(page:Page,hostSelector:string,phase:string,targetSelector:string){
 const state=await page.evaluateHandle(({hostSelector,phase,targetSelector})=>{
  const host=document.querySelector<HTMLElement>(hostSelector)!;
  const state={phase:null as string|null,error:null as string|null,animation:null as Animation|null,observer:null as MutationObserver|null};
  state.observer=new MutationObserver(()=>{
   if(host.dataset.phase!==phase)return;
   const animations=document.querySelector(targetSelector)!.getAnimations();
   if(animations.length!==1)state.error=`${phase}: expected one animation, received ${animations.length}`;
   else{state.animation=animations[0];state.animation.pause();state.phase=host.dataset.phase;}
   state.observer!.disconnect();
  });
  state.observer.observe(host,{attributes:true,attributeFilter:['data-phase']});return state;
 },{hostSelector,phase,targetSelector});
 return {
  async wait(){await expect.poll(()=>state.evaluate(s=>s.error??s.phase)).toBe(phase);await expect(page.locator(hostSelector)).toHaveAttribute('data-phase',phase);},
  async seek(time:number){await state.evaluate((s,time)=>{s.animation!.currentTime=time;},time);},
  async release(mode:'play'|'finish'){await state.evaluate((s,mode)=>{s.observer!.disconnect();s.animation![mode]();},mode);await state.dispose();},
 };
}

test('paper completes two hinges before entering the real bag, then reverses',async({page})=>{
 await openBrowserJournal(page);await expect(page.locator('#newspaper')).toBeVisible();
 if (test.info().project.name !== 'wide') {
   const openBag = page.locator('#newspaper [data-mobile-open-bag]');
   await openBag.scrollIntoViewIfNeeded();
   const sampled = await openBag.evaluate((button:HTMLButtonElement) => {
     const reading = button.closest('#newspaper')!.getBoundingClientRect();
     button.click();
     const layer = document.querySelector<HTMLElement>('.mobile-fold-layer');
     if (!layer) return null;
     const animations = layer.getAnimations({subtree:true});
     const seek = (progress: number) => {
       for (const animation of animations) {
         animation.pause();
         animation.currentTime = Number(animation.effect!.getTiming().duration) * progress;
       }
     };
     seek(.30);
     const sheet = layer.querySelector<HTMLElement>('.mobile-fold-sheet')!;
     const rightCopy = sheet.querySelector<HTMLElement>('.upper .right .mobile-fold-copy')!;
     const overview = {
       long: reading.height > innerHeight * 2.2,
       sameSheetSize: Math.abs(parseFloat(sheet.style.width) - reading.width) < .1 &&
         Math.abs(parseFloat(sheet.style.height) - reading.height) < .1,
       samePrint: Math.abs(parseFloat(getComputedStyle(rightCopy).width) - reading.width) < .1 &&
         Math.abs(parseFloat(rightCopy.style.left) + reading.width / 2) < .1 && parseFloat(rightCopy.style.top) === 0,
     };
     const right = layer.querySelector('.fold-panel.right')!, lower = layer.querySelector('.fold-row.lower')!;
     const phases = [.54,.72,.96].map(p => {
       seek(p);
       return {
         horizontal:new DOMMatrix(getComputedStyle(right).transform).m11,
         vertical:new DOMMatrix(getComputedStyle(lower).transform).m22,
         behindLeather:Number(getComputedStyle(layer).zIndex)<Number(getComputedStyle(document.querySelector('#bag-front')!).zIndex)
       };
     });
     animations.forEach(animation => animation.finish());
     return {overview, phases};
   });
   if (test.info().project.name === 'reduced-motion') expect(sampled).toBeNull();
   else expect(sampled).toEqual({
     overview: {long:true,sameSheetSize:true,samePrint:true},
     phases: [
       {horizontal:-1,vertical:1,behindLeather:false},
       {horizontal:-1,vertical:-1,behindLeather:false},
       {horizontal:-1,vertical:-1,behindLeather:true},
     ],
   });
   await expect(page.locator('.mobile-unfold-trigger')).toBeFocused();
   await expect(page.locator('.mobile-folded-paper')).toBeVisible();
   return;
 }
 const at=async(progress:number)=>{
   const reached=await page.evaluate(progress=>{
     const journey=document.querySelector<HTMLElement>('#journey')!;
     const distance=Number(journey.dataset.readingDistance);
     const pixels=Math.ceil(distance*progress);
     scrollTo({top:journey.offsetTop+pixels,behavior:'instant'});
     return (pixels/distance).toFixed(4);
   },progress);
   await expect(page.locator('#stage')).toHaveAttribute('data-progress',reached);
 };
 // The long-paper overview precedes its first hinge. Sample the gap between the two folds.
 const hasOverview=await page.locator('body').evaluate(body=>body.classList.contains('flow-paper'));
 await at(hasOverview ? .20 : .15);
 expect(await page.locator('#folding .fold-panel.right').first().evaluate(n=>getComputedStyle(n).transform)).toContain('-1');
 expect(await page.locator('#folding .fold-row.lower').evaluate(n=>getComputedStyle(n).transform)).toBe('matrix(1, 0, 0, 1, 0, 0)');
 await at(.28);await expect(page.locator('#paper-object')).toHaveAttribute('data-aligned','false');
 await at(.39);await expect(page.locator('#paper-object')).toHaveAttribute('data-aligned','true');
 const overlap=await page.evaluate(()=>{const front=document.querySelector('#bag-front')!,paper=document.querySelector('#paper-object')!;return {front:Number(getComputedStyle(front).zIndex),paper:Number(getComputedStyle(paper).zIndex)};});
 expect(overlap.front).toBeGreaterThan(overlap.paper);
 await page.evaluate(()=>scrollTo(0,0));await expect(page.locator('#newspaper')).toBeVisible();
});
test('handbook extraction and a real leaf preserve object and keyboard return',async({page})=>{
 await openBrowserJournal(page);await readInstruments(page);
 if (test.info().project.name==='reduced-motion') {
   await page.locator('.handbook-pull').press('Enter');
   await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
   await expect(page.locator('#turn-leaf')).toBeHidden();
   await page.keyboard.press('Escape');
   await expect(page.locator('.handbook-pull')).toBeFocused();
   return;
 }
 const lift=await stopAtPhase(page,'#peer-reader','extracting','#handbook');
 await page.locator('.handbook-pull').focus();await page.keyboard.press('Enter');await lift.wait();
 expect(await page.locator('#handbook').evaluate(n=>n.closest('#instruments')?.id)).toBe('instruments');
 await lift.seek(219);await lift.release('finish');
 await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
 await page.locator('#book-nav #next-page').click();await expect(page.locator('#turn-leaf')).toBeVisible();
 const transform=await page.locator('#turn-leaf').evaluate(n=>getComputedStyle(n).transform);expect(transform).not.toBe('none');
 await expect(page.locator('#turn-leaf')).toBeHidden();await page.keyboard.press('Escape');await expect(page.locator('.handbook-pull')).toBeFocused();
});
test('subscription draft and chosen hour survive replacement while planner stays mounted',async({page})=>{
 const route=await openBrowserJournal(page);await readInstruments(page);
 await page.locator('#hour-dial').focus();await page.keyboard.press('End');await expect(page.locator('#hour-dial')).toHaveAttribute('aria-valuenow','23');
 await page.locator('.subscription-pull').click();await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');
 await page.locator('#place').fill('纸单草稿');await page.locator('#subscription input[value="14:00"]').check();await page.locator('#subscription button[type="submit"]').click();
 await page.evaluate(()=>{(window as unknown as {planner:Element|null}).planner=document.querySelector('.shooting-reader-host');});
 await route.update(browserJournal({edition:2,now:'2026-11-17T00:02:00Z'}));
 await expect(page.locator('[data-journal-edition]')).toHaveAttribute('data-journal-edition','synthetic-edition-2');
 await expect(page.locator('#peer-reader')).toHaveAttribute('data-phase','reading');await expect(page.locator('#place')).toHaveValue('纸单草稿');await expect(page.locator('#registration')).toBeVisible();
 await page.keyboard.press('Escape');await expect(page.locator('.subscription-pull')).toBeFocused();await expect(page.locator('#hour-dial')).toHaveAttribute('aria-valuenow','23');
 expect(await page.evaluate(()=>document.querySelector('.shooting-reader-host')===(window as unknown as {planner:Element|null}).planner)).toBe(true);
});
