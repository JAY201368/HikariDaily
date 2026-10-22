"use client";
import { useEffect, useRef } from "react";
import type { Briefing, Genre, RecommendedWindow } from "../../domain/types";
import { Notes, Windows, range } from "../briefing";
import { Epilogue, JourneyRun } from "../journey";
import styles from "./handbook.module.css";
const genres = ["landscape", "portrait", "street"] as const;
const labels = { landscape: "风光", portrait: "人像", street: "街拍" };
function WindowPreview({ windows }: {
    windows: RecommendedWindow[];
}) {
    return windows.length ? <ol className={styles.windows}>{windows.map(w => <li key={`${w.start}-${w.end}`}><strong>{range(w)} · {{ past: "已过", current: "进行中", future: "将来" }[w.status]}</strong><p>{w.reasons[0]}</p><details><summary>全部依据与限制</summary><Notes items={w.reasons.slice(1)}/><Notes items={w.limitations}/><p>依据来源：{w.sourceIds.join("、") || "暂无气象依据"}</p></details></li>)}</ol> : <p>没有符合条件的窗口；请阅读限制与替代方向。</p>;
}
export function Handbook({ briefing: b, genre, onSelectGenre }: {
    briefing: Briefing;
    genre: Genre;
    onSelectGenre: (genre: Genre) => void;
}) {
    const reader = useRef<HTMLDivElement>(null);
    const swipeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (swipeTimer.current) clearTimeout(swipeTimer.current); }, []);
    useEffect(() => { const el = reader.current; if (el && window.matchMedia("(max-width:48rem)").matches)
        el.scrollTo({ left: genres.indexOf(genre) * el.clientWidth, behavior: "instant" }); }, [genre]);
    return <section className={styles.handbook} id="handbook" aria-labelledby="advice-heading"><header className={styles.heading}><div><p>03 / 逐光 · 随身丛书</p><h2 id="advice-heading">三题材摄影建议</h2><p>当前题材：{labels[genre]}。建议属于当天，不随所选小时改写。</p></div><div className={styles.cover} data-decoration="book-cover" aria-hidden="true"><small>逐光 · 随身丛书 01</small><strong>外拍<br />手册</strong><span>读懂天气<br />把判断带到现场</span><svg viewBox="0 0 300 110"><path d="M15 88H285M48 88V57H83V88M102 88V25H131V88M155 88V45H185V88M208 88V12H233V88M15 98H285"/><circle cx="75" cy="23" r="14"/></svg><small>风光 / 人像 / 街拍</small></div></header>
 <nav aria-label="摄影题材" className={styles.nav}><button type="button" aria-label="上一题材" disabled={genre === "landscape"} onClick={() => onSelectGenre(genres[Math.max(0, genres.indexOf(genre) - 1)])}>←</button>{genres.map(g => <button type="button" key={g} aria-pressed={genre === g} onClick={() => onSelectGenre(g)}>{labels[g]}</button>)}<button type="button" aria-label="下一题材" disabled={genre === "street"} onClick={() => onSelectGenre(genres[Math.min(2, genres.indexOf(genre) + 1)])}>→</button></nav><p className={styles.swipe}>手机可横向滑动切换题材，也可用上方按钮；每页可自然向下阅读。</p>
 <div className={styles.readerHome} data-reader-home><div className={styles.reader} data-book-reader ref={reader} onScroll={e => {
    const el = e.currentTarget;
    if (!window.matchMedia("(max-width:48rem)").matches) return;
    if (swipeTimer.current) clearTimeout(swipeTimer.current);
    swipeTimer.current = setTimeout(() => {
      const scene = el.closest<HTMLElement>("article")?.dataset.scene;
      if (scene === "measuring" || el.inert || el.closest("[inert]")) return;
      const index = Math.round(el.scrollLeft / el.clientWidth);
      if (index >= 0 && index < 3 && genres[index] !== genre) onSelectGenre(genres[index]);
    }, 100);
 }}>
 {genres.map((g, index) => { const a = b.advice[g], active = g === genre; return <section key={g} className={styles.spread} data-active={active} data-genre={g} inert={!active} aria-hidden={!active} aria-labelledby={active ? `advice-${g}` : undefined}><div className={styles.page}><div className={styles.running}><span>逐光 / 外拍手册</span><span>{b.localDate}</span></div><div className={styles.genre}><b>0{index + 1}</b><h3 id={active ? `advice-${g}` : undefined}>{labels[g]}<small>{g.toUpperCase()}</small></h3></div><h4>何时拍</h4><p className={styles.timing}>{a.timing}</p><h4>尚未结束的主推荐</h4><WindowPreview windows={a.recommendedWindows}/><details><summary>全天窗口（含已过时段）</summary><Windows windows={a.allWindows}/></details><h4>光线如何</h4><p>{a.light}</p><footer>当天建议 · 现场判断<span>{String(index * 2 + 1).padStart(2, "0")}</span></footer></div><div className={styles.page}><div className={styles.running}><span>看光的方法</span><span>FIELD NOTES</span></div><figure className={styles.diagram}><svg viewBox="0 0 370 190" aria-hidden="true"><path d={g === "landscape" ? "M20 150H350M40 150V120H70V150M270 150V100H300V150M40 150Q185-45 330 150" : g === "portrait" ? "M180 100V150M180 120L145 140M180 120L215 140M170 150L155 175M190 150L205 175M280 55L210 85M280 75L220 110" : "M25 20V150H345M65 20V115H130V20M180 20V90H235V20M130 115L220 165H160L65 115M235 90L340 145H300L180 90"}/><circle cx={g === "portrait" ? 180 : 300} cy={g === "portrait" ? 75 : 60} r={g === "portrait" ? 25 : 18}/></svg><figcaption>条件性关系示意，非现场机位或完整光路验证。</figcaption></figure><h4>画面机会</h4><Notes items={a.opportunities}/><h4>限制与替代方向</h4><Notes items={a.limitations}/><Notes items={a.alternatives}/><div className={styles.film}><span aria-hidden="true">{g === "street" ? "B&W" : "COLOR"}<b>FILM</b></span><div><h4>胶片氛围参考</h4><strong>{a.film.type} · {a.film.sensitivity}</strong><p>{a.film.reason}</p><p>{a.film.caveat}</p></div></div><footer>通用胶片类别 · 无商品推荐<span>{String(index * 2 + 2).padStart(2, "0")}</span></footer></div></section>; })}
 </div></div>
 <JourneyRun kind="slip"/><Epilogue/><div className={styles.slipHome} data-slip-home><aside data-loose-slip className={styles.slip} aria-labelledby="future-slip-heading"><p>逐 光 日 刊 · 预 留 纸 单</p><h3 id="future-slip-heading">把下一份天气留给明天。</h3><dl><div><dt>未来渠道</dt><dd>微信订阅号 · 摘要与对应地点网页入口</dd></div><div><dt>关注地点</dt><dd>{b.location.name}</dd></div><div><dt>未来时段</dt><dd>每日 07:00 或 12:00 · 北京时间</dd></div></dl><strong>第二阶段预留</strong><p>这里仅说明未来能力，不收集微信身份，不保存订阅设置，不创建订阅或发送消息。</p></aside></div>
 </section>;
}
