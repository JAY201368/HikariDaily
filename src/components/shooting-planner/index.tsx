'use client';
/**
 * 文件作用：提供计划本的 React 宿主，协调打开收回、浏览器与账户存储、账户切换和日刊内容收录。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/index.tsx 将计划本挂载到日刊界面。
 * - 下游依赖：用 template、public/planner/planner.css 和 runtime 初始化 Shadow DOM，storage 和 capabilities 管理会话，account、cover-motion 及 components/shared 协调身份、焦点和物件动效。
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { AUTH_NAVIGATION, ACCOUNT_DELETED } from '../account/navigation';
import { emptyPlannerSync, useWorkspaceAccount } from '../account/account';
import { activePeer, dockLift, forgetPeer, liftedCover, objectMotion, preparePeerDock, registerPeer, requestPeer, travelBookCover } from '../shared/peer-objects';
import { trackFocusModality } from '../shared/focus-modality';
import { lockModalPage, unlockModalPage } from '../shared/modal-lock';
import type { Genre } from '@/domain/types';
import { GenreSchema } from '@/domain/schemas';
import { genreNames } from '../../content/journal/genres';
import type { ReadableJournal } from '@/shared/journal-read';
import type { Reference } from '@/domain/planner';
import { shanghaiIso } from '@/domain/time';
import { PlannerStorage, localGet, localPut, type LocalRecord } from './storage';
import { registerPlannerCapabilities } from './capabilities';
import type { PlannerRuntime } from './runtime.js';
import { turnPlannerCover } from './cover-motion';
import './shell.css';

type Props = { journal: ReadableJournal | null; hour: number | null; genre: Genre; localOnly?: boolean };
export function ShootingPlanner({ journal, hour, genre, localOnly = false }: Props) {
  const { owner, registerPlannerSync } = useWorkspaceAccount();
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<ShadowRoot | null>(null);
  const runtime = useRef<PlannerRuntime | null>(null);
  const storage = useRef<PlannerStorage | null>(null);
  const pendingReference = useRef<Parameters<PlannerRuntime['receiveReference']> | null>(null);
  const holder = useRef(Symbol('planner-reader'));
  const [enabledOwner, setEnabledOwner] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState('正在载入本机计划');
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [remoteChanged, setRemoteChanged] = useState(false);
  const ownerRef = useRef(owner?.id);
  useLayoutEffect(() => { ownerRef.current = owner?.id; }, [owner?.id]);
  const [guestCount, setGuestCount] = useState(0);
  const scope = owner && enabledOwner === owner.id ? owner.id : null;
  // Account sync still starts in the background. Guest photos, editor code
  // and the Shadow DOM can wait until there is intent to use the notebook.
  const [requested, setRequested] = useState(false);
  const initialize = requested || scope !== null;

  useEffect(() => {
    const prepare = (event: Event) => (event as CustomEvent).detail.waitUntil(runtime.current?.prepareNavigation() ?? Promise.resolve());
    const deleted = (event: Event) => { if ((event as CustomEvent).detail.ownerId === ownerRef.current) { runtime.current?.destroy(); runtime.current = null; const current = storage.current; current?.destroy(); (event as CustomEvent).detail.waitUntil(current?.flush() ?? Promise.resolve()); storage.current = null; } };
    window.addEventListener(AUTH_NAVIGATION, prepare); window.addEventListener(ACCOUNT_DELETED, deleted);
    return () => { window.removeEventListener(AUTH_NAVIGATION, prepare); window.removeEventListener(ACCOUNT_DELETED, deleted); };
  }, []);

  useLayoutEffect(() => {
    let disposed = false;
    let loadFailed = false;
    let unregisterCapabilities = () => {};
    runtime.current?.destroy(); runtime.current = null;
    storage.current?.destroy(); storage.current = null;
    if (!initialize || !host.current) return;
    root.current ||= host.current.attachShadow({ mode: 'open' });
    root.current.replaceChildren();
    const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = '/planner/planner.css';
    const loaded = new Promise<void>((resolve, reject) => { link.onload = () => resolve(); link.onerror = () => reject(new Error('计划本样式读取失败，请重试')); });
    root.current.append(link);
    const session = new PlannerStorage(scope);
    storage.current = session;
    const online = () => void session.retry();
    const focus = () => void session.checkForUpdates();
    session.onRemoteChange = () => { if (!disposed) setRemoteChanged(true); };
    window.addEventListener('focus', focus);
    const refreshTimer = window.setInterval(() => { if (document.visibilityState === 'visible' && dialog.current?.open) focus(); }, 30000);
    window.addEventListener('online', online);
    session.onStatus = (text, error = false) => { if (disposed) return; if (error) loadFailed = true; setMessage(text); setFailed(error); };
    queueMicrotask(() => { if (!disposed) { setReady(false); setRemoteChanged(false); setMessage('正在载入计划'); setFailed(false); } });
    void (async () => {
      try {
        const [notebook, draft, view, { mountPlanner }, { plannerHtml }] = await Promise.all([
          session.load(), session.draft(), session.view(), import('./runtime.js'), import('./template'), loaded,
        ]);
        if (disposed || storage.current !== session) return;
        const content = document.createElement('div');
        content.innerHTML = plannerHtml;
        root.current!.append(content);
        const controller = mountPlanner(root.current!, { trackFocusModality, notebook, draft, view, storage: session, onClose: () => requestPeer(null), onStatus: session.onStatus });
        runtime.current = controller;
        unregisterCapabilities = registerPlannerCapabilities(session, controller);
        setReady(true);
        if (!loadFailed) session.onStatus(scope ? '账户计划 · 已载入本机副本' : '本机计划 · 自动保存到此浏览器');
        if (pendingReference.current && dialog.current?.open) { controller.receiveReference(...pendingReference.current); pendingReference.current = null; }
        void session.sync();
      } catch (error) { session.onStatus((error as Error).message, true); }
    })();
    return () => { disposed = true; unregisterCapabilities(); window.removeEventListener('online', online); window.removeEventListener('focus', focus); window.clearInterval(refreshTimer); runtime.current?.destroy(); runtime.current = null; session.destroy(); };
  }, [initialize, scope, reload, owner?.id]);

  useLayoutEffect(() => {
    if (!ready || !dialog.current?.open) return;
    runtime.current?.refresh();
    if (dialog.current.dataset.phase === 'reading' && !root.current?.querySelector('dialog[open]')) {
      root.current?.querySelector<HTMLElement>(window.matchMedia('(max-width: 767px)').matches ? '.index-heading-row h2' : '.search-field input')?.focus({ preventScroll: true });
    }
  }, [ready]);

  useEffect(() => {
    let disposed = false;
    if (!owner) return;
    void localGet<boolean>('settings', `sync:${owner.id}`).then(enabled => { if (!disposed && enabled) setEnabledOwner(owner.id); });
    return () => { disposed = true; };
  }, [owner]);

  useEffect(() => {
    const reader = dialog.current!;
    const lock = holder.current;
    let trigger: HTMLElement | null = null;
    let disposed = false;
    const cover = () => root.current?.getElementById('cover');
    const book = () => root.current?.getElementById('book');
    async function open(opener: HTMLElement | null, immediate: boolean) {
      if (disposed) return;
      setRequested(true);
      preparePeerDock();
      trigger = opener?.matches('.planner-pull') ? opener : document.querySelector('.planner-pull');
      lockModalPage(lock);
      reader.dataset.phase = 'extracting';
      let raised: ReturnType<typeof liftedCover> | undefined;
      if (trigger) {
        const lift = dockLift(trigger);
        await objectMotion(trigger, [{ transform: lift.pose }, { transform: lift.raised }], 220, immediate);
        trigger.style.transform = lift.raised; raised = liftedCover(trigger); trigger.style.visibility = 'hidden';
      }
      if (disposed) return;
      root.current?.getElementById('book-scene')?.classList.add('cover-in-motion');
      if (!reader.open) reader.showModal();
      runtime.current?.showIndex();
      const jacket = cover(), paper = book();
      if (jacket && paper) {
        reader.dataset.phase = 'travelling';
        paper.inert = true;
        jacket.hidden = false; paper.style.opacity = '0';
        if (raised) await travelBookCover(jacket, raised, true, immediate || activePeer() !== 'planner');
        reader.dataset.phase = 'opening';
        paper.style.opacity = '';
        await turnPlannerCover(jacket, paper, true, immediate || activePeer() !== 'planner');
        paper.inert = false;
      }
      root.current?.getElementById('book-scene')?.classList.remove('cover-in-motion');
      reader.dataset.phase = 'reading';
      root.current?.querySelector<HTMLElement>(window.matchMedia('(max-width: 767px)').matches ? '.index-heading-row h2' : '.search-field input')?.focus({ preventScroll: true });
      if (pendingReference.current && runtime.current) { runtime.current.receiveReference(...pendingReference.current); pendingReference.current = null; }
    }
    async function close(immediate: boolean) {
      runtime.current?.cancelTurn();
      reader.dataset.phase = 'closing';
      const jacket = cover(), paper = book();
      root.current?.getElementById('book-scene')?.classList.add('cover-in-motion');
      if (jacket && paper && reader.open) {
        paper.inert = true;
        await turnPlannerCover(jacket, paper, false, immediate);
        paper.style.opacity = '0';
        const target = document.querySelector<HTMLElement>('.planner-pull');
        if (target) {
          target.style.transform = '';
          const lift = dockLift(target); target.style.transform = lift.raised;
          await travelBookCover(jacket, liftedCover(target), false, immediate);
          reader.close(); target.style.visibility = '';
          await objectMotion(target, [{ transform: lift.raised }, { transform: lift.pose }], 220, immediate);
          target.style.transform = '';
        }
        jacket.hidden = true; paper.style.opacity = ''; paper.style.clipPath = ''; paper.inert = false;
      }
      reader.close(); root.current?.getElementById('book-scene')?.classList.remove('cover-in-motion'); unlockModalPage(lock);
      if (trigger?.isConnected) { trigger.style.transform = ''; trigger.style.visibility = ''; trigger.focus({ preventScroll: true }); }
      else document.querySelector<HTMLButtonElement>('.planner-pull')?.focus({ preventScroll: true });
    }
    const unregister = registerPeer('planner', { open, close });
    const click = (event: MouseEvent) => {
      const target = (event.target as Element).closest<HTMLElement>('[data-peer="planner"]');
      if (target) requestPeer('planner', target);
    };
    const warm = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-peer="planner"],[data-collect-planner]')) setRequested(true);
    };
    document.addEventListener('pointerover', warm);
    document.addEventListener('focusin', warm);
    document.addEventListener('pointerdown', warm);
    document.addEventListener('click', click);
    const observer = new MutationObserver(() => {
      if (!reader.open) return;
      const dock = document.querySelector<HTMLElement>('.planner-pull');
      if (dock) dock.style.visibility = 'hidden';
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      disposed = true; observer.disconnect(); unregister(); forgetPeer('planner');
      document.removeEventListener('pointerover', warm);
      document.removeEventListener('focusin', warm);
      document.removeEventListener('pointerdown', warm);
      document.removeEventListener('click', click);
      reader.close(); unlockModalPage(lock);
    };
  }, []);

  useEffect(() => () => registerPlannerSync(emptyPlannerSync), [registerPlannerSync]);

  useEffect(() => {
    async function refreshGuestCount() {
      try {
        await storage.current?.flush();
        const guest = await localGet<LocalRecord>('notebooks', 'guest');
        setGuestCount((guest?.notebook.plans.length ?? 0) + (guest?.notebook.trash.length ?? 0));
        setSyncMessage('');
      } catch (error) { setSyncMessage((error as Error).message); }
    }
    async function enableSync(importLocal: boolean) {
      if (!owner || busy) return;
      const ownerId = owner.id;
      setBusy(true); setSyncMessage('');
      const session = new PlannerStorage(ownerId);
      try {
        await storage.current?.flush();
        await storage.current?.sync();
        await session.load();
        if (importLocal) await session.importGuest();
        await session.flush();
        if (ownerRef.current !== ownerId) return;
        await localPut('settings', `sync:${ownerId}`, true);
        setEnabledOwner(ownerId); setReload(value => value + 1);
      } catch (error) { setSyncMessage((error as Error).message); }
      finally { session.destroy(); setBusy(false); }
    }
    async function disableSync() {
      if (!scope || busy) return;
      setBusy(true); setSyncMessage('');
      try {
        await storage.current?.flush();
        if (ownerRef.current !== scope) return;
        await localPut('settings', `sync:${scope}`, false);
        setEnabledOwner(null);
      } catch (error) { setSyncMessage((error as Error).message); }
      finally { setBusy(false); }
    }
    registerPlannerSync({ ready: true, enabled: Boolean(scope), guestCount, busy, message: syncMessage, enableSync, disableSync, refreshGuestCount });
  }, [owner, scope, guestCount, busy, syncMessage, registerPlannerSync]);
  async function retryOrMerge() {
    try {
      if (!ready) { setReload(value => value + 1); return; }
      if (message.includes('另一')) {
        const notebook = await storage.current!.merge(); runtime.current?.replace(notebook);
      } else await storage.current?.retry();
    } catch (error) { setFailed(true); setMessage((error as Error).message); }
  }
  const makeReference = useCallback((selectedGenre = genre) => {
    if (!journal) return null;
    const { location, localDate, projectedAt, weather, contentGeneratedAt } = journal;
    const selectedHour = hour ?? Number(shanghaiIso(projectedAt).slice(11, 13));
    const { interpretation } = weather;
    const chapter = journal.body.editorial?.chapters[selectedGenre];
    const reading = interpretation.genres[selectedGenre];
    const body = [
      interpretation.weatherLine,
      ...interpretation.hours[selectedHour].sentences,
      reading.when, reading.line,
      ...interpretation.risks.map(risk => risk.text),
      interpretation.dataNote,
      chapter?.lead,
      ...(chapter?.sections.flatMap(section => [section.heading, ...section.paragraphs]) ?? []),
      chapter && [chapter.film.type, chapter.film.sensitivity, chapter.film.note].join(' · '),
    ].filter(Boolean).join('\n\n');
    const sources: Reference['sources'] = weather.sources.map(source => ({
      name: source.provider,
      kind: source.kind === 'astronomical' ? '天文计算' : source.kind === 'forecast' ? '预报' : '观测',
      fetchedAt: source.fetchedAt,
      status: source.status,
    }));
    sources.push({ name: '逐光摄影分析', kind: '摄影推断', fetchedAt: projectedAt, status: '已生成' });
    if (chapter) sources.push({ name: `逐光日刊 · ${genreNames[selectedGenre]}专栏`, kind: '摄影建议', fetchedAt: contentGeneratedAt, status: '已出版' });
    const reference: Reference = {
      id: crypto.randomUUID(), label: `${location.name} · ${selectedHour}时 · ${genreNames[selectedGenre]}建议`,
      location: location.name, placeId: location.id, localDate, generatedAt: projectedAt, body, sources,
    };
    return { reference, hour: selectedHour, advice: chapter ? '规则建议与 AI 专栏' : '规则建议' };
  }, [genre, hour, journal]);
  const collectReference = useCallback((selectedGenre: Genre, origin: 'handbook' | 'device') => {
    const result = makeReference(selectedGenre);
    if (!result) return;
    const { reference, hour, advice } = result;
    const title = genreNames[selectedGenre];
    const summary = origin === 'device' ? '当前天气与所选小时光线摘要' : '日刊天气与光线摘要';
    pendingReference.current = [reference, title, { hour, scope: `${summary} · ${title}${advice} · 数据出处` }];
    requestPeer('planner');
    if (activePeer() === 'planner' && dialog.current?.open && runtime.current) { runtime.current.receiveReference(...pendingReference.current); pendingReference.current = null; }
  }, [makeReference]);
  useEffect(() => {
    if (ready) runtime.current?.setReference(makeReference()?.reference ?? null);
  }, [ready, makeReference]);
  useEffect(() => {
    const collect = (event: MouseEvent) => {
      const button = event.target instanceof Element && event.target.closest<HTMLElement>('[data-collect-planner]');
      if (!button) return;
      const selected = GenreSchema.safeParse(button.dataset.collectPlanner);
      collectReference(selected.success ? selected.data : genre, selected.success ? 'handbook' : 'device');
    };
    document.addEventListener('click', collect);
    return () => document.removeEventListener('click', collect);
  }, [collectReference, genre]);
  const visibleMessage = !localOnly && !owner && message === '本机计划 · 自动保存到此浏览器' ? '未登录，计划保存到本地' : message;
  useLayoutEffect(() => { runtime.current?.setStatus(visibleMessage); }, [ready, visibleMessage]);
  function closeOnGlassClick(event: ReactMouseEvent<HTMLDialogElement>) {
    if (window.matchMedia('(max-width: 767px)').matches || root.current?.querySelector('dialog[open]')) return;
    const path = event.nativeEvent.composedPath();
    const scene = root.current?.querySelector('.book-scene');
    const statuses = event.currentTarget.querySelectorAll('.shooting-storage-status');
    if ((scene && path.includes(scene)) || Array.from(statuses).some(status => path.includes(status))) return;
    requestPeer(null);
  }
  return <>
    {!journal && <div className="planner-entry-actions">
      <button className="text-button" data-peer="planner">打开拍摄计划本 ↗</button>
    </div>}
    <dialog ref={dialog} className="shooting-reader" aria-label="拍摄计划本" onClick={closeOnGlassClick} onCancel={event => { event.preventDefault(); requestPeer(null); }}>
      {!ready && <button className="shooting-loading-close" onClick={() => requestPeer(null)}>收回包中 ×</button>}
      <p className={`shooting-storage-status${failed ? ' error' : ''}`} role="status">{visibleMessage}{failed && <button onClick={() => void retryOrMerge()}>{message.includes('另一') ? '保留两份并合并' : '重试'}</button>}</p>
      {remoteChanged && <p className="shooting-storage-status">另一处有更新 <button onClick={() => void storage.current?.flush().then(() => { setRemoteChanged(false); setReload(value => value + 1); }).catch(error => { setFailed(true); setMessage(error.message); })}>载入最新计划</button></p>}
      <div ref={host} className="shooting-reader-host" hidden={!ready} />
    </dialog>
  </>;
}
