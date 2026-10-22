'use strict';
// T04: native-scroll extraction of the one canonical form, no input snapshots.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
let chromium;
try{({chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'));}
catch{console.error('SKIPPED: set PLAYWRIGHT_MODULE to installed Playwright.');process.exit(2);}
const review=path.resolve(process.env.REVIEW_DIR||path.join(__dirname,'review/T04/focused'));
fs.mkdirSync(review,{recursive:true});
const results=[],samples=[],errors=[],external=[];
function ok(value,message){assert(value,message);results.push(message);}
const wait=page=>page.waitForTimeout(120);
async function shot(page,name){await page.screenshot({path:path.join(review,`${name}.jpg`),type:'jpeg',quality:87});}
async function seek(page,q){await page.evaluate(q=>{const s=document.querySelector('#subscribe'),a=+s.dataset.extractionStart,b=+s.dataset.extractionEnd;scrollTo(0,a+(b-a)*q);},q);await wait(page);}
async function geometry(page){return page.evaluate(()=>{
  const $=s=>document.querySelector(s),s=$('#subscription'),r=s.getBoundingClientRect(),m=$('.slip-mouth'),mr=m.getBoundingClientRect();
  const pages=[...document.querySelectorAll('#spreads>.spread')];
  const i=document.body.classList.contains('compact')?Math.round($('#spreads').scrollLeft/$('#spreads').clientWidth):2;
  return {rect:{x:r.x,y:r.y,w:r.width,h:r.height},transform:getComputedStyle(s).transform,clip:s.style.clipPath,mouth:{x:mr.x,y:mr.y,w:mr.width},mouthHidden:m.hidden,inert:s.inert,q:+$('#subscribe').dataset.extraction,genre:i,page:pages[i].lastElementChild.getBoundingClientRect().toJSON()};
});}
function monitor(page){page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>{if(/^https?:/i.test(r.url()))external.push(r.url());});}
async function canonical(page,label){
  ok(await page.evaluate(()=>document.querySelectorAll('form').length===1&&document.querySelectorAll('#place').length===1&&document.querySelector('#subscription')===window.testCanonical),`${label}: same canonical form node; no duplicate form or input`);
  ok(await page.locator('.slip-mouth').evaluate(n=>n.inert&&n.getAttribute('aria-hidden')==='true'&&!n.id&&!n.querySelector('[id],input,button')),`${label}: paper sleeve lip is inert, aria-hidden, ID/control-free`);
}
async function preserved(page,label){
  ok(await page.locator('#place').inputValue()==='<img src=x onerror=alert(1)>',`${label}: literal typed place survives`);
  ok(await page.locator('[name="slot"][value="12:00"]').isChecked(),`${label}: selected 12:00 survives`);
  ok(await page.locator('#registration').evaluate(n=>!n.hidden)&& (await page.locator('#registration-text').textContent()).includes('<img src=x onerror=alert(1)>'),`${label}: preview state/text survives`);
  ok(await page.locator('#registration img').count()===0,`${label}: typed text is not markup`);
  await canonical(page,label);
}
async function formChecks(page,label){
  await page.locator('nav [data-nav="subscribe"]').click();await wait(page);
  ok(await page.locator('#subscription').evaluate(n=>!n.inert&&getComputedStyle(n).position!=='fixed'),`${label}: chapter navigation reaches stable normal-flow active form`);
  await page.locator('#place').focus();ok(await page.locator('#place').evaluate(n=>n===document.activeElement),`${label}: final place keyboard reachable`);
  await page.keyboard.press('Tab');ok(await page.evaluate(()=>document.activeElement.name==='slot'),`${label}: Tab reaches time radio group`);
  await page.locator('#place').fill('   ');await page.locator('#subscription [type="submit"]').click();
  ok(await page.locator('#registration').isHidden(),`${label}: whitespace place rejected`);
  await page.locator('#place').fill('<img src=x onerror=alert(1)>');await page.locator('[name="slot"][value="12:00"]').check();await page.locator('#subscription [type="submit"]').click();await wait(page);
  await preserved(page,`${label} submitted`);
  ok((await page.locator('#registration').textContent()).includes('不会发送消息'),`${label}: preview explicitly non-sending`);
  await page.locator('#registration').evaluate(n=>n.scrollIntoView({block:'end',behavior:'instant'}));await wait(page);
  await shot(page,`${label}-preview`);
  await seek(page,.3);
  ok(await page.locator('#subscription').evaluate(n=>n.inert&&n.getAttribute('aria-hidden')==='true'),`${label}: reverse transition controls inaccessible`);
  await page.locator('#place').evaluate(n=>n.focus());
  ok(await page.locator('#place').evaluate(n=>n!==document.activeElement),`${label}: inert transit input refuses focus`);
  await preserved(page,`${label} reverse`);
  await page.locator('nav [data-nav="subscribe"]').click();await preserved(page,`${label} forward`);
}
async function keyframes(page,label){
  const forward=new Map();
  for(const q of [0,.001,.04,.15,.3,.45,.56,.7,.88,.999,1]){
    await seek(page,q);const g=await geometry(page);forward.set(q,g);samples.push({label,direction:'forward',...g});
    if([0,.3,.56,1].includes(q))await shot(page,`${label}-${q===0?'tucked':q===1?'final':q===.3?'mid':'clear'}`);
    ok(g.inert===(q<1),`${label} ${q}: only stable form interactive`);
    if(q<.56)ok(Math.abs(g.mouth.y-(g.page.bottom-42))<1,`${label} ${q}: sleeve lip tracks actual page edge within 1px`);
  }
  const start=forward.get(0),next=forward.get(.001),end=forward.get(1),near=forward.get(.999);
  ok(Math.abs(start.rect.x-next.rect.x)<1&&Math.abs(start.rect.y-next.rect.y)<1,`${label}: onset continuous, tucked plateau before motion`);
  ok(!start.mouthHidden&&start.clip.includes('inset')&&start.rect.x>=start.page.left&&start.rect.x+start.rect.w<=start.page.right,`${label}: recognizable clipped slip originates inside visible page, not viewport edge`);
  ok(forward.get(.3).rect.y<start.rect.y-50&&forward.get(.56).rect.y<forward.get(.3).rect.y-50,`${label}: sheet physically pulls up before resizing/settling`);
  ok(Math.abs(near.rect.x-end.rect.x)<1&&Math.abs(near.rect.y-end.rect.y)<2&&Math.abs(near.rect.w-end.rect.w)<1,`${label}: fixed-to-normal-flow handoff aligns within 2px`);
  for(const q of [1,.999,.88,.7,.56,.45,.3,.15,.04,.001,0]){
    await seek(page,q);const g=await geometry(page),f=forward.get(q);
    ok(['x','y','w','h'].every(k=>Math.abs(g.rect[k]-f.rect[k])<.1)&&g.clip===f.clip&&g.inert===f.inert,`${label} ${q}: reverse geometry/clipping/activation identical`);
    samples.push({label,direction:'reverse',...g});
  }
  await shot(page,`${label}-reverse-tucked`);
  await canonical(page,label);
}
async function run(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  try{
    for(const [width,height]of [[1440,960],[1920,958],[390,844]]){
      const label=`T04-${width}`,page=await browser.newPage({viewport:{width,height},...(width===390?{isMobile:true,hasTouch:true}:{})});monitor(page);
      await page.goto(pathToFileURL(path.join(__dirname,'index.html')).href);await wait(page);
      await page.evaluate(()=>window.testCanonical=document.querySelector('#subscription'));
      await page.locator('nav [data-nav="book"]').click();await wait(page);
      if(width===390){
        // Touch horizontal choice and native vertical reading before extraction.
        const cdp=await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:330,y:410}]});
        for(let x=300;x>=45;x-=25){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:410}]});await page.waitForTimeout(14);}
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(650);
        ok(await page.locator('#spreads').evaluate(n=>n.scrollLeft>n.clientWidth*.8),'Mobile real touch swipe chooses a non-landscape genre');
        const before=await page.evaluate(()=>scrollY);
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:120,y:650}]});
        for(let y=620;y>=280;y-=30){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:120,y}]});await page.waitForTimeout(15);}
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(650);
        ok(await page.evaluate(v=>scrollY>v+100,before),'Mobile book still allows native vertical touch reading');
        for(let genre=0;genre<3;genre++){
          await page.locator('#spreads').evaluate((n,i)=>n.scrollTo({left:n.clientWidth*i,behavior:'instant'}),genre);await wait(page);
          await seek(page,0);const g=await geometry(page);
          ok(g.genre===genre&&g.rect.x>=g.page.left&&g.rect.x+g.rect.w<=g.page.right,`Mobile genre ${genre}: slip uses currently visible page`);
          await seek(page,.3);await seek(page,0);
          ok((await geometry(page)).genre===genre,`Mobile genre ${genre}: forward/reverse retains horizontal choice`);
        }
      }
      await keyframes(page,label);await formChecks(page,label);
      if(width===390){
        await page.emulateMedia({reducedMotion:'reduce'});await wait(page);
        await page.locator('nav [data-nav="subscribe"]').click();await preserved(page,'mobile live reduced-mode change');
        await page.emulateMedia({reducedMotion:'no-preference'});await wait(page);
        await page.locator('nav [data-nav="subscribe"]').click();await preserved(page,'mobile live dynamic-mode return');
      }
      if(width===1440){
        for(const w of [1090,1150,390,1440]){
          await page.setViewportSize({width:w,height:960});await page.waitForTimeout(350);
          await page.locator('nav [data-nav="subscribe"]').click();await preserved(page,`resize ${w}`);
          ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`resize ${w}: no horizontal overflow`);
          if(w===1090){
            await seek(page,.3);await page.setViewportSize({width:1150,height:960});await page.waitForTimeout(350);
            await preserved(page,'mid-extraction resize across 1100');
            await page.locator('nav [data-nav="subscribe"]').click();
          }
        }
        await page.locator('#motion-toggle').click();await preserved(page,'manual static');
        ok(await page.locator('#subscription').evaluate(n=>!n.inert&&getComputedStyle(n).position!=='fixed'),'Static mode leaves single sequential functional form');
        await shot(page,'T04-static-preview');
        await page.locator('#motion-toggle').click();await preserved(page,'return dynamic');
      }
      await page.locator('nav [data-nav="subscribe"]').click();
      await page.locator('#edit-preview').click();ok(await page.locator('#place').evaluate(n=>n===document.activeElement),`${label}: edit restores place focus`);
      await page.locator('#subscription [type="submit"]').click();await page.locator('#stop-preview').click();
      ok((await page.locator('#subscription-status').textContent()).includes('已停止'),`${label}: stop preview retained`);
      await page.close();
    }
    for(const width of [1440,390]){
      const page=await browser.newPage({viewport:{width,height:width===390?844:960},reducedMotion:'reduce'});monitor(page);
      await page.goto(pathToFileURL(path.join(__dirname,'index.html')).href);await page.locator('nav [data-nav="subscribe"]').click();
      ok(await page.locator('#subscription').evaluate(n=>!n.inert&&getComputedStyle(n).position!=='fixed')&&await page.locator('form').count()===1,`Reduced ${width}: one sequential functional form, no extraction`);
      await page.locator('#place').fill('杭州');await page.locator('#subscription [type="submit"]').click();
      ok((await page.locator('#registration-text').textContent()).includes('07:00'),`Reduced ${width}: 07:00 preview works`);
      await shot(page,`T04-reduced-${width}`);await page.close();
    }
    ok(!errors.length,'No browser page errors');ok(!external.length,'No HTTP(S) requests');
    fs.writeFileSync(path.join(review,'results.json'),JSON.stringify({status:'passed',checks:results.length,browser:await browser.version(),results,samples,errors,external},null,2)+'\n');
    console.log(`PASS: ${results.length} T04 checks; Chrome ${await browser.version()}; evidence ${review}`);
  }finally{await browser.close();}
}
run().catch(e=>{fs.writeFileSync(path.join(review,'failure.txt'),e.stack+'\n');console.error(e.stack);process.exitCode=1;});
