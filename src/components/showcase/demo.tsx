'use client';

import { useEffect, useMemo, useRef } from 'react';
import { showcaseBriefing, showcaseJournal } from '@/content/showcase/journal';
import { shanghaiHourOf } from '@/shared/journal-schedule';
import { pageHtml } from '../prototype-frontend/adapter';
import { mountPrototype } from '../prototype-frontend/runtime';
import { requestPeer } from '../prototype-frontend/peer-objects';
import { DemoPlanner } from './demo-planner';
import './demo.css';

export type DemoView = 'journey' | 'handbook' | 'planner';

const issueHour = shanghaiHourOf(showcaseJournal.projectedAt);

export function ShowcaseDemo({ view, showcaseHref = '/showcase' }: { view: DemoView; showcaseHref?: string }) {
  const bar = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const html = useMemo(() => view === 'planner' ? '' : pageHtml(showcaseBriefing, issueHour, null, showcaseJournal), [view]);
  useEffect(() => {
    document.body.classList.add('showcase-demo');
    document.body.dataset.showcaseView = view;
    document.body.classList.toggle('standalone-demo', window.parent === window);
    const abort = new AbortController();
    let runtime: ReturnType<typeof mountPrototype> | undefined;
    if (view !== 'planner') {
      host.current!.innerHTML = html;
      runtime = mountPrototype(showcaseBriefing, issueHour, 0, () => {}, () => {}, null, null, showcaseJournal);
      if (runtime.isStatic()) document.getElementById('stage')!.dataset.progress = '0';
    }
    if (window.parent === window) {
      const reader = document.getElementById('peer-reader');
      if (reader && bar.current) reader.prepend(bar.current.cloneNode(true));
      if (location.hash === '#instruments' && matchMedia('(max-width: 767px)').matches)
        document.getElementById('instruments')?.scrollIntoView({ block: 'start' });
    }
    const send = (message: object) => { if (window.parent !== window) window.parent.postMessage({ channel: 'hikari-showcase', ...message }, location.origin); };
    let progress = 0;
    function position(value: number) {
      progress = Math.max(0, Math.min(.46, value));
      if (!runtime || document.querySelector('dialog[open]')) return;
      const journey = document.getElementById('journey')!;
      if (runtime.isStatic()) {
        const section = document.getElementById(progress < .22 ? 'newspaper' : 'instruments')!;
        // Scroll this frame only. scrollIntoView would also pull its parent back to the journey.
        window.scrollTo({ top: scrollY + section.getBoundingClientRect().top, behavior: 'instant' });
        document.getElementById('stage')!.dataset.progress = String(progress);
      } else {
        const bagTop = journey.offsetTop + Number(journey.dataset.readingDistance) * .46;
        window.scrollTo({ top: bagTop * progress / .46, behavior: 'instant' });
      }
    }
    function reportReady() {
      const ready = view === 'planner' ? document.querySelector('.demo-planner-inline .shooting-reader-host[data-ready="true"]')
        : view === 'handbook' ? document.querySelector('#peer-reader[data-phase="reading"]') : runtime;
      if (ready) send({type: 'ready'});
    }
    window.addEventListener('message', event => {
      if (event.origin !== location.origin || event.source !== window.parent || event.data?.channel !== 'hikari-showcase') return;
      if (event.data.type === 'request-ready') reportReady();
      if (event.data.type === 'progress' && Number.isFinite(event.data.value)) position(event.data.value);
      if (event.data.type === 'motion' && typeof event.data.reduced === 'boolean') {
        document.body.dataset.showcaseMotion = event.data.reduced ? 'reduced' : 'full';
        if (runtime && runtime.isStatic() !== event.data.reduced) {
          document.getElementById('motion-toggle')?.click(); position(progress);
        }
      }
      if (event.data.type === 'open-handbook') requestPeer('handbook', document.querySelector<HTMLElement>('.handbook-pull'));
    }, { signal: abort.signal });
    window.addEventListener('wheel', event => {
      // Preserve native book turns, editing and dialog scrolling inside each exhibit.
      if (event.ctrlKey || event.defaultPrevented) return;
      const dialog = document.querySelector('dialog[open]');
      if (dialog && !(view === 'handbook' && dialog.id === 'peer-reader')) return;
      if (event.composedPath().some(node => node instanceof Element && node.matches('input,textarea,select,.annotation-dialog,.thumbnail-strip'))) return;
      if (window.parent === window) return;
      event.preventDefault();
      send({ type: 'wheel', delta: event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1) });
    }, { passive: false, signal: abort.signal });
    const reading = view === 'handbook' ? new MutationObserver(() => {
      if (document.querySelector('#peer-reader[data-phase="reading"]')) { reportReady(); reading?.disconnect(); }
    }) : null;
    if (reading) {
      reading.observe(document.getElementById('peer-reader')!, {attributes: true, attributeFilter: ['data-phase']});
      requestPeer('handbook', document.querySelector<HTMLElement>('.handbook-pull'), true);
    }
    if (view === 'planner') window.addEventListener('hikari:showcase-planner-ready', reportReady, { signal: abort.signal });
    reportReady();
    return () => {
      abort.abort(); reading?.disconnect(); runtime?.destroy(); document.body.classList.remove('showcase-demo', 'standalone-demo'); delete document.body.dataset.showcaseView; delete document.body.dataset.showcaseMotion;
    };
  }, [html, view]);

  const sampleBar = <header ref={bar} className="demo-sample-bar"><a href={showcaseHref}>← 返回展示页</a><span>上海 · 人工合成样刊</span></header>;
  if (view === 'planner') return <>{sampleBar}<DemoPlanner inline /></>;
  return <>{sampleBar}
    <button id="motion-toggle" className="sr-only" type="button" aria-pressed="false">减少动态</button>
    <div className="showcase-sample-label">上海 · 人工合成样刊</div>
    <div ref={host} data-frontend="prototype" dangerouslySetInnerHTML={{ __html: html }} />
    <DemoPlanner />
  </>;
}
