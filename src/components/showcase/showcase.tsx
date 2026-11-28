'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import './showcase.css';

type Exhibit = 'journey' | 'handbook' | 'planner';
const titles: Record<Exhibit, string> = {
  journey: '日报折叠与随身仪表交互', handbook: '摄影手册翻页交互', planner: '拍摄计划本编辑与图片批注',
};
const sampleImprint = '上海 · 2026.11.16 · 人工合成样刊';

function ExhibitFrame({ kind, register, enabled }: { enabled: boolean; kind: Exhibit; register: (kind: Exhibit, node: HTMLIFrameElement | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const bind = useCallback((node: HTMLIFrameElement | null) => { frame.current = node; register(kind, node); }, [kind, register]);
  useEffect(() => {
    const node = box.current!;
    const resize = new ResizeObserver(([entry]) => node.style.setProperty('--exhibit-scale', String(entry.contentRect.width / 1440)));
    resize.observe(node);
    const loaded = (event: MessageEvent) => {
      if (event.origin === location.origin && event.source === frame.current?.contentWindow && event.data?.channel === 'hikari-showcase' && event.data.type === 'ready') {
        setReady(true); setFailed(false);
      }
    };
    window.addEventListener('message', loaded);
    frame.current?.contentWindow?.postMessage({channel:'hikari-showcase',type:'request-ready'},location.origin);
    return () => { resize.disconnect(); window.removeEventListener('message', loaded); };
  }, []);
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setFailed(true), 20000);
    return () => window.clearTimeout(timer);
  }, [ready, attempt]);
  return <div ref={box} className={`exhibit-frame exhibit-${kind}`} data-ready={ready}>
    {/* Native product screenshots are the loading and no-script surface. */}
    <div className="exhibit-poster" role="img" aria-label={titles[kind]} style={{backgroundImage: `url(/showcase/${kind}.webp)`}} />
    {enabled && <iframe key={attempt} ref={bind} src={`/showcase/demo?view=${kind}`} title={titles[kind]} loading={kind === 'journey' ? 'eager' : 'lazy'} tabIndex={0} />}
    {!ready && <div className="exhibit-status" role="status">
      <span>{failed ? '交互内容载入失败' : '正在载入交互内容'}</span>
      {failed && <button onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>重新载入 ↻</button>}
    </div>}
  </div>;
}

const mobileQuery = '(max-width: 767px)';
function subscribeWidth(update: () => void) {
  const query = matchMedia(mobileQuery);
  query.addEventListener('change', update);
  return () => query.removeEventListener('change', update);
}

const boards = {
  journey: {
    title: '摄影天气日报', context: sampleImprint,
    alt: '手机日报头版的报头与分段时间轴',
    intro: '沿三轨时间轴比对光线、天色和拍摄机会。点开候选时段，再读总编手记与晚霞图。',
    cta: '翻阅样刊', url: '/showcase/demo?view=journey',
  },
  bag: {
    title: '随身摄影包', context: '四格仪表读数 · 24 小时表盘',
    alt: '手机摄影包的皮革包面、四格读数与圆形表盘',
    intro: '在报尾轻收折报，打开摄影包。拨动表盘外圈选时，点读数格或器材查看这一小时的详情。',
    cta: '打开摄影包', url: '/showcase/demo?view=journey#instruments',
  },
  handbook: {
    title: '外拍手册', context: '风光 · 人像 · 街拍',
    alt: '手机外拍手册的深蓝书脊、单页专栏与受光图',
    intro: '从书底选题材，在纸面中部横扫翻页。每篇专栏都有候选时段、受光图与胶片装填建议。',
    cta: '翻开外拍手册', url: '/showcase/demo?view=handbook',
  },
  planner: {
    title: '拍摄计划本', context: '概况 · 安排 · 参考 · 笔记',
    alt: '手机计划本的彩色便签和「江边的午后」单页计划',
    intro: '从目录打开「江边的午后」，点纸面就地书写，也可给参考照片做批注。刷新会恢复示例。',
    cta: '打开示例计划本', url: '/showcase/demo?view=planner',
  },
};
function PortraitBoard({ kind }: { kind: keyof typeof boards }) {
  const board = boards[kind];
  const Heading = kind === 'journey' ? 'h1' : 'h2';
  return <div className={`portrait-board portrait-${kind}`}>
    <Heading>{board.title}</Heading><p className="portrait-imprint">{board.context}</p>
    <p className="portrait-description">{board.intro}</p>
    <a href={board.url}>{board.cta} →</a>
    <figure role="img" aria-label={board.alt} style={{backgroundImage: `url(/showcase/mobile-${kind}.webp)`}} />
  </div>;
}

const motionQuery = '(prefers-reduced-motion: reduce)';
function subscribeMotion(update: () => void) {
  const media = matchMedia(motionQuery);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

export function Showcase() {
  const journey = useRef<HTMLElement>(null);
  const frames = useRef<Partial<Record<Exhibit, HTMLIFrameElement>>>({});
  const mobile = useSyncExternalStore(subscribeWidth, () => matchMedia(mobileQuery).matches, () => false);
  // Server markup supplies posters only. A phone never requests a desktop frame, even before hydration.
  const desktopFrames = useSyncExternalStore(subscribeWidth, () => !matchMedia(mobileQuery).matches, () => false);
  const systemReduced = useSyncExternalStore(subscribeMotion, () => matchMedia(motionQuery).matches, () => false);
  const [motionOverride, setMotionOverride] = useState<boolean | null>(null);
  const reduced = motionOverride ?? systemReduced;
  const [inBag, setInBag] = useState(false);
  const [staticBag, setStaticBag] = useState(false);
  const register = useCallback((kind: Exhibit, frame: HTMLIFrameElement | null) => {
    if (frame) frames.current[kind] = frame;
    else delete frames.current[kind];
  }, []);
  const post = useCallback((kind: Exhibit, message: object) => {
    frames.current[kind]?.contentWindow?.postMessage({ channel: 'hikari-showcase', ...message }, location.origin);
  }, []);

  useEffect(() => {
    if (mobile) return;
    let animation = 0;
    function update() {
      const node = journey.current!;
      const available = Math.max(1, node.offsetHeight - innerHeight + 64);
      const fraction = Math.max(0, Math.min(1, (64 - node.getBoundingClientRect().top) / available));
      const progress = reduced ? (staticBag ? .46 : 0) : fraction * .46;
      setInBag(progress > .34);
      post('journey', { type: 'progress', value: progress });
    }
    const schedule = () => { cancelAnimationFrame(animation); animation = requestAnimationFrame(update); };
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.data?.channel !== 'hikari-showcase') return;
      const kind = (Object.keys(frames.current) as Exhibit[]).find(key => frames.current[key]?.contentWindow === event.source);
      if (!kind) return;
      if (event.data.type === 'wheel' && Number.isFinite(event.data.delta)) window.scrollBy({ top: Math.max(-1000, Math.min(1000, event.data.delta)), behavior: 'instant' });
      if (event.data.type === 'ready') { post(kind, { type: 'motion', reduced }); update(); }
    };
    window.addEventListener('message', receive);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    for (const kind of Object.keys(frames.current) as Exhibit[]) post(kind, { type: 'motion', reduced });
    update();
    return () => { cancelAnimationFrame(animation); window.removeEventListener('message', receive); window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); };
  }, [mobile, post, reduced, staticBag]);

  function showScene(bag: boolean) {
    const node = journey.current!;
    if (reduced) setStaticBag(bag);
    const top = node.offsetTop - 64 + (bag && !reduced ? node.offsetHeight - innerHeight + 64 : 0);
    window.scrollTo({ top, behavior: 'instant' });
  }

  return <div className="showcase" data-reduced={reduced}>
    <noscript><style>{`.showcase-journey{height:auto}.showcase-sticky{position:relative}.showcase .exhibit-status,.showcase iframe,.showcase button,.journey-instruction{display:none}`}</style></noscript>
    <a className="showcase-skip" href="#handbook-showcase">跳到摄影手册</a>
    <header className="showcase-header">
      <a className="showcase-wordmark" href="#daily-showcase">逐光日刊 <span>HIKARI DAILY</span></a>
      <nav aria-label="展示章节">
        <a href="#daily-showcase" onClick={event => { if (!mobile) { event.preventDefault(); showScene(false); } }}>日报</a>
        <a href="#bag-showcase" onClick={event => { if (!mobile) { event.preventDefault(); showScene(true); } }}>背包</a>
        <a href="#handbook-showcase">手册</a>
        <a href="#planner-showcase">计划本</a>
        <a href="#edition-showcase">出刊</a>
      </nav>
      <a className="showcase-enter" href="/">打开应用 →</a>
    </header>

    <main>
      <section ref={journey} id="daily-showcase" className="showcase-journey" aria-label="日报与摄影背包">
        <PortraitBoard kind="journey" />
        {!mobile && <div className="showcase-sticky">
          <div className="exhibit-heading">
            <h1>{inBag ? '随身仪表' : '摄影天气日报'}</h1>
            <p>{inBag ? '拨针选时 · 点击物件' : sampleImprint}</p>
          </div>
          <ExhibitFrame kind="journey" register={register} enabled={desktopFrames} />
          <div className="journey-controls">
            <div className="scene-buttons" aria-label="切换物件场景">
              <button aria-pressed={!inBag} onClick={() => showScene(false)}>日报</button>
              <span aria-hidden="true">—</span>
              <button aria-pressed={inBag} onClick={() => showScene(true)}>背包</button>
            </div>
            <span className="journey-instruction">{inBag ? '点器材看读数，点封面取书' : '继续下滑，整版缩小后沿两道折痕入包 ↓'}</span>
            <button className="motion-preference" aria-pressed={reduced} onClick={() => { setStaticBag(inBag); setMotionOverride(!reduced); }}>{reduced ? '开启动效' : '减少动态'}</button>
          </div>
        </div>}
      </section>
      <section id="bag-showcase"><PortraitBoard kind="bag" /></section>

      <section id="handbook-showcase" className="showcase-chapter">
        <PortraitBoard kind="handbook" />
        {!mobile && <>
        <div className="chapter-heading">
          <div><h2>外拍手册</h2><p className="chapter-context">风光 · 人像 · 街拍</p></div>
          <p>从候选时段和受光图读到胶片装填。<br />点章签换题材，在纸页上滚动翻动对开。</p>
        </div>
        <div className="chapter-surface"><ExhibitFrame kind="handbook" register={register} enabled={desktopFrames} /></div>
        <div className="chapter-footnote"><button onClick={() => post('handbook', { type: 'open-handbook' })}>翻开手册 →</button></div></>}
      </section>

      <section id="planner-showcase" className="showcase-chapter showcase-planner">
        <PortraitBoard kind="planner" />
        {!mobile && <>
        <div className="chapter-heading">
          <div><h2>拍摄计划本</h2><p className="chapter-context">概况 · 安排 · 参考 · 笔记</p></div>
          <p>从目录打开「江边的午后」。<br />直接写在纸上，或给参考图做批注。</p>
        </div>
        <div className="chapter-surface"><ExhibitFrame kind="planner" register={register} enabled={desktopFrames} /></div></>}
      </section>

      <section id="edition-showcase" className="showcase-edition" aria-labelledby="showcase-edition-title">
        <div className="edition-heading">
          <h2 id="showcase-edition-title">日刊如何出刊</h2>
          <p>北京时间 08:00 晨刊、14:00 午刊。站点统一生成，同一地点的读者共享同一期。</p>
        </div>
        <dl className="edition-notes">
          <div><dt>LangGraph 后端</dt><dd>用有状态的图组织地点搜索、并行天气取数和简报分析，明确每一步的输入、分支与汇合。</dd></div>
          <div><dt>天气与摄影计算</dt><dd>多源预报与太阳几何共同支撑三轨时间轴、拍摄时段与晚霞图，数据来源与缺项可查。</dd></div>
          <div><dt>模型撰稿与出版</dt><dd>站点调用模型服务拟定主线，撰写并审校总编手记和三篇题材专栏。头版通过校验即可出刊，待补印的章节可单独更新。</dd></div>
        </dl>
      </section>
    </main>
    <footer className="showcase-footer"><div>逐光日刊 <span>HikariDaily</span></div><a href="/">选择地点，打开今天的日报 →</a><a href="#daily-showcase">回到报纸 ↑</a></footer>
  </div>;
}
