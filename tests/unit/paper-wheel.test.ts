import { describe, expect, it } from 'vitest';
import { classifyPaperTouchSwipe, PaperWheelGesture } from '@/components/shared/paper-wheel';
describe('local paper gestures',()=>{
  it('normalizes lines/pages and permits one turn for an entire inertial burst',()=>{
    const wheel=new PaperWheelGesture();
    expect(wheel.consume(1,1,600,0)).toBe(0);
    expect(wheel.consume(2,1,600,20)).toBe(0);
    expect(wheel.consume(1,1,600,40)).toBe(1);
    for(let n=60;n<1000;n+=20)expect(wheel.consume(100,0,600,n)).toBe(0);
    expect(wheel.consume(-1,2,600,1300)).toBe(-1);
  });
});

describe('touch page turns', () => {
  it.each([
    ['left', 220, 90, 10, 1],
    ['right', 130, -90, 10, -1],
    ['threshold', 195, 56, 40, 1],
    ['vertical', 200, 0, 110, 0],
    ['diagonal', 200, 70, 80, 0],
    ['left edge', 10, -100, 0, 0],
    ['right edge', 380, 100, 0, 0],
    ['tap', 220, 0, 0, 0],
    ['jitter', 220, 55, 2, 0],
  ] as const)('%s', (_, start, dx, dy, expected) => {
    expect(classifyPaperTouchSwipe(start, dx, dy, 390)).toBe(expected);
  });
});
