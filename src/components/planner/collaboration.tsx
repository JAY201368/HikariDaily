"use client";
import { AgentPanel } from "./agent-panel";
import { NotificationCenter } from "./assessment-panel";
import { PlannerWorkspace } from "./workspace";
/** The independent pad carries dialogue only; plan records live on their own leaf. */
export function PlannerCollaboration() { return <AgentPanel/>; }
export function CollaborativeWorkspace(){return <PlannerWorkspace CollaborationPanel={PlannerCollaboration} NotificationPanel={NotificationCenter}/>;}
