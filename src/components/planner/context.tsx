"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { ModelConfigView } from "@/domain/workspace/model";
import type { ShootPlan } from "@/domain/workspace/plans";
import type { EditorState, EditorStore } from "./editor-state";
export interface PlannerSelection { blockId: string | null; assetId: string | null; annotationId: string | null; }
export interface PlannerContextValue {
  owner: { id: string; username: string; }; accountGeneration: number; resourceGeneration: number;
  isCurrent: (accountGeneration: number, resourceGeneration: number) => boolean;
  editor: EditorStore | null; state: EditorState | null; dirty: boolean;
  selection: PlannerSelection; select: (selection: PlannerSelection) => void;
  openLocations?: (trigger: HTMLElement) => void;
  save: () => Promise<void>; integrateExternal: (base: ShootPlan, plan: ShootPlan) => void;
  config: ModelConfigView | null; refreshConfig: () => Promise<void>;
  reuseInNewPlan: (entry: import("@/domain/workspace/library").LibraryEntry) => Promise<void>;
  openPlan: (id: string, assessmentId?: string) => Promise<void>; createPlan: () => Promise<ShootPlan | null>;
  targetAssessmentId: string | null; notificationEpoch: number; refreshNotifications: () => void;
  lockNavigation: (name: string, locked: boolean) => void;
  uploads: Map<string, import("./uploads").UploadDraft>;
  refreshPlans: () => Promise<void>; refreshCurrent: () => Promise<void>;
}
export const PlannerContext = createContext<PlannerContextValue | null>(null);
export function usePlanner() { const value = useContext(PlannerContext); if (!value) throw new Error("PlannerContext missing"); return value; }
export type PlannerCollaborationSlot = (props: { children?: ReactNode; }) => ReactNode;
