/**
 * 文件作用：识别手册和计划本四角的指针拖动，驱动纸叶预览并在释放时决定翻过或回落。
 * 调用关系：peer-reader.ts 和 shooting-planner/runtime.js 提供可用页及预览，和 paper-wheel 共用手势边界。
 */
import { paperPointerProtected } from './paper-wheel';

type Direction = 1 | -1;
type Corner = 'top' | 'bottom';
type Preview = {
  move(progress: number, corner: Corner, dy: number): void;
  finish(commit: boolean): void;
  cancel(): void;
};
type PaperCorners = {
  canStart(direction: Direction): boolean;
  start(direction: Direction): Preview | null;
  single(): boolean;
};

const cancellations = new WeakMap<HTMLElement, () => void>();

export function clearPaperDrag(spread: HTMLElement) {
  cancellations.get(spread)?.();
}

function cornerAt(event: PointerEvent, spread: HTMLElement, single: boolean) {
  const { clientX, clientY } = event;
  if (event.pointerType === 'touch' && (clientX < 24 || clientX > window.innerWidth - 24)) return;
  const rect = spread.getBoundingClientRect();
  const x = clientX - rect.left, y = clientY - rect.top;
  if (x < 0 || y < 0 || x > rect.width || y > rect.height || !rect.width || !rect.height) return;
  const radius = Math.min(72, Math.max(single ? 62 : 48, rect.width * (single ? .15 : .07)));
  if (Math.min(x, rect.width - x) > radius || Math.min(y, rect.height - y) > radius) return;
  if (paperPointerProtected(event.target, spread) || window.getSelection()?.toString()) return;
  // A mouse press on printed text starts a selection. A touch can still be
  // held for native selection as we do not suppress its pointerdown.
  if (event.pointerType === 'mouse' && event.target instanceof Element &&
      event.target.closest('p,h1,h2,h3,h4,h5,h6,time,small,span,strong')) return;
  const direction: Direction = x > rect.width / 2 ? 1 : -1;
  const corner: Corner = y > rect.height / 2 ? 'bottom' : 'top';
  return { direction, corner, width: rect.width };
}

export function bindPaperCorners(spread: HTMLElement, options: PaperCorners) {
  const cursor = spread.style.cursor;
  const touchAction = spread.style.touchAction;
  spread.style.touchAction = 'pan-y pinch-zoom';
  let composing = false;
  let cancelPointer: (() => void) | null = null;

  function clearHover() {
    if (!spread.hasAttribute('data-paper-corner')) return;
    delete spread.dataset.paperCorner;
    spread.style.cursor = cursor;
  }
  function hover(event: PointerEvent) {
    if (cancelPointer || composing || event.pointerType === 'touch' || event.buttons) return;
    const hit = cornerAt(event, spread, options.single());
    if (!hit || !options.canStart(hit.direction)) return clearHover();
    spread.dataset.paperCorner = hit.corner + (hit.direction > 0 ? '-right' : '-left');
    spread.style.cursor = 'grab';
  }
  function clear() {
    clearHover();
    cancelPointer?.();
  }
  function down(event: PointerEvent) {
    clearHover();
    if (cancelPointer || composing || !event.isPrimary || event.button !== 0 || event.defaultPrevented ||
        event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
    const hit = cornerAt(event, spread, options.single());
    if (!hit || !options.canStart(hit.direction)) return;
    const { direction, corner, width } = hit;
    const { pointerId, clientX, clientY } = event;
    let preview: Preview | null = null;
    let lastTime = event.timeStamp, lastDistance = 0, speed = 0;
    const events = new AbortController();
    const capture = { capture: true, signal: events.signal };

    // Reserve only this gesture. Wait for horizontal intent before preparing any
    // pages so a tap, vertical pan or touch-and-hold keeps its native behavior.
    spread.setAttribute('data-paper-dragging', '');
    if (event.pointerType !== 'touch') {
      event.preventDefault();
      spread.style.cursor = 'grabbing';
    }

    function release() {
      cancelPointer = null;
      events.abort();
      spread.removeAttribute('data-paper-dragging');
      spread.style.cursor = cursor;
      if (spread.hasPointerCapture?.(pointerId)) spread.releasePointerCapture(pointerId);
    }
    function cancel() {
      release();
      preview?.cancel();
    }
    function move(point: PointerEvent) {
      if (point.pointerId !== pointerId) return;
      const distance = (clientX - point.clientX) * direction, dy = point.clientY - clientY;
      if (!preview) {
        if (Math.hypot(distance, dy) < 6) return;
        if (distance < Math.abs(dy) || window.getSelection()?.toString() || !options.canStart(direction)) return cancel();
        preview = options.start(direction);
        if (!preview) return cancel();
        // Capture on the stable spread, never on a page that can be replaced.
        if (point.isTrusted) spread.setPointerCapture?.(pointerId);
      }
      if (point.cancelable) point.preventDefault();
      if (distance !== lastDistance) {
        speed = (distance - lastDistance) / Math.max(8, point.timeStamp - lastTime);
        lastTime = point.timeStamp;
        lastDistance = distance;
      }
      preview.move(Math.max(0, Math.min(1, distance / width)), corner, dy);
    }
    function up(point: PointerEvent) {
      if (point.pointerId !== pointerId) return;
      if (!preview) return cancel();
      const travel = (clientX - point.clientX) * direction / width;
      const velocity = point.timeStamp - lastTime < 90 ? speed : 0;
      // Ignore a flick shorter than the corner itself and respect a quick
      // reversal even when the page has already crossed its balance point.
      const commit = travel >= .42 ? velocity > -.6 : travel >= .16 && velocity > .55;
      release();
      preview.finish(commit);
    }

    cancelPointer = cancel;
    window.addEventListener('pointermove', move, capture);
    window.addEventListener('pointerup', up, capture);
    window.addEventListener('pointercancel', cancel, capture);
    window.addEventListener('pointerdown', cancel, capture);
    window.addEventListener('blur', cancel, capture);
    spread.addEventListener('lostpointercapture', lost => {
      if (lost.target === spread && lost.pointerId === pointerId) cancel();
    }, { signal: events.signal });
  }

  const binding = new AbortController();
  const signal = binding.signal;
  spread.addEventListener('pointerdown', down, { signal });
  spread.addEventListener('pointermove', hover, { signal });
  spread.addEventListener('pointerleave', clearHover, { signal });
  spread.addEventListener('compositionstart', () => { composing = true; clear(); }, { signal });
  spread.addEventListener('compositionend', () => { composing = false; }, { signal });
  cancellations.set(spread, clear);
  return () => {
    binding.abort();
    clear();
    cancellations.delete(spread);
    spread.style.touchAction = touchAction;
  };
}
