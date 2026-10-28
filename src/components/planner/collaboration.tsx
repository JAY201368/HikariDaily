"use client";
import { useEffect, useState } from "react";
import { usePlanner } from "./context";
import { AgentPanel } from "./agent-panel";
import { AssessmentPanel, NotificationCenter } from "./assessment-panel";
import { FeedbackPanel } from "./feedback-panel";
import { LibraryPanel } from "./library-panel";
import { HistoryPanel } from "./history";
import { PlannerWorkspace } from "./workspace";
export function PlannerCollaboration() {
  const c=usePlanner(), [tab,setTab]=useState("agent"), [libraryEpoch,setLibraryEpoch]=useState(0);
  useEffect(()=>{if(c.targetAssessmentId)queueMicrotask(()=>setTab("assessment"));},[c.targetAssessmentId]);
  const tabs={agent:"Agent",assessment:"评估与任务",feedback:"拍后反馈",library:"私人库",history:"版本与选区"};
  return <><nav className="planner-panel-tabs" aria-label="协作资料标签">{Object.entries(tabs).map(([id,label])=><button key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}>{label}</button>)}</nav><div hidden={tab!=="agent"}><AgentPanel/></div><div hidden={tab!=="assessment"}><AssessmentPanel/></div><div hidden={tab!=="feedback"}><FeedbackPanel onLibraryChanged={()=>setLibraryEpoch(n=>n+1)}/></div><div hidden={tab!=="library"}><LibraryPanel epoch={libraryEpoch}/></div><div hidden={tab!=="history"}><HistoryPanel/></div></>;
}
export function CollaborativeWorkspace(){return <PlannerWorkspace CollaborationPanel={PlannerCollaboration} NotificationPanel={NotificationCenter}/>;}
