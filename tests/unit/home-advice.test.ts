import { afterEach, describe, expect, it, vi } from "vitest";
import { BriefingController, type ClientRuntime } from "../../src/components/briefing-client/controller";
import { adviceHtml, bookHtml, detailHtml, newspaperHtml, pageHtml } from "../../src/components/prototype-frontend/adapter";
import { adviceResultSchema, type AdviceContext } from "../../src/domain/workspace/advice";
import { canonicalSnapshot } from "../../src/domain/workspace/snapshot";
import { homeAdviceFixture, homeContext, homeBaseBriefing } from "../fixtures/workspace/home-advice";
import { createDayHours, shanghaiDate, shanghaiIso } from "../../src/domain/time";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BriefingClient } from "../../src/components/prototype-frontend";
const genres = ["landscape", "portrait", "street"] as const;
const nextOwner = "e0e3081f-2404-4c41-84a8-9a5f74573477";
async function harness(initial = false) {
  const base = homeBaseBriefing(); vi.useFakeTimers(); vi.setSystemTime(Date.parse(base.generatedAt));
  const advice = await homeAdviceFixture(base); let context: AdviceContext|null = homeContext;
  const response = vi.fn(async () => Response.json({data:advice,error:null}));
  const fetcher = vi.fn<ClientRuntime["fetch"]>(async url => {
    if (url.endsWith("/context")) return context ? Response.json({data:context,error:null}) : Response.json({data:null,error:{code:"UNAUTHORIZED"}}, {status:401});
    if (url.endsWith("/advice")) return response();
    const b = structuredClone(base); b.location.id=new URL(url,"https://local.test").searchParams.get("place")!;
    b.localDate=shanghaiDate(Date.now()); b.generatedAt=shanghaiIso(Date.now()); b.hours.forEach((h,i)=>Object.assign(h,createDayHours(b.localDate)[i]));
    b.solar.sunset=`${b.localDate}T17:30:00+08:00`;
    return Response.json({data:b,error:null});
  });
  const runtime:ClientRuntime={now:Date.now,fetch:fetcher,visible:()=>true,timer:(cb,ms)=>{const id=setTimeout(cb,ms);return()=>clearTimeout(id);},
    readUrl:()=>`https://local.test/?place=${base.location.id}`,writeUrl:()=>{},readMemory:()=>null,writeMemory:()=>{},workspace:true};
  const controller=new BriefingController({place:base.location.id,genre:"landscape",result:{status:200,data:base,error:null},
    ...(initial?{workspace:{context:homeContext,advice:structuredClone(advice)}}:{})});
  return {base,advice,controller,runtime,fetcher,response,setContext:(value:AdviceContext|null)=>{context=value;}};
}
afterEach(()=>vi.useRealTimers());
const settle = () => vi.advanceTimersByTimeAsync(0);
describe("public homepage excludes automatic account generation",()=>{
  it("never requests account context or model generation on mount, focus, selection or account events",async()=>{
    const h=await harness();h.controller.start(h.runtime);await settle();
    h.controller.focusChanged();h.controller.workspaceChanged();h.controller.selectGenre("portrait");h.controller.selectHour(17);await settle();
    expect(h.fetcher).not.toHaveBeenCalled();expect(h.response).not.toHaveBeenCalled();
    expect(h.controller.getSnapshot()).toMatchObject({advice:null,adviceContext:null,selectedHour:17,genre:"portrait"});h.controller.stop();
  });
  it("retains an explicitly supplied legacy sample without generating again",async()=>{
    const h=await harness(true);h.controller.start(h.runtime);await settle();
    h.controller.focusChanged();await settle();
    expect(h.response).not.toHaveBeenCalled();expect(h.controller.getSnapshot().advice?.baseBriefing).toBe(h.base);h.controller.stop();
  });
  it("account failures and identity changes cannot replace public weather",async()=>{
    const h=await harness();h.controller.start(h.runtime);await settle();
    h.setContext({...homeContext,ownerId:nextOwner});h.controller.workspaceChanged();await settle();
    expect(h.controller.getSnapshot().result?.data).toBe(h.base);expect(h.controller.getSnapshot().advice).toBeNull();h.controller.stop();
  });
});
describe("all advice projections share full text, facts and actual citations",()=>{
  it("shows concrete knowledge coverage for a per-genre fallback without blocking the weather",async()=>{
    const advice=await homeAdviceFixture(),base=advice.baseBriefing;
    advice.enhancement.portrait={...advice.enhancement.portrait,status:"fallback",reason:"KNOWLEDGE_NOT_COVERED",full:null,short:null,evidence:[]};
    const html=renderToStaticMarkup(createElement(BriefingClient,{initialPlace:base.location.id,initialGenre:"portrait",initialResult:{status:200,data:base,error:null},initialWorkspace:{context:homeContext,advice}}));
    expect(html.includes("摄影知识暂无匹配条目，使用规则建议")).toBe(true);expect(html.includes('id="newspaper"')).toBe(true);
  });
  it("keeps the data paper factual and preserves matching account advice in detail and no-script",async()=>{
    const advice=await homeAdviceFixture(),b=advice.baseBriefing,before=canonicalSnapshot(b);
    expect(adviceResultSchema.safeParse(advice).success).toBe(true);
    const paper=newspaperHtml(b,advice),book=bookHtml(b,advice),page=pageHtml(b,12,advice);
    for(const g of genres){const n=advice.enhancement[g].full!,full=adviceHtml(b,g,advice);
      expect(paper).not.toContain(n.subject.short);expect(book).not.toContain(n.light.short);expect(book).toContain(`data-detail="advice-${g}"`);
      for(const f of Object.values(n)){expect(full.includes(f.text)).toBe(true);expect(page.includes(f.text)).toBe(true);}
      expect(full.includes(b.advice[g].timing)).toBe(true);expect(full.includes(b.advice[g].film.type!)).toBe(true);expect(full.includes(b.advice[g].film.caveat)).toBe(true);
      expect(detailHtml(b,`advice-${g}`,12,advice)).toBe(full);expect(full.includes("CC BY 4.0")).toBe(true);
    }
    expect(canonicalSnapshot(b)).toBe(before);expect(page.includes('class="full-advice-reading"')).toBe(true);expect(page.includes('<noscript>')).toBe(true);expect(page.includes('id="bag-front"')).toBe(true);
  });
  it("escapes model and evidence text at every imperative HTML outlet",async()=>{
    const advice=await homeAdviceFixture(),x=advice.enhancement.landscape;x.full!.light.text='<img src=x onerror="bad()">';x.short!.newspaper='<script>bad()</script>';x.evidence[0]={...x.evidence[0],title:'<script>citation()</script>'};
    const html=pageHtml(advice.baseBriefing,12,advice);expect(html.includes('<script>bad()')).toBe(false);expect(html.includes('<img src=x')).toBe(false);
    expect(html.includes('&lt;img')).toBe(true);expect(html.includes('&lt;script&gt;')).toBe(true);
  });
});
