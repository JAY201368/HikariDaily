(() => {
  'use strict';

  const storageKey = 'hikari-shooting-planner-prototype-v1';
  const draftKey = `${storageKey}-annotation`;
  const byId = (id) => document.getElementById(id);
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const uid = () => window.crypto?.randomUUID?.() || `item-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const samplePhoto = 'assets/riverside-film.webp';
  let saveTimer;
  let toastTimer;
  let editor;
  let annotation;
  let pendingConfirm;
  let writingHistory = [];
  let writingFuture = [];
  let forceSaveFailure = false;
  let uploadError = false;
  let store = loadStore();
  const state = { planId: null, spread: 0, query: '', trash: false, closed: false, turning: false, thumbs: false };

  function blankPlan(title = '新的拍摄计划') {
    return {
      id: uid(), title, date: '', location: '', genre: '街拍', intent: '', notes: '',
      schedule: [], checklist: [], photos: [], extraPages: [], createdAt: Date.now(), updatedAt: Date.now(),
    };
  }

  function seedStore() {
    const first = blankPlan('江岸的午后');
    Object.assign(first, {
      id: 'sample-riverside', date: '2026-11-21', location: '上海 · 外滩', genre: '街拍 / 风光',
      intent: '沿着江岸慢慢走，寻找栏杆、行人与远处建筑之间的关系。\n\n让光落在水面上，也给画面留出呼吸的地方。',
      notes: '先找好前景，再等人物走入画面。\n\n路灯可以放在画面左侧，让栏杆把视线带向江面。保留水面上的亮部，把远处建筑留在较轻的灰度里。\n\n同一个位置分别试一张横幅和一张竖幅，回来看空间关系。',
      schedule: [
        { id: 'shot-a', time: '14:30', title: '沿江走一段', detail: '从路灯和栏杆开始，观察前景与天际线的重叠。' },
        { id: 'shot-b', time: '15:20', title: '等一个人走进画面', detail: '固定构图，留出行走的方向。记录不同人物与环境的比例。' },
        { id: 'shot-c', time: '16:10', title: '收集水面的亮光', detail: '换长焦压缩远景，选一小片有层次的水面。' },
      ],
      checklist: [{ label: '相机与备用电池', checked: true }, { label: '35 mm / 85 mm 镜头', checked: true }, { label: '轻便外套与水', checked: false }],
      photos: [{ id: 'reference-a', source: samplePhoto, name: '江岸 · 空间关系', caption: '把路灯作为前景，栏杆引导视线；人物进入左侧步道时按下快门。', annotations: [{ type: 'arrow', color: '#9c5c43', points: [{ x: .22, y: .72 }, { x: .06, y: .71 }] }, { type: 'text', color: '#9c5c43', x: .12, y: .85, text: '等人物走入' }] }],
    });
    const second = blankPlan('秋日街角');
    Object.assign(second, { id: 'sample-street', date: '2026-11-23', location: '上海 · 衡山路', genre: '街拍', intent: '在街角寻找树影和慢下来的行人。用一支定焦镜头走完这段路。', notes: '留意橱窗的倒影与落叶。', checklist: [{ label: '相机与一支定焦镜头', checked: false }] });
    const third = blankPlan('阴天的人像练习');
    Object.assign(third, { id: 'sample-portrait', date: '2026-11-28', location: '地点待定', genre: '人像', intent: '柔和的光，简单的衣服，放松的动作。\n\n练习把注意力留给人物的表情。', checklist: [{ label: '浅色外套', checked: false }, { label: '反光板', checked: false }] });
    return { version: 1, plans: [first, second, third], trash: [] };
  }

  function loadStore() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (saved?.version === 1 && Array.isArray(saved.plans) && Array.isArray(saved.trash)) return saved;
    } catch { /* The initial example stays available when storage is blocked. */ }
    return seedStore();
  }

  function currentPlan() {
    return store.plans.find((plan) => plan.id === state.planId);
  }

  function setSaveStatus(message, error = false) {
    byId('save-status').textContent = message;
    byId('save-status').classList.toggle('error', error);
  }

  function save(immediate = false) {
    clearTimeout(saveTimer);
    setSaveStatus('◌ 正在保存到本机');
    const commit = () => {
      try {
        if (forceSaveFailure) throw new Error('preview');
        localStorage.setItem(storageKey, JSON.stringify(store));
        setSaveStatus('● 已保存到本机');
      } catch {
        setSaveStatus('保存失败 · 点击重试', true);
      }
    };
    if (immediate) commit();
    else saveTimer = setTimeout(commit, 450);
  }

  function rememberChange() {
    byId('toast').hidden = true;
    clearTimeout(toastTimer);
    writingHistory.push(clone(store));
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
    return [plan.title, plan.location, plan.genre, plan.intent, plan.notes, ...plan.schedule.flatMap((entry) => [entry.title, entry.detail]), ...plan.photos.flatMap((photo) => [photo.caption, photo.name, ...photo.annotations.filter((item) => item.type === 'text').map((item) => item.text)]), ...plan.extraPages.map((page) => page.text)].join('\n');
  }

  function matchingPlans() {
    const plans = state.trash ? store.trash : store.plans;
    return plans.filter((plan) => searchableText(plan).toLocaleLowerCase().includes(state.query.toLocaleLowerCase()));
  }

  function page(content, side, number, label, endAction = '') {
    return `<article class="page ${side}" aria-label="${escapeHtml(label)}"><div class="page-body">${content}</div>${endAction}<div class="page-number"><span>${escapeHtml(label)}</span><span>${escapeHtml(number)}</span></div></article>`;
  }

  function indexPages() {
    const plans = matchingPlans();
    const maxSpread = Math.max(0, Math.ceil(plans.length / 4) - 1);
    state.spread = Math.min(state.spread, maxSpread);
    const entries = plans.slice(state.spread * 4, state.spread * 4 + 4);
    const left = `<div class="page-header"><span>HIKARI DAILY</span><span>2026</span></div><h1 class="index-title">拍摄计划本</h1><p class="index-subtitle">PHOTOGRAPHY JOURNAL</p><div class="index-rule"></div><div class="index-month"><b>11</b><span>月的拍摄</span></div><figure class="index-photo"><img src="${samplePhoto}" alt="外滩江岸与远处城市天际线"><figcaption>江岸的午后 · 参考照片</figcaption></figure>`;
    const list = entries.map((plan, index) => {
      const date = dateParts(plan.date);
      const queryText = searchableText(plan);
      const position = queryText.toLocaleLowerCase().indexOf(state.query.toLocaleLowerCase());
      const snippet = state.query && position >= 0 ? queryText.slice(Math.max(0, position - 10), position + 35).replace(/\n/g, ' · ') : '';
      const deleteButton = state.trash ? '' : `<button class="plan-delete" data-delete-plan="${escapeHtml(plan.id)}" aria-label="删除计划 ${escapeHtml(plan.title)}">删除</button>`;
      return `<div class="plan-row"><button class="plan-entry" data-${state.trash ? 'restore' : 'open'}="${escapeHtml(plan.id)}"><span class="plan-date">${escapeHtml(date.day)}<small>${escapeHtml(date.month)}</small></span><span><strong>${highlight(plan.title)}</strong><span class="plan-meta">${escapeHtml(plan.location || '地点待定')} · ${escapeHtml(plan.genre)}</span>${snippet ? `<span class="search-snippet">${highlight(snippet)}</span>` : ''}</span><span class="page-ref">${state.trash ? '恢复' : String(state.spread * 4 + index + 1).padStart(2, '0')}</span></button>${deleteButton}</div>`;
    }).join('');
    const right = `<div class="index-heading-row"><h2>${state.trash ? '回收夹' : '目录'}</h2><button class="small-link" data-action="trash">${state.trash ? '返回全部计划' : '回收夹'}</button></div><label class="search-field"><input id="plan-search" type="search" aria-label="搜索计划、文字与批注" placeholder="搜索计划、文字与批注" value="${escapeHtml(state.query)}"><span aria-hidden="true">⌕</span></label><div class="plan-list">${list || '<div class="empty-page"><h3>这里还没有计划</h3><p>写下一个想去拍摄的地方。</p></div>'}</div>${state.trash ? '' : '<button class="new-plan-button" data-action="new">＋ 新建一份拍摄计划</button>'}<div class="index-bottom"><span>${plans.length} 份${state.trash ? '已删除' : '拍摄'}计划</span><span>${state.query ? '检索标题、正文与文字批注' : '按拍摄日期整理'}</span></div>`;
    return [page(left, 'left', 'I', '拍摄计划本'), page(right, 'right', 'II', '目录')];
  }

  function splitText(text, maxHeight) {
    if (!text) return [''];
    const measure = byId('measure-page');
    const segments = [];
    let remaining = text;
    while (remaining) {
      measure.textContent = remaining;
      if (measure.scrollHeight <= maxHeight) { segments.push(remaining); break; }
      let low = 1;
      let high = remaining.length;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        measure.textContent = remaining.slice(0, middle);
        if (measure.scrollHeight <= maxHeight) low = middle;
        else high = middle - 1;
      }
      let cut = Math.max(1, low);
      const previousBreak = remaining.slice(0, cut).lastIndexOf('\n');
      if (previousBreak > cut * .65) cut = previousBreak + 1;
      segments.push(remaining.slice(0, cut));
      remaining = remaining.slice(cut);
    }
    return segments;
  }

  function measureMarkup(markup) {
    let measure = byId('measure-layout');
    if (!measure) {
      measure = document.createElement('div');
      measure.id = 'measure-layout';
      measure.className = 'page-body layout-measure';
      measure.setAttribute('aria-hidden', 'true');
      document.body.append(measure);
    }
    measure.innerHTML = markup;
    return measure.getBoundingClientRect().height;
  }

  function splitMarkupText(text, renderChunk, maxHeight) {
    const chunks = [];
    let remaining = text;
    while (remaining) {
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
      chunks.push(remaining.slice(0, Math.max(1, low)));
      remaining = remaining.slice(Math.max(1, low));
    }
    return chunks;
  }

  function makeSchedulePages(plan, date) {
    const pages = [];
    const height = 538;
    let body = '';
    const header = () => `<div class="page-header"><span>SHOOTING NOTES</span><span>${escapeHtml(date.month)} · ${escapeHtml(date.day)}</span></div><div class="index-heading-row"><h2 class="section-heading"><button class="inline-edit" data-edit="schedule">${pages.length ? '拍摄安排 · 续' : '拍摄安排'}</button></h2></div>`;
    const flush = () => {
      if (!body) return;
      pages.push({ id: pages.length ? `schedule-${pages.length}` : 'schedule', section: '安排', title: pages.length ? '拍摄安排 · 续' : '拍摄安排', content: header() + body });
      body = '';
    };
    const append = (markup) => {
      if (body && measureMarkup(header() + body + markup) > height) flush();
      body += markup;
    };
    for (const entry of plan.schedule) {
      const normal = `<button class="schedule-entry field-edit" data-edit="schedule"><time>${escapeHtml(entry.time)}</time><span><span class="schedule-title">${highlight(entry.title)}</span><span class="schedule-detail">${highlight(entry.detail)}</span></span></button>`;
      if (measureMarkup(header() + normal) <= height) {
        append(normal);
        continue;
      }
      flush();
      const renderChunk = (text) => `<button class="schedule-entry field-edit" data-edit="schedule"><time>${escapeHtml(entry.time)}</time><span class="schedule-detail">${highlight(text)}</span></button>`;
      const text = `${entry.title}\n${entry.detail}`;
      const chunks = splitMarkupText(text, (chunk) => header() + renderChunk(chunk), height);
      for (const chunk of chunks) { append(renderChunk(chunk)); flush(); }
    }
    if (!plan.schedule.length) {
      body = '<div class="empty-page schedule-empty"><h3>给这次拍摄留一点想象</h3><button data-edit="schedule">＋ 写下第一段安排</button></div>';
    }
    if (plan.checklist.length) {
      const items = plan.checklist.map((item, index) => `<li><input type="checkbox" data-check="${index}" ${item.checked ? 'checked' : ''} aria-label="${escapeHtml(item.label)}"><span>${escapeHtml(item.label)}</span></li>`);
      const checklist = (rows) => `<h2 class="section-heading preparation-heading">出发准备</h2><ul class="checklist">${rows.join('')}</ul>`;
      if (measureMarkup(header() + checklist(items)) <= height) append(checklist(items));
      else {
        flush();
        let rows = [];
        for (const item of items) {
          if (rows.length && measureMarkup(header() + checklist([...rows, item])) > height) {
            append(checklist(rows)); flush(); rows = [];
          }
          rows.push(item);
        }
        if (rows.length) append(checklist(rows));
      }
    }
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
    const introChunks = splitText(plan.intent, 172);
    const date = dateParts(plan.date);
    const intro = `<div class="page-header"><span>拍摄计划</span><span>${escapeHtml(plan.genre)}</span></div><p class="title-date"><button class="inline-edit" data-edit="basic" data-focus="date">${escapeHtml(date.full)}</button></p><h1 class="plan-title"><button class="inline-edit" data-edit="basic" data-focus="title">${escapeHtml(plan.title)}</button></h1><dl class="plan-basics"><div><dt>地点</dt><dd><button class="inline-edit" data-edit="basic" data-focus="location">${escapeHtml(plan.location || '地点待定')}</button></dd></div><div><dt>题材</dt><dd><button class="inline-edit" data-edit="basic" data-focus="genre">${escapeHtml(plan.genre)}</button></dd></div></dl><div class="field-block"><span class="field-label">想拍的画面</span><button class="field-edit" data-edit="intent"><span class="field-text">${highlight(introChunks[0] || '写下这次拍摄的想法……')}</span></button></div><div class="weather-slip"><small>天气引用</small><p>尚未添加该日天气资料</p><small>可在正式组件中收进报纸与手册的建议</small></div>`;
    pages.push({ id: 'overview', section: '概况', title: plan.title, content: intro });
    pages.push(...makeSchedulePages(plan, date));
    introChunks.slice(1).forEach((text, index) => pages.push({ id: `intent-${index}`, section: '概况', title: '拍摄想法 · 续', content: `<h2 class="continuation-title">拍摄想法 · 续</h2><button class="field-edit" data-edit="intent"><span class="text-lines">${highlight(text)}</span></button>` }));
    for (const photo of plan.photos) {
      const annotationMatch = photoAnnotationMatch(photo);
      const captions = splitText(photo.caption, annotationMatch ? 57 : 86);
      const matchHint = annotationMatch ? `<p class="annotation-search-hit">文字批注 · ${highlight(annotationMatchSnippet(annotationMatch))}</p>` : '';
      pages.push({ id: photo.id, section: '参考', title: photo.name || '参考照片', content: `<div class="page-header"><span>VISUAL REFERENCES</span><span>参考资料</span></div><h2 class="section-heading"><button class="inline-edit" data-caption="${escapeHtml(photo.id)}" data-focus="name">${highlight(photo.name || '参考照片')}</button></h2>${matchHint}<figure class="photo-card${annotationMatch ? ' search-match' : ''}"><button class="photo-button" data-annotate="${escapeHtml(photo.id)}" aria-label="批注${escapeHtml(photo.name)}"><img src="${escapeHtml(photo.source)}" alt="${escapeHtml(photo.name)}"><canvas data-photo-canvas="${escapeHtml(photo.id)}" aria-hidden="true"></canvas></button><figcaption class="photo-meta"><span>${photo.annotations.length} 条批注</span><span>点击照片进行批注</span></figcaption></figure><button class="field-edit photo-caption" data-caption="${escapeHtml(photo.id)}" data-focus="text">${highlight(captions[0] || '写下图片说明……')}</button><button class="photo-link" data-annotate="${escapeHtml(photo.id)}">写批注 ↗</button><button class="photo-link" data-remove-photo="${escapeHtml(photo.id)}">移除</button>` });
      captions.slice(1).forEach((text, index) => pages.push({ id: `${photo.id}-caption-${index}`, section: '参考', title: `${photo.name} · 说明续页`, content: `<div class="page-header"><span>参考图说明</span><span>关联原图</span></div><h2 class="continuation-title"><button class="inline-edit" data-caption="${escapeHtml(photo.id)}" data-focus="name">${escapeHtml(photo.name)} · 续</button></h2><button class="field-edit" data-caption="${escapeHtml(photo.id)}" data-focus="text"><span class="text-lines">${highlight(text)}</span></button><button class="photo-link" data-annotate="${escapeHtml(photo.id)}">查看原图与批注 ↗</button>` }));
    }
    if (!plan.photos.length) pages.push({ id: 'empty-reference', section: '参考', title: '参考资料', content: '<div class="page-header"><span>VISUAL REFERENCES</span><span>参考资料</span></div><div class="empty-page"><h3>留一页给喜欢的画面</h3><p>参考照片、构图草图、现场记录</p><button data-action="upload">＋ 贴入第一张图片</button></div>' });
    if (uploadError) pages.push({ id: 'upload-error', section: '参考', title: '图片上传失败', content: '<h2 class="continuation-title">参考资料</h2><div class="status-slip"><p>图片未能读取，已保留插入位置。</p><button data-action="retry-upload">重新选择图片</button></div><div class="empty-page"><h3>图片等待重新读取</h3></div>' });
    if (plan.photos.length && !uploadError) pages.at(-1).endAction = '<button class="page-end-action" data-action="upload">＋ 贴入参考图片</button>';
    splitText(plan.notes, 455).forEach((text, index) => pages.push({ id: `notes-${index}`, section: '笔记', title: index ? '拍摄备注 · 续' : '拍摄备注', content: `<div class="page-header"><span>FIELD NOTES</span><span>拍摄备注</span></div><h2 class="continuation-title">${index ? '拍摄备注 · 续' : '再记几笔'}</h2>${text ? `<button class="field-edit" data-edit="notes"><span class="text-lines">${highlight(text)}</span></button>` : '<div class="empty-page"><h3>想到的，写下来</h3><button data-edit="notes">写下拍摄备注……</button></div>'}` }));
    for (const extra of plan.extraPages) {
      const chunks = splitText(extra.text, 455);
      chunks.forEach((text, index) => pages.push({ id: `${extra.id}-${index}`, section: '笔记', title: extra.title, content: `<div class="page-header"><span>INSERTED PAGE</span><span>手动保留</span></div><h2 class="continuation-title"><button class="inline-edit" data-extra="${escapeHtml(extra.id)}" data-focus="name">${escapeHtml(extra.title)}${index ? ' · 续' : ''}</button></h2>${text ? `<button class="field-edit" data-extra="${escapeHtml(extra.id)}" data-focus="text"><span class="text-lines">${highlight(text)}</span></button>` : `<div class="empty-page"><h3>一张新的资料页</h3><button data-extra="${escapeHtml(extra.id)}" data-focus="text">写下资料内容……</button></div>`}` }));
    }
    return pages;
  }

  function render() {
    const plan = currentPlan();
    byId('book').hidden = state.closed;
    byId('cover').hidden = !state.closed;
    byId('close-book').hidden = state.closed;
    byId('back-button').hidden = !plan || state.closed;
    byId('breadcrumb').textContent = plan ? plan.title : '我的拍摄计划';
    byId('section-tabs').hidden = !plan;
    byId('thumb-toggle').hidden = !plan || state.closed;
    byId('previous-page').hidden = state.closed;
    byId('next-page').hidden = state.closed;
    if (!plan) {
      byId('spread').innerHTML = indexPages().join('');
      byId('section-tabs').innerHTML = '';
      byId('page-counter').textContent = state.closed ? '封面' : '目录';
      byId('previous-page').disabled = state.spread === 0;
      byId('next-page').disabled = (state.spread + 1) * 4 >= matchingPlans().length;
    } else {
      const pages = makePlanPages(plan);
      state.spread = Math.max(0, Math.min(state.spread, Math.ceil(pages.length / 2) - 1));
      const first = state.spread * 2;
      byId('spread').innerHTML = [0, 1].map((offset) => {
        const item = pages[first + offset];
        const isLastPage = first + offset === pages.length - 1;
        const endAction = isLastPage ? '<button class="page-end-action" data-action="add-page">＋ 加一页</button>' : item?.endAction;
        return page(item?.content || '<div class="blank-spread"><p>这一页留给下一次灵感。</p></div>', offset === 0 ? 'left' : 'right', String(first + offset + 1).padStart(2, '0'), item?.title || plan.title, endAction);
      }).join('');
      byId('page-counter').textContent = `${first + 1} – ${Math.min(first + 2, pages.length)} / ${pages.length}`;
      byId('previous-page').disabled = state.spread === 0;
      byId('next-page').disabled = first + 2 >= pages.length;
      const sections = ['概况', '安排', '参考', '笔记'];
      byId('section-tabs').innerHTML = sections.map((section) => `<button data-section="${section}" aria-current="${pages[first]?.section === section || pages[first + 1]?.section === section}">${section}</button>`).join('');
      byId('thumbnail-strip').innerHTML = pages.map((item, index) => `<button class="thumbnail ${Math.floor(index / 2) === state.spread ? 'current' : ''}" data-page="${index}" aria-label="第${index + 1}页，${escapeHtml(item.title)}"><strong>${escapeHtml(item.title)}</strong><i></i><i></i><i></i><i></i><span>${String(index + 1).padStart(2, '0')}</span></button>`).join('');
      drawVisibleAnnotations();
    }
    byId('thumbnail-strip').hidden = !state.thumbs || !plan || state.closed;
    byId('thumb-toggle').setAttribute('aria-expanded', String(state.thumbs));
    scaleBook();
  }

  async function turn(change, direction = 1) {
    if (state.turning) return;
    state.turning = true;
    const old = byId('spread').children[direction > 0 ? 1 : 0]?.cloneNode(true);
    change();
    render();
    if (old && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const leaf = document.createElement('div');
      leaf.className = `turning-leaf${direction < 0 ? ' backward' : ''}`;
      const front = document.createElement('div');
      front.className = 'leaf-front';
      front.append(old);
      const back = document.createElement('div');
      back.className = 'leaf-back';
      const next = byId('spread').children[direction > 0 ? 0 : 1].cloneNode(true);
      back.append(next);
      leaf.append(front, back);
      leaf.setAttribute('aria-hidden', 'true');
      leaf.inert = true;
      leaf.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      byId('book').append(leaf);
      const animation = leaf.animate([{ transform: 'rotateY(0deg)' }, { transform: `rotateY(${direction > 0 ? -180 : 180}deg)` }], { duration: 620, easing: 'cubic-bezier(.25,.6,.3,1)' });
      try { await animation.finished; } catch { /* A closed page can cancel the decorative animation. */ }
      leaf.remove();
    }
    state.turning = false;
  }

  function openPlan(id) {
    turn(() => {
      state.planId = id;
      state.spread = 0;
      state.trash = false;
      const plan = currentPlan();
      if (state.query && plan) {
        const pages = makePlanPages(plan);
        const found = pages.findIndex((item) => item.content.toLocaleLowerCase().includes('<mark>'));
        if (found >= 0) state.spread = Math.floor(found / 2);
      }
    });
  }

  function backToIndex() {
    turn(() => { state.planId = null; state.spread = 0; state.thumbs = false; }, -1);
  }

  function scaleBook() {
    const scale = Math.min(1, (window.innerWidth - 200) / 1035, (window.innerHeight - 144) / 790);
    const bounded = Math.max(.6, scale);
    document.documentElement.style.setProperty('--scale', bounded);
    byId('book-viewport').style.height = `${790 * bounded + (state.thumbs ? 130 * bounded : 0)}px`;
  }

  function field(label, name, value, type = 'text') {
    const input = type === 'textarea' ? `<textarea name="${name}">${escapeHtml(value)}</textarea>` : `<input name="${name}" type="${type}" value="${escapeHtml(value)}">`;
    return `<label class="writing-field"><span>${label}</span>${input}</label>`;
  }

  function startWriting(kind, targetId, focusName) {
    const plan = currentPlan();
    if (!plan && kind !== 'new') return;
    editor = { kind, targetId };
    let fields = '';
    let title = '';
    if (kind === 'new' || kind === 'basic') {
      title = kind === 'new' ? '新建一份拍摄计划' : '这次拍摄';
      fields = field('计划标题', 'title', kind === 'new' ? '' : plan.title) + `<div class="writing-grid">${field('拍摄日期', 'date', kind === 'new' ? '' : plan.date, 'date')}${field('题材', 'genre', kind === 'new' ? '街拍' : plan.genre)}</div>` + field('拍摄地点', 'location', kind === 'new' ? '' : plan.location) + field('想拍的画面', 'intent', kind === 'new' ? '' : plan.intent, 'textarea');
    } else if (kind === 'schedule') {
      title = '安排拍摄时段';
      const rows = plan.schedule.length ? plan.schedule : [{ time: '', title: '', detail: '' }];
      fields = rows.map((item, index) => `<div class="writing-grid">${field('时间', `time-${index}`, item.time, 'time')}${field('拍摄安排', `shot-${index}`, item.title)}</div>${field('画面与操作', `detail-${index}`, item.detail)}`).join('') + '<button type="button" class="small-link" id="add-schedule-row">＋ 再加一个时段</button>';
      editor.rows = rows.length;
    } else if (kind === 'caption') {
      const photo = plan.photos.find((item) => item.id === targetId);
      title = '写下图片说明';
      fields = field('图片名称', 'name', photo.name) + field('图片说明', 'text', photo.caption, 'textarea');
    } else if (kind === 'extra') {
      const extra = plan.extraPages.find((item) => item.id === targetId);
      title = extra.title;
      fields = field('页标题', 'name', extra.title) + field('资料内容', 'text', extra.text, 'textarea');
    } else {
      title = kind === 'notes' ? '再记几笔' : '想拍的画面';
      fields = field(title, 'text', plan[kind], 'textarea');
    }
    byId('writing-title').textContent = title;
    byId('writing-fields').innerHTML = fields;
    byId('writing-dialog').showModal();
    const inputs = [...byId('writing-fields').querySelectorAll('input, textarea')];
    (inputs.find((input) => input.name === focusName) || inputs[0])?.focus();
  }

  function commitWriting(event) {
    event.preventDefault();
    const data = new FormData(byId('writing-form'));
    rememberChange();
    let plan = currentPlan();
    if (editor.kind === 'new') {
      plan = blankPlan(String(data.get('title')).trim() || '未命名拍摄计划');
      store.plans.push(plan);
      state.planId = plan.id;
      state.spread = 0;
      state.query = '';
    }
    if (editor.kind === 'new' || editor.kind === 'basic') {
      for (const key of ['title', 'date', 'location', 'genre', 'intent']) plan[key] = String(data.get(key) || '').trim();
      plan.title ||= '未命名拍摄计划';
      plan.genre ||= '题材待定';
    } else if (editor.kind === 'schedule') {
      plan.schedule = [];
      for (let index = 0; index < editor.rows; index++) {
        const title = String(data.get(`shot-${index}`) || '').trim();
        const detail = String(data.get(`detail-${index}`) || '').trim();
        if (title || detail) plan.schedule.push({ id: uid(), time: String(data.get(`time-${index}`) || ''), title: title || '拍摄安排', detail });
      }
    } else if (editor.kind === 'caption') {
      const photo = plan.photos.find((item) => item.id === editor.targetId);
      photo.name = String(data.get('name') || '参考照片');
      photo.caption = String(data.get('text') || '');
    } else if (editor.kind === 'extra') {
      const extra = plan.extraPages.find((item) => item.id === editor.targetId);
      extra.title = String(data.get('name') || '资料页');
      extra.text = String(data.get('text') || '');
    } else plan[editor.kind] = String(data.get('text') || '');
    byId('writing-dialog').close();
    finishChange('书写已收进计划本');
  }

  function confirmAction(title, copy, action) {
    byId('confirm-title').textContent = title;
    byId('confirm-copy').textContent = copy;
    byId('confirm-done').textContent = title;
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
    turn(() => { state.spread = Math.floor(index / 2); });
    save();
    toast('已加一张资料页，空白页将保留', true);
  }

  function selectPhotos() {
    if (!currentPlan()) return;
    byId('photo-input').value = '';
    byId('photo-input').click();
  }

  async function uploadPhotos(files) {
    const plan = currentPlan();
    if (!plan || !files.length) return;
    rememberChange();
    setSaveStatus(`◌ 正在读取 ${files.length} 张图片`);
    let firstId;
    for (const file of files) {
      try {
        const source = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        await new Promise((resolve, reject) => { const image = new Image(); image.onload = resolve; image.onerror = reject; image.src = source; });
        const photo = { id: uid(), source, name: file.name.replace(/\.[^.]+$/, ''), caption: '', annotations: [] };
        plan.photos.push(photo);
        firstId ||= photo.id;
      } catch { uploadError = true; }
    }
    if (firstId) {
      uploadError = false;
      const pages = makePlanPages(plan);
      state.spread = Math.floor(pages.findIndex((item) => item.id === firstId) / 2);
    }
    finishChange(firstId ? '图片已贴进参考资料' : '图片读取失败，可重新选择');
  }

  function paintAnnotations(canvas, items, imageWidth, imageHeight, contain = false) {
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
    const offsetX = (width - drawWidth) / 2;
    const offsetY = (height - drawHeight) / 2;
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

  function drawVisibleAnnotations() {
    const plan = currentPlan();
    document.querySelectorAll('[data-photo-canvas]').forEach((canvas) => {
      const photo = plan.photos.find((item) => item.id === canvas.dataset.photoCanvas);
      const image = canvas.previousElementSibling;
      const paint = () => paintAnnotations(canvas, photo.annotations, image.naturalWidth, image.naturalHeight, true);
      if (image.complete) requestAnimationFrame(paint);
      else image.addEventListener('load', paint, { once: true });
    });
  }

  function startAnnotation(id) {
    const plan = currentPlan();
    const photo = plan.photos.find((item) => item.id === id);
    annotation = { photoId: id, planId: plan.id, tool: 'pen', items: clone(photo.annotations), undo: [], redo: [], stroke: null, textPoint: null };
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey));
      if (saved?.photoId === id && saved?.planId === plan.id && Array.isArray(saved.items)) {
        annotation.items = saved.items;
        toast('已恢复上次的批注草稿');
      }
    } catch { /* The active editing session works even when draft storage is unavailable. */ }
    byId('annotation-title').textContent = photo.name || '参考照片';
    byId('annotation-image').src = photo.source;
    byId('annotation-image').onload = drawAnnotation;
    byId('annotation-dialog').showModal();
    document.querySelectorAll('[data-tool]').forEach((button) => button.classList.toggle('selected', button.dataset.tool === 'pen'));
    requestAnimationFrame(drawAnnotation);
  }

  function drawAnnotation() {
    if (!annotation) return;
    const image = byId('annotation-image');
    const items = annotation.stroke ? [...annotation.items, annotation.stroke] : annotation.items;
    paintAnnotations(byId('annotation-canvas'), items, image.naturalWidth, image.naturalHeight);
    byId('annotation-undo').disabled = !annotation.undo.length;
    byId('annotation-redo').disabled = !annotation.redo.length;
  }

  function saveAnnotationDraft() {
    try { localStorage.setItem(draftKey, JSON.stringify({ photoId: annotation.photoId, planId: annotation.planId, items: annotation.items })); } catch { byId('annotation-hint').textContent = '批注草稿保留在当前窗口，请完成后保存'; }
  }

  function annotationChange() {
    annotation.undo.push(clone(annotation.items));
    annotation.redo = [];
  }

  function annotationPoint(event) {
    const rect = byId('annotation-canvas').getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }

  function closeAnnotation(commit) {
    if (!annotation) return;
    if (commit) {
      rememberChange();
      const plan = store.plans.find((item) => item.id === annotation.planId);
      const photo = plan?.photos.find((item) => item.id === annotation.photoId);
      if (photo) photo.annotations = clone(annotation.items);
      save();
    }
    try { localStorage.removeItem(draftKey); } catch { /* The current session already holds its state. */ }
    annotation = null;
    byId('annotation-text-entry').hidden = true;
    byId('annotation-dialog').close();
    render();
    if (commit) toast('批注已收进这张照片', true);
  }

  function handleAction(action) {
    if (action === 'new') startWriting('new');
    if (action === 'upload') selectPhotos();
    if (action === 'retry-upload') { uploadError = false; selectPhotos(); }
    if (action === 'add-page') addPage();
    if (action === 'trash') { state.trash = !state.trash; state.spread = 0; state.query = ''; render(); }
    if (action === 'undo' || action === 'redo') {
      const history = action === 'undo' ? writingHistory : writingFuture;
      const destination = action === 'undo' ? writingFuture : writingHistory;
      if (!history.length) { toast(action === 'undo' ? '当前没有可撤销的修改' : '当前没有可重做的修改'); return; }
      destination.push(clone(store));
      store = history.pop();
      if (!currentPlan()) state.planId = null;
      save(); render(); toast(action === 'undo' ? '已撤销上一次修改' : '已重做上一次修改');
    }
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.action) handleAction(button.dataset.action);
    if (button.dataset.open) openPlan(button.dataset.open);
    if (button.dataset.edit) startWriting(button.dataset.edit, undefined, button.dataset.focus);
    if (button.dataset.caption) startWriting('caption', button.dataset.caption, button.dataset.focus);
    if (button.dataset.extra) startWriting('extra', button.dataset.extra, button.dataset.focus);
    if (button.dataset.annotate) startAnnotation(button.dataset.annotate);
    if (button.dataset.deletePlan) {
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
      const target = Math.floor(pages.findIndex((item) => item.section === button.dataset.section) / 2);
      if (target !== state.spread) turn(() => { state.spread = target; }, target > state.spread ? 1 : -1);
    }
    if (button.dataset.page !== undefined) {
      const target = Math.floor(Number(button.dataset.page) / 2);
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
      annotation.tool = button.dataset.tool;
      document.querySelectorAll('[data-tool]').forEach((item) => item.classList.toggle('selected', item === button));
      byId('annotation-hint').textContent = { pen: '按住并拖动画笔', arrow: '拖动确定箭头的方向', text: '点击图片，写入文字批注' }[annotation.tool];
    }
    if (button.dataset.preview) {
      byId('about-dialog').close();
      previewState(button.dataset.preview);
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'plan-search') {
      const position = event.target.selectionStart;
      state.query = event.target.value;
      state.spread = 0;
      render();
      byId('plan-search').focus();
      try { byId('plan-search').setSelectionRange(position, position); } catch { /* Search inputs can omit selection controls. */ }
    }
  });
  document.addEventListener('change', (event) => {
    if (event.target.dataset.check !== undefined) {
      rememberChange();
      currentPlan().checklist[Number(event.target.dataset.check)].checked = event.target.checked;
      save();
    }
  });

  byId('writing-form').addEventListener('submit', commitWriting);
  byId('writing-cancel').addEventListener('click', () => byId('writing-dialog').close());
  byId('writing-fields').addEventListener('click', (event) => {
    if (event.target.id !== 'add-schedule-row') return;
    const index = editor.rows++;
    event.target.insertAdjacentHTML('beforebegin', `<div class="writing-grid">${field('时间', `time-${index}`, '', 'time')}${field('拍摄安排', `shot-${index}`, '')}</div>${field('画面与操作', `detail-${index}`, '')}`);
  });
  byId('confirm-cancel').addEventListener('click', () => byId('confirm-dialog').close());
  byId('confirm-done').addEventListener('click', () => { byId('confirm-dialog').close(); pendingConfirm?.(); pendingConfirm = null; });
  byId('back-button').addEventListener('click', backToIndex);
  byId('brand').addEventListener('click', (event) => { event.preventDefault(); state.closed = false; backToIndex(); });
  byId('previous-page').addEventListener('click', () => { if (!byId('previous-page').disabled) turn(() => state.spread--, -1); });
  byId('next-page').addEventListener('click', () => { if (!byId('next-page').disabled) turn(() => state.spread++); });
  byId('close-book').addEventListener('click', () => { state.closed = true; state.planId = null; state.spread = 0; state.thumbs = false; render(); });
  byId('open-book').addEventListener('click', () => { state.closed = false; state.planId = null; state.spread = 0; state.query = ''; state.trash = false; render(); });
  byId('thumb-toggle').addEventListener('click', () => { state.thumbs = !state.thumbs; render(); });
  byId('save-status').addEventListener('click', () => { forceSaveFailure = false; save(true); });
  byId('about-button').addEventListener('click', () => byId('about-dialog').showModal());
  byId('about-close').addEventListener('click', () => byId('about-dialog').close());
  byId('photo-input').addEventListener('change', (event) => uploadPhotos(Array.from(event.target.files)));
  byId('reset-demo').addEventListener('click', () => {
    byId('about-dialog').close();
    confirmAction('恢复示例内容', '当前浏览器中的原型计划会替换为三份初始示例。', () => { store = seedStore(); state.planId = null; state.query = ''; state.spread = 0; state.trash = false; uploadError = false; forceSaveFailure = false; save(); render(); });
  });

  const annotationCanvas = byId('annotation-canvas');
  annotationCanvas.addEventListener('pointerdown', (event) => {
    if (!annotation) return;
    const point = annotationPoint(event);
    if (annotation.tool === 'text') {
      annotation.textPoint = point;
      byId('annotation-text-entry').hidden = false;
      byId('annotation-text').value = '';
      byId('annotation-text').focus();
      return;
    }
    annotationCanvas.setPointerCapture(event.pointerId);
    annotation.stroke = { type: annotation.tool, color: byId('annotation-color').value, points: [point] };
  });
  annotationCanvas.addEventListener('pointermove', (event) => {
    if (!annotation?.stroke) return;
    const point = annotationPoint(event);
    if (annotation.stroke.type === 'arrow') annotation.stroke.points[1] = point;
    else annotation.stroke.points.push(point);
    drawAnnotation();
  });
  const finishStroke = () => {
    if (!annotation?.stroke) return;
    if (annotation.stroke.points.length > 1) {
      annotationChange();
      annotation.items.push(annotation.stroke);
    }
    annotation.stroke = null;
    saveAnnotationDraft(); drawAnnotation();
  };
  annotationCanvas.addEventListener('pointerup', finishStroke);
  annotationCanvas.addEventListener('pointercancel', finishStroke);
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
    annotation.redo.push(clone(annotation.items)); annotation.items = annotation.undo.pop(); saveAnnotationDraft(); drawAnnotation();
  });
  byId('annotation-redo').addEventListener('click', () => {
    if (!annotation?.redo.length) return;
    annotation.undo.push(clone(annotation.items)); annotation.items = annotation.redo.pop(); saveAnnotationDraft(); drawAnnotation();
  });
  byId('annotation-clear').addEventListener('click', () => { annotationChange(); annotation.items = []; saveAnnotationDraft(); drawAnnotation(); });
  byId('annotation-cancel').addEventListener('click', () => closeAnnotation(false));
  byId('annotation-done').addEventListener('click', () => closeAnnotation(true));
  byId('annotation-dialog').addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!byId('annotation-text-entry').hidden) { byId('annotation-text-entry').hidden = true; return; }
    closeAnnotation(false);
  });

  function previewState(kind) {
    if (kind === 'empty') {
      rememberChange();
      const plan = blankPlan('新的拍摄计划');
      store.plans.push(plan); state.planId = plan.id; state.spread = 0; state.closed = false; save(); render();
    }
    if (kind === 'long') {
      if (!currentPlan()) state.planId = store.plans[0]?.id;
      if (!currentPlan()) { const plan = blankPlan('长文续页示例'); store.plans.push(plan); state.planId = plan.id; }
      rememberChange();
      currentPlan().notes = Array.from({ length: 12 }, (_, index) => `第${index + 1}段拍摄记录\n沿着江岸慢慢观察，先确定前景与远景的关系，再等待人物进入画面。把栏杆留在画面边缘，用水面的亮光连接不同层次。每一次改变机位，都记录下构图和光线的变化。`).join('\n\n');
      const pages = makePlanPages(currentPlan());
      state.spread = Math.floor(pages.findIndex((item) => item.id === 'notes-0') / 2);
      state.closed = false; save(); render(); toast('长文已自动接续到固定纸页');
    }
    if (kind === 'save-error') { forceSaveFailure = true; save(true); toast('保存失败状态预览，点击右下角可重试'); }
    if (kind === 'upload-error') {
      if (!currentPlan()) state.planId = store.plans[0]?.id;
      if (!currentPlan()) return;
      uploadError = true;
      state.spread = Math.floor(makePlanPages(currentPlan()).findIndex((item) => item.id === 'upload-error') / 2);
      state.closed = false; render();
    }
  }

  document.addEventListener('keydown', (event) => {
    if (document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      handleAction(event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (event.key === 'ArrowLeft') byId('previous-page').click();
    if (event.key === 'ArrowRight') byId('next-page').click();
    if (event.key === 'Escape' && currentPlan()) backToIndex();
  });
  window.addEventListener('resize', () => { scaleBook(); drawVisibleAnnotations(); if (annotation) drawAnnotation(); });
  window.addEventListener('pagehide', () => { clearTimeout(saveTimer); if (!forceSaveFailure) { try { localStorage.setItem(storageKey, JSON.stringify(store)); } catch { /* The last confirmed browser copy remains available. */ } } });
  document.fonts?.ready.then(render);
  render();
})();
