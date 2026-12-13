/**
 * 文件作用：构建报纸的折叠面并驱动移动端折页。两个场景共用先右向左、再由下向上的折叠顺序。
 *
 * 模块调用关系：
 * - 上游调用方：delivery/delivery.tsx 构建投递折页，paper-scene.ts 使用面板和移动折叠动画。
 * - 下游依赖：无项目内部依赖，使用 DOM 和浏览器动画 API。
 */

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
  return {right, upper: rows[0], lower: rows[1], reverse};
}

type MobileFold = {
  paper: HTMLElement;
  reading: DOMRect;
  header: {node: HTMLElement; top: number}[];
  canvas: HTMLElement;
  pocket: HTMLButtonElement;
  openingBag: boolean;
  clone: (node: Element) => HTMLElement;
  finish: () => void;
};

export function animateMobileFold({paper, reading, header, canvas, pocket, openingBag, clone, finish}: MobileFold) {
  const {width, height} = reading;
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
  sheet.style.setProperty('--fold-paper-width', width + 'px');
  sheet.style.setProperty('--fold-paper-height', height + 'px');
  const folds = buildFoldPanels(sheet, (row, col) => {
    const copy = clone(paper);
    copy.classList.add('mobile-fold-copy');
    copy.style.left = -col * width / 2 + 'px';
    copy.style.top = -row * height / 2 + 'px';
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
  const packetHeight = pocket.offsetHeight;
  const pocketScaleX = 2 * pocket.offsetWidth / width;
  const pocketScaleY = 2 * packetHeight / height;
  const pocketFace = document.createElement('span');
  pocketFace.className = 'mobile-packet-face';
  pocketFace.textContent = pocket.textContent;
  pocketFace.style.width = pocket.offsetWidth + 'px';
  pocketFace.style.height = packetHeight + 'px';
  folds.reverse.append(pocketFace);

  const pose = (x: number, y: number, sx: number, sy = sx, tilt = 0) =>
    `translate(${x}px,${y}px) rotate(${tilt}deg) scale(${sx},${sy})`;
  const full = pose(cx - width * scale / 2, cy - height * scale / 2, scale);
  const half = pose(cx - width * scale / 4, cy - height * scale / 2, scale);
  const quarter = pose(cx - width * scale / 4, cy - height * scale / 4, scale);
  const readingPose = pose(reading.x, reading.y, 1);
  const lifted = pose(dockX, dockY + 10 - packetHeight, pocketScaleX, pocketScaleY, -5);
  const docked = pose(dockX, dockY, pocketScaleX, pocketScaleY, -5);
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
  // Fit the closed packet to the pocket after both hinges have turned.
  const uniformFace = `scale(${1/pocketScaleX})`;
  const fittedFace = `scale(${1/pocketScaleX},${1/pocketScaleY})`;
  animate(pocketFace, [key(0,uniformFace), key(.72,uniformFace), key(.88,fittedFace), key(1,fittedFace)]);
  animate(veil, [{opacity:1,offset:0},{opacity:1,offset:.42},{opacity:0,offset:.80},{opacity:0,offset:1}]);
  // Change depth only after the packet clears the leather, in both directions.
  const pocketClip = `inset(0 0 ${Math.max(0,vh - dockY - pocket.offsetHeight)}px 0)`;
  animate(layer, [{zIndex:45,clipPath:'inset(0)',offset:0,easing:'steps(1,end)'},
    {zIndex:32,clipPath:pocketClip,offset:.88},{zIndex:32,clipPath:pocketClip,offset:1}]);
  travel.onfinish = finish;
  return () => {
    travel.onfinish = null;
    for (const animation of animations) animation.cancel();
    layer.remove();
  };
}
