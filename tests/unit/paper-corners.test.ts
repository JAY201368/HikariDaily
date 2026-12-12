import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindPaperCorners, clearPaperDrag } from '@/components/shared/paper-corners';
import { bindPaperGestures } from '@/components/shared/paper-wheel';

function fixture(single = false) {
  const width = single ? 350 : 1000;
  const view = Object.assign(new EventTarget(), { innerWidth: width + 40, getSelection: () => '' });
  class Paper extends EventTarget {
    dataset: Record<string,string> = {};
    style = { cursor: '', touchAction: 'auto' };
    attributes = new Set<string>();
    protectedTarget = false;
    closest(selector: string) { return this.protectedTarget && selector.includes('button') ? this : null; }
    setAttribute(name: string) { this.attributes.add(name); }
    hasAttribute(name: string) { return name === 'data-paper-corner' ? !!this.dataset.paperCorner : this.attributes.has(name); }
    removeAttribute(name: string) { this.attributes.delete(name); }
    getBoundingClientRect() { return { left: 20, top: 80, width, height: 640 }; }
  }
  vi.stubGlobal('window', view);
  vi.stubGlobal('Element', Paper);
  const node = new Paper();
  const spread = node as unknown as HTMLElement;
  const swipe = vi.fn(() => true);
  const preview = { move: vi.fn(), finish: vi.fn(), cancel: vi.fn() };
  const start = vi.fn(() => preview), canStart = vi.fn(() => true);
  const unbindGestures = bindPaperGestures(spread, swipe);
  const unbindCorners = bindPaperCorners(spread, { single: () => single, start, canStart });
  const pointer = (type: string, x: number, y: number, time: number, touch = false) => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      pointerType: touch ? 'touch' : 'mouse', clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0,
    });
    Object.defineProperty(event, 'timeStamp', { value: time });
    (type === 'pointerdown' || type === 'lostpointercapture' ? node : view).dispatchEvent(event);
  };
  const touch = (type: string, x: number) => {
    const points = [{ clientX: x, clientY: 700 }];
    node.dispatchEvent(Object.assign(new Event(type), { touches: type === 'touchstart' ? points : [], changedTouches: points }));
  };
  return { node, spread, pointer, touch, preview, start, canStart, swipe, unbind() { unbindCorners(); unbindGestures(); } };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('paper corner tracking', () => {
  it('only advertises a usable corner and restores the cursor on exit', () => {
    const { node, canStart } = fixture();
    const hover = () => node.dispatchEvent(Object.assign(new Event('pointermove'), {
      clientX: 1000, clientY: 100, pointerType: 'mouse', buttons: 0,
    }));
    hover();
    expect(node.dataset.paperCorner).toBe('top-right');
    expect(node.style.cursor).toBe('grab');
    node.dispatchEvent(new Event('pointerleave'));
    expect(node.dataset.paperCorner).toBeUndefined();
    expect(node.style.cursor).toBe('');
    canStart.mockReturnValue(false);
    hover();
    expect(node.dataset.paperCorner).toBeUndefined();
  });

  it('tracks both directions, allows retreat and distinguishes a flick from a short tug', () => {
    const { pointer, start, preview } = fixture();
    pointer('pointerdown', 1000, 700, 0);
    pointer('pointermove', 400, 675, 120);
    expect(start).toHaveBeenCalledWith(1);
    expect(preview.move).toHaveBeenCalledWith(.6, 'bottom', -25);
    pointer('pointermove', 945, 690, 190);
    pointer('pointerup', 945, 690, 195);
    expect(preview.finish).toHaveBeenLastCalledWith(false);

    pointer('pointerdown', 30, 95, 300);
    pointer('pointermove', 260, 110, 380);
    pointer('pointerup', 260, 110, 385);
    expect(start).toHaveBeenLastCalledWith(-1);
    expect(preview.move).toHaveBeenCalledWith(.23, 'top', 15);
    expect(preview.finish).toHaveBeenLastCalledWith(true);
    pointer('pointerdown', 30, 95, 500);
    pointer('pointermove', 100, 95, 528);
    pointer('pointerup', 100, 95, 530);
    expect(preview.finish).toHaveBeenLastCalledWith(false);
  });

  it('settles a phone corner once and leaves a central swipe to the regular handler', () => {
    const { pointer, touch, preview, swipe } = fixture(true);
    pointer('pointerdown', 350, 700, 0, true);
    touch('touchstart', 350);
    pointer('pointermove', 175, 682, 500, true);
    pointer('pointerup', 175, 682, 600, true);
    touch('touchend', 175);
    expect(preview.move).toHaveBeenCalledWith(.5, 'bottom', -18);
    expect(preview.finish).toHaveBeenCalledExactlyOnceWith(true);
    expect(swipe).not.toHaveBeenCalled();
    touch('touchstart', 200);
    touch('touchend', 110);
    expect(swipe).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('does not steal vertical motion, system edges, native controls, composition or a blocked page', () => {
    const { node, pointer, start, touch, swipe, canStart } = fixture(true);
    pointer('pointerdown', 350, 700, 0, true);
    pointer('pointermove', 330, 600, 30, true);
    pointer('pointerup', 330, 600, 40, true);
    pointer('pointerdown', 21, 700, 50, true);
    pointer('pointermove', 200, 700, 80, true);
    node.protectedTarget = true;
    pointer('pointerdown', 350, 700, 110, true);
    touch('touchstart', 350);
    pointer('pointermove', 150, 700, 130, true);
    touch('touchend', 150);
    node.protectedTarget = false;
    node.dispatchEvent(new Event('compositionstart'));
    pointer('pointerdown', 350, 700, 150);
    pointer('pointermove', 150, 700, 180);
    node.dispatchEvent(new Event('compositionend'));
    canStart.mockReturnValue(false);
    pointer('pointerdown', 350, 700, 190);
    pointer('pointermove', 150, 700, 230);
    expect(start).not.toHaveBeenCalled();
    expect(swipe).not.toHaveBeenCalled();
  });

  it.each(['pointercancel', 'lostpointercapture', 'pointerdown', 'clear', 'unbind'])('aborts a turn on %s', reason => {
    const { pointer, spread, preview, unbind } = fixture();
    pointer('pointerdown', 1000, 700, 0);
    pointer('pointermove', 400, 700, 80);
    if (reason === 'clear') clearPaperDrag(spread);
    else if (reason === 'unbind') unbind();
    else if (reason === 'pointerdown') window.dispatchEvent(new Event('pointerdown'));
    else pointer(reason, 400, 700, 100);
    pointer('pointerup', 400, 700, 120);
    expect(preview.cancel).toHaveBeenCalledTimes(1);
    expect(preview.finish).not.toHaveBeenCalled();
    expect(spread.hasAttribute('data-paper-dragging')).toBe(false);
    expect(spread.style.cursor).toBe('');
    if (reason === 'unbind') expect(spread.style.touchAction).toBe('auto');
  });
});
