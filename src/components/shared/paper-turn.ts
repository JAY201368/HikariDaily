/**
 * 手册和计划本共用的双面翻叶。保留排印后的 DOM，只在过渡期间沿纸面
 * 分段取样。每段绕同一书脊运动，弧长、印刷位置和正反面始终对应。
 */

type TurnOptions = {
  leaf: HTMLElement;
  front: Element;
  back: Element;
  single: boolean;
  forward: boolean;
  material: 'handbook' | 'planner';
  duration: number;
  onReveal?: () => void;
};

export function clonePaperFace(node: Element) {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  for (const child of [copy, ...copy.querySelectorAll('[id],[for],[aria-labelledby],button,a,input,select,textarea,[tabindex]')]) {
    child.removeAttribute('id');
    child.removeAttribute('for');
    child.removeAttribute('aria-labelledby');
    if (child.matches('button,a,input,select,textarea,[tabindex]')) child.setAttribute('tabindex', '-1');
  }
  const canvases = copy.querySelectorAll('canvas');
  node.querySelectorAll('canvas').forEach((source, i) => {
    if (source.width && source.height) canvases[i].getContext('2d')?.drawImage(source, 0, 0);
  });
  return copy;
}

function layer(parent: HTMLElement, css: string) {
  const node = document.createElement('div');
  node.style.cssText = 'position:absolute;pointer-events:none;' + css;
  parent.append(node);
  return node;
}

const pi = Math.PI;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

// The tangent turns linearly along the sheet. Its integral gives the chord
// from the hinge to the free edge. Invert the projected chord for a drag so
// even a flexible leaf stays under the finger, in either reading direction.
function curlOffset(t: number) {
  return .025 + .1 * Math.sin(t * 2 * pi);
}

function angleAtGrip(x: number, flex: number, depth: number) {
  if (Math.abs(x) >= 1) return x > 0 ? 0 : 1;
  let low = 0, high = 1;
  for (let i = 0; i < 12; i++) {
    const t = (low + high) / 2;
    const arc = flex * Math.sin(t * pi);
    const radius = 2 * Math.sin(arc / 2) / arc;
    const direction = t * pi + arc * curlOffset(t);
    const projected = radius * Math.cos(direction) / (1 - depth * radius * Math.sin(direction));
    if (projected > x) low = t;
    else high = t;
  }
  return (low + high) / 2;
}

export function createPaperTurn({leaf, front, back, single, forward, material, duration, onReveal}: TurnOptions) {
  const handbook = material === 'handbook';
  // Browser zoom rounds border widths to device pixels. Use the actual
  // printed edge dimensions so the last frame exactly meets the resting page.
  const spread = handbook && !single ? getComputedStyle(front.parentElement!) : null;
  const inset = spread ? spread.borderTopWidth + ' 0 ' + spread.borderBottomWidth : '0';
  const width = leaf.offsetWidth;
  const count = single ? 10 : 14;
  const book = handbook ? leaf.closest('#handbook')! : leaf.parentElement!;
  const perspective = getComputedStyle(book).perspective;
  const depth = width / parseFloat(perspective) || 0;
  const zoom = book.currentCSSZoom || parseFloat(getComputedStyle(book).zoom) || 1;
  const boundary = (i: number) => Math.round(i * width * zoom / count) / zoom;
  const flex = handbook ? 1.28 : 1.65;
  const revealAt = angleAtGrip(single ? .5 : 0, flex, depth);
  const shadow = layer(leaf.parentElement!, 'z-index:5;overflow:hidden;inset:' + inset + ';');
  if (handbook && !single) shadow.style.left = '-100%';
  shadow.className = 'paper-turn-shadow';
  shadow.setAttribute('aria-hidden','true');
  const penumbra = layer(shadow, 'top:0;bottom:0;left:' + (single ? '0' : '50%') + ';width:100%;' +
    'transform-origin:left center;background:linear-gradient(90deg,transparent,#3927101a 20%,#36220c50 46%,#39241036 62%,transparent);');
  // A single-page reader ends at the hinge. Clip the already projected sheet
  // there, leaving the board and its shadow outside the clip on all sides.
  const hinge = single ? layer(leaf.parentElement!, 'inset:0;clip-path:inset(-30% -30% -30% 0);' +
    'perspective:' + perspective + ';perspective-origin:left center;z-index:' + getComputedStyle(leaf).zIndex) : null;
  if (hinge) {
    hinge.className = 'paper-hinge';
    leaf.before(hinge);
    hinge.append(leaf);
  }
  leaf.replaceChildren();
  leaf.style.pointerEvents = 'none';
  const bands = Array.from({ length: count }, (_, i) => {
    // A subpixel overlap covers rasterisation at shared edges of adjacent planes.
    const edge = boundary(i);
    const step = boundary(i + 1) - edge;
    const end = i === count - 1 ? width : edge + step + 1.15 / zoom;
    const band = layer(leaf, 'inset:' + inset + ';right:auto;transform-origin:left center;transform-style:preserve-3d;width:' + (end - edge) + 'px');
    band.className = 'paper-bend';
    function print(source: Element, verso: boolean) {
      const crop = layer(band, 'inset:0;overflow:hidden;backface-visibility:hidden;' + (verso ? 'transform:rotateY(180deg);' : ''));
      const sheet = layer(crop, 'top:0;bottom:0;left:' + (verso ? end - width : -edge) +
        'px;width:' + width + 'px;background:none;border:0;box-shadow:none;transform:none;border-radius:0;');
      if (i === 0) sheet.className = verso ? 'leaf-back' : 'leaf-front';
      sheet.append(clonePaperFace(source));
      return layer(crop, 'inset:0;z-index:4;');
    }
    return {band, step, recto:print(front,false), verso:print(back,true)};
  });

  let frame = 0;
  let animation: Animation | null = null;
  let disposed = false;
  let position = forward ? 0 : 1;
  let grip = single ? -5 : -14;

  function bend(t: number) {
    // Integrate the tangent along the sheet instead of scaling it. The small
    // change in slope toward the free corner lets the fore-edge rise first.
    const lift = Math.sin(t * pi);
    const angle = (u: number) => flex * lift * (u - .5 + curlOffset(t));
    const shade = (u: number) => {
      const normal = t * pi + angle(u);
      const rim = Math.exp(-Math.pow((normal - 1.87) / .29, 2));
      const amount = lift * (.26 * Math.sin(normal) - .34 * rim + .045);
      return amount > 0 ? 'rgba(61,40,15,' + amount + ')' : 'rgba(255,252,226,' + -amount * 2 + ')';
    };
    let x = 0, z = 0, y = 0, ink = shade(0);
    for (let i = 0; i < count; i++) {
      const {band, step, recto, verso} = bands[i];
      const u = (i + 1) / count;
      const a = angle((i + .5) / count);
      const nextY = grip * lift * u * u;
      const nextInk = shade(u);
      band.style.transform = 'translate3d(' + x + 'px,' + y + 'px,' + z + 'px) rotateY(' + -a +
        'rad) skewY(' + Math.atan((nextY - y) / step) + 'rad)';
      recto.style.background = 'linear-gradient(to right,' + ink + ',' + nextInk + ')';
      verso.style.background = 'linear-gradient(to left,' + ink + ',' + nextInk + ')';
      x += step * Math.cos(a);
      z += step * Math.sin(a);
      y = nextY;
      ink = nextInk;
    }
    // The projected edge and the light source move independently of the text.
    const edge = x * Math.cos(pi * t) - z * lift;
    const span = width * (.16 + .44 * lift);
    penumbra.style.transform = 'translateX(' + (edge - span * .62 + width * .19 * lift) +
      'px) scaleX(' + span / (single ? width : width * 2) + ')';
    penumbra.style.opacity = String(Math.min(1, lift * 3));
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    animation?.cancel();
    leaf.replaceChildren();
    leaf.style.removeProperty('transform');
    if (hinge) {
      hinge.before(leaf);
      hinge.remove();
    }
    shadow.remove();
  }

  async function run(to: number, time: number, easing: string, reveal?: () => void) {
    if (disposed) return;
    const from = position;
    const motion = leaf.animate([from, to].map(t => ({transform:'rotateY(' + (-180 * t) + 'deg)'})),
      { duration: time, easing, fill:'both' });
    animation = motion;
    let last = -1;
    function tick() {
      const fraction = motion.effect?.getComputedTiming().progress ?? 0;
      if (last !== fraction) {
        last = fraction;
        const t = from + (to - from) * fraction;
        bend(t);
        if (reveal && (forward ? t >= revealAt : t <= revealAt)) {
          reveal();
          reveal = undefined;
        }
      }
      frame = requestAnimationFrame(tick);
    }
    tick();
    try { await motion.finished; } catch { /* A newer page, resize or close took ownership. */ }
    dispose();
  }

  return {
    play() {
      const ease = !single ? 'cubic-bezier(.38,.05,.24,1)' : forward ?
        'cubic-bezier(.4,.08,.76,.42)' : 'cubic-bezier(.24,.58,.6,.92)';
      return run(forward ? 1 : 0, duration, ease, onReveal);
    },
    seek(progress: number, corner: 'top' | 'bottom', dy: number) {
      if (disposed || animation) return;
      const travel = forward ? clamp(progress) : 1 - clamp(progress);
      position = angleAtGrip(1 - travel * (single ? 1 : 2), flex, depth);
      const limit = single ? 10 : 42;
      grip = (corner === 'top' ? 1 : -1) * (single ? 4 : 11) + Math.max(-limit, Math.min(limit, dy * .42));
      leaf.style.transform = 'rotateY(' + (-180 * position) + 'deg)';
      bend(position);
    },
    settle(commit: boolean) {
      const target = forward === commit ? 1 : 0;
      return run(target, Math.max(100, duration * Math.abs(target - position)), 'cubic-bezier(.2,.58,.25,1)');
    },
    cancel: dispose,
  };
}
