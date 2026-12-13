/**
 * 文件作用：将原有日时间轴投影到竖屏分时段视图，重排标记和点击区域，并保留原坐标以恢复桌面布局。
 *
 * 模块调用关系：
 * - 上游调用方：paper-scene.ts 在纸张场景中挂载和更新。
 * - 下游依赖：无项目内部依赖，直接读取和更新日刊时间轴 DOM。
 */

type Period = {key: string; start: number; end: number};

/** Lay out the printed coordinates in row pixels, using the actual glyph widths.
 * The upper hit areas stop at the midpoint of gaps between neighbouring bars.
 * The lower hit areas follow the labels when they need to move away from an edge. */
function drawCoordinates(row: HTMLElement, bars: HTMLElement[]) {
  const width = row.clientWidth;
  const coords = document.createElement('div');
  coords.className = 'tl-opp-coords';
  coords.setAttribute('aria-hidden', 'true');
  row.append(coords);
  const tracks = bars.map(bar => {
    const [start, end] = bar.dataset.clock!.split('–');
    const left = parseFloat(bar.style.left) * width / 100;
    const right = left + parseFloat(bar.style.width) * width / 100;
    return { bar, start, end, left, right, labelLeft: Infinity, labelRight: -Infinity };
  });
  const marks: {node: HTMLElement; owner: number; anchor: number; align: number; width: number; left: number}[] = [];
  function mark(owner: number, time: string, anchor: number, align: number) {
    const node = document.createElement('span');
    node.textContent = time;
    coords.append(node);
    marks.push({ node, owner, anchor, align, width: 0, left: 0 });
  }
  for (const [i, track] of tracks.entries()) {
    const {bar, start, end, left, right} = track;
    const previous = tracks[i - 1], next = tracks[i + 1];
    const sharedStart = previous && previous.bar.dataset.endPct === bar.dataset.startPct;
    const sharedEnd = next && next.bar.dataset.startPct === bar.dataset.endPct;
    const center = (left + right) / 2;
    if (right - left >= .28 * width || sharedStart || sharedEnd) {
      if (!sharedStart) mark(i, start, left, 0);
      mark(i, end, right, sharedEnd ? .5 : 1);
    } else {
      const align = center < .22 * width ? 0 : center > .78 * width ? 1 : .5;
      mark(i, bar.dataset.clock!, align === 0 ? left : align === 1 ? right : center, align);
    }
  }
  const gap = 3;
  for (const m of marks) m.width = Math.ceil(m.node.getBoundingClientRect().width);
  // Preserve the outer limits if a densely packed row cannot fit every inner tick.
  let needed = marks.reduce((sum, m) => sum + m.width + gap, -gap);
  while (needed > width && marks.length > 2) {
    let closest = 1;
    for (let i = 2; i < marks.length - 1; i++) {
      if (marks[i].anchor - marks[i-1].anchor < marks[closest].anchor - marks[closest-1].anchor) closest = i;
    }
    const [removed] = marks.splice(closest, 1);
    removed.node.remove();
    needed -= removed.width + gap;
  }
  let cursor = 0;
  for (const m of marks) {
    m.left = Math.max(cursor, m.anchor - m.width * m.align);
    cursor = m.left + m.width + gap;
  }
  cursor = width;
  for (const m of [...marks].reverse()) {
    m.left = Math.min(m.left, cursor - m.width);
    m.node.style.left = m.left + 'px';
    cursor = m.left - gap;
    const track = tracks[m.owner];
    track.labelLeft = Math.min(track.labelLeft, m.left);
    track.labelRight = Math.max(track.labelRight, m.left + m.width);
  }
  for (const [i, track] of tracks.entries()) {
    const {bar, left, right, labelLeft, labelRight} = track;
    const center = (left + right) / 2;
    const previous = tracks[i - 1], next = tracks[i + 1];
    const limitLeft = previous ? (previous.right + left) / 2 : 0;
    const limitRight = next ? (right + next.left) / 2 : width;
    const hitWidth = Math.min(limitRight - limitLeft, Math.max(44, right - left));
    const hitLeft = Math.max(limitLeft, Math.min(center - hitWidth / 2, limitRight - hitWidth));
    const hitRight = hitLeft + hitWidth;
    const coordLeft = Math.max(previous?.labelRight ?? 0, Math.min(hitLeft, labelLeft));
    const coordRight = Math.min(next?.labelLeft ?? width, Math.max(hitRight, labelRight));
    // Absolute children are positioned from the button's padding edge.
    const ink = getComputedStyle(bar);
    const origin = left + parseFloat(ink.borderLeftWidth), end = right - parseFloat(ink.borderRightWidth);
    bar.style.setProperty('--hit-left', (hitLeft - origin) + 'px');
    bar.style.setProperty('--hit-right', (end - hitRight) + 'px');
    bar.style.setProperty('--coord-hit-left', (coordLeft - origin) + 'px');
    bar.style.setProperty('--coord-hit-right', (end - coordRight) + 'px');
  }
}

export function mobileTimeline(root: HTMLElement) {
  const tuples: [string, number, number][] = JSON.parse(root.dataset.periodBounds!);
  const bounds: Period[] = tuples.map(([key, start, end]) => ({key, start, end}));
  const all = (selector: string, within: Element = root) => [...within.querySelectorAll<HTMLElement>(selector)];
  const timeline = root.querySelector<HTMLElement>('.sky-timeline')!;
  const now = Number(root.querySelector<HTMLElement>('.tl-now')!.dataset.nowPct);
  let period = bounds.find(p => now >= p.start && (now < p.end || p.end === 100)) ?? bounds[1];
  const mini = root.querySelector<HTMLElement>('.tl-overview-mini')!;
  const sky = root.querySelector<HTMLElement>('.tl-sky')!;
  const light = root.querySelector<HTMLElement>('.tl-light')!;
  const ticks = root.querySelector<HTMLElement>('.tl-ticks')!;
  const originalTicks = [...ticks.children];
  const originalStyles = new Map<HTMLElement, string | null>();
  let active = false;

  function selectHour(hour: number) {
    if (!active) return;
    const percent = (hour + .5) / 24 * 100;
    mini.style.setProperty('--selected', percent + '%');
    for (const [selector, position] of [['.tl-now', now], ['.tl-selected', percent]] as const) {
      const marker = root.querySelector<HTMLElement>(selector)!;
      marker.hidden = position < period.start || position >= period.end && period.end < 100;
      marker.style.left = project(position) + '%';
    }
  }
  function project(p: number) {
    return Math.min(100, Math.max(0, (p - period.start) / (period.end - period.start || 1) * 100));
  }
  function draw(hour: number) {
    active = true;
    timeline.dataset.activeStartPct = String(period.start);
    timeline.dataset.activeEndPct = String(period.end);
    if (!mini.childElementCount) {
      const strip = document.createElement('div');
      strip.className = 'mini-sky';
      for (const cell of all('i', sky)) {
        const copy = document.createElement('i');
        copy.className = cell.className;
        strip.append(copy);
      }
      const sunlight = light.cloneNode(true) as HTMLElement;
      sunlight.className = 'mini-light';
      mini.append(sunlight, strip, document.createElement('b'));
      mini.style.setProperty('--morning-end', bounds[0].end + '%');
      mini.style.setProperty('--evening-start', bounds[2].start + '%');
      mini.style.setProperty('--now', now + '%');
    }
    mini.style.setProperty('--start', period.start + '%');
    mini.style.setProperty('--end', period.end + '%');
    all('[data-paper-period]').forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.paperPeriod === period.key)));
    for (const node of all('.tl-light i, .tl-sky i, .tl-opp-bar, .tl-solar-callout')) {
      if (!originalStyles.has(node)) originalStyles.set(node, node.getAttribute('style'));
      const h = Number(node.dataset.h);
      const start = Number(node.dataset.startPct ?? h / 24 * 100);
      const end = Number(node.dataset.endPct ?? (h + 1) / 24 * 100);
      node.hidden = period.start === period.end || start >= period.end || (start === end ? start < period.start : end <= period.start);
      if (node.hidden || node.matches('.tl-solar-callout')) continue;
      node.style.left = project(start) + '%';
      node.style.width = project(end) - project(start) + '%';
      if (node.matches('.tl-opp-bar')) {
        node.dataset.continuesBefore = String(start < period.start);
        node.dataset.continuesAfter = String(end > period.end);
      }
    }
    all('.tl-opp-coords').forEach(n => n.remove());
    for (const group of all('.tl-opp-group')) {
      group.hidden = !group.querySelector('.tl-opp-bar:not([hidden])');
      for (const lane of all('.tl-opp-lane', group)) {
        lane.hidden = !lane.querySelector('.tl-opp-bar:not([hidden])');
        (lane.previousElementSibling as HTMLElement).hidden = lane.hidden;
        for (const row of all('.tl-opp-row', lane)) {
          const bars = all('.tl-opp-bar:not([hidden])', row);
          row.hidden = !bars.length;
          if (bars.length) drawCoordinates(row, bars);
        }
      }
    }
    root.querySelector<HTMLElement>('.tl-period-empty')!.hidden = !!root.querySelector('.tl-opp-bar:not([hidden])');
    ticks.replaceChildren(...[0, .5, 1].map(f => {
      const tick = document.createElement('span');
      const minutes = Math.floor((period.start + (period.end - period.start) * f) * 14.4 + 1e-7);
      tick.textContent = [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
      tick.style.left = f * 100 + '%';
      return tick;
    }));
    selectHour(hour);
  }
  function reset(hour: number) {
    if (!active) return;
    active = false;
    delete timeline.dataset.activeStartPct;
    delete timeline.dataset.activeEndPct;
    ticks.replaceChildren(...originalTicks);
    for (const [node, style] of originalStyles) {
      if (style === null) node.removeAttribute('style'); else node.setAttribute('style', style);
      delete node.dataset.continuesBefore;
      delete node.dataset.continuesAfter;
    }
    all('.tl-opp-coords').forEach(n => n.remove());
    all('[hidden]:not(.tl-hover-guide)').forEach(n => { n.hidden = false; });
    root.querySelector<HTMLElement>('.tl-period-empty')!.hidden = true;
    root.querySelector<HTMLElement>('.tl-now')!.style.left = now.toFixed(4) + '%';
    root.querySelector<HTMLElement>('.tl-selected')!.style.left = ((hour + .5) / 24 * 100).toFixed(2) + '%';
    mini.replaceChildren();
  }
  return {draw, reset, selectHour, selectPeriod(key: string, hour: number) {
    period = bounds.find(p => p.key === key) ?? period;
    draw(hour);
  }};
}
