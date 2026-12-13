// Mirror the native textarea only for hit testing. The textarea remains the
// authoritative editor for IME, text selection, undo and paper measurement.
export function markCitations(spread, plan, latest, inspect) {
  spread.querySelectorAll('.citation-hit').forEach((b) => b.remove());
  if (!plan?.references.length) return;
  for (const input of spread.querySelectorAll('textarea[data-inline]')) {
    const { inlineKey: key, start, end } = input.dataset;
    const hits = plan.references.filter(
      (r) => r.anchor?.key === key && r.anchor.start < Number(end) && r.anchor.end > Number(start),
    );
    if (!hits.length) continue;
    const page = input.closest('.page-body');
    const frame = page.getBoundingClientRect(),
      box = input.getBoundingClientRect();
    const zoom = box.width / input.offsetWidth;
    if (!zoom) continue;
    const mirror = document.createElement('div');
    const style = getComputedStyle(input);
    mirror.style.cssText = `position:absolute;visibility:hidden;white-space:pre-wrap;overflow-wrap:anywhere;left:0;top:0;width:${input.clientWidth}px;font:${style.font};letter-spacing:${style.letterSpacing};line-height:${style.lineHeight};padding:${style.padding};box-sizing:border-box`;
    const text = document.createTextNode(input.value);
    mirror.append(text);
    page.append(mirror);
    for (const ref of hits) {
      const a = ref.anchor,
        range = document.createRange();
      const from = a.mode === 'quote' ? a.end - 1 : a.start;
      if (a.end <= a.start || from >= Number(end) || from - Number(start) > text.length) continue;
      range.setStart(text, Math.max(0, from - Number(start)));
      range.setEnd(text, Math.min(text.length, a.end - Number(start)));
      let first = true;
      for (const rect of range.getClientRects()) {
        if (!rect.width) continue;
        const hit = document.createElement('button');
        hit.className = 'citation-hit';
        hit.dataset.reference = ref.id;
        hit.type = 'button';
        hit.tabIndex = first ? 0 : -1;
        const changed = !!latest(ref);
        const title = (changed ? '天气有变化 · ' : '') + ref.label;
        hit.setAttribute('aria-label', '查看引用 ' + title);
        hit.title = title;
        if (first && changed) hit.classList.add('changed');
        first = false;
        hit.style.cssText = `left:${(box.left + rect.left - frame.left * 2) / zoom}px;top:${(box.top + rect.top - frame.top * 2) / zoom - 2}px;width:${rect.width / zoom}px;height:${rect.height / zoom + 4}px`;
        hit.onclick = () => inspect(ref, hit);
        page.append(hit);
      }
    }
    mirror.remove();
  }
}

export function dragPaper(ctx, panel, start, clip, insert) {
  if (start.button !== 0 || ctx.isMobile()) return;
  const { root, byId, currentPlan, pointerOffset, signal } = ctx;
  const plan = currentPlan();
  if (!plan) return;
  const events = new AbortController();
  const ghost = document.createElement('div'),
    line = document.createElement('i');
  ghost.className = 'clip-ghost';
  line.className = 'clip-caret';
  ghost.textContent = clip.label;
  const reader = root.host.closest('dialog');
  let active = false,
    hover,
    timer,
    target,
    marked;
  function clear() {
    marked?.classList.remove('clip-target');
    marked = null;
    line.hidden = true;
  }
  function cancel() {
    events.abort();
    signal.removeEventListener('abort', cancel);
    clearTimeout(timer);
    clear();
    ghost.remove();
    line.remove();
    panel.classList.remove('dragging');
    root.host.classList.remove('clip-dragging');
  }
  function move(ev) {
    if (ev.pointerId !== start.pointerId) return;
    if (!active) {
      if (Math.hypot(ev.clientX - start.clientX, ev.clientY - start.clientY) < 5) return;
      active = true;
      // Pointer capture can still dispatch a click on the grip after Escape.
      const suppress = new AbortController();
      start.target.addEventListener(
        'click',
        (e) => {
          e.stopImmediatePropagation();
          e.preventDefault();
        },
        { once: true, capture: true, signal: suppress.signal },
      );
      window.addEventListener('pointerdown', () => suppress.abort(), { once: true, signal });
      reader.append(ghost, line);
      root.host.classList.add('clip-dragging');
      panel.classList.add('dragging');
    }
    ev.preventDefault();
    ghost.style.left = Math.min(innerWidth - 170, ev.clientX + 16) + 'px';
    ghost.style.top = Math.min(innerHeight - 54, ev.clientY + 18) + 'px';
    const over = root.elementFromPoint(ev.clientX, ev.clientY);
    const nav = over?.closest('[data-section],#next-page,#previous-page');
    if (nav !== hover) {
      clearTimeout(timer);
      hover = nav;
      if (nav && !nav.disabled) timer = setTimeout(() => nav.click(), nav.dataset.section ? 500 : 600);
    }
    clear();
    target = null;
    if (!over || !byId('spread').contains(over)) return;
    const photo = over.closest('[data-annotate]'),
      add = over.closest('[data-action=add-checklist]');
    if (photo) {
      const id = photo.dataset.annotate;
      const end = plan.photos.find((x) => x.id === id).caption.length;
      target = { key: `photos/${id}/caption`, start: end, end, planId: plan.id };
      marked = photo;
      ghost.textContent = '追加到照片说明';
    } else if (add) {
      target = { newItem: true, planId: plan.id };
      marked = add;
      ghost.textContent = '新建准备事项';
    } else if (over.matches('textarea[data-inline]')) {
      line.hidden = false;
      const end = pointerOffset(over, ev, line);
      target = { key: over.dataset.inlineKey, planId: plan.id, start: end, end };
      marked = over;
      ghost.textContent = clip.label;
    }
    marked?.classList.add('clip-target');
  }
  function up(ev) {
    if (ev.pointerId !== start.pointerId) return;
    if (!active) return cancel();
    move(ev);
    const result = target;
    cancel();
    const swallow = (e) => {
      if (e.target === start.target || e.target === reader || e.target === panel) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    };
    window.addEventListener('click', swallow, { once: true, capture: true, signal: AbortSignal.timeout(100) });
    if (result && plan === currentPlan()) insert(clip, 'link', result, true);
  }
  const listen = (name, callback) => window.addEventListener(name, callback, { capture: true, signal: events.signal });
  signal.addEventListener('abort', cancel, { once: true });
  listen('pointermove', move);
  listen('pointerup', up);
  listen('pointercancel', cancel);
  listen('blur', (ev) => {
    if (ev.target === window) cancel();
  });
  listen('resize', cancel);
  listen('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.stopImmediatePropagation();
      ev.preventDefault();
      cancel();
    }
  });
  listen('pointerdown', cancel);
  start.target.setPointerCapture(start.pointerId);
}
