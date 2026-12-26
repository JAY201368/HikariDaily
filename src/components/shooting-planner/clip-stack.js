import { diagramHtml } from '../daily-journal/journal/editorial';
// One stack follows the active reading layer. It remains a sibling of the printed
// surface, so neither scrolling it nor expanding an excerpt changes pagination.
const types = { all: '全部', window: '时段', reading: '读数', text: '文字' };
const fields = {
  intent: '拍摄想法',
  notes: '拍摄备注',
  detail: '拍摄安排',
  label: '出发准备',
  caption: '照片说明',
  text: '资料页',
};
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
export function clipStack(ctx, api) {
  const { signal, notebook, currentPlan, escapeHtml: e, referenceTime, isMobile, save, rememberChange } = ctx;
  const panel = document.createElement('aside');
  panel.className = 'clip-stack clip-ui';
  panel.setAttribute('aria-label', '剪贴夹');
  panel.popover = 'manual';
  const find = (selector) => panel.querySelector(selector);
  const items = () => notebook().clips ?? [];
  const uses = (clip) =>
    notebook().plans.flatMap((plan) =>
      plan.references.filter((r) => r.clipId === clip.id && r.anchor).map((ref) => ({ plan, ref })),
    );
  let mode = 'list',
    scroll = 0,
    selected,
    opener,
    lastPlan,
    filter = {};
  const activePlan = () => api.inside() && currentPlan();
  function close(restore = false) {
    if (panel.isConnected) panel.remove();
    if (ctx.root.host.classList.contains('has-clips')) {
      ctx.root.host.classList.remove('has-clips');
      ctx.scaleBook();
    }
    if (restore && opener?.isConnected) opener.focus({ preventScroll: true });
    selected = null;
  }
  function show(target, page = 'list', clip) {
    opener = target ?? opener;
    const parent = api.parent();
    if (panel.parentElement !== parent) {
      parent.append(panel);
      panel.showPopover();
    }
    panel.dataset.place = api.inside() ? 'plan' : target?.closest('.clip-bag') ? 'bag' : 'reading';
    ctx.root.host.classList.toggle('has-clips', api.inside());
    if (api.inside()) ctx.scaleBook();
    if (mode === 'list' && find('.clip-scroll')) scroll = find('.clip-scroll').scrollTop;
    mode = page;
    selected = clip;
    if (isMobile()) panel.classList.toggle('tall', mode !== 'list');
    paint();
    find('[data-act=close]').focus({ preventScroll: true });
  }
  function choices(key, title, values) {
    return `<select aria-label="${title}" data-filter="${key}"><option value="">${title}</option>${[...new Set(values.filter(Boolean))].map((v) => `<option ${filter[key] === v ? 'selected' : ''}>${e(v)}</option>`).join('')}</select>`;
  }
  function controls() {
    const all = items();
    return `<div class="clip-tools">
      <div><input aria-label="搜索摘录" placeholder="搜索摘录、标签与地点" type="search" value="${e(filter.q)}"><button data-act="filter" aria-expanded="${!!filter.open}">筛选</button></div>
      <nav>${Object.entries(types)
        .map(
          ([key, label]) =>
            `<button data-type="${key}" aria-pressed="${key === (filter.type || 'all')}">${label}</button>`,
        )
        .join('')}</nav>
      ${
        filter.open
          ? `<div class="clip-filters">
        ${choices(
          'location',
          '地点',
          all.map((x) => x.location),
        )}${choices(
          'localDate',
          '天气日期',
          all.map((x) => x.localDate),
        )}
        ${choices(
          'origin',
          '来源',
          all.map((x) => x.origin),
        )}${choices(
          'tag',
          '标签',
          all.map((x) => x.tag),
        )}
        ${choices('usage', '使用状态', ['已使用', '未使用', '有更新'])}
        ${activePlan() ? '<label><input type="checkbox" data-filter="match" ' + (filter.match ? 'checked' : '') + '>匹配本计划</label>' : ''}
        <button data-act="reset">重置筛选</button></div>`
          : ''
      }
    </div>`;
  }
  function row(x, count, changed) {
    const drag = activePlan() && !isMobile();
    return `<article class="clip-sheet" data-id="${e(x.id)}" data-kind="${x.kind || 'text'}" style="--tag:${x.color || '#b2a179'}">
      ${drag ? `<button class="clip-grip" aria-label="拖动或选择插入位置" title="拖动到书页" data-act="place">⠿</button>` : ''}
      <div class="clip-row"><small>${x.pinned ? '置顶 · ' : ''}${e(x.origin || '旧资料')}${x.tag ? ' · ' + e(x.tag) : ''}</small>
      <button data-act="manage" aria-label="管理摘录">•••</button></div>
      <button class="clip-title" data-act="view">${e(x.label)}</button>
      ${x.interval ? `<i class="clip-track" aria-hidden="true" style="--from:${x.interval[0] / 14.4}%;--to:${x.interval[1] / 14.4}%"></i>` : ''}
      ${x.body === x.label ? '' : `<p>${e(x.body.slice(0, 140))}</p>`}
      ${x.note ? `<p class="clip-note">${e(x.note)}</p>` : ''}
      <small>${e(x.location)} · ${e(x.localDate)} ${e(x.edition)}</small>
      <div class="clip-row">${count ? `<button data-act="view">已用 ${count} 处</button>` : ''}${changed ? '<button class="clip-alert" data-act="view">● 天气有变化</button>' : ''}</div>
      ${actions()}
    </article>`;
  }
  function actions() {
    return `<div class="clip-actions">${api.hasSelection() ? '<button data-act="associate">关联选中文字</button>' : ''}
      <button data-act="link">${activePlan() ? '插入短链接' : '立即插入'}</button><button data-act="quote">插入原文</button></div>`;
  }
  function list() {
    const plan = activePlan(),
      today = date.format(Date.now()),
      yesterday = date.format(Date.now() - 86400000);
    let heading = '';
    const counts = new Map();
    for (const plan of notebook().plans) {
      for (const { anchor, clipId } of plan.references) {
        if (anchor && clipId) counts.set(clipId, (counts.get(clipId) ?? 0) + 1);
      }
    }
    const sorted = [...items()].sort(
      (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.collectedAt - a.collectedAt,
    );
    const rows = sorted
      .map((x) => {
        if (filter.type && filter.type !== 'all' && filter.type !== (x.kind || 'text')) return '';
        if (['location', 'localDate', 'origin', 'tag'].some((k) => filter[k] && filter[k] !== x[k])) return '';
        if (
          filter.match &&
          plan &&
          ((plan.location && x.location !== plan.location) || (plan.date && x.localDate !== plan.date))
        )
          return '';
        if (
          filter.q &&
          ![x.label, x.body, x.origin, x.location, x.note, x.tag, x.localDate]
            .join(' ')
            .toLowerCase()
            .includes(filter.q.trim().toLowerCase())
        )
          return '';
        const count = counts.get(x.id) ?? 0,
          changed = api.latest(x);
        if (
          (filter.usage === '已使用' && !count) ||
          (filter.usage === '未使用' && count) ||
          (filter.usage === '有更新' && !changed)
        )
          return '';
        const day = date.format(x.collectedAt || 0);
        const group = x.pinned ? '置顶' : day === today ? '今天' : day === yesterday ? '昨天' : '更早';
        const divider = heading === group ? '' : `<h4>${group}</h4>`;
        heading = group;
        return divider + row(x, count, changed);
      })
      .join('');
    find('.clip-scroll').innerHTML =
      rows ||
      (items().length
        ? '<p>没有匹配的摘录</p><button data-act="reset">重置筛选</button>'
        : '<p>还没有摘录。选中报纸、手册里的文字，或从仪表读数和拍摄时段剪贴。</p>');
  }
  function detail(x) {
    const latest = api.latest(x),
      links = uses(x);
    const ref = !!x.anchor;
    const source = x.sources
      .map((s) => `<li>${e(s.name)} · ${e(s.kind)} · ${e(s.status)}<br>${e(referenceTime(s.fetchedAt))}</li>`)
      .join('');
    return `<div class="clip-detail"><h3>${e(x.label)}</h3><small>${e(x.origin)} · ${e(x.location)} · ${e(x.localDate)} ${e(x.edition)}</small>
      ${!ref ? actions() : ''}
      ${x.diagram ? diagramHtml(x.diagram) : ''}<p>${e(x.body)}</p>
      ${
        latest
          ? `<section class="clip-changes"><h4>最新资料 · ${e(referenceTime(latest.generatedAt))}</h4>
        <p>${e(latest.body)}</p>
        ${
          latest.unavailable
            ? ''
            : `${links.map(({ plan, ref }, i) => `<label><input type="checkbox" data-update="${i}"> 同时更新 ${e(plan.title)} · ${fields[ref.anchor.key.split('/')[2]]}</label>`).join('')}
        <button data-act="update">${ref ? '更新这份引用' : '更新摘录'}</button>`
        }<button data-act="back">保留原快照</button></section>`
          : ''
      }
      ${
        ref
          ? `<div class="clip-actions">${x.anchor.mode === 'link' ? '<button data-act="rename">修改显示文字</button><button data-act="convert">转为原文</button>' : ''}
        <button data-act="detach">解除关联</button><button data-act="delete">删除引用及文字</button></div>`
          : ''
      }
      <details><summary>查看出处</summary><small>生成于 ${e(referenceTime(x.generatedAt))}${x.collectedAt ? '<br>摘录于 ' + e(referenceTime(x.collectedAt)) : ''} · 北京时间</small><ul>${source}</ul></details>
      ${links.length ? `<h4>使用位置</h4>${links.map(({ plan, ref }, i) => `<button class="clip-jump" data-jump="${i}">${e(plan.title)} · ${fields[ref.anchor.key.split('/')[2]]} →</button>`).join('')}` : ''}
      ${
        ref
          ? ''
          : `<form><label>个人备注<textarea name="note" rows="3" maxlength="500000">${e(x.note)}</textarea></label>
      <label>标签<input name="tag" maxlength="1000" value="${e(x.tag)}"></label><label>纸签颜色 <input type="color" name="color" value="${x.color || '#b2a179'}"></label>
      <button type="submit">保存备注与纸签</button></form>
      <div class="clip-actions"><button data-act="pin">${x.pinned ? '取消置顶' : '置顶'}</button><button data-act="remove">从剪贴夹移除</button></div>`
      }
      </div>`;
  }
  function paint() {
    lastPlan = activePlan()?.id;
    const plans = notebook().plans;
    panel.innerHTML = `<header class="clip-head"><i></i><button data-act="back">${mode === 'list' ? '剪贴夹　' + items().length : '← 剪贴夹'}</button>
      <button class="clip-expand" data-act="expand">${panel.classList.contains('tall') ? '半屏' : '展开'}</button>
      <button data-act="close" aria-label="收起剪贴夹">×</button></header>
      ${mode === 'list' ? controls() : ''}
      <div class="clip-scroll">${mode === 'plans' ? `<h3>插入「${e(selected.label)}」</h3><button class="clip-jump" data-new>新建计划</button>${plans.map((p) => `<button class="clip-jump" data-plan="${e(p.id)}">${e(p.title)}<small>${e(p.location)} ${e(p.date)}</small></button>`).join('')}` : mode === 'list' ? '' : detail(selected)}</div>`;
    if (mode === 'list') {
      list();
      find('.clip-scroll').scrollTop = scroll;
    }
    if (mode === 'manage') find('form')?.scrollIntoView({ block: 'nearest' });
  }
  function refresh() {
    if (!panel.isConnected) return;
    if (mode !== 'list') {
      if (selected?.anchor && !activePlan()?.references?.includes(selected)) back();
      else if (mode !== 'plans' && !selected?.anchor && !items().includes(selected)) back();
      return;
    }
    scroll = find('.clip-scroll').scrollTop;
    find('[data-act=back]').textContent = '剪贴夹　' + items().length;
    if (activePlan()?.id !== lastPlan) paint();
    else {
      list();
      find('.clip-scroll').scrollTop = scroll;
    }
  }
  function back() {
    mode = 'list';
    selected = null;
    paint();
  }
  panel.addEventListener('input', (ev) => {
    if (ev.target.type === 'search') {
      filter.q = ev.target.value;
      list();
    }
  });
  panel.addEventListener('change', (ev) => {
    const key = ev.target.dataset.filter;
    if (key) {
      filter[key] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value;
      list();
    }
  });
  panel.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const data = Object.fromEntries(new FormData(ev.target));
    rememberChange();
    Object.assign(selected, data);
    save();
    back();
  });
  panel.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const button = ev.target.closest('button');
    const item = ev.target.closest('[data-id]');
    const x = item ? items().find((c) => c.id === item.dataset.id) : selected;
    if (!button) {
      if (item && !window.getSelection()?.toString()) show(null, 'view', x);
      return;
    }
    const { act, type, plan, jump } = button.dataset;
    if (act === 'close') {
      if (mode === 'plans') api.cancel();
      return close(true);
    }
    if (act === 'expand') {
      panel.classList.toggle('tall');
      button.textContent = panel.classList.contains('tall') ? '半屏' : '展开';
      return;
    }
    if (act === 'back') {
      if (mode === 'plans') api.cancel();
      return mode === 'list' ? close(true) : back();
    }
    if (type || act === 'filter' || act === 'reset') {
      if (type) filter.type = type;
      if (act === 'filter') filter.open = !filter.open;
      if (act === 'reset') filter = {};
      scroll = 0;
      paint();
      return;
    }
    if (act === 'view' || act === 'manage') return show(null, act, x);
    if (act === 'pin') {
      rememberChange();
      x.pinned = !x.pinned;
      scroll = 0;
      save();
      back();
      return;
    }
    if (act === 'remove') {
      rememberChange();
      notebook().clips = items().filter((c) => c !== x);
      save();
      back();
      api.message('已移除摘录', { 撤销: () => api.restore(x) });
      return;
    }
    if (act === 'update') {
      const linked = uses(x);
      api.update(
        x,
        [...panel.querySelectorAll('[data-update]:checked')].map((el) => linked[Number(el.dataset.update)]),
      );
      if (x.anchor) close();
      else back();
      return;
    }
    if (jump !== undefined) return api.jump(uses(x)[Number(jump)]);
    if (plan || button.hasAttribute('data-new')) return api.choose(plan);
    if (['link', 'quote', 'associate', 'place'].includes(act)) {
      if (mode !== 'list') back();
      api.take(x, act);
    } else if (['rename', 'detach', 'delete', 'convert'].includes(act)) api.edit(x, act);
  });
  panel.addEventListener('keydown', (ev) => ev.stopPropagation());
  panel.addEventListener('pointerdown', (ev) => {
    const grip = ev.target.closest('.clip-grip');
    if (grip)
      api.drag(
        ev,
        items().find((c) => c.id === grip.closest('[data-id]').dataset.id),
      );
    if (isMobile() && ev.target.closest('.clip-head')) {
      const y = ev.clientY;
      const resize = (up) => {
        if (Math.abs(up.clientY - y) < 35) return;
        panel.classList.toggle('tall', up.clientY < y);
        find('.clip-expand').textContent = up.clientY < y ? '半屏' : '展开';
      };
      window.addEventListener('pointerup', resize, { once: true, signal });
    }
  });
  document.addEventListener(
    'close',
    (ev) => {
      if (ev.target === panel.parentElement) close();
    },
    { capture: true, signal },
  );
  return {
    panel,
    show,
    close,
    refresh,
    back,
    get open() {
      return panel.isConnected;
    },
  };
}
