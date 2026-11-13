import type { PaperGeometry } from "./paper-leaf";

export type PaperChapter = { id: string; label: string; target: string };
export type MeasuredChapter = PaperChapter & { page: number };

/** A chapter flag belongs to the sheet bearing its first page. */
export function chapterEdge(chapterPage: number, firstPage: number, visible: number): "left" | "right" {
  return visible > 1 && chapterPage <= firstPage ? "left" : "right";
}

/** Transfer the flags crossing the fold to both faces of the moving paper. */
export function attachTurningChapterTabs(stage: HTMLElement, leaf: HTMLElement, geometry: PaperGeometry, next: number, faces: { front: number; back: number }) {
  const tabs = stage.parentElement?.querySelectorAll<HTMLElement>(":scope > .planner-chapter-tabs > button") || [];
  const frame = stage.getBoundingClientRect(), bounds = leaf.getBoundingClientRect(), scale = frame.width / stage.clientWidth || 1;
  const restore: (() => void)[] = [];
  for (const tab of tabs) {
    const page = Number(tab.dataset.chapterPage), before = chapterEdge(page, geometry.page, geometry.visible), after = chapterEdge(page, next, geometry.visible);
    if (before === after) continue;
    const rect = tab.getBoundingClientRect(), visibility = tab.style.visibility;
    for (const face of ["front", "back"] as const) {
      const copy = tab.cloneNode(true) as HTMLElement;
      copy.classList.add("planner-turn-tab", `planner-turn-tab-${face}`);
      copy.dataset.edge = face === "front" ? before : after;
      copy.dataset.exposed = String(page === faces[face]);
      copy.removeAttribute("aria-current");
      copy.tabIndex = -1; copy.inert = true; copy.setAttribute("aria-hidden", "true");
      Object.assign(copy.style, { left: `${(rect.left - bounds.left) / scale}px`, right: "auto", top: `${(rect.top - bounds.top) / scale}px`, width: `${rect.width / scale}px`, height: `${rect.height / scale}px` });
      leaf.append(copy);
    }
    tab.style.visibility = "hidden";
    restore.push(() => { tab.style.visibility = visibility; });
  }
  return () => restore.forEach(reset => reset());
}
