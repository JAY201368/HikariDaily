// Both scenes fold the right half onto the left, then the bottom half upwards.
export function buildFoldPanels(sheet: HTMLElement, faceContent: (row: number, column: number) => HTMLElement) {
  sheet.replaceChildren();
  const right: HTMLElement[] = [];
  const rows = ['upper', 'lower'].map((name, row) => {
    const hinge = document.createElement('div');
    hinge.className = 'fold-row ' + name;
    for (let col = 0; col < 2; col++) {
      const panel = document.createElement('div');
      panel.className = 'fold-panel ' + (col ? 'right' : 'left');
      const face = document.createElement('div'), back = document.createElement('div');
      face.className = 'fold-face front';
      back.className = 'fold-face back';
      face.append(faceContent(row, col));
      panel.append(face, back);
      hinge.append(panel);
      if (col) right.push(panel);
    }
    sheet.append(hinge);
    return hinge;
  });
  const reverse = document.createElement('div');
  reverse.className = 'lower-back';
  rows[1].append(reverse);
  return {right, lower: rows[1], reverse};
}

// Keep both opening sequences on the same printed column boundary.
export function mobilePaperSplit(paper: HTMLElement, reading: DOMRect) {
  if (reading.height <= innerHeight * 2.2) return 0;
  const midpoint = reading.height / 2;
  const boundaries = [...paper.querySelectorAll('section, article, h3, p, tr')]
    .map(n => n.getBoundingClientRect().top - reading.top)
    .filter(y => y <= midpoint && midpoint - y < reading.height * .06);
  return Math.round(boundaries.length ? Math.max(...boundaries) : midpoint);
}

type MobileFold = {
  paper: HTMLElement;
  reading: DOMRect;
  split: number;
  header: {node: HTMLElement; top: number}[];
  canvas: HTMLElement;
  pocket: HTMLButtonElement;
  openingBag: boolean;
  clone: (node: Element) => HTMLElement;
  finish: () => void;
};

// The long portrait edition lies in two adjacent columns when viewed from afar.
// At reading scale the outgoing tail (or returning masthead) fills the viewport.
export function animateMobileFold({paper, reading, split, header, canvas, pocket, openingBag, clone, finish}: MobileFold) {
  const width = split ? reading.width * 2 : reading.width;
  const height = split ? Math.max(split, reading.height - split) : reading.height;
  const layer = document.createElement('div'), veil = document.createElement('div'), sheet = document.createElement('div');
  layer.className = 'mobile-fold-layer';
  layer.inert = true;
  layer.setAttribute('aria-hidden', 'true');
  veil.className = 'mobile-fold-veil';
  veil.style.background = getComputedStyle(document.body).background;
  for (const {node,top} of header) {
    const copy = clone(node);
    copy.style.cssText = `position:absolute;inset:${top}px 0 auto;width:100%;margin:0`;
    veil.append(copy);
  }
  sheet.className = 'mobile-fold-sheet';
  sheet.style.width = width + 'px';
  sheet.style.height = height + 'px';
  sheet.style.setProperty('--mobile-reading-width', reading.width + 'px');
  sheet.style.setProperty('--fold-paper-width', width + 'px');
  sheet.style.setProperty('--fold-paper-height', height + 'px');
  const folds = buildFoldPanels(sheet, (row, col) => {
    const copy = clone(paper);
    copy.classList.add('mobile-fold-copy');
    copy.style.left = (split ? 0 : -col * width / 2) + 'px';
    copy.style.top = -(row * height / 2 + col * split) + 'px';
    copy.style.visibility = 'visible';
    return copy;
  });
  layer.append(veil, sheet);
  canvas.append(layer);
  const origin = canvas.getBoundingClientRect();
  layer.style.left = -origin.left + 'px';
  layer.style.top = -origin.top + 'px';
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  layer.style.width = vw + 'px';
  layer.style.height = vh + 'px';
  const scale = Math.min((vw - 40) / width, vh * .78 / height, 1);
  const cx = vw / 2, cy = vh / 2;
  const dockX = origin.left + pocket.offsetLeft, dockY = origin.top + pocket.offsetTop;
  const pocketScale = 2 * pocket.offsetWidth / width;
  const packetHeight = height * pocketScale / 2;
  const pocketFace = document.createElement('span');
  pocketFace.className = 'mobile-packet-face';
  pocketFace.textContent = pocket.textContent;
  pocketFace.style.width = pocket.offsetWidth + 'px';
  pocketFace.style.height = packetHeight + 'px';
  pocketFace.style.transform = `scale(${1/pocketScale})`;
  folds.reverse.append(pocketFace);

  const pose = (x: number, y: number, s: number, tilt = 0) =>
    `translate(${x}px,${y}px) rotate(${tilt}deg) scale(${s})`;
  const full = pose(cx - width * scale / 2, cy - height * scale / 2, scale);
  const half = pose(cx - width * scale / 4, cy - height * scale / 2, scale);
  const quarter = pose(cx - width * scale / 4, cy - height * scale / 4, scale);
  const rightPage = openingBag && split > 0;
  const readingPose = pose(reading.x - (rightPage ? width / 2 : 0), reading.y + (rightPage ? split : 0), 1);
  const lifted = pose(dockX, dockY + 10 - packetHeight, pocketScale, -5);
  const docked = pose(dockX, dockY, pocketScale, -5);
  const animations: Animation[] = [];
  const animate = (node: HTMLElement, frames: Keyframe[]) => {
    const animation = node.animate(frames, {duration: 1250, fill: 'both', direction: openingBag ? 'normal' : 'reverse'});
    animations.push(animation);
    return animation;
  };
  const key = (offset: number, transform: string): Keyframe => ({offset, transform, easing: 'ease-in-out'});
  const travel = animate(sheet, [key(0, readingPose), key(.30, full), key(.36, full),
    key(.54, half), key(.72, quarter), key(.88, lifted), key(1, docked)]);
  for (const panel of folds.right) animate(panel, [key(0,'rotateY(0deg)'),key(.36,'rotateY(0deg)'),
    key(.54,'rotateY(-180deg)'),key(1,'rotateY(-180deg)')]);
  animate(folds.lower, [key(0,'rotateX(0deg)'),key(.54,'rotateX(0deg)'),key(.72,'rotateX(180deg)'),key(1,'rotateX(180deg)')]);
  animate(veil, [{opacity:1,offset:0},{opacity:1,offset:.42},{opacity:0,offset:.80},{opacity:0,offset:1}]);
  // Change depth only after the packet clears the leather, in both directions.
  const pocketClip = `inset(0 0 ${Math.max(0,vh - dockY - pocket.offsetHeight)}px 0)`;
  animate(layer, [{zIndex:45,clipPath:'inset(0)',offset:0,easing:'steps(1,end)'},
    {zIndex:32,clipPath:pocketClip,offset:.88},{zIndex:32,clipPath:pocketClip,offset:1}]);
  if (split) {
    const adjacent = rightPage ? '.fold-panel.left' : '.fold-panel.right';
    for (const panel of sheet.querySelectorAll<HTMLElement>(adjacent)) {
      animate(panel,[{opacity:0,offset:0},{opacity:1,offset:.17},{opacity:1,offset:1}]);
    }
  }
  travel.onfinish = finish;
  return () => {
    travel.onfinish = null;
    for (const animation of animations) animation.cancel();
    layer.remove();
  };
}
