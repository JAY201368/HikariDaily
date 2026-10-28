/** Normalized geometry is independent of image pixels and EXIF metadata. */
export type Point = { x: number; y: number };
export type Corner = 'nw' | 'ne' | 'sw' | 'se';
export const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
export function imagePoint(x: number, y: number, rect: {left:number;top:number;width:number;height:number}): Point | null {
  return rect.width > 0 && rect.height > 0 ? {x:clamp((x-rect.left)/rect.width),y:clamp((y-rect.top)/rect.height)} : null;
}
export function bounds(points: Point[]) {
  if (!points.length) return null;
  return {left:Math.min(...points.map(p=>p.x)),right:Math.max(...points.map(p=>p.x)),top:Math.min(...points.map(p=>p.y)),bottom:Math.max(...points.map(p=>p.y))};
}
export function translate(points: Point[], dx:number, dy:number): Point[] {
  const b=bounds(points); if(!b)return [];
  dx=clamp(dx,-b.left,1-b.right);dy=clamp(dy,-b.top,1-b.bottom);
  return points.map(p=>({x:p.x+dx,y:p.y+dy}));
}
export function resize(points:Point[], corner:Corner, to:Point):Point[]{
  const b=bounds(points);if(!b)return [];
  const west=corner.endsWith('w'), north=corner.startsWith('n');
  const anchor={x:west?b.right:b.left,y:north?b.bottom:b.top};
  const from={x:west?b.left:b.right,y:north?b.top:b.bottom};
  const target={x:west?clamp(to.x,0,anchor.x):clamp(to.x,anchor.x,1),y:north?clamp(to.y,0,anchor.y):clamp(to.y,anchor.y,1)};
  return points.map((p,i)=>({x:from.x===anchor.x?(points.length>1?anchor.x+(target.x-anchor.x)*i/(points.length-1):p.x):anchor.x+(p.x-anchor.x)*(target.x-anchor.x)/(from.x-anchor.x),y:from.y===anchor.y?(points.length>1?anchor.y+(target.y-anchor.y)*i/(points.length-1):p.y):anchor.y+(p.y-anchor.y)*(target.y-anchor.y)/(from.y-anchor.y)}));
}
export function cornerPoint(points:Point[],corner:Corner):Point|null{const b=bounds(points);return b?{x:corner.endsWith('w')?b.left:b.right,y:corner.startsWith('n')?b.top:b.bottom}:null;}
