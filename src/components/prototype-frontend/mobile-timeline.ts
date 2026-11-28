// Project the printed day's existing marks into a period. Keep the original
// geometry on the nodes so leaving portrait also restores packed short bars.
type Period = {key: string; start: number; end: number};

export function mobileTimeline(root: HTMLElement) {
  const tuples: [string, number, number][] = JSON.parse(root.dataset.periodBounds!);
  const bounds: Period[] = tuples.map(([key, start, end]) => ({key, start, end}));
  const all = (selector: string, within: Element = root) => [...within.querySelectorAll<HTMLElement>(selector)];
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
    all('.tl-opp-mobile-chips').forEach(n => n.remove());
    for (const lane of all('.tl-opp-lane')) {
      const bars = all('.tl-opp-bar:not([hidden])', lane);
      lane.hidden = !bars.length;
      (lane.previousElementSibling as HTMLElement).hidden = lane.hidden;
      for (const row of all('.tl-opp-row', lane)) row.hidden = !row.querySelector('.tl-opp-bar:not([hidden])');
      if (!bars.length) continue;
      const chips = document.createElement('div');
      chips.className = 'tl-opp-mobile-chips';
      for (const bar of bars) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.dataset.detail = bar.dataset.detail;
        chip.dataset.windowId = bar.dataset.windowId;
        chip.textContent = bar.dataset.clock!;
        chip.setAttribute('aria-label', bar.title);
        chips.append(chip);
      }
      lane.append(chips);
    }
    for (const group of all('.tl-opp-group')) group.hidden = !group.querySelector('.tl-opp-lane:not([hidden])');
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
    ticks.replaceChildren(...originalTicks);
    for (const [node, style] of originalStyles) {
      if (style === null) node.removeAttribute('style'); else node.setAttribute('style', style);
      delete node.dataset.continuesBefore;
      delete node.dataset.continuesAfter;
    }
    all('.tl-opp-mobile-chips').forEach(n => n.remove());
    all('[hidden]').forEach(n => { n.hidden = false; });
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
