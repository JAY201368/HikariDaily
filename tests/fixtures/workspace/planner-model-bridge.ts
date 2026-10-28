/** Explicit child-process test transport. Never imported by production or exposed through HTTP. */
import { readFile } from "node:fs/promises";
import { importKnowledge } from "../../../src/server/workspace/knowledge";
import { randomUUID } from "node:crypto";
import { requireAccount } from "../../../src/server/workspace/auth";
import { getModelConfig, putModelConfig, storeCapabilities } from "../../../src/server/workspace/config";
import { closeDatabase, query } from "../../../src/server/workspace/db";
import { runAgentTurn, acceptAgentProposal } from "../../../src/server/workspace/agent";
import { manualRecheck } from "../../../src/server/workspace/assessments";
import { extractFeedbackCandidates } from "../../../src/server/workspace/feedback-extraction";
import { listFeedback } from "../../../src/server/workspace/feedback";
import { getPlan } from "../../../src/server/workspace/plans";
import { assessmentFacts, assessmentTransport } from "./assessment-runtime";
import type { ModelTransport } from "../../../src/server/workspace/transport";
import { enhanceBriefing } from "../../../src/server/workspace/advice";
import { goodNarrative } from "./advice";
import type { Genre } from "../../../src/domain/types";
import type { KnowledgeEvidence } from "../../../src/domain/workspace/knowledge";
const database=process.env.HIKARI_TEST_DATABASE_URL;
if(process.env.NODE_ENV === "production" || !database || process.env.HIKARI_DATABASE_URL !== database || !/test/i.test(new URL(database).pathname)) throw Error("Explicit isolated planner test database required");
const chunks:Buffer[]=[];for await(const chunk of process.stdin)chunks.push(Buffer.from(chunk));
const request=JSON.parse(Buffer.concat(chunks).toString());
try {
  const owner=await requireAccount(new Request("http://localhost:3100",{headers:{cookie:`hikari_session=${request.token}`}}));
  let result:unknown;
  if(request.action === "configure") { const c=await putModelConfig(owner.id,{baseVersion:(await getModelConfig(owner.id)).version,baseUrl:"https://8.8.8.8/v1",model:"explicit-injected-planner-test",apiKey:"synthetic-never-dispatched"}); await storeCapabilities(owner.id,c.version,{text:"available",image:"available",tools:"available"}); const corpus=JSON.parse(await readFile("src/content/knowledge/original-fieldcraft.v1.json","utf8")); corpus.source.id=`planner-e2e-${owner.id}`; if(!(await query("SELECT 1 FROM knowledge_sources WHERE id=$1",[corpus.source.id])).rowCount) await importKnowledge(corpus); result=c; }
  else if(request.action === "advice") {
    const transport:ModelTransport=async(_u,_k,raw,_signal,authorize)=>{
      await authorize?.(()=>{});
      const messages=(raw as {messages:{content:string}[]}).messages,context=JSON.parse(messages[1].content);
      const narrative=Object.fromEntries((["landscape","portrait","street"] as Genre[]).map(g=>{
        const evidence=context[g].knowledge.map((k:{chunkId:string;topics:string[];sourceId:string;version:number})=>({id:k.chunkId,topics:k.topics,source:{id:k.sourceId,version:k.version}})) as KnowledgeEvidence[];
        const n=goodNarrative(g,evidence);n.composition.text+="留意主体边缘与背景之间的空隙，再移动站位整理线条。";return [g,n];
      }));
      return {choices:[{message:{content:JSON.stringify(narrative)}}],usage:{total_tokens:100}};
    };
    result=await enhanceBriefing(owner.id,request.base,{transport,now:()=>Date.parse(request.base.generatedAt)});
  }
  else if(request.action === "agent") {
    const body=request.input;
    if(body.action === "accept") result=await acceptAgentProposal(owner.id,request.planId,body.input);
    else { let n=0; const transport:ModelTransport=async(_u,_k,raw,_signal,authorize)=>{await authorize?.(()=>{});const input=raw as {messages:{role:string;content:unknown}[]};const content=input.messages.find(m=>m.role === "user")!.content as {text:string}[];const context=JSON.parse(content[0].text);
      if(n++===0) return {choices:[{message:{tool_calls:[{id:randomUUID(),type:"function",function:{name:"read_plan",arguments:"{}"}},{id:randomUUID(),type:"function",function:{name:"get_target_weather",arguments:"{}"}},{id:randomUUID(),type:"function",function:{name:"propose_operations",arguments:JSON.stringify({operations:[{type:"set-field",field:"title",value:request.variant === "concurrent" ? "Agent 并发标题":"窗边树影计划"},{type:"set-field",field:"aesthetic",value:"保留窗边柔和侧光与背景层次"}]})}}]}}]};
      if(request.delayMs) await new Promise(resolve=>setTimeout(resolve,Math.min(2500,request.delayMs)));
      return {choices:[{message:{content:JSON.stringify({reply:request.longReply?"沿样片批注安排主体，保留窗边柔和侧光与背景层次。".repeat(100):"沿样片批注安排主体，保留窗边柔和侧光与背景层次。",knowledge:context.knowledge.entries.map((e:{id:string;source:{id:string;version:number}})=>({sourceId:e.source.id,chunkId:e.id,version:e.source.version})),private:context.private.entries.map((e:{id:string;version:number;content:{kind:string}})=>({id:e.id,version:e.version,kind:e.content.kind}))})}}],usage:{total_tokens:12}};};
      result=await runAgentTurn(owner.id,request.planId,body.input,{transport,facts:assessmentFacts});
    }
  } else if(request.action === "assessment") result=await manualRecheck(owner.id,request.planId,request.input,{transport:assessmentTransport,facts:assessmentFacts});
  else if(request.action === "extract") { const feedback=(await listFeedback(owner.id,request.planId)).find(f=>f.id===request.input.id)!; const transport:ModelTransport=async(_u,_k,_body,_signal,authorize)=>{await authorize?.(()=>{});return {choices:[{message:{content:JSON.stringify({candidates:[{content:{kind:"memory",memoryType:"observation",label:"窗边成片观察",text:"这次窗边拍摄保留了柔和背景。",conditions:{},photos:request.input.imageIds},evidence:[{sourceKind:"feedback",sourceId:feedback.id,version:feedback.version,field:"observations",quote:feedback.observations}]}]})}}]};};result=await extractFeedbackCandidates(owner.id,request.planId,request.input,{transport}); }
  else if(request.action === "cleanup") { await query("DELETE FROM knowledge_sources WHERE id=$1",[`planner-e2e-${owner.id}`]); result={cleaned:true}; }
  else if(request.action === "plan") result=await getPlan(owner.id,request.planId);
  else throw Error("Unsupported explicit test action");
  process.stdout.write(JSON.stringify({data:result}));
} catch(error) { const e=error as {code?:string;message:string;status?:number;details?:unknown};process.stdout.write(JSON.stringify({error:{code:e.code || "TEST_ERROR",message:e.message,...(e.details || {})},status:e.status || 500})); }
finally {await closeDatabase();}
