import { bindPaperGestures } from "../shared/paper-wheel";
import { bindPaperCorners, clearPaperDrag } from "../shared/paper-corners";
import { clonePaperFace, createPaperTurn } from "../shared/paper-turn";

/**
 * 文件作用：在 Shadow DOM 内驱动计划本的目录、分页、翻页、编辑和图片批注，维护草稿及阅读位置。
 *
 * 模块调用关系：
 * - 上游调用方：shooting-planner/index.tsx 挂载运行时，capabilities.ts 调用它协调编辑提交和快照更新。
 * - 下游依赖：components/shared 的纸页动效、滚轮和纸角手势，以及宿主注入的 storage 会话和 template 标记。
 */

export function mountPlanner(root, options) {
  const lifecycle = new AbortController();
  let destroyed = false;
  const capabilityWaiters = new Set();
  const document = {
    getElementById: id => root.getElementById(id),
    querySelector: selector => root.querySelector(selector),
    querySelectorAll: selector => root.querySelectorAll(selector),
    createElement: name => globalThis.document.createElement(name),
    get activeElement() { return root.activeElement; },
    get body() { return root.querySelector('.planner-app'); },
    get documentElement() { return root.host; },
    fonts: globalThis.document.fonts,
    addEventListener: (type, listener) => root.addEventListener(type, listener, { signal: lifecycle.signal }),
  };

  const byId = (id) => document.getElementById(id);
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const uid = () => window.crypto?.randomUUID?.() || `item-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const mobileQuery = window.matchMedia?.('(max-width: 767px)');
  const isMobile = () => mobileQuery?.matches === true;
  const pagesPerSpread = () => isMobile() ? 1 : 2;
  const spreadFor = page => Math.floor(page / pagesPerSpread());
  let lastMobile = isMobile();
  let mobileEditor = null;
  let mobilePageHeight = 420;
  let measuredWidth = 0, measuredHeight = 0;
  function pageBudget(desktop, reserve = 0) {
    return isMobile() ? Math.max(44, mobilePageHeight - reserve) : desktop;
  }
  let toastTimer;
  let annotation;
  let pendingConfirm;
  let pendingReference;
  let managedPlanId;
  const pageCounts = new Map();
  let inlineComposition = null;
  let inlineBeforeInput = null;
  let logicalSelection = null;
  let breakTarget = null;
  let activeTurn = null;
  let spreadMarkup;
  let currentSections = [];
  let writingHistory = [];
  let writingFuture = [];
  const uploadErrors = new Set();
  const pendingUploads = new Set();
  let directorySpread = 0;
  const readingPositions = new Map(Object.entries(options.view || {}));
  let viewTimer;
  let latestReference = null;
  const savedPlans = new Map();
  let store = clone(options.notebook);
  for (const plan of [...store.plans, ...store.trash]) {
    for (const item of plan.checklist) item.id ||= uid();
  }
  for (const plan of [...store.plans, ...store.trash]) savedPlans.set(plan.id, JSON.stringify({ ...plan, updatedAt: 0 }));
  const state = { planId: null, spread: 0, query: '', trash: false, closed: false, thumbs: false };

  function blankPlan(title = '新的拍摄计划') {
    return {
      id: uid(), title, status: 'draft', date: '', location: '', genre: '街拍', intent: '', notes: '',
      schedule: [], checklist: [], photos: [], extraPages: [], references: [], breaks: {}, createdAt: Date.now(), updatedAt: Date.now(),
    };
  }

  function currentPlan() {
    return store.plans.find((plan) => plan.id === state.planId);
  }

  function setSaveStatus(message, error = false) {
    options.onStatus?.(message, error);
  }

  function save() {
    if (destroyed) return Promise.resolve();
    for (const plan of [...store.plans, ...store.trash]) {
      const content = JSON.stringify({ ...plan, updatedAt: 0 });
      if (savedPlans.has(plan.id) && savedPlans.get(plan.id) !== content) plan.updatedAt = Math.max(Date.now(), plan.updatedAt + 1);
      savedPlans.set(plan.id, content);
    }
    return options.storage.save(clone(store));
  }

  function rememberChange(anchor = captureInlineSelection()) {
    byId('toast').hidden = true;
    clearTimeout(toastTimer);
    writingHistory.push({ store: clone(store), anchor });
    if (writingHistory.length > 30) writingHistory.shift();
    writingFuture = [];
  }

  function finishChange(message) {
    const plan = currentPlan();
    if (plan) plan.updatedAt = Date.now();
    save();
    render();
    if (message) toast(message, true);
  }

  function toast(message, canUndo = false) {
    byId('toast').textContent = message;
    if (canUndo) {
      const undo = document.createElement('button');
      undo.dataset.action = 'undo';
      undo.textContent = '撤销';
      byId('toast').append(undo);
    }
    byId('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { byId('toast').hidden = true; }, canUndo ? 6000 : 3200);
  }

  function referenceTime(value) {
    if (!value) return '获取时间未知';
    const timestamp = new Date(value);
    if (!Number.isFinite(timestamp.getTime())) return String(value);
    return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(timestamp);
  }

  function dateParts(date) {
    if (!date) return { day: '—', month: '待定', full: '拍摄日期待定' };
    const parts = date.split('-');
    return { day: parts[2], month: `${Number(parts[1])}月`, full: `${parts[0]}.${parts[1]}.${parts[2]}` };
  }

  function highlight(value) {
    const text = String(value || '');
    if (!state.query) return escapeHtml(text);
    const index = text.toLocaleLowerCase().indexOf(state.query.toLocaleLowerCase());
    if (index < 0) return escapeHtml(text);
    return `${escapeHtml(text.slice(0, index))}<mark>${escapeHtml(text.slice(index, index + state.query.length))}</mark>${escapeHtml(text.slice(index + state.query.length))}`;
  }

  function searchableText(plan) {
    return [plan.title, plan.date, plan.location, plan.genre, plan.intent, plan.notes, ...plan.checklist.map((item) => item.label), ...plan.schedule.flatMap((entry) => [entry.title, entry.detail]), ...plan.photos.flatMap((photo) => [photo.caption, photo.name, ...photo.annotations.filter((item) => item.type === 'text').map((item) => item.text)]), ...plan.extraPages.flatMap((page) => [page.title, page.text]), ...(plan.references || []).flatMap(item => [item.label, item.body])].join('\n');
  }

  function matchingPlans() {
    const plans = [...(state.trash ? store.trash : store.plans)].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.createdAt - b.createdAt);
    return plans.filter((plan) => searchableText(plan).toLocaleLowerCase().includes(state.query.toLocaleLowerCase()));
  }

  function page(content, side, number, label, endAction = '', pageId = '') {
    return `<article class="page ${side}" data-page-id="${escapeHtml(pageId)}" aria-label="${escapeHtml(label)}"><div class="page-body">${content}</div>${endAction}<div class="page-number"><span>${escapeHtml(label)}</span><span>${escapeHtml(number)}</span></div></article>`;
  }

  function indexPages(plans, sheets, index = state.spread) {
    if (isMobile()) {
      const number = index + 1;
      const entries = sheets ?? mobileDirectorySheets(plans, mobilePageHeight);
      const content = directoryContent(plans.length, entries[index], number);
      return [page(content, 'left', number, state.trash ? '回收夹' : '目录', '', `index-${number}`)];
    }
    return [0, 1].map((offset) => {
      const physicalIndex = index * 2 + offset;
      const side = offset === 0 ? 'left' : 'right';
      if (physicalIndex === 0) {
        const title = `<div class="page-header"><span>HIKARI DAILY</span><span>PHOTOGRAPHY</span></div><h1 class="index-title">拍摄计划本</h1><div class="index-rule"></div><figure class="index-photo"><img loading="lazy" decoding="async" src="/optimized/v1/riverside-720.webp" alt="江岸光影"><figcaption>江岸光影 · 扉页</figcaption></figure>`;
        return page(title, side, 'I', '拍摄计划本', '', 'index-title');
      }
      const firstEntry = (physicalIndex - 1) * 4;
      if (firstEntry >= plans.length && physicalIndex > 1) {
        return `<article class="page ${side}" data-page-id="index-blank" aria-label="空白页"><div class="page-body"></div></article>`;
      }
      const rows = plans.slice(firstEntry, firstEntry + 4).map((plan, i) => directoryEntry(plan, firstEntry + i + 1).markup());
      const content = directoryContent(plans.length, rows.join(''), physicalIndex);
      return page(content, side, String(physicalIndex).padStart(2, '0'), state.trash ? '回收夹' : '目录', '', `index-${physicalIndex}`);
    });
  }

  function directoryEntry(plan, ordinal) {
    const date = dateParts(plan.date);
    const queryText = searchableText(plan);
    const position = queryText.toLocaleLowerCase().indexOf(state.query.toLocaleLowerCase());
    const snippet = state.query && position >= 0 ? queryText.slice(Math.max(0, position - 10), position + 35).replace(/\n/g, ' · ') : '';
    const deleteButton = state.trash
      ? `<button class="plan-delete" data-purge-plan="${escapeHtml(plan.id)}" aria-label="永久删除计划 ${escapeHtml(plan.title)}">永久删除</button>`
      : `<button class="plan-delete" data-manage-plan="${escapeHtml(plan.id)}" aria-label="管理计划 ${escapeHtml(plan.title)}">管理</button>`;
    let count = pageCounts.get(plan.id);
    if (!count || count.updatedAt !== plan.updatedAt) { count = { updatedAt: plan.updatedAt, pages: makePlanPages(plan).length }; pageCounts.set(plan.id, count); }
    const status = { draft: '草稿', planned: '待拍', done: '已拍' }[plan.status || 'draft'];
    const title = plan.title || '未命名拍摄计划';
    const meta = `${plan.location || '地点待定'} · ${plan.genre} · ${count.pages}页 · ${status}`;
    const text = title + meta + snippet;
    function markup(start = 0, end = text.length) {
      const slice = (value, offset) => value.slice(Math.max(0, start - offset), Math.max(0, end - offset));
      return `<div class="plan-row"><button class="plan-entry" data-${state.trash ? 'restore' : 'open'}="${escapeHtml(plan.id)}"><span class="plan-date">${escapeHtml(date.day)}<small>${escapeHtml(date.month)}</small></span><span><strong>${highlight(slice(title, 0))}</strong><span class="plan-meta">${escapeHtml(slice(meta, title.length))}</span>${snippet ? `<span class="search-snippet">${highlight(slice(snippet, title.length + meta.length))}</span>` : ''}</span><span class="page-ref">${state.trash ? '恢复' : String(ordinal).padStart(2, '0')}</span></button>${deleteButton}</div>`;
    }
    return { text, markup };
  }

  function mobileDirectorySheets(plans, height) {
    const sheets = [];
    let rows = '';
    const fits = list => measureMarkup(directoryContent(plans.length, list, 1)) <= height;
    for (const [index, plan] of plans.entries()) {
      const entry = directoryEntry(plan, index + 1);
      const row = entry.markup();
      if (fits(rows + row)) { rows += row; continue; }
      if (rows) {
        sheets.push(rows);
        if (fits(row)) { rows = row; continue; }
      }
      // A long name or location can occupy several leaves. Each fragment opens the same plan.
      let start = 0;
      while (start < entry.text.length) {
        let low = start + 1, high = entry.text.length;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          if (fits(entry.markup(start, mid))) low = mid;
          else high = mid - 1;
        }
        const end = start + safeTextCut(entry.text.slice(start), low - start);
        rows = entry.markup(start, end);
        start = end;
        if (end < entry.text.length) { sheets.push(rows); rows = ''; }
      }
    }
    return [...sheets, rows];
  }

  function directoryContent(count, list, pageNumber) {
    const trashAction = state.trash
      ? '返回全部计划'
      : '<svg aria-hidden="true" viewBox="0 0 18 18"><path d="M2.25 5.25h4.4l1.45 1.5h7.65v6.5a1.5 1.5 0 0 1-1.5 1.5h-10.5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M5.75 9.25h6.5m-6.5 2.25h4.5"/></svg>回收夹';
    return `<div class="index-heading-row"><h2 tabindex="-1">${state.trash ? '回收夹' : '目录'}</h2><button class="small-link" data-action="trash">${trashAction}</button></div><label class="search-field"><input id="plan-search-${pageNumber}" data-plan-search type="search" aria-label="搜索计划、文字与批注" placeholder="搜索计划、文字与批注" value="${escapeHtml(state.query)}"><span aria-hidden="true">⌕</span></label><div class="plan-list">${list || '<div class="empty-page"><h3>这里还没有计划</h3></div>'}</div>${state.trash ? '' : '<button class="new-plan-button" data-action="new">＋ 新建一份拍摄计划</button>'}<div class="index-bottom"><span>${count} 份${state.trash ? '已删除' : '拍摄'}计划</span><span>${state.query ? '检索标题、正文与文字批注' : '按拍摄日期整理'}</span></div>`;
  }

  function safeTextCut(text, index) {
    const previous = text.charCodeAt(index - 1);
    const next = text.charCodeAt(index);
    if (previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) return index > 1 ? index - 1 : index + 1;
    return index;
  }

  function splitText(text, maxHeight, continuationHeight = maxHeight, breaks = []) {
    if (breaks.length) {
      const boundaries = [...new Set(breaks.filter(offset => offset >= 0 && offset <= text.length))].sort((a, b) => a - b);
      const segments = [];
      let start = 0;
      for (const end of [...boundaries, text.length]) {
        segments.push(...splitText(text.slice(start, end), segments.length ? continuationHeight : maxHeight, continuationHeight));
        start = end;
      }
      return segments;
    }
    if (!text) return [''];
    const measure = byId('measure-page');
    const segments = [];
    let remaining = text;
    while (remaining) {
      const height = segments.length ? continuationHeight : maxHeight;
      measure.value = remaining;
      if (measure.scrollHeight <= height) { segments.push(remaining); break; }
      let low = 1;
      let high = remaining.length;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        measure.value = remaining.slice(0, middle);
        if (measure.scrollHeight <= height) low = middle;
        else high = middle - 1;
      }
      let cut = Math.max(1, low);
      const previousBreak = remaining.slice(0, cut).lastIndexOf('\n');
      if (previousBreak > cut * .65) cut = previousBreak + 1;
      cut = safeTextCut(remaining, cut);
      segments.push(remaining.slice(0, cut));
      remaining = remaining.slice(cut);
    }
    return segments;
  }

  function inlineField(scope, targetId, fieldName, value, options = {}) {
    const text = options.text ?? String(value || '');
    const start = options.start || 0;
    const key = `${scope}/${targetId}/${fieldName}`;
    const readOnly = isMobile() && !['date', 'time'].includes(options.type) ? 'readonly' : '';
    const attributes = `${readOnly} class="inline-field ${options.className || ''}" data-inline="${scope}" data-inline-key="${escapeHtml(key)}" data-target="${escapeHtml(targetId)}" data-field="${fieldName}" data-start="${start}" data-end="${start + text.length}" aria-label="${escapeHtml(options.label || options.placeholder || fieldName)}" placeholder="${escapeHtml(options.placeholder || '')}"`;
    if (options.multiline) return `<textarea ${attributes} rows="1" spellcheck="false">\n${escapeHtml(text)}</textarea>`;
    return `<input ${attributes} type="${options.type || 'text'}" value="${escapeHtml(text)}"${options.hidden ? ' hidden' : ''}>`;
  }

  function scheduleTime(entry) {
    return `<div class="schedule-time">
      <button type="button" class="schedule-time-trigger" data-schedule-time-trigger aria-label="拍摄时间 ${escapeHtml(entry.time || '未设置')}">${escapeHtml(entry.time || '未设置')}</button>
      ${inlineField('schedule', entry.id, 'time', entry.time, { type: 'time', label: '拍摄时间', hidden: true })}
    </div>`;
  }

  function finishScheduleTime(input, restoreFocus = false) {
    const field = input.closest('.schedule-time');
    const trigger = field.querySelector('[data-schedule-time-trigger]');
    trigger.textContent = input.value || '未设置';
    trigger.setAttribute('aria-label', `拍摄时间 ${trigger.textContent}`);
    trigger.removeAttribute('tabindex');
    trigger.removeAttribute('aria-hidden');
    field.classList.remove('is-editing-time');
    if (restoreFocus) trigger.focus({ preventScroll: true });
    input.hidden = true;
  }

  function fitInlineFields(root) {
    root.querySelectorAll('textarea[data-inline]').forEach((input) => {
      input.style.height = '0px';
      input.style.height = `${input.scrollHeight}px`;
    });
  }

  function inlineTarget(input) {
    const plan = currentPlan();
    if (!plan) return null;
    if (input.dataset.inline === 'plan') return plan;
    return plan[input.dataset.inline]?.find((item) => item.id === input.dataset.target);
  }

  function captureInlineSelection(input = document.activeElement) {
    if (input?.hasAttribute('data-schedule-time-trigger')) input = input.nextElementSibling;
    if (!input?.matches('[data-inline]') || !byId('spread').contains(input)) return null;
    const start = Number(input.dataset.start);
    return {
      planId: state.planId, key: input.dataset.inlineKey,
      pageId: input.closest('.page').dataset.pageId,
      start: start + (input.selectionStart || 0),
      end: start + (input.selectionEnd || 0),
      direction: input.selectionDirection || 'none',
    };
  }

  function matchingInlineField(root, anchor) {
    const matches = [...root.querySelectorAll('[data-inline]')].filter((input) => {
      const start = Number(input.dataset.start);
      const end = Number(input.dataset.end);
      return input.dataset.inlineKey === anchor.key && anchor.end >= start && anchor.end <= end;
    });
    return matches.find((input) => input.closest('.page')?.dataset.pageId === anchor.pageId) || matches[0];
  }

  function restoreInlineSelection(anchor) {
    if (!anchor || anchor.planId !== state.planId) return;
    const input = matchingInlineField(byId('spread'), anchor);
    if (!input) return;
    const timeTrigger = input.closest('.schedule-time')?.querySelector('[data-schedule-time-trigger]');
    if (timeTrigger) { timeTrigger.focus({ preventScroll: true }); return; }
    if (isMobile()) { byId('book').focus({ preventScroll: true }); return; }
    input.focus({ preventScroll: true });
    const offset = Number(input.dataset.start);
    try { input.setSelectionRange(Math.max(0, anchor.start - offset), anchor.end - offset, anchor.direction); } catch { /* Date and time fields use the browser's own selection. */ }
  }

  function updateInlineField(input) {
    const target = inlineTarget(input);
    if (!target) return;
    const fieldName = input.dataset.field;
    const before = String(target[fieldName] || '');
    const start = Number(input.dataset.start);
    const end = Number(input.dataset.end);
    const after = before.slice(0, start) + input.value + before.slice(end);
    if (before === after) return;
    const scheduleTime = fieldName === 'time' && input.dataset.inline === 'schedule';
    if (!inlineComposition?.recorded) rememberChange(scheduleTime ? captureInlineSelection(input) : inlineBeforeInput);
    if (inlineComposition) inlineComposition.recorded = true;
    const beforeInput = inlineBeforeInput;
    const oldSelectionStart = beforeInput?.key === input.dataset.inlineKey ? beforeInput.start : start;
    const oldSelectionEnd = beforeInput?.key === input.dataset.inlineKey ? beforeInput.end : end;
    shiftBreaks(input.dataset.inlineKey, oldSelectionStart, oldSelectionEnd, after.length - before.length);
    target[fieldName] = after;
    input.dataset.end = String(start + input.value.length);
    currentPlan().updatedAt = Date.now();
    if (inlineComposition) { fitInlineFields(byId('spread')); return; }
    const anchor = captureInlineSelection(input);
    save();
    if (!scheduleTime) render(anchor);
  }

  function textSegments(value, firstHeight, continuationHeight = firstHeight, breaks = []) {
    let start = 0;
    return splitText(value, firstHeight, continuationHeight, breaks).map((text) => {
      const segment = { text, start };
      start += text.length;
      return segment;
    });
  }

  function measureMarkup(markup) {
    let measure = byId('measure-layout');
    if (!measure) {
      measure = document.createElement('div');
      measure.id = 'measure-layout';
      measure.className = 'page-body layout-measure';
      measure.setAttribute('aria-hidden', 'true');
      measure.inert = true;
      document.body.append(measure);
    }
    measure.innerHTML = markup;
    fitInlineFields(measure);
    return measure.getBoundingClientRect().height;
  }

  function splitMarkupText(text, renderChunk, maxHeight, maxChunks = Infinity) {
    const chunks = [];
    let remaining = text;
    while (remaining && chunks.length < maxChunks) {
      if (measureMarkup(renderChunk(remaining)) <= maxHeight) {
        chunks.push(remaining);
        break;
      }
      let low = 1;
      let high = remaining.length;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (measureMarkup(renderChunk(remaining.slice(0, middle))) <= maxHeight) low = middle;
        else high = middle - 1;
      }
      const cut = safeTextCut(remaining, Math.max(1, low));
      chunks.push(remaining.slice(0, cut));
      remaining = remaining.slice(cut);
    }
    return chunks;
  }

  function makeSchedulePages(plan, date) {
    const pages = [];
    const height = pageBudget(538);
    let body = '';
    const header = () => pages.length ? '' : `<div class="page-header"><span>SHOOTING NOTES</span><span>${escapeHtml(date.month)} · ${escapeHtml(date.day)}</span></div><h2 class="section-heading">拍摄安排</h2>`;
    const flush = () => {
      if (!body) return;
      pages.push({ id: pages.length ? `schedule-${pages.length}` : 'schedule', section: '安排', title: '拍摄安排', content: header() + body });
      body = '';
    };
    const append = (markup) => {
      if (body && measureMarkup(header() + body + markup) > height) flush();
      body += markup;
    };
    for (const entry of plan.schedule) {
      const entryMarkup = (text, start = 0) => `
        <div class="schedule-entry">
          ${start === 0 ? scheduleTime(entry) : '<span aria-hidden="true"></span>'}
          <div class="schedule-content">
            ${start === 0 ? inlineField('schedule', entry.id, 'title', entry.title, { placeholder: '拍摄安排', className: 'schedule-title' }) : ''}
            ${inlineField('schedule', entry.id, 'detail', entry.detail, { text, start, multiline: true, placeholder: '写下画面与操作……', className: 'schedule-detail' })}
          </div>
          <button class="row-remove" data-remove-schedule="${escapeHtml(entry.id)}" aria-label="删除这条拍摄安排">×</button>
        </div>`;
      const manualBreaks = plan.breaks?.[`schedule/${entry.id}/detail`] || [];
      if (!manualBreaks.length && measureMarkup(header() + entryMarkup(entry.detail)) <= height) {
        append(entryMarkup(entry.detail));
        continue;
      }
      flush();
      let start = 0;
      for (const end of [...manualBreaks, entry.detail.length]) {
        if (end === start) { append(entryMarkup('', start)); flush(); }
        while (start < end) {
          const text = splitMarkupText(entry.detail.slice(start, end), chunk => header() + entryMarkup(chunk, start), height, 1)[0];
          append(entryMarkup(text, start)); start += text.length; flush();
        }
      }
    }
    append('<button class="small-link" data-action="add-schedule">＋ 添加拍摄安排</button>');

    let checklistStarted = false;
    const checklistMarkup = (rows, isLast = false) => `
      ${checklistStarted ? '' : '<h2 class="section-heading preparation-heading">出发准备</h2>'}
      <ul class="checklist">${rows.join('')}</ul>
      ${isLast ? '<button class="small-link" data-action="add-checklist">＋ 添加准备事项</button>' : ''}`;
    const items = plan.checklist.map((item) => `<li>
      <input type="checkbox" data-check="${escapeHtml(item.id)}" ${item.checked ? 'checked' : ''} aria-label="完成 ${escapeHtml(item.label || '准备事项')}">
      ${inlineField('checklist', item.id, 'label', item.label, { placeholder: '写下准备事项……', label: '准备事项' })}
      <button class="row-remove" data-remove-checklist="${escapeHtml(item.id)}" aria-label="删除这条准备事项">×</button>
    </li>`);
    let rows = [];
    for (const item of items) {
      if (rows.length && measureMarkup(header() + checklistMarkup([...rows, item], true)) > height) {
        append(checklistMarkup(rows));
        checklistStarted = true;
        flush();
        rows = [];
      }
      rows.push(item);
    }
    append(checklistMarkup(rows, true));
    flush();
    return pages;
  }

  function photoAnnotationMatch(photo) {
    if (!state.query) return null;
    return photo.annotations.find((item) => item.type === 'text' && item.text.toLocaleLowerCase().includes(state.query.toLocaleLowerCase()));
  }

  function annotationMatchSnippet(item) {
    const index = item.text.toLocaleLowerCase().indexOf(state.query.toLocaleLowerCase());
    return item.text.slice(Math.max(0, index - 8), index + state.query.length + 15);
  }

  function makePlanPages(plan) {
    const pages = [];
    const date = dateParts(plan.date);
    const planField = (name, options) => inlineField('plan', plan.id, name, plan[name], options);
    const intro = (first) => `
      <div class="page-header"><span>拍摄计划</span><span>拍摄概况</span></div>
      <div class="title-date">${planField('date', { type: 'date', label: '拍摄日期' })}</div>
      <h1 class="plan-title">${planField('title', { placeholder: '写下计划标题' })}</h1>
      <dl class="plan-basics">
        <div><dt>地点</dt><dd>${planField('location', { placeholder: '拍摄地点' })}</dd></div>
        <div><dt>题材</dt><dd>${planField('genre', { placeholder: '拍摄题材' })}</dd></div>
      </dl>
      <div class="field-block"><span class="field-label">想拍的画面</span>
        ${planField('intent', { ...first, multiline: true, placeholder: '写下这次拍摄的想法……', className: 'field-text' })}
      </div>
      <div class="weather-slip"><small>天气引用</small><p>${plan.references?.length ? `已收录 ${plan.references.length} 份资料，见笔记页` : plan.date && plan.date > new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()) ? '暂无该日预报' : '尚未收录天气与拍摄建议'}</p></div>`;
    const intentBreaks = plan.breaks?.[`plan/${plan.id}/intent`] || [];
    const firstIntent = splitMarkupText(plan.intent.slice(0, intentBreaks[0] ?? plan.intent.length), (text) => intro({ text, start: 0 }), pageBudget(558) + (isMobile() ? 44 : 0), 1)[0] || '';
    pages.push({ id: 'overview', section: '概况', title: plan.title || '拍摄计划', content: intro({ text: firstIntent, start: 0 }) });
    const remainingIntent = plan.intent.slice(firstIntent.length);
    const continuations = remainingIntent || intentBreaks.includes(plan.intent.length) ? textSegments(remainingIntent, pageBudget(538), pageBudget(538), intentBreaks.filter(offset => offset > firstIntent.length).map(offset => offset - firstIntent.length)).map((segment) => ({ ...segment, start: segment.start + firstIntent.length })) : [];
    continuations.forEach((segment, index) => pages.push({
      id: `intent-${index}`, section: '概况', title: '拍摄想法',
      content: planField('intent', { ...segment, multiline: true, placeholder: '接着写下拍摄想法……', className: 'text-lines' }),
    }));
    pages.push(...makeSchedulePages(plan, date));

    for (const photo of plan.photos) {
      const annotationMatch = photoAnnotationMatch(photo);
      const captions = textSegments(photo.caption, isMobile() ? 56 : annotationMatch ? 57 : 86, pageBudget(500, 56), plan.breaks?.[`photos/${photo.id}/caption`] || []);
      const photoField = (name, options) => inlineField('photos', photo.id, name, photo[name], options);
      const matchHint = annotationMatch ? `<p class="annotation-search-hit">文字批注 · ${highlight(annotationMatchSnippet(annotationMatch))}</p>` : '';
      pages.push({
        id: photo.id, section: '参考', title: photo.name || '参考照片',
        content: `<div class="page-header"><span>VISUAL REFERENCES</span><span>参考资料</span></div>
          <h2 class="section-heading">${photoField('name', { placeholder: '图片名称' })}</h2>${matchHint}
          <figure class="photo-card${annotationMatch ? ' search-match' : ''}">
            <button class="photo-button" data-annotate="${escapeHtml(photo.id)}" aria-label="批注${escapeHtml(photo.name || '参考照片')}">
              ${photo.imageError ? `<span class="image-error">${escapeHtml(photo.imageError)}</span>` : ''}<img src="${escapeHtml(photo.source)}" alt="${escapeHtml(photo.name)}"><canvas data-photo-canvas="${escapeHtml(photo.id)}" aria-hidden="true"></canvas>
            </button>
            <figcaption class="photo-meta"><span>${photo.annotations.length} 条批注</span><span>点击照片进行批注</span></figcaption>
          </figure>
          ${photoField('caption', { ...captions[0], multiline: true, placeholder: '写下图片说明……', className: 'photo-caption' })}
          <button class="photo-link" data-annotate="${escapeHtml(photo.id)}">写批注 ↗</button>
          ${photo.imageError ? `<button class="photo-link" data-retry-image="${escapeHtml(photo.id)}">重新读取图片</button>` : ''}<button class="photo-link" data-remove-photo="${escapeHtml(photo.id)}">移除</button>`,
      });
      captions.slice(1).forEach((segment, index) => pages.push({
        id: `${photo.id}-caption-${index}`, section: '参考', title: `${photo.name || '参考照片'} · 说明`,
        content: `${photoField('caption', { ...segment, multiline: true, placeholder: '接着写下图片说明……', className: 'text-lines' })}
          <button class="photo-link" data-annotate="${escapeHtml(photo.id)}">查看原图与批注 ↗</button>`,
      }));
    }
    if (!plan.photos.length) pages.push({ id: 'empty-reference', section: '参考', title: '参考资料', content: '<div class="page-header"><span>VISUAL REFERENCES</span><span>参考资料</span></div><div class="empty-page"><h3>暂无参考照片</h3><button data-action="upload">＋ 添加参考照片</button></div>' });
    if (uploadErrors.has(plan.id)) pages.push({ id: 'upload-error', section: '参考', title: '图片上传失败', content: '<h2 class="continuation-title">参考资料</h2><div class="status-slip"><p>有图片未能读取，请重新选择失败的文件。</p><button data-action="retry-upload">重新选择图片</button></div><div class="empty-page"><h3>图片等待重新读取</h3></div>' });
    if (plan.photos.length && !uploadErrors.has(plan.id)) pages.at(-1).endAction = '<button class="page-end-action" data-action="upload">＋ 贴入参考图片</button>';
    textSegments(plan.notes, pageBudget(455, 40), pageBudget(538), plan.breaks?.[`plan/${plan.id}/notes`] || []).forEach((segment, index) => pages.push({
      id: `notes-${index}`, section: '笔记', title: '拍摄备注',
        content: `${index === 0 ? '<div class="page-header"><span>FIELD NOTES</span><span>拍摄备注</span></div>' : ''}
        ${planField('notes', { ...segment, multiline: true, placeholder: '写下拍摄备注……', className: 'text-lines note-field' })}`,
    }));
    for (const reference of plan.references || []) {
      const body = `${reference.location} · ${reference.localDate}\n收录于 ${referenceTime(reference.generatedAt)} 北京时间\n\n${reference.body}\n\n${reference.sources.map(source => `${source.name} · ${source.kind} · ${source.status} · ${referenceTime(source.fetchedAt)}`).join('\n')}`;
      textSegments(body, pageBudget(405, 126), pageBudget(538)).forEach((segment, index) => pages.push({
        id: `${reference.id}-${index}`, section: '笔记', title: reference.label,
        content: `${index === 0 ? `<h2 class="continuation-title">${escapeHtml(reference.label)}</h2>` : ''}<div class="text-lines">${highlight(segment.text)}</div>${index === 0 && latestReference?.placeId === reference.placeId && latestReference?.localDate === reference.localDate && JSON.stringify(latestReference.body) !== JSON.stringify(reference.body) ? `<button class="small-link" data-update-reference="${escapeHtml(reference.id)}">天气与建议已更新 · 更新这份引用</button>` : ''}`,
      }));
    }
    for (const extra of plan.extraPages) {
      textSegments(extra.text, pageBudget(455, 126), pageBudget(500, 66), plan.breaks?.[`extraPages/${extra.id}/text`] || []).forEach((segment, index) => pages.push({
        id: `${extra.id}-${index}`, section: '笔记', title: extra.title || '拍摄资料',
        content: `<div class="page-header"><span>${index === 0 ? 'INSERTED PAGE' : ''}</span>
          <button class="page-delete" data-remove-extra="${escapeHtml(extra.id)}">删除资料页</button></div>
          ${index === 0 ? `<h2 class="continuation-title">${inlineField('extraPages', extra.id, 'title', extra.title, { placeholder: '资料页标题' })}</h2>` : ''}
          ${inlineField('extraPages', extra.id, 'text', extra.text, { ...segment, multiline: true, placeholder: '写下资料内容……', className: 'text-lines note-field' })}`,
      }));
    }
    return pages;
  }

  function planSpread(plan, pages, index) {
    const first = index * pagesPerSpread();
    return (isMobile() ? [0] : [0, 1]).map((offset) => {
      const item = pages[first + offset];
      const isLastPage = first + offset === pages.length - 1;
      const endAction = isLastPage ? '<button class="page-end-action" data-action="add-page">＋ 加一页</button>' : item?.endAction;
      return page(item?.content || '<div class="blank-spread"><p>这一页留给下一次灵感。</p></div>', offset === 0 ? 'left' : 'right', String(first + offset + 1).padStart(2, '0'), item?.title || plan.title, endAction, item?.id || 'blank');
    }).join('');
  }

  function finishPrintedFields(spread) {
    fitInlineFields(spread);
    spread.querySelectorAll('[data-inline]').forEach((input) => {
      input.classList.toggle('search-match', Boolean(state.query) && input.value.toLocaleLowerCase().includes(state.query.toLocaleLowerCase()));
    });
    drawVisibleAnnotations(spread);
  }

  function render(anchor = captureInlineSelection(), deferIndicators = false) {
    if (inlineComposition || mobileEditor) return;
    cancelTurn();
    scaleBook();
    const plan = currentPlan();
    document.body?.classList.toggle('mobile-single', isMobile());
    byId('book-scene').classList.toggle('inside-plan', Boolean(plan));
    byId('directory-title').hidden = Boolean(plan);
    byId('mobile-save-status').hidden = !plan;
    byId('back-button').textContent = isMobile() ? '← 目录' : '← 回到目录';
    byId('previous-page').setAttribute('aria-label', isMobile() ? '上一页' : '上一对页');
    byId('next-page').setAttribute('aria-label', isMobile() ? '下一页' : '下一对页');
    byId('book').hidden = state.closed;
    if (!byId('book-scene').classList.contains('cover-in-motion')) byId('cover').hidden = !state.closed;
    byId('back-button').hidden = !plan || state.closed;
    byId('section-tabs').hidden = !plan;
    byId('thumb-toggle').hidden = !plan || state.closed;
    byId('previous-page').hidden = state.closed;
    byId('next-page').hidden = state.closed;
    let directoryHeight, lastSpread, counter;
    if (isMobile()) {
      // Same reserved leaf and writing area used by the visible page and both measuring nodes.
      measuredWidth = byId('book-viewport').clientWidth;
      measuredHeight = byId('book-viewport').clientHeight;
      directoryHeight = (byId('book').clientHeight || 510) - 88;
      mobilePageHeight = directoryHeight - (plan ? 0 : 43);
    }
    if (!plan) {
      const plans = matchingPlans();
      const sheets = isMobile() ? mobileDirectorySheets(plans, directoryHeight) : null;
      const directoryPages = sheets ? sheets.length : Math.max(1, Math.ceil(plans.length / 4));
      lastSpread = isMobile() ? directoryPages - 1 : Math.floor(directoryPages / 2);
      state.spread = Math.max(0, Math.min(state.spread, lastSpread));
      const firstDirectoryPage = isMobile() ? state.spread + 1 : Math.max(1, state.spread * 2);
      const lastDirectoryPage = isMobile() ? firstDirectoryPage : Math.min(directoryPages, state.spread * 2 + 1);
      const visiblePages = firstDirectoryPage === lastDirectoryPage ? String(firstDirectoryPage) : `${firstDirectoryPage} – ${lastDirectoryPage}`;
      spreadMarkup = index => indexPages(plans, sheets, index).join('');
      const markup = spreadMarkup(state.spread);
      const spread = byId('spread');
      const search = document.activeElement;
      if (isMobile() && spread.childElementCount === 1 && search?.matches('[data-plan-search]') && spread.contains(search)) {
        // Preserve the native search control and its composition/selection while filtering.
        const next = document.createElement('template');
        next.innerHTML = markup;
        for (const selector of ['.plan-list', '.index-bottom', '.page-number']) {
          spread.querySelector(selector).replaceWith(next.content.querySelector(selector));
        }
        spread.firstElementChild.dataset.pageId = next.content.firstElementChild.dataset.pageId;
        search.id = next.content.querySelector('[data-plan-search]').id;
      } else spread.innerHTML = markup;
      currentSections = [];
      byId('section-tabs').replaceChildren();
      counter = state.closed ? '封面' : `${state.trash ? '回收夹' : '目录'} ${visiblePages} / ${directoryPages}`;
      byId('previous-page').disabled = state.spread === 0;
      byId('next-page').disabled = lastDirectoryPage >= directoryPages;
    } else {
      const pages = makePlanPages(plan);
      if (anchor?.planId === plan.id) {
        const template = document.createElement('template');
        const containsAnchor = (item) => {
          template.innerHTML = item.content;
          return Boolean(matchingInlineField(template.content, anchor));
        };
        const preferred = pages.findIndex((item) => item.id === anchor.pageId);
        const target = preferred >= 0 && (!anchor.key || containsAnchor(pages[preferred])) ? preferred : pages.findIndex(containsAnchor);
        if (target >= 0) state.spread = spreadFor(target);
      }
      lastSpread = Math.ceil(pages.length / pagesPerSpread()) - 1;
      state.spread = Math.max(0, Math.min(state.spread, lastSpread));
      const first = state.spread * pagesPerSpread();
      spreadMarkup = index => planSpread(plan, pages, index);
      byId('spread').innerHTML = spreadMarkup(state.spread);
      counter = isMobile() ? `${first + 1} / ${pages.length}` : `${first + 1} – ${Math.min(first + 2, pages.length)} / ${pages.length}`;
      byId('previous-page').disabled = state.spread === 0;
      byId('next-page').disabled = first + pagesPerSpread() >= pages.length;
      currentSections = pages.slice(first, first + pagesPerSpread()).map(item => item.section);
      const tabs = byId('section-tabs');
      if (!tabs.childElementCount) {
        tabs.innerHTML = ['概况', '安排', '参考', '笔记'].map(section => `<button data-section="${section}" aria-current="false">${section}</button>`).join('');
      }
      byId('thumbnail-strip').innerHTML = pages.map((item, index) => `<button class="thumbnail ${spreadFor(index) === state.spread ? 'current' : ''}" data-page="${index}" aria-label="第${index + 1}页，${escapeHtml(item.title)}"><strong>${escapeHtml(item.title)}</strong><i></i><i></i><i></i><i></i><span>${String(index + 1).padStart(2, '0')}</span></button>`).join('');
      finishPrintedFields(byId('spread'));
      restoreInlineSelection(anchor);
      const visible = byId('spread').querySelector('[data-inline]');
      const position = anchor || (visible ? { key: visible.dataset.inlineKey, start: Number(visible.dataset.start), end: Number(visible.dataset.start) } : {});
      readingPositions.set(plan.id, { ...position, pageId: pages[first].id });
      clearTimeout(viewTimer);
      viewTimer = setTimeout(() => { void options.storage.view(Object.fromEntries(readingPositions)).catch(() => {}); }, 300);
    }
    if (isMobile()) byId('measure-layout')?.replaceChildren();
    byId('thumbnail-strip').hidden = !state.thumbs || !plan || state.closed;
    byId('thumb-toggle').setAttribute('aria-expanded', String(state.thumbs));

    // Navigation and editing use the live spread immediately. Its printed
    // number, bookmark and stack depth change when the destination is exposed.
    const progress = state.spread / Math.max(1, lastSpread);
    const reveal = () => {
      if (counter === null) return;
      byId('page-counter').textContent = counter;
      counter = null;
      for (const tab of byId('section-tabs').children) {
        tab.setAttribute('aria-current', String(currentSections.includes(tab.dataset.section)));
      }
      byId('book').style.setProperty('--book-progress', String(progress));
    };
    if (deferIndicators) return reveal;
    reveal();
  }

  function reducedMotion() {
    return options.reducedMotion?.() ?? window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  }

  function cancelTurn() {
    clearPaperDrag(byId('spread'));
    activeTurn?.cancel();
  }

  function paperLayer(className) {
    const layer = document.createElement('div');
    layer.className = className;
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    byId('book').append(layer);
    return layer;
  }

  // Both directions hinge at the same line. A forward leaf carries old right
  // on its front and new left on its reverse. Only the exposed halves stay flat.
  function startTurn(old, next, forward, duration, { layers, reveal, intermediate = false }) {
    const single = isMobile();
    const leaf = paperLayer('turning-leaf');
    const early = forward ? old : next, late = forward ? next : old;
    const motion = createPaperTurn({
      leaf, front: early[single ? 0 : 1], back: late[0],
      single, forward, duration, material: 'planner', onReveal: intermediate ? undefined : reveal,
    });
    const session = {
      motion, leaf,
      cancel(continueJump = false) {
        if (session !== activeTurn) return;
        activeTurn = null;
        if (!continueJump) reveal?.();
        motion.cancel();
        session.resize?.cancel();
        session.tabs?.cancel();
        leaf.remove();
        layers.forEach(layer => layer?.remove());
      },
    };
    activeTurn = session;
    return session;
  }

  // Print using the same pagination result without triggering render() or
  // changing the active plan, selection, counter, reading anchor or storage.
  function previewSpread(index, forward) {
    const preview = paperLayer('spread turning-base');
    preview.style.cssText = 'pointer-events:none;z-index:2';
    preview.innerHTML = spreadMarkup(index);
    preview.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    if (state.planId) finishPrintedFields(preview);
    if (!isMobile()) preview.style.clipPath = forward ? 'inset(0 0 0 50%)' : 'inset(0 50% 0 0)';
    else if (!forward) preview.style.visibility = 'hidden';
    return preview;
  }

  function holdStationaryPage(old, forward) {
    const single = isMobile();
    if (single && forward) return;
    const left = single || forward;
    const base = clonePaperFace(old[left ? 0 : 1]);
    base.classList.add('turning-base');
    base.style.cssText = `position:absolute;top:0;left:${left ? 0 : 50}%;z-index:2;pointer-events:none`;
    byId('book').append(base);
    return base;
  }

  async function turn(change, direction = 1) {
    if (mobileEditor || inlineComposition) return;
    cancelTurn();
    const book = byId('book');
    const single = isMobile(), forward = direction > 0;
    const previous = state.spread, plan = state.planId;
    let old = reducedMotion() ? null : [...byId('spread').children];
    const oldHeight = single && old ? book.offsetHeight : 0;
    change();
    const reveal = render(null, Boolean(old?.length));
    if (!reveal) return;
    if (plan === state.planId && previous === state.spread) return reveal();

    // A long jump shows one real intermediate spread, never a queue of
    // animations. A new action can interrupt either leaf using the live page.
    const jump = !single && plan === state.planId && Math.abs(previous - state.spread) > 1;
    if (jump) {
      const middle = previewSpread(previous + direction, forward);
      const first = startTurn(old, middle.children, forward, 280, {
        layers: [holdStationaryPage(old, forward), middle], reveal, intermediate: true,
      });
      await first.motion.play();
      if (activeTurn !== first) return;
      old = [...middle.children];
      first.cancel(true);
    }
    const duration = single ? 340 : jump ? 330 : plan !== state.planId ? 540 : 420;
    const session = startTurn(old, byId('spread').children, forward, duration, {
      layers: [holdStationaryPage(old, forward)], reveal,
    });
    if (single && oldHeight && oldHeight !== book.offsetHeight) {
      // The section tabs need an extra row above the writing area. Keep the
      // bottom edge fixed as the directory makes room for that row.
      const timing = { duration, easing: 'cubic-bezier(.3,.05,.25,1)' };
      session.resize = book.animate([
        { transform: `scaleY(${oldHeight / book.offsetHeight})`, transformOrigin: 'bottom' },
        { transform: 'none', transformOrigin: 'bottom' },
      ], timing);
      if (state.planId) session.tabs = byId('section-tabs').animate([
        { transform: 'translateY(100%)', opacity: 0 }, { transform: 'none', opacity: 1 },
      ], timing);
    }
    await session.motion.play();
    session.cancel();
  }

  function canDragPage(direction) {
    return !destroyed && !state.closed && !mobileEditor && !inlineComposition && !annotation &&
      !pointerSelection && !logicalSelection && !document.querySelector('dialog[open]') &&
      !byId('book-scene').classList.contains('cover-in-motion') &&
      !byId(direction > 0 ? 'next-page' : 'previous-page').disabled;
  }

  function dragPage(direction) {
    if (!canDragPage(direction)) return null;
    activeTurn?.cancel();
    const target = state.spread + direction;
    const forward = direction > 0, single = isMobile();
    let session;
    if (!reducedMotion()) {
      const preview = previewSpread(target, forward);
      session = startTurn(byId('spread').children, preview.children, forward, single ? 340 : 420, { layers: [preview] });
    }
    return {
      move(progress, corner, dy) { session?.motion.seek(progress, corner, dy); },
      async finish(commit) {
        if (session) {
          await session.motion.settle(commit);
          if (activeTurn !== session) return;
          session.cancel();
        }
        if (commit && canDragPage(direction)) {
          state.spread = target;
          render(null);
        }
      },
      cancel() { session?.cancel(); },
    };
  }

  function openPlan(id) {
    turn(() => {
      directorySpread = state.spread;
      state.planId = id;
      state.spread = 0;
      state.trash = false;
      const plan = currentPlan();
      const position = readingPositions.get(id);
      if (plan && position) {
        const pages = makePlanPages(plan);
        const template = document.createElement('template');
        const target = pages.findIndex(item => {
          template.innerHTML = item.content;
          return position.key ? Boolean(matchingInlineField(template.content, position)) : item.id === position.pageId;
        });
        if (target >= 0) state.spread = spreadFor(target);
      }
      if (state.query && plan) {
        const pages = makePlanPages(plan);
        const template = document.createElement('template');
        const found = pages.findIndex((item) => {
          template.innerHTML = item.content;
          return item.content.includes('<mark>') || [...template.content.querySelectorAll('[data-inline]')].some((input) => input.value.toLocaleLowerCase().includes(state.query.toLocaleLowerCase()));
        });
        if (found >= 0) state.spread = spreadFor(found);
      }
    });
  }

  function backToIndex() {
    turn(() => { state.planId = null; state.spread = directorySpread; state.thumbs = false; }, -1);
    if (isMobile()) byId('spread').querySelector('h2')?.focus({ preventScroll: true });
  }

  function scaleBook() {
    if (isMobile()) {
      document.documentElement.style.setProperty('--scale', '1');
      byId('book-viewport').style.height = '';
      return;
    }
    const scale = Math.min(1, ((window.innerWidth ?? 1440) - 200) / 1035, ((window.innerHeight ?? 900) - 144) / (state.thumbs ? 920 : 790));
    const bounded = Math.max(.6, scale);
    document.documentElement.style.setProperty('--scale', bounded);
    byId('book-viewport').style.height = `${790 * bounded + (state.thumbs ? 130 * bounded : 0)}px`;
  }

  function field(label, name, value, type = 'text') {
    const input = type === 'textarea' ? `<textarea name="${name}">${escapeHtml(value)}</textarea>` : `<input name="${name}" type="${type}" value="${escapeHtml(value)}">`;
    return `<label class="writing-field"><span>${label}</span>${input}</label>`;
  }

  function syncWritingViewport() {
    if (!mobileEditor && !(annotation && isMobile())) return;
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight ?? 844);
    const band = byId('mobile-writing');
    if (mobileEditor) {
      const frame = byId('book').getBoundingClientRect();
      const end = Math.min(bottom - 8, frame.bottom);
      const start = Math.max(top + 6, Math.min(frame.top + 68, end - 240));
      band.style.top = `${start}px`;
      band.style.height = `${Math.max(100, end - start)}px`;
      const control = mobileEditor.control;
      if (control.tagName === 'TEXTAREA' && control === document.activeElement) {
        // Measure the prefix at the editor width without touching its native selection or IME.
        const ruler = byId('measure-page');
        ruler.style.width = `${control.clientWidth}px`;
        ruler.value = control.value.slice(0, control.selectionEnd) + '\u200b';
        const line = parseFloat(getComputedStyle(control).lineHeight);
        const caretBottom = ruler.scrollHeight + 5;
        if (caretBottom > control.scrollTop + control.clientHeight - 5) control.scrollTop = caretBottom - control.clientHeight + 5;
        else if (caretBottom - line < control.scrollTop) control.scrollTop = Math.max(0, caretBottom - line - 5);
        ruler.style.width = '';
      }
    }
    if (annotation) byId('annotation-text-entry').style.setProperty('--visible-center', `${top + (bottom - top) / 2}px`);
  }

  function commitMobileInput() {
    if (!mobileEditor) return;
    const { field, control, key, target } = mobileEditor;
    const before = target[field] || '', after = control.value;
    if (before === after) return;
    // Native history, autofill and IMEs can replace more than the pre-input selection.
    const limit = Math.min(mobileEditor.selection ?? before.length, before.length, after.length);
    let start = 0;
    while (start < limit && before[start] === after[start]) start++;
    let end = before.length, next = after.length;
    while (end > start && next > start && before[end - 1] === after[next - 1]) { end--; next--; }
    if (!mobileEditor.composing || !mobileEditor.recorded) rememberChange({ planId: state.planId, key, start, end });
    mobileEditor.recorded = mobileEditor.composing;
    shiftBreaks(key, start, end, after.length - before.length);
    target[field] = after;
    mobileEditor.selection = control.selectionStart;
    save();
  }

  function finishMobileWriting() {
    if (!mobileEditor) return;
    commitMobileInput();
    const { key, control, events } = mobileEditor;
    const caret = control.selectionEnd;
    mobileEditor = null;
    events.abort();
    const band = byId('mobile-writing');
    band.hidden = true;
    delete band.dataset.mobileEditor;
    control.remove();
    void Promise.resolve(save()).then(() => options.storage.flush()).catch(error => {
      if (!destroyed) setSaveStatus(error.message, true);
    });
    render({ planId: state.planId, key, start: caret, end: caret });
  }

  function beginMobileWriting(input) {
    if (!isMobile() || mobileEditor || !input.matches('[data-inline][readonly]')) return;
    const target = inlineTarget(input);
    if (!target) return;
    logicalSelection = null;
    pointerSelection = null;
    const key = input.dataset.inlineKey, field = input.dataset.field;
    const offset = Number(input.dataset.start) + (input.selectionEnd || 0);
    const band = byId('mobile-writing');
    const control = document.createElement(input.tagName.toLowerCase());
    const events = new AbortController();
    const listen = { signal: events.signal };
    const labels = { title: '计划标题', location: '拍摄地点', genre: '拍摄题材', intent: '想拍的画面', detail: '日程说明', label: '准备事项', name: '照片名称', caption: '参考图说明', notes: '拍摄备注', text: '拍摄资料' };
    const label = field === 'title' && input.dataset.inline === 'schedule' ? '拍摄安排'
      : field === 'title' && input.dataset.inline === 'extraPages' ? '资料页标题' : labels[field];
    byId('mobile-field-label').textContent = label;
    control.id = 'mobile-writing-control';
    control.value = target[field] || '';
    control.maxLength = ['detail', 'intent', 'notes', 'text', 'caption'].includes(field) ? 500000 : 1000;
    control.placeholder = input.placeholder;
    mobileEditor = { key, field, target, control, events, selection: offset, composing: false, recorded: false };
    band.append(control);
    band.hidden = false;
    band.dataset.mobileEditor = 'open';
    control.addEventListener('beforeinput', () => { mobileEditor.selection = control.selectionStart; }, listen);
    control.addEventListener('compositionstart', () => { mobileEditor.composing = true; mobileEditor.recorded = false; }, listen);
    control.addEventListener('compositionend', () => { commitMobileInput(); mobileEditor.composing = false; }, listen);
    control.addEventListener('input', commitMobileInput, listen);
    band.addEventListener('focusout', event => {
      if (!band.contains(event.relatedTarget)) finishMobileWriting();
    }, listen);
    syncWritingViewport();
    control.focus({ preventScroll: true });
    control.setSelectionRange(offset, offset);
  }

  // Let a tap set the native caret in the read-only fragment before opening the full field.
  let tappedField = null;
  document.addEventListener('pointerdown', event => {
    if (!isMobile()) return;
    tappedField = event.target.closest('[data-inline][readonly]');
    if (mobileEditor && !byId('mobile-writing').contains(event.target)) finishMobileWriting();
  });
  document.addEventListener('pointercancel', () => { tappedField = null; });
  document.addEventListener('focusin', event => {
    // A quick tap or Tab can reach a newly uncovered field before the curl
    // has settled. Show the focused page and its number before editing.
    if (activeTurn && byId('spread').contains(event.target)) cancelTurn();
    if (event.target !== tappedField) beginMobileWriting(event.target);
  });
  document.addEventListener('click', event => { tappedField = null; beginMobileWriting(event.target); });
  byId('mobile-writing-done').addEventListener('click', finishMobileWriting);

  function startWriting() {
    byId('writing-title').textContent = '新建一份拍摄计划';
    byId('writing-fields').innerHTML = field('计划标题', 'title', '')
      + `<div class="writing-grid">${field('拍摄日期', 'date', '', 'date')}${field('题材', 'genre', '街拍')}</div>`
      + field('拍摄地点', 'location', '') + field('想拍的画面', 'intent', '', 'textarea');
    byId('writing-dialog').showModal();
    byId('writing-fields').querySelector('input').focus();
  }

  function commitWriting(event) {
    event.preventDefault();
    const data = new FormData(byId('writing-form'));
    rememberChange();
    const plan = blankPlan();
    for (const key of ['title', 'date', 'location', 'genre', 'intent']) plan[key] = String(data.get(key) || '').trim();
    plan.title ||= '未命名拍摄计划';
    store.plans.push(plan);
    state.planId = plan.id;
    state.spread = 0;
    state.query = '';
    state.trash = false;
    byId('writing-dialog').close();
    finishChange('拍摄计划已创建');
  }

  function confirmAction(title, copy, action) {
    byId('confirm-title').textContent = title;
    byId('confirm-copy').textContent = copy;
    byId('confirm-done').textContent = title;
    byId('confirm-cancel').textContent = '保留';
    pendingConfirm = action;
    byId('confirm-dialog').showModal();
  }

  function addPage() {
    const plan = currentPlan();
    rememberChange();
    const extra = { id: uid(), title: '拍摄资料', text: '' };
    plan.extraPages.push(extra);
    const pages = makePlanPages(plan);
    const index = pages.findIndex((item) => item.id === `${extra.id}-0`);
    const target = spreadFor(index);
    if (target === state.spread) render();
    else turn(() => { state.spread = target; });
    save();
    toast('已加一张资料页，空白页将保留', true);
  }

  function selectPhotos() {
    if (!currentPlan()) return;
    byId('photo-input').value = '';
    byId('photo-input').click();
  }

  function uploadPhotos(files) {
    const pending = performUploadPhotos(files);
    pendingUploads.add(pending);
    void pending.finally(() => pendingUploads.delete(pending)).catch(() => {});
    return pending;
  }
  async function performUploadPhotos(files) {
    const plan = currentPlan();
    if (!plan || !files.length) return;
    rememberChange();
    setSaveStatus(`◌ 正在读取 ${files.length} 张图片`);
    let firstId;
    uploadErrors.delete(plan.id);
    for (const file of files) {
      try {
        const asset = await options.storage.addImage(file);
        if (destroyed || !store.plans.includes(plan)) return;
        const photo = { id: uid(), ...asset, name: file.name.replace(/\.[^.]+$/, ''), caption: '', annotations: [], rotation: 0, crop: null };
        plan.photos.push(photo);
        firstId ||= photo.id;
      } catch (error) { uploadErrors.add(plan.id); toast(error.message || '图片读取失败'); }
    }
    if (state.planId !== plan.id || mobileEditor) {
      plan.updatedAt = Math.max(Date.now(), plan.updatedAt + 1);
      save(); toast(firstId ? '参考图片已保存到原计划' : '原计划有图片读取失败'); return;
    }
    if (firstId) {
      const pages = makePlanPages(plan);
      state.spread = spreadFor(pages.findIndex((item) => item.id === firstId));
    }
    finishChange(firstId ? '图片已贴进参考资料' : '图片读取失败，可重新选择');
  }

  function paintAnnotations(canvas, items, imageWidth, imageHeight, contain = false, image = null, photo = null) {
    const width = canvas.clientWidth || 900;
    const height = canvas.clientHeight || 600;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    let drawWidth = width;
    let drawHeight = height;
    if (contain) {
      const scale = Math.min(width / imageWidth, height / imageHeight);
      drawWidth = imageWidth * scale;
      drawHeight = imageHeight * scale;
    }
    let offsetX = (width - drawWidth) / 2;
    let offsetY = (height - drawHeight) / 2;
    if (image && photo) {
      const crop = photo.crop || { x: 0, y: 0, width: 1, height: 1 };
      const cropWidth = imageWidth * crop.width, cropHeight = imageHeight * crop.height;
      const rotation = photo.rotation || 0;
      const scale = Math.min(width / (rotation % 2 ? cropHeight : cropWidth), height / (rotation % 2 ? cropWidth : cropHeight));
      ctx.translate(width / 2, height / 2);
      ctx.rotate(rotation * Math.PI / 2);
      ctx.scale(scale, scale);
      ctx.translate(-cropWidth / 2, -cropHeight / 2);
      ctx.beginPath(); ctx.rect(0, 0, cropWidth, cropHeight); ctx.clip();
      offsetX = -crop.x * imageWidth; offsetY = -crop.y * imageHeight;
      drawWidth = imageWidth; drawHeight = imageHeight;
      ctx.drawImage(image, offsetX, offsetY, imageWidth, imageHeight);
    }
    for (const item of items) {
      ctx.strokeStyle = item.color;
      ctx.fillStyle = item.color;
      ctx.lineWidth = Math.max(1.5, drawWidth / 420);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (item.type === 'text') {
        ctx.font = `${Math.max(10, drawWidth / 45)}px 'PingFang SC', sans-serif`;
        ctx.fillText(item.text, offsetX + item.x * drawWidth, offsetY + item.y * drawHeight);
        continue;
      }
      if (!item.points?.length) continue;
      if (item.type === 'rectangle' || item.type === 'crop') {
        const first = item.points[0], last = item.points.at(-1);
        ctx.strokeRect(offsetX + first.x * drawWidth, offsetY + first.y * drawHeight, (last.x - first.x) * drawWidth, (last.y - first.y) * drawHeight);
        continue;
      }
      ctx.beginPath();
      item.points.forEach((point, index) => {
        const x = offsetX + point.x * drawWidth;
        const y = offsetY + point.y * drawHeight;
        if (!index) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      if (item.type === 'arrow' && item.points.length > 1) {
        const end = item.points.at(-1);
        const start = item.points[0];
        const angle = Math.atan2((end.y - start.y) * drawHeight, (end.x - start.x) * drawWidth);
        const x = offsetX + end.x * drawWidth;
        const y = offsetY + end.y * drawHeight;
        const size = Math.max(9, drawWidth / 65);
        ctx.beginPath();
        ctx.moveTo(x - size * Math.cos(angle - .5), y - size * Math.sin(angle - .5));
        ctx.lineTo(x, y);
        ctx.lineTo(x - size * Math.cos(angle + .5), y - size * Math.sin(angle + .5));
        ctx.stroke();
      }
    }
  }

  function drawVisibleAnnotations(spread = byId('spread')) {
    const plan = currentPlan();
    if (!plan) return;
    spread.querySelectorAll('[data-photo-canvas]').forEach((canvas) => {
      const photo = plan.photos.find((item) => item.id === canvas.dataset.photoCanvas);
      const image = canvas.previousElementSibling;
      const paint = () => {
        if (!image.naturalWidth || destroyed || !canvas.isConnected) return;
        paintAnnotations(canvas, photo.annotations, image.naturalWidth, image.naturalHeight, true, image, photo);
        // An image can decode after its page was mounted on the curling leaf.
        // Copy the finished print, including crop, rotation and annotations.
        activeTurn?.leaf.querySelectorAll('[data-photo-canvas]').forEach(copy => {
          if (copy.dataset.photoCanvas !== photo.id) return;
          copy.width = canvas.width;
          copy.height = canvas.height;
          copy.getContext('2d').drawImage(canvas, 0, 0);
        });
      };
      if (image.complete) paint();
      else image.addEventListener('load', paint, { once: true });
    });
  }

  function startAnnotation(id) {
    const plan = currentPlan();
    const photo = plan.photos.find((item) => item.id === id);
    if (photo.imageError) { toast(photo.imageError); return; }
    annotation = { photoId: id, planId: plan.id, tool: 'pen', items: clone(photo.annotations), undo: [], redo: [], stroke: null, textPoint: null, crop: clone(photo.crop || null), rotation: photo.rotation || 0 };
    try {
      const saved = options.draft;
      if (saved?.photoId === id && saved?.planId === plan.id && Array.isArray(saved.items)) {
        annotation.items = saved.items;
        annotation.crop = saved.crop ?? null; annotation.rotation = saved.rotation ?? 0;
        toast('已恢复上次的批注草稿');
      }
    } catch { /* The active editing session works even when draft storage is unavailable. */ }
    layoutAnnotation();
    byId('annotation-title').textContent = photo.name || '参考照片';
    byId('annotation-image').src = photo.source;
    byId('annotation-image').onload = drawAnnotation;
    byId('annotation-dialog').showModal();
    selectAnnotationTool('pen');
    requestAnimationFrame(drawAnnotation);
  }

  function selectAnnotationTool(tool) {
    annotation.tool = tool;
    document.querySelectorAll('[data-tool]').forEach(button => {
      const selected = button.dataset.tool === tool;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  function drawAnnotation() {
    if (!annotation) return;
    const image = byId('annotation-image');
    const items = annotation.stroke && annotation.stroke.type !== 'text' ? [...annotation.items, annotation.stroke] : [...annotation.items];
    if (annotation.crop && annotation.tool === 'crop') {
      const crop = annotation.crop;
      items.push({ type: 'rectangle', color: '#648260', points: [{ x: crop.x, y: crop.y }, { x: crop.x + crop.width, y: crop.y + crop.height }] });
    }
    byId('annotation-hint').textContent = `原图坐标批注 · 旋转 ${annotation.rotation * 90}°${annotation.crop ? ' · 已设置裁剪区域' : ''}`;
    if (!image.naturalWidth) return;
    paintAnnotations(byId('annotation-canvas'), items, image.naturalWidth, image.naturalHeight, true, image, { crop: annotation.tool === 'crop' ? null : annotation.crop, rotation: annotation.rotation });
    byId('annotation-undo').disabled = !annotation.undo.length;
    byId('annotation-redo').disabled = !annotation.redo.length;
  }

  function saveAnnotationDraft() {
    options.draft = { photoId: annotation.photoId, planId: annotation.planId, items: annotation.items, crop: annotation.crop, rotation: annotation.rotation };
    return options.storage.draft(options.draft).catch(() => { byId('annotation-hint').textContent = '批注草稿保存失败，请点击完成重试'; });
  }

  function annotationSnapshot() { return clone({ items: annotation.items, crop: annotation.crop, rotation: annotation.rotation }); }

  function annotationChange() {
    annotation.undo.push(annotationSnapshot());
    annotation.redo = [];
  }

  function annotationPoint(event) {
    const rect = byId('annotation-canvas').getBoundingClientRect();
    const image = byId('annotation-image');
    const crop = annotation.tool === 'crop' ? { x: 0, y: 0, width: 1, height: 1 } : annotation.crop || { x: 0, y: 0, width: 1, height: 1 };
    const width = image.naturalWidth * crop.width, height = image.naturalHeight * crop.height;
    const rotated = annotation.rotation % 2;
    const scale = Math.min(rect.width / (rotated ? height : width), rect.height / (rotated ? width : height));
    const x = (event.clientX - rect.left - rect.width / 2) / scale;
    const y = (event.clientY - rect.top - rect.height / 2) / scale;
    const angle = -annotation.rotation * Math.PI / 2;
    return {
      x: Math.max(0, Math.min(1, crop.x + (x * Math.cos(angle) - y * Math.sin(angle) + width / 2) / image.naturalWidth)),
      y: Math.max(0, Math.min(1, crop.y + (x * Math.sin(angle) + y * Math.cos(angle) + height / 2) / image.naturalHeight)),
    };
  }

  async function closeAnnotation(commit) {
    if (!annotation) return;
    if (commit) {
      rememberChange();
      const plan = store.plans.find((item) => item.id === annotation.planId);
      const photo = plan?.photos.find((item) => item.id === annotation.photoId);
      if (photo) { photo.annotations = clone(annotation.items); photo.crop = clone(annotation.crop); photo.rotation = annotation.rotation; }
      try { await save(); await options.storage.flush(); }
      catch (error) { byId('annotation-hint').textContent = error.message; return; }
    }
    options.draft = null;
    void options.storage.draft(null).catch(() => {});
    annotation = null;
    byId('annotation-text-entry').hidden = true;
    byId('annotation-dialog').close();
    render();
    if (commit) toast('批注已收进这张照片', true);
  }

  function handleAction(action) {
    if (action === 'new') startWriting();
    if (action === 'add-schedule' || action === 'add-checklist') {
      const plan = currentPlan();
      const isSchedule = action === 'add-schedule';
      const scope = isSchedule ? 'schedule' : 'checklist';
      const item = isSchedule ? { id: uid(), time: '', title: '', detail: '' } : { id: uid(), label: '', checked: false };
      rememberChange();
      plan[scope].push(item);
      const fieldName = isSchedule ? 'title' : 'label';
      render({ planId: plan.id, key: `${scope}/${item.id}/${fieldName}`, start: 0, end: 0 });
      save();
    }
    if (action === 'upload') selectPhotos();
    if (action === 'retry-upload') { uploadErrors.delete(state.planId); selectPhotos(); }
    if (action === 'add-page') addPage();
    if (action === 'trash') { state.trash = !state.trash; state.spread = 0; state.query = ''; render(); }
    if (action === 'undo' || action === 'redo') {
      const history = action === 'undo' ? writingHistory : writingFuture;
      const destination = action === 'undo' ? writingFuture : writingHistory;
      if (!history.length) { toast(action === 'undo' ? '当前没有可撤销的修改' : '当前没有可重做的修改'); return; }
      destination.push({ store: clone(store), anchor: captureInlineSelection() });
      const previous = history.pop();
      store = previous.store;
      if (!currentPlan()) state.planId = null;
      save(); render(previous.anchor); toast(action === 'undo' ? '已撤销上一次修改' : '已重做上一次修改');
    }
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-schedule-time-trigger')) {
      const field = button.closest('.schedule-time');
      const input = field.querySelector('input');
      input.hidden = false;
      input.focus({ preventScroll: true });
      field.classList.add('is-editing-time');
      button.tabIndex = -1;
      button.setAttribute('aria-hidden', 'true');
      return;
    }
    if (button.hasAttribute('data-reference-new') || button.dataset.referencePlan) {
      rememberChange();
      let plan = store.plans.find(item => item.id === button.dataset.referencePlan);
      const { reference, genre } = pendingReference;
      if (!plan) {
        plan = blankPlan(reference.label);
        plan.location = reference.location;
        plan.date = reference.localDate;
        plan.genre = genre;
        store.plans.push(plan);
      }
      plan.references ||= [];
      plan.references.push(clone(reference));
      plan.updatedAt = Date.now();
      state.planId = plan.id; state.spread = 0;
      byId('reference-dialog').close(); save(); render(); toast('已收进计划');
    }
    if (button.hasAttribute('data-reference-close')) byId('reference-dialog').close();
    if (button.dataset.action) handleAction(button.dataset.action);
    if (button.dataset.open) openPlan(button.dataset.open);
    if (button.dataset.retryImage) {
      const photo = currentPlan().photos.find(item => item.id === button.dataset.retryImage);
      void options.storage.retryImage(photo.assetId).then(source => {
        if (destroyed) return;
        photo.source = source; delete photo.imageError; render();
      }).catch(error => toast(error.message));
    }
    if (button.dataset.updateReference) {
      const plan = currentPlan();
      const index = plan.references.findIndex(item => item.id === button.dataset.updateReference);
      if (latestReference && index >= 0) {
        rememberChange();
        plan.references[index] = { ...clone(latestReference), id: plan.references[index].id };
        finishChange('已更新天气引用');
      }
    }
    if (button.dataset.annotate) startAnnotation(button.dataset.annotate);
    if (button.dataset.removeSchedule || button.dataset.removeChecklist) {
      const scope = button.dataset.removeSchedule ? 'schedule' : 'checklist';
      const id = button.dataset.removeSchedule || button.dataset.removeChecklist;
      rememberChange();
      currentPlan()[scope] = currentPlan()[scope].filter((item) => item.id !== id);
      finishChange(scope === 'schedule' ? '拍摄安排已删除' : '准备事项已删除');
    }
    if (button.dataset.removeExtra) {
      const extra = currentPlan().extraPages.find((item) => item.id === button.dataset.removeExtra);
      confirmAction('删除资料页', `“${extra.title || '拍摄资料'}”及其全部续页内容将一起删除，可通过撤销恢复。`, () => {
        rememberChange({ planId: state.planId, key: `extraPages/${extra.id}/text`, pageId: `${extra.id}-0`, start: 0, end: 0 });
        currentPlan().extraPages = currentPlan().extraPages.filter((item) => item.id !== extra.id);
        finishChange('资料页及其续页已删除');
      });
    }
    if (button.dataset.managePlan) {
      const plan = store.plans.find(item => item.id === button.dataset.managePlan);
      managedPlanId = plan.id;
      byId('manage-title').value = plan.title;
      byId('manage-status').value = plan.status || 'draft';
      byId('manage-delete').dataset.deletePlan = plan.id;
      byId('manage-dialog').showModal();
    }
    if (button.dataset.purgePlan) {
      const plan = store.trash.find(item => item.id === button.dataset.purgePlan);
      confirmAction('永久删除计划', `将删除“${plan.title}”的全部文字、图片关联与批注，关闭本次计划本后无法撤销。`, () => {
        rememberChange(); store.trash = store.trash.filter(item => item.id !== plan.id); finishChange('已永久删除计划');
      });
    }
    if (button.dataset.deletePlan) {
      byId('manage-dialog').close();
      const plan = store.plans.find((item) => item.id === button.dataset.deletePlan);
      confirmAction('移入回收夹', `“${plan.title}”及其全部文字、图片和批注将移入回收夹，可以从目录恢复。`, () => {
        rememberChange();
        store.trash.push(plan);
        store.plans = store.plans.filter((item) => item.id !== plan.id);
        finishChange('计划已移入回收夹');
      });
    }
    if (button.dataset.restore) {
      rememberChange();
      const plan = store.trash.find((item) => item.id === button.dataset.restore);
      store.plans.push(plan);
      store.trash = store.trash.filter((item) => item.id !== plan.id);
      finishChange('计划已恢复到目录');
    }
    if (button.dataset.section) {
      const pages = makePlanPages(currentPlan());
      const target = spreadFor(pages.findIndex((item) => item.section === button.dataset.section));
      if (target !== state.spread) turn(() => { state.spread = target; }, target > state.spread ? 1 : -1);
    }
    if (button.dataset.page !== undefined) {
      if (isMobile()) state.thumbs = false;
      const target = spreadFor(Number(button.dataset.page));
      turn(() => { state.spread = target; }, target > state.spread ? 1 : -1);
    }
    if (button.dataset.removePhoto) {
      confirmAction('移除图片', '这次插入的图片与批注会一起移除，随后可点击提示中的“撤销”恢复。', () => {
        rememberChange();
        currentPlan().photos = currentPlan().photos.filter((photo) => photo.id !== button.dataset.removePhoto);
        finishChange('图片已移除');
      });
    }
    if (button.dataset.tool && annotation) {
      cancelStroke();
      selectAnnotationTool(button.dataset.tool);
      drawAnnotation();
    }

  });

  document.addEventListener('beforeinput', (event) => {
    if (event.target.matches('[data-inline]')) inlineBeforeInput = captureInlineSelection(event.target);
    if (logicalSelection && event.inputType === 'insertText' && !event.isComposing) {
      event.preventDefault(); replaceLogicalSelection(event.data || '');
    }
  });
  document.addEventListener('compositionstart', (event) => {
    if (!event.target.matches('[data-inline]')) return;
    const input = event.target;
    const target = selectedTarget();
    if (target && logicalSelection.anchor !== logicalSelection.focus) {
      const selection = logicalSelection;
      const start = Math.min(selection.anchor, selection.focus), end = Math.max(selection.anchor, selection.focus);
      rememberChange({ planId: state.planId, key: selection.key, start, end });
      target[selection.field] = target[selection.field].slice(0, start) + target[selection.field].slice(end);
      shiftBreaks(selection.key, start, end, start - end);
      input.value = '';
      input.dataset.start = String(start); input.dataset.end = String(start);
      input.setSelectionRange(0, 0);
      inlineComposition = { input, recorded: true };
    } else inlineComposition = { input, recorded: false };
    logicalSelection = null;
  });
  document.addEventListener('compositionend', (event) => {
    if (!inlineComposition) return;
    updateInlineField(event.target);
    const anchor = captureInlineSelection(event.target);
    inlineComposition = null;
    save();
    render(anchor);
  });
  document.addEventListener('input', (event) => {
    if (event.target.matches('[data-inline]') && byId('spread').contains(event.target)) {
      updateInlineField(event.target);
      return;
    }
    if (event.target.matches('[data-plan-search]')) {
      const position = event.target.selectionStart;
      state.query = event.target.value;
      state.spread = 0;
      render();
      if (isMobile() && document.activeElement === event.target) return;
      byId('plan-search-1').focus();
      try { byId('plan-search-1').setSelectionRange(position, position); } catch { /* Search inputs can omit selection controls. */ }
    }
  });
  document.addEventListener('change', (event) => {
    if (event.target.matches('.schedule-time input')) updateInlineField(event.target);
    if (event.target.dataset.check !== undefined) {
      rememberChange();
      currentPlan().checklist.find((item) => item.id === event.target.dataset.check).checked = event.target.checked;
      save();
    }
  });
  document.addEventListener('focusout', (event) => {
    if (event.target.matches('.schedule-time.is-editing-time input')) finishScheduleTime(event.target);
  });

  byId('manage-close').addEventListener('click', () => byId('manage-dialog').close());
  byId('manage-save').addEventListener('click', () => {
    const plan = store.plans.find(item => item.id === managedPlanId);
    if (!plan) return;
    rememberChange(); plan.title = byId('manage-title').value; plan.status = byId('manage-status').value;
    byId('manage-dialog').close(); finishChange('已更新计划');
  });
  byId('manage-copy').addEventListener('click', () => {
    const plan = store.plans.find(item => item.id === managedPlanId);
    if (!plan) return;
    rememberChange(); const copy = clone(plan); copy.id = uid(); copy.title += ' · 副本'; copy.createdAt = copy.updatedAt = Date.now();
    delete copy.copiedFrom;
    copy.breaks = Object.fromEntries(Object.entries(copy.breaks || {}).map(([key, offsets]) => [key.replace(`plan/${plan.id}/`, `plan/${copy.id}/`), offsets]));
    store.plans.push(copy); byId('manage-dialog').close(); finishChange('已复制计划');
  });
  byId('writing-form').addEventListener('submit', commitWriting);
  byId('writing-cancel').addEventListener('click', () => byId('writing-dialog').close());
  byId('confirm-cancel').addEventListener('click', () => byId('confirm-dialog').close());
  byId('confirm-done').addEventListener('click', () => { byId('confirm-dialog').close(); pendingConfirm?.(); pendingConfirm = null; });
  byId('mobile-close').addEventListener('click', () => options.onClose?.());
  byId('back-button').addEventListener('click', backToIndex);
  byId('previous-page').addEventListener('click', () => { if (!byId('previous-page').disabled) turn(() => state.spread--, -1); });
  byId('next-page').addEventListener('click', () => { if (!byId('next-page').disabled) turn(() => state.spread++); });
  byId('open-book').addEventListener('click', () => { state.closed = false; state.planId = null; state.spread = 0; state.query = ''; state.trash = false; render(); });
  byId('thumb-toggle').addEventListener('click', () => { state.thumbs = !state.thumbs; render(); });
  byId('photo-input').addEventListener('change', (event) => uploadPhotos(Array.from(event.target.files)));

  const annotationCanvas = byId('annotation-canvas');
  const activePointers = new Map();
  let strokePointer = null;
  let pan = { x: 0, y: 0, zoom: 1 };
  function layoutAnnotation() {
    byId('annotation-undo').textContent = isMobile() ? '撤销' : '↶';
    byId('annotation-redo').textContent = isMobile() ? '重做' : '↷';
    const wrap = byId('annotation-image-wrap');
    const tools = document.querySelector('.annotation-tools');
    const textTool = tools.querySelector('[data-tool="text"]');
    const rectangle = tools.querySelector('[data-tool="rectangle"]');
    const color = byId('annotation-color');
    if (isMobile()) {
      byId('annotation-dialog').insertBefore(tools, document.querySelector('.annotation-foot'));
      textTool.before(rectangle);
      byId('annotation-undo').before(color);
    } else {
      wrap.prepend(tools);
      textTool.after(rectangle);
      byId('annotation-redo').after(color);
    }
    activePointers.clear();
    strokePointer = null;
    pan = { x: 0, y: 0, zoom: 1 };
    wrap.style.transform = '';
  }
  function cancelStroke() {
    strokePointer = null;
    if (!annotation) return;
    annotation.stroke = null;
    drawAnnotation();
  }
  function moveAnnotation(previous, next) {
    const wrap = byId('annotation-image-wrap');
    const stage = wrap.parentElement.getBoundingClientRect();
    const center = points => ({
      x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
      y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
    });
    const distance = ([a, b]) => Math.hypot(b.x - a.x, b.y - a.y);
    const old = center(previous), now = center(next);
    const zoom = next.length === 2 ? Math.min(4, Math.max(1, pan.zoom * distance(next) / Math.max(1, distance(previous)))) : pan.zoom;
    const ratio = zoom / pan.zoom;
    const clamp = (n, extent) => Math.max(-extent, Math.min(extent, n));
    const x = clamp(now.x - old.x + pan.x * ratio + (old.x - stage.left - stage.width / 2) * (1 - ratio), Math.max(0, (wrap.offsetWidth * zoom - stage.width) / 2));
    const y = clamp(now.y - old.y + pan.y * ratio + (old.y - stage.top - stage.height / 2) * (1 - ratio), Math.max(0, (wrap.offsetHeight * zoom - stage.height) / 2));
    pan = { x, y, zoom };
    wrap.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  }
  function startPointer(event) {
    if (!annotation || event.button !== 0 || event.target.closest('.annotation-tools')) return;
    const onImage = event.target === annotationCanvas;
    if (!onImage && !isMobile()) return;
    const id = event.pointerId;
    activePointers.set(id, { x: event.clientX, y: event.clientY });
    if (event.isTrusted) event.target.setPointerCapture?.(id);
    if (activePointers.size > 1) { cancelStroke(); return; }
    if (!event.isPrimary || annotation.tool === 'pan' || !onImage) return;
    strokePointer = id;
    annotation.stroke = { type: annotation.tool, color: byId('annotation-color').value, points: [annotationPoint(event)] };
  }
  function movePointer(event) {
    if (!annotation || !activePointers.has(event.pointerId)) return;
    const previous = [...activePointers.values()];
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (isMobile() && (annotation.tool === 'pan' || activePointers.size > 1)) {
      if (activePointers.size <= 2) moveAnnotation(previous, [...activePointers.values()]);
      return;
    }
    if (!annotation.stroke || strokePointer !== event.pointerId || annotation.tool === 'text') return;
    const point = annotationPoint(event);
    if (annotation.stroke.type === 'pen') annotation.stroke.points.push(point);
    else annotation.stroke.points[1] = point;
    drawAnnotation();
  }
  function finishStroke(event) {
    activePointers.delete(event.pointerId);
    if (!annotation?.stroke || event.pointerId !== strokePointer) return;
    strokePointer = null;
    const stroke = annotation.stroke;
    annotation.stroke = null;
    if (stroke.type === 'text') {
      annotation.textPoint = stroke.points[0];
      byId('annotation-text-entry').hidden = false;
      byId('annotation-text').value = '';
      syncWritingViewport();
      byId('annotation-text').focus();
      return;
    }
    if (stroke.points.length > 1) {
      const last = annotationPoint(event);
      if (stroke.type === 'crop') {
        const first = stroke.points[0];
        const width = Math.abs(last.x - first.x), height = Math.abs(last.y - first.y);
        if (width > .01 && height > .01) {
          annotationChange(); annotation.crop = { x: Math.min(first.x, last.x), y: Math.min(first.y, last.y), width, height };
        }
      } else {
        annotationChange();
        if (stroke.type === 'pen') stroke.points.push(last);
        else stroke.points[1] = last;
        annotation.items.push(stroke);
      }
      saveAnnotationDraft();
    }
    drawAnnotation();
  }
  const stage = byId('annotation-stage');
  stage.addEventListener('pointerdown', startPointer);
  stage.addEventListener('pointermove', movePointer);
  stage.addEventListener('pointerup', finishStroke);
  for (const type of ['pointercancel', 'lostpointercapture']) stage.addEventListener(type, event => {
    if (!activePointers.delete(event.pointerId)) return;
    if (event.pointerId === strokePointer) cancelStroke();
  });
  byId('annotation-text-add').addEventListener('click', () => {
    const text = byId('annotation-text').value.trim();
    if (text && annotation?.textPoint) {
      annotationChange();
      annotation.items.push({ type: 'text', color: byId('annotation-color').value, ...annotation.textPoint, text });
      saveAnnotationDraft(); drawAnnotation();
    }
    byId('annotation-text-entry').hidden = true;
  });
  byId('annotation-undo').addEventListener('click', () => {
    if (!annotation?.undo.length) return;
    annotation.redo.push(annotationSnapshot()); Object.assign(annotation, annotation.undo.pop()); saveAnnotationDraft(); drawAnnotation();
  });
  byId('annotation-redo').addEventListener('click', () => {
    if (!annotation?.redo.length) return;
    annotation.undo.push(annotationSnapshot()); Object.assign(annotation, annotation.redo.pop()); saveAnnotationDraft(); drawAnnotation();
  });
  byId('annotation-rotate').addEventListener('click', () => { annotationChange(); annotation.rotation = (annotation.rotation + 1) % 4; saveAnnotationDraft(); drawAnnotation(); });
  byId('annotation-uncrop').addEventListener('click', () => { annotationChange(); annotation.crop = null; saveAnnotationDraft(); drawAnnotation(); });
  byId('annotation-clear').addEventListener('click', () => { annotationChange(); annotation.items = []; saveAnnotationDraft(); drawAnnotation(); });
  byId('annotation-cancel').addEventListener('click', () => closeAnnotation(false));
  byId('annotation-done').addEventListener('click', () => closeAnnotation(true));
  byId('annotation-dialog').addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!byId('annotation-text-entry').hidden) { byId('annotation-text-entry').hidden = true; return; }
    confirmAction('结束图片批注', '完成会保存本次批注，取消可继续编辑。也可使用图片右上方的取消按钮放弃本次修改。', () => void closeAnnotation(true));
    byId('confirm-done').textContent = '完成批注';
    byId('confirm-cancel').textContent = '继续编辑';
  });

  function shiftBreaks(key, start, end, delta) {
    const plan = currentPlan();
    if (!plan.breaks?.[key]) return;
    plan.breaks[key] = [...new Set(plan.breaks[key].filter(offset => offset <= start || offset >= end).map(offset => (offset > start || start === end && offset === start) ? Math.max(start, offset + delta) : offset))].sort((a, b) => a - b);
  }

  function toggleBreak(input, anchor = captureInlineSelection(input)) {
    if (!anchor) return;
    rememberChange(anchor);
    const plan = currentPlan();
    plan.breaks ||= {};
    const offsets = plan.breaks[anchor.key] || [];
    plan.breaks[anchor.key] = offsets.includes(anchor.start) ? offsets.filter(offset => offset !== anchor.start) : [...offsets, anchor.start].sort((a, b) => a - b);
    save(); render(anchor);
    toast(offsets.includes(anchor.start) ? '手动分页已取消' : '已从光标处开始新页', true);
  }
  document.addEventListener('contextmenu', event => {
    const input = event.target;
    if (!input.matches('textarea[data-inline]')) return;
    event.preventDefault(); breakTarget = input;
    byId('break-dialog').showModal();
  });
  byId('break-apply').addEventListener('click', () => { byId('break-dialog').close(); toggleBreak(breakTarget); });
  byId('break-cancel').addEventListener('click', () => byId('break-dialog').close());

  function showLogicalSelection(input, start, end) {
    const low = Math.min(start, end), high = Math.max(start, end);
    logicalSelection = { key: input.dataset.inlineKey, scope: input.dataset.inline, target: input.dataset.target, field: input.dataset.field, anchor: start, focus: end };
    const pages = makePlanPages(currentPlan());
    const template = document.createElement('template');
    const index = pages.findIndex(page => {
      template.innerHTML = page.content;
      return [...template.content.querySelectorAll('textarea[data-inline]')].some(field => field.dataset.inlineKey === logicalSelection.key && Number(field.dataset.start) <= end && Number(field.dataset.end) >= end);
    });
    if (index >= 0) state.spread = spreadFor(index);
    render({ planId: state.planId, key: logicalSelection.key, start: end, end, pageId: pages[index]?.id });
    byId('spread').querySelectorAll('textarea[data-inline]').forEach(field => {
      if (field.dataset.inlineKey !== logicalSelection.key) return;
      const offset = Number(field.dataset.start);
      field.setSelectionRange(Math.max(0, low - offset), Math.min(field.value.length, Math.max(0, high - offset)));
      field.classList.toggle('logical-selected', high > offset && low < offset + field.value.length);
    });
  }
  function selectedTarget() {
    if (!logicalSelection) return null;
    const plan = currentPlan();
    return logicalSelection.scope === 'plan' ? plan : plan[logicalSelection.scope].find(item => item.id === logicalSelection.target);
  }
  function replaceLogicalSelection(text) {
    const target = selectedTarget();
    if (!target) return;
    const selection = logicalSelection;
    const start = Math.min(selection.anchor, selection.focus), end = Math.max(selection.anchor, selection.focus);
    rememberChange({ planId: state.planId, key: selection.key, start, end });
    const before = target[selection.field];
    target[selection.field] = before.slice(0, start) + text + before.slice(end);
    shiftBreaks(selection.key, start, end, text.length - (end - start));
    logicalSelection = null;
    save(); render({ planId: state.planId, key: selection.key, start: start + text.length, end: start + text.length });
  }
  for (const eventName of ['copy', 'cut']) document.addEventListener(eventName, event => {
    const target = selectedTarget();
    if (!target || logicalSelection.anchor === logicalSelection.focus) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', target[logicalSelection.field].slice(Math.min(logicalSelection.anchor, logicalSelection.focus), Math.max(logicalSelection.anchor, logicalSelection.focus)));
    if (eventName === 'cut') replaceLogicalSelection('');
  });
  document.addEventListener('paste', event => {
    if (!event.target.matches('input,textarea') && event.clipboardData.files.length && currentSections.includes('参考')) { event.preventDefault(); void uploadPhotos([...event.clipboardData.files]); return; }
    if (selectedTarget()) { event.preventDefault(); replaceLogicalSelection(event.clipboardData.getData('text/plain')); }
  });
  let pointerSelection = null;
  document.addEventListener('pointerdown', event => {
    if (isMobile()) return;
    if (event.target.matches('textarea[data-inline]')) {
      const previous = captureInlineSelection();
      pointerSelection = { key: event.target.dataset.inlineKey, input: event.target, start: event.shiftKey && previous?.key === event.target.dataset.inlineKey ? previous.start : null, crossed: false };
    } else pointerSelection = null;
    if (!event.shiftKey) { logicalSelection = null; byId('spread').querySelectorAll('.logical-selected').forEach(field => field.classList.remove('logical-selected')); }
  });

  // A short-lived text mirror maps pointer positions to the same wrapped lines.
  function pointerOffset(input, event) {
    const rect = input.getBoundingClientRect();
    const style = getComputedStyle(input);
    const mirror = document.createElement('div');
    mirror.style.cssText = `position:fixed;left:0;top:0;visibility:hidden;white-space:pre-wrap;overflow-wrap:anywhere;width:${input.clientWidth}px;font:${style.font};letter-spacing:${style.letterSpacing};line-height:${style.lineHeight};padding:${style.padding};box-sizing:border-box`;
    mirror.textContent = input.value || ' ';
    document.body.append(mirror);
    const text = mirror.firstChild;
    const range = globalThis.document.createRange();
    const scale = rect.width / input.offsetWidth;
    const x = (event.clientX - rect.left) / scale;
    const y = (event.clientY - rect.top) / scale;
    let nearest = 0, distance = Infinity;
    for (let index = 0; index <= input.value.length; index++) {
      range.setStart(text, index); range.setEnd(text, index);
      const position = range.getBoundingClientRect();
      const score = Math.abs(position.top + position.height / 2 - y) * 1000 + Math.abs(position.left - x);
      if (score < distance) { distance = score; nearest = index; }
    }
    mirror.remove();
    return Number(input.dataset.start) + safeTextCut(input.value, nearest);
  }
  document.addEventListener('pointermove', event => {
    if (!pointerSelection || event.buttons !== 1) return;
    if (pointerSelection.start === null) pointerSelection.start = Number(pointerSelection.input.dataset.start) + pointerSelection.input.selectionStart;
    const input = root.elementFromPoint(event.clientX, event.clientY);
    if (!input?.matches('textarea[data-inline]') || input.dataset.inlineKey !== pointerSelection.key || input === pointerSelection.input) return;
    pointerSelection.crossed = true;
    const start = pointerSelection.start, end = pointerOffset(input, event);
    event.preventDefault();
    showLogicalSelection(input, start, end);
  });
  document.addEventListener('pointerup', event => {
    if (pointerSelection && event.shiftKey && event.target.matches('textarea[data-inline]') && pointerSelection.start !== null) {
      const input = event.target;
      showLogicalSelection(input, pointerSelection.start, Number(input.dataset.start) + input.selectionEnd);
    }
    pointerSelection = null;
  });

  document.addEventListener('keydown', (event) => {
    if (event.target.matches('.schedule-time input') && ['Enter', 'Escape'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      finishScheduleTime(event.target, true);
      return;
    }
    if (mobileEditor) {
      if (!mobileEditor.composing && !event.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter' && mobileEditor.control.tagName === 'TEXTAREA') {
        event.preventDefault();
        const caret = mobileEditor.control.selectionStart;
        toggleBreak(null, { planId: state.planId, key: mobileEditor.key, start: caret, end: caret });
        return;
      }
      if (event.key === 'Escape' && !event.isComposing && !mobileEditor.composing) {
        event.preventDefault(); event.stopPropagation(); finishMobileWriting();
      }
      return;
    }
    if (event.defaultPrevented || event.isComposing || inlineComposition || document.querySelector('dialog[open]')) return;
    const input = event.target;
    if (input.matches('textarea[data-inline]')) {
      const target = inlineTarget(input);
      const value = target[input.dataset.field];
      const offset = Number(input.dataset.start);
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); toggleBreak(input); return; }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); showLogicalSelection(input, 0, value.length); return; }
      if (logicalSelection && !event.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        const position = event.key === 'ArrowLeft' ? Math.min(logicalSelection.anchor, logicalSelection.focus) : Math.max(logicalSelection.anchor, logicalSelection.focus);
        const key = logicalSelection.key; logicalSelection = null;
        render({ planId: state.planId, key, start: position, end: position }); return;
      }
      if (logicalSelection && ['Backspace', 'Delete'].includes(event.key)) { event.preventDefault(); replaceLogicalSelection(''); return; }
      if (event.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        const anchor = logicalSelection?.anchor ?? offset + input.selectionStart;
        let focus = logicalSelection?.focus ?? offset + input.selectionEnd;
        const direction = event.key === 'ArrowRight' ? 1 : -1;
        focus = Math.max(0, Math.min(value.length, focus + direction));
        if (focus > 0 && focus < value.length && /[\uDC00-\uDFFF]/.test(value[focus])) focus += direction;
        showLogicalSelection(input, anchor, focus); return;
      }
      if (logicalSelection && event.key.length === 1 && !event.ctrlKey && !event.metaKey) { event.preventDefault(); replaceLogicalSelection(event.key); return; }
      if (!event.shiftKey && ['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete'].includes(event.key) && input.selectionStart === input.selectionEnd) {
        const position = offset + input.selectionStart;
        const backward = event.key === 'ArrowLeft' || event.key === 'Backspace';
        const edge = backward ? input.selectionStart === 0 && position > 0 : input.selectionEnd === input.value.length && position < value.length;
        if (edge) {
          event.preventDefault();
          let destination = position + (backward ? -1 : 1);
          if (destination > 0 && destination < value.length && /[\uDC00-\uDFFF]/.test(value[destination])) destination += backward ? -1 : 1;
          showLogicalSelection(input, position, destination);
          if (event.key === 'Backspace' || event.key === 'Delete') replaceLogicalSelection('');
          else { logicalSelection = null; render({ planId: state.planId, key: input.dataset.inlineKey, start: destination, end: destination }); }
          return;
        }
      }
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && (event.target.matches('[data-inline]') || !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName))) {
      event.preventDefault();
      handleAction(event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (/INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) return;
    if (event.key === 'ArrowLeft') byId('previous-page').click();
    if (event.key === 'ArrowRight') byId('next-page').click();
    if (event.key === 'Escape' && state.thumbs && isMobile()) {
      event.preventDefault(); state.thumbs = false; render(); byId('thumb-toggle').focus();
    } else if (event.key === 'Escape' && currentPlan()) backToIndex();
  });
  byId('spread').addEventListener('dragover', event => {
    if (currentPlan() && currentSections.includes('参考')) event.preventDefault();
  });
  byId('spread').addEventListener('drop', event => {
    if (!currentPlan() || !currentSections.includes('参考')) return;
    event.preventDefault(); void uploadPhotos([...event.dataTransfer.files]);
  });
  options.trackFocusModality?.(document.body, lifecycle.signal);
  const unbindPaper = bindPaperGestures(byId('spread'), delta => { if (mobileEditor || document.querySelector('dialog[open]')) return false; const button = byId(delta > 0 ? 'next-page' : 'previous-page'); if (button.disabled) return false; button.click(); return true; });
  const unbindCorners = bindPaperCorners(byId('spread'), { canStart: canDragPage, start: dragPage, single: isMobile });
  function resizePlanner() {
    if (destroyed) return;
    cancelTurn();
    const changed = lastMobile !== isMobile();
    if (mobileEditor) {
      if (!changed) { syncWritingViewport(); return; }
      finishMobileWriting();
    }
    if (changed || isMobile()) {
      const search = document.activeElement?.matches('[data-plan-search]') ? document.activeElement : null;
      const caret = search?.selectionStart;
      const position = readingPositions.get(state.planId);
      if (changed) state.spread = isMobile() ? state.spread * 2 : Math.floor(state.spread / 2);
      if (changed && annotation) { cancelStroke(); layoutAnnotation(); if (!isMobile() && annotation.tool === 'pan') selectAnnotationTool('pen'); }
      lastMobile = isMobile();
      pageCounts.clear();
      render(position ? { ...position, planId: state.planId } : null);
      if (search) {
        const next = document.querySelector('[data-plan-search]');
        next?.focus({ preventScroll: true });
        next?.setSelectionRange(caret, caret);
      }
    } else { scaleBook(); drawVisibleAnnotations(); }
    if (annotation) drawAnnotation();
  }
  const paperSize = window.ResizeObserver ? new window.ResizeObserver(() => {
    const box = byId('book-viewport');
    if (isMobile() && box.clientHeight && (box.clientWidth !== measuredWidth || box.clientHeight !== measuredHeight)) resizePlanner();
  }) : null;
  paperSize?.observe(byId('book-viewport'));
  mobileQuery?.addEventListener?.('change', resizePlanner, { signal: lifecycle.signal });
  window.addEventListener('resize', resizePlanner, { signal: lifecycle.signal });
  for (const event of ['resize', 'scroll']) window.visualViewport?.addEventListener(event, syncWritingViewport, { signal: lifecycle.signal });
  window.addEventListener('pagehide', save, { signal: lifecycle.signal });
  if (document.fonts?.status === 'loading') document.fonts.ready.then(() => { if (!destroyed) render(); });
  render();
  return {
    async withCapabilities(work) {
      // Let a real IME commit before touching focus, content or pagination.
      if (inlineComposition || mobileEditor?.composing) await new Promise((resolve, reject) => {
        const done = () => { capabilityWaiters.delete(cancel); resolve(); };
        const cancel = () => { root.removeEventListener('compositionend', done); reject(new Error('计划本会话已变化')); };
        capabilityWaiters.add(cancel); root.addEventListener('compositionend', done, { once: true });
      });
      if (destroyed) throw new Error('计划本会话已变化');
      const anchor = captureInlineSelection();
      const wasInert = root.host.inert;
      root.host.inert = true;
      try {
        document.activeElement?.blur();
        await Promise.all([...pendingUploads]);
        if (byId('writing-dialog').open) commitWriting({ preventDefault() {} });
        if (byId('manage-dialog').open) {
          const plan = store.plans.find(item => item.id === managedPlanId);
          if (plan) { plan.title = byId('manage-title').value; plan.status = byId('manage-status').value; await save(); }
          byId('manage-dialog').close();
        }
        if (annotation) await closeAnnotation(true);
        await options.storage.flush();
        return await work();
      } finally {
        root.host.inert = wasInert;
        if (!destroyed) restoreInlineSelection(anchor);
      }
    },
    cancelTurn,
    async prepareNavigation() {
      cancelTurn();
      document.activeElement?.blur();
      if (annotation) { saveAnnotationDraft(); await options.storage.draft(options.draft); }
      await options.storage.flush();
    },
    setStatus(message) { byId('mobile-save-status').textContent = message; },
    refresh() { pageCounts.clear(); render(); },
    showIndex() { finishMobileWriting(); state.thumbs = false; pageCounts.clear(); state.closed = false; state.planId = null; state.spread = 0; state.query = ''; state.trash = false; render(); },
    replace(notebook) { const next = clone(notebook); if (JSON.stringify(store) === JSON.stringify(next)) return; finishMobileWriting(); const anchor = captureInlineSelection(); store = next; savedPlans.clear(); for (const plan of [...store.plans, ...store.trash]) savedPlans.set(plan.id, JSON.stringify({ ...plan, updatedAt: 0 })); if (!currentPlan()) state.planId = null; writingHistory = []; writingFuture = []; render(anchor); },
    setReference(reference) {
      const changed = latestReference?.body !== reference?.body || latestReference?.placeId !== reference?.placeId || latestReference?.localDate !== reference?.localDate;
      latestReference = reference;
      if (changed && currentPlan() && !inlineComposition && !pointerSelection && !annotation && !document.activeElement?.matches('[data-inline]')) render();
    },
    receiveReference(reference, genre, { hour, scope }) {
      pendingReference = { reference, genre };
      byId('reference-summary').innerHTML = `<dl>
        <div><dt>地点与日期</dt><dd>${escapeHtml(reference.location)} · ${escapeHtml(reference.localDate)}</dd></div>
        <div><dt>题材与时刻</dt><dd>${escapeHtml(genre)} · ${String(hour).padStart(2, '0')}:00</dd></div>
        <div><dt>收录范围</dt><dd>${escapeHtml(scope)}</dd></div>
      </dl>`;
      byId('reference-choices').innerHTML = '<button class="new-plan-button" data-reference-new>新建计划并收录</button>' + store.plans.map(plan => `<button class="plan-entry" data-reference-plan="${escapeHtml(plan.id)}">${escapeHtml(plan.title || '未命名拍摄计划')}</button>`).join('');
      byId('reference-dialog').showModal();
    },
    destroy() { paperSize?.disconnect(); mobileEditor?.events.abort(); for (const cancel of capabilityWaiters) cancel(); capabilityWaiters.clear(); clearTimeout(viewTimer); void options.storage.view(Object.fromEntries(readingPositions)).catch(() => {}); destroyed = true; unbindCorners(); unbindPaper(); cancelTurn(); lifecycle.abort(); clearTimeout(toastTimer); root.querySelectorAll('dialog[open]').forEach(dialog => dialog.close()); }
  };
}
