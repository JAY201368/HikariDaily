/** Derived reading geometry; never persisted in the plan layout. */
export function pageCount(scrollWidth: number, width: number, gap: number) {
  return width > 0 ? Math.max(1, Math.ceil((scrollWidth + gap - 1) / (width + gap))) : 1;
}
export function spreadStart(page: number, count: number, visible: number) {
  return Math.max(0, Math.min(Math.floor(page / visible) * visible, Math.floor((count - 1) / visible) * visible));
}
export function pageAt(left: number, width: number, gap: number) {
  return Math.max(0, Math.floor((left + 1) / (width + gap)));
}
