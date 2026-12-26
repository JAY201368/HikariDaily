import { fieldFor, replaceRange } from '../../domain/planner/citations';
import { clipStack } from './clip-stack';
import { dragPaper, markCitations } from './clip-drag';

export function bindClippings(ctx) {
  const {
    root,
    byId,
    signal,
    options,
    state,
    notebook,
    currentPlan,
    blankPlan,
    uid,
    save,
    render,
    selection,
    clearSelection,
    rememberChange,
    isMobile,
    toast,
  } = ctx;
  const reader = root.host.closest('dialog');
  const inside = () => !!reader?.open;
  const parent = () =>
    inside()
      ? reader
      : (document.querySelector('#detail[open]') ?? document.querySelector('#peer-reader[open]') ?? document.body);
  let anchor, pending, destination, timer, queuedJump;
  const cache = new Map();
  const getClips = () => (notebook().clips ??= []);
  function latest(ref) {
    if (!ref.lookup) return null;
    const key = JSON.stringify([ref.placeId, ref.localDate, ref.lookup, ref.generatedAt, ref.body]);
    if (!cache.has(key)) cache.set(key, options.latest?.(ref));
    return cache.get(key);
  }
  const notice = document.createElement('div');
  notice.className = 'clip-notice clip-ui';
  notice.popover = 'manual';
  notice.setAttribute('role', 'status');
  notice.addEventListener('click', (ev) => ev.stopPropagation());
  function message(text, actions = {}, persist = false) {
    clearTimeout(timer);
    notice.remove();
    notice.textContent = text;
    for (const [title, action] of Object.entries(actions)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = title;
      button.onclick = () => {
        notice.remove();
        action();
      };
      notice.append(button);
    }
    parent().append(notice);
    notice.showPopover();
    if (!persist) timer = setTimeout(() => notice.remove(), 6500);
  }
  const canInsert = (key) => !!currentPlan() && !!key && !!fieldFor(currentPlan(), key);
  const hasSelection = () => !!(anchor && anchor.end > anchor.start && anchor.planId === state.planId);
  const stack = clipStack(ctx, {
    parent,
    inside,
    latest,
    message,
    restore,
    hasSelection,
    update,
    jump,
    choose,
    edit,
    take,
    cancel,
    drag: (ev, x) => dragPaper(ctx, stack.panel, ev, x, insert),
  });
  function restore(x) {
    if (!getClips().some((clip) => clip.id === x.id)) {
      rememberChange();
      getClips().unshift(x);
      save();
      stack.refresh();
    }
  }
  function collect(ref, opener) {
    if (!ref) {
      if (stack.open && stack.panel.parentElement === parent()) stack.close(true);
      else stack.show(opener);
      return;
    }
    const same = getClips().find(
      (x) =>
        x.placeId === ref.placeId &&
        x.localDate === ref.localDate &&
        x.lookup === ref.lookup &&
        x.label === ref.label &&
        x.origin === ref.origin &&
        x.body === ref.body,
    );
    if (same)
      return message('已在剪贴夹中', {
        查看摘录: () => stack.show(opener, 'view', same),
        另存一份: () => add(ref, opener),
        立即插入: () => take(same, 'link'),
      });
    add(ref, opener);
  }
  function add(ref, opener) {
    if (getClips().length >= 5000) return message('剪贴夹已满，请移除不再需要的摘录');
    restore(ref);
    message('已放入剪贴夹', {
      立即插入: () => take(ref, 'link'),
      剪贴夹: () => stack.show(opener),
      撤销: () => {
        rememberChange();
        notebook().clips = getClips().filter((c) => c.id !== ref.id);
        save();
        stack.refresh();
      },
    });
    if (!matchMedia('(prefers-reduced-motion:reduce)').matches) {
      const el = parent().querySelector('.clip-brass:not(.clip-bag),.clip-access');
      el?.animate([{ translate: '0 0' }, { translate: '0 -6px' }, { translate: '0 0' }], { duration: 330 });
    }
  }
  function capture() {
    const point = selection();
    anchor = canInsert(point?.key) ? point : null;
  }
  function open(ev) {
    if (stack.open && !ev.currentTarget.id.includes('insert')) {
      stack.close(true);
      return;
    }
    if (!anchor) capture();
    if (pending) cancel();
    stack.show(ev.currentTarget);
  }
  for (const id of ['clip-toggle', 'mobile-clips', 'insert-clip', 'mobile-insert-clip']) {
    const button = byId(id);
    button.addEventListener('pointerdown', capture, { signal });
    button.addEventListener('click', open, { signal });
  }
  root.addEventListener(
    'focusout',
    (ev) => {
      if (ev.target.matches('textarea[data-inline],#mobile-writing-control')) {
        const point =
          ev.target.id === 'mobile-writing-control'
            ? selection()
            : {
                key: ev.target.dataset.inlineKey,
                planId: state.planId,
                start: Number(ev.target.dataset.start) + ev.target.selectionStart,
                end: Number(ev.target.dataset.start) + ev.target.selectionEnd,
              };
        if (point && canInsert(point.key)) anchor = point;
      }
    },
    { capture: true, signal },
  );
  stack.panel.addEventListener(
    'pointerdown',
    () => {
      if (!inside()) return;
      if (selection()) capture();
    },
    { capture: true, signal },
  );
  function take(clip, mode) {
    if (
      inside() &&
      currentPlan() &&
      anchor &&
      anchor.planId === state.planId &&
      canInsert(anchor.key) &&
      mode !== 'place'
    )
      return insert(clip, mode, anchor);
    pending = { clip, mode: mode === 'place' ? 'link' : mode };
    anchor = null;
    if (!inside()) {
      stack.close();
      notice.remove();
      options.openPlanner();
    } else if (!currentPlan()) arrive();
    else position();
  }
  function arrive() {
    if (stack.open && stack.panel.parentElement !== reader) stack.close();
    if (notice.parentElement !== reader) notice.remove();
    if (queuedJump) {
      const where = queuedJump;
      queuedJump = null;
      jump(where);
    } else if (pending) stack.show(null, 'plans', pending.clip);
  }
  function choose(id) {
    if (!pending) return;
    const clip = pending.clip;
    let plan = notebook().plans.find((item) => item.id === id);
    if (!plan && !id) {
      // A cancelled new plan never leaves an empty draft in the directory.
      rememberChange();
      plan = blankPlan(clip.label);
      plan.location = clip.location;
      plan.date = clip.localDate;
      plan.genre = clip.origin?.startsWith('外拍手册 · ') ? clip.origin.split(' · ')[1] : '';
      notebook().plans.push(plan);
      pending.draft = plan;
      draftOriginal.set(plan, JSON.stringify(plan));
    }
    if (!plan) return;
    state.planId = plan.id;
    state.spread = 0;
    state.trash = false;
    state.query = '';
    render(null);
    position();
  }
  function position() {
    stack.close();
    root.host.classList.add('clip-placing');
    message('待插入「' + pending.clip.label + '」 · 点击正文或照片说明', { 取消: cancel }, true);
  }
  function cancel() {
    const draft = pending?.draft;
    pending = null;
    destination = null;
    root.host.classList.remove('clip-placing');
    notice.remove();
    if (draft && JSON.stringify(draft) === draftOriginal.get(draft)) {
      notebook().plans = notebook().plans.filter((plan) => plan !== draft);
      state.planId = null;
      save();
      render(null);
    }
  }
  const draftOriginal = new WeakMap();
  function preview(input) {
    if (!pending || !canInsert(input?.dataset.inlineKey)) return;
    destination = {
      key: input.dataset.inlineKey,
      planId: state.planId,
      start: Number(input.dataset.start) + input.selectionStart,
      end: Number(input.dataset.start) + input.selectionEnd,
    };
    const commit = (mode) => insert(pending.clip, mode, destination);
    message(
      pending.clip.label,
      pending.mode === 'quote'
        ? { 插入原文: () => commit('quote'), 插入短链接: () => commit('link'), 取消: cancel }
        : { 插入短链接: () => commit('link'), 插入原文: () => commit('quote'), 取消: cancel },
      true,
    );
  }
  root.addEventListener(
    'click',
    (ev) => {
      if (!pending || !inside() || !currentPlan()) return;
      const el = ev.target;
      if (el.matches('textarea[data-inline]')) {
        ev.stopImmediatePropagation();
        preview(el);
      }
    },
    { capture: true, signal },
  );
  root.addEventListener(
    'keyup',
    (ev) => {
      if (pending && ev.target.matches('textarea[data-inline]')) preview(ev.target);
    },
    { signal },
  );
  function insert(clip, mode, at, dragged = false) {
    const plan = currentPlan();
    if (!plan || plan.id !== at.planId) return;
    if (plan.references.length >= 2000 || (at.newItem && plan.checklist.length >= 2000))
      return message('该计划已达到内容上限');
    const point = { ...at };
    if (point.newItem) Object.assign(point, { key: 'checklist/' + uid() + '/label', start: 0, end: 0 });
    const { key, start } = point,
      isLink = mode !== 'quote';
    const end = mode === 'associate' ? point.end : start;
    if (plan.references.some((r) => r.anchor?.key === key && r.anchor.start < end && r.anchor.end > start))
      return message('请将光标放在已有引用之外', {
        重新选择: () => {
          pending = { clip, mode };
          position();
        },
      });
    const field = key.split('/')[2];
    const text =
      mode === 'associate' ? fieldFor(plan, key)[field].slice(start, end) : isLink ? clip.label : clip.body + '※';
    if (!text) return;
    clearSelection();
    if (!pending?.draft || pending.draft.updatedAt !== pending.draft.createdAt) rememberChange(at);
    if (point.newItem) plan.checklist.push({ id: key.split('/')[1], label: '', checked: false });
    if (!replaceRange(plan, key, start, end, text)) return message('此处无法容纳摘录，请另选位置');
    const a = { key, start, end: start + text.length, mode: isLink ? 'link' : 'quote', custom: mode === 'associate' };
    const snapshot = { ...clip };
    for (const key of ['note', 'tag', 'pinned', 'color']) delete snapshot[key];
    const ref = { ...structuredClone(snapshot), id: uid(), clipId: clip.id, anchor: a };
    plan.references.push(ref);
    pending = null;
    destination = null;
    root.host.classList.remove('clip-placing');
    notice.remove();
    if (isMobile() || innerWidth < 1024) stack.close();
    anchor = { ...point, start: a.end, end: a.end };
    const caret = anchor;
    save();
    render(!isLink && !point.mobile ? { ...point, end: start } : caret);
    ctx.resume(caret);
    stack.refresh();
    if (dragged) {
      toast('已插入短链接', true);
      const convert = document.createElement('button');
      convert.textContent = '转为原文';
      convert.onclick = () => edit(ref, 'convert');
      byId('toast').prepend(convert);
    } else toast(mode === 'associate' ? '已关联摘录' : isLink ? '已插入短链接' : '已插入原文', true);
  }
  function edit(ref, action) {
    const plan = currentPlan();
    if (!plan?.references.includes(ref)) return;
    const { key, start, end } = ref.anchor;
    const old = fieldFor(plan, key)[key.split('/')[2]].slice(start, end);
    if (action === 'rename') {
      const field = document.createElement('input');
      field.setAttribute('aria-label', '链接显示文字');
      field.maxLength = 1000;
      field.value = old;
      message(
        '显示文字',
        {
          保存: () => {
            if (field.value.trim()) change(field.value.trim());
          },
          取消: () => {},
        },
        true,
      );
      notice.prepend(field);
      field.focus();
      field.select();
      return;
    }
    if (action === 'delete') {
      message('删除这段文字及其引用？', { 删除: () => change(''), 取消: () => {} }, true);
      return;
    }
    change(action === 'convert' ? ref.body + '※' : ref.anchor.mode === 'quote' ? old.replace(/※$/u, '') : old);
    function change(text) {
      rememberChange();
      if (!replaceRange(plan, key, start, end, text)) return message('文字超出容量');
      if (action === 'convert' || action === 'rename') {
        ref.anchor = {
          key,
          start,
          end: start + text.length,
          mode: action === 'convert' ? 'quote' : 'link',
          custom: action === 'rename',
        };
        plan.references.push(ref);
      }
      if (stack.open) {
        if (isMobile()) stack.close();
        else stack.back();
      }
      save();
      render({ planId: plan.id, key, start, end: start });
      toast('已修改引用', true);
    }
  }
  function update(x, links) {
    const next = latest(x);
    if (!next || next.unavailable) return;
    rememberChange();
    if (x.anchor) links = [{ plan: currentPlan(), ref: x }];
    else Object.assign(x, next, { id: x.id, collectedAt: x.collectedAt });
    for (const { plan, ref } of links) {
      const fresh = latest(ref);
      if (!fresh || fresh.unavailable || !plan.references.includes(ref)) continue;
      const a = ref.anchor;
      const before = fieldFor(plan, a.key)[a.key.split('/')[2]].slice(a.start, a.end);
      if (!a.custom && before === (a.mode === 'quote' ? ref.body + '※' : ref.label)) {
        const text = a.mode === 'quote' ? fresh.body + '※' : fresh.label;
        if (!replaceRange(plan, a.key, a.start, a.end, text)) continue;
        a.end = a.start + text.length;
        plan.references.push(ref);
      }
      Object.assign(ref, fresh, { id: ref.id, collectedAt: ref.collectedAt });
    }
    save();
    if (inside()) {
      render(null);
      toast('已更新快照', true);
    } else message('已更新快照');
  }
  function jump(where) {
    if (!where) return;
    stack.close();
    if (!inside()) {
      queuedJump = where;
      options.openPlanner();
      return;
    }
    const { plan, ref } = where;
    clearSelection();
    state.planId = plan.id;
    state.trash = false;
    state.query = '';
    const { key, start, end, mode } = ref.anchor;
    render({ planId: plan.id, key, start, end: mode === 'quote' ? end : start });
    root.querySelector(`[data-reference="${ref.id}"]`)?.focus({ preventScroll: true });
  }
  function mark(spread) {
    markCitations(spread, currentPlan(), latest, (ref, target) => stack.show(target, 'view', ref));
  }
  let lastList;
  root.addEventListener(
    'select',
    (ev) => {
      if (!stack.open || !ev.target.matches('textarea[data-inline]') || root.activeElement !== ev.target) return;
      const before = hasSelection();
      capture();
      if (hasSelection() !== before) stack.refresh();
    },
    { capture: true, signal },
  );
  function onRender() {
    if (!inside()) return;
    if (pending && destination) {
      destination = null;
      position();
    }
    if (!anchor?.mobile || anchor.planId !== state.planId) anchor = null;
    const plan = currentPlan();
    byId('insert-clip').hidden = !plan;
    // While typing, retain the list DOM, keyboard focus and scroll position.
    if (!stack.open) {
      lastList = null;
      return;
    }
    const list = [notebook(), plan, plan?.references.length, plan?.location, plan?.date, hasSelection()];
    if (!lastList || list.some((value, i) => value !== lastList[i])) stack.refresh();
    lastList = list;
  }
  function leave() {
    if (pending) cancel();
    queuedJump = null;
    stack.close();
    notice.remove();
    clearTimeout(timer);
    anchor = null;
  }
  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented || root.host.classList.contains('clip-dragging')) return;
      if (stack.open || pending || notice.isConnected) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (stack.open) {
          stack.close(true);
          if (!currentPlan()) pending = null;
        } else if (pending) cancel();
        else notice.remove();
      }
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'close',
    (ev) => {
      if (ev.target === notice.parentElement) notice.remove();
    },
    { capture: true, signal },
  );
  // Legacy whole-page snapshots become reusable papers without changing their text.
  function restoreLegacy(plans = notebook().plans) {
    for (const plan of plans)
      for (const ref of plan.references) {
        if (!ref.anchor && !ref.clipId && getClips().length < 5000) {
          if (!getClips().some((x) => x.id === ref.id))
            getClips().push({ ...ref, kind: 'text', origin: '旧资料', collectedAt: Date.parse(ref.generatedAt) || 0 });
          ref.clipId = ref.id;
        }
      }
  }
  restoreLegacy();
  return {
    collect,
    arrive,
    leave,
    canInsert,
    mark,
    onRender,
    restoreLegacy,
    refreshWeather() {
      cache.clear();
      stack.refresh();
      if (inside() && currentPlan()) mark(byId('spread'));
    },
  };
}
