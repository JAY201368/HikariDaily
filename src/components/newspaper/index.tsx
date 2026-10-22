import Image from "next/image";
import type { Briefing, Genre } from "../../domain/types";
import { Notes, range, stamp, time } from "../briefing";
import styles from "./newspaper.module.css";
const genres = { landscape: "风光", portrait: "人像", street: "街拍" } as const;
export function Newspaper({ briefing: b }: {
    briefing: Briefing;
}) {
    const t = b.summary.temperatureRange;
    return <div className={styles.paper} id="newspaper">
    <div className={styles.masthead}><p>摄影天气专刊<strong>{b.location.name}</strong><small>{b.location.granularity === "city" ? "城市级地点" : "区县级地点"} · 模型格网，非现场实测</small></p><div className={styles.title}>逐光日刊<span>THE HIKARI DAILY · 读天空，再出发</span></div><p className={styles.sun}>傍晚的片刻<strong>{time(b.solar.sunset)}</strong><small>日落 · 北京时间</small></p></div>
    <div className={styles.dateline}><span>{b.localDate} · 00:00–次日00:00</span><span>生成时间 {stamp(b.generatedAt)}</span><b>{{ ready: "数据可用", partial: "部分数据可用", stale: "使用允许范围内的旧数据", unavailable: "气象数据不可用" }[b.state]}</b></div>
    <section className={styles.headline} aria-labelledby="overview-heading"><p className={styles.eyebrow}>01 / 今日提要</p><h2 id="overview-heading">当天概览</h2><h3 className={b.summary.headline.length > 80 ? styles.longHeadline : undefined}>{b.summary.headline}</h3><p>{b.location.name} · {b.location.administrativePath.join(" / ")}</p><p>{b.location.granularity === "city" ? "城市级地点，天气代表模型格网，不能视为区县精确天气。" : "区县级地点选择，天气仍代表模型格网，非当地站点实测。"}</p><span>{b.localDate} · {{ ready: "数据可用", partial: "部分数据可用", stale: "使用允许范围内的旧数据", unavailable: "气象数据不可用" }[b.state]}</span></section>
    <div className={styles.columns}>
      <section className={styles.story}><figure><Image unoptimized src="/textures/riverside-film.webp" alt="江岸与云层的黑白氛围参考" width="640" height="360"/><figcaption>氛围参考图，非所选地点实况或预测画面；素材仅供本地评审。</figcaption></figure><h3>主要变化</h3><Notes items={b.summary.changes.slice(0, 2)}/>{b.summary.changes.length > 2 && <details><summary>全部主要变化（{b.summary.changes.length}）</summary><Notes items={b.summary.changes.slice(2)}/></details>}<h3>机会与限制</h3><Notes items={b.summary.opportunities.slice(0, 1)}/>{b.summary.opportunities.length > 1 && <details><summary>更多拍摄机会</summary><Notes items={b.summary.opportunities.slice(1)}/></details>}<Notes items={b.summary.limitations}/></section>
      <section><h3 className={styles.columnTitle}>天气与出发</h3><p className={styles.temperature}>{t.min ?? "暂无"}<span>—</span>{t.max ?? "暂无"}<small>°C</small></p><p>温度覆盖 {t.coveredHours} / {t.totalHours} 小时</p><h3 className={styles.columnTitle}>三种拍法</h3><dl>{(Object.keys(genres) as Genre[]).map(g => <div key={g}><dt>{genres[g]}</dt><dd>{b.advice[g].recommendedWindows.length ? b.advice[g].recommendedWindows.map(w => range(w)).join("、") : "暂无优先窗口"}</dd></div>)}</dl><a href="#handbook">翻开当天手册 →</a></section>
      <section><h3 className={styles.columnTitle}>逐时摘录</h3><table><thead><tr><th>时</th><th>°C</th><th>云%</th><th>雨mm</th></tr></thead><tbody>{[6, 9, 12, 14, 16, 18, 21, 23].map(i => <tr key={i}><th>{String(i).padStart(2, "0")}</th><td>{b.hours[i].weather.temperature.value ?? "暂无"}</td><td>{b.hours[i].weather.cloudTotal.value ?? "暂无"}</td><td>{b.hours[i].weather.precipitation.value ?? "暂无"}</td></tr>)}</tbody></table><p>降水按所示小时累计。</p><a href="#instruments">24 小时与仪表 ↓</a></section>
      <section aria-labelledby="solar-heading"><h3 id="solar-heading" className={styles.columnTitle}>太阳时段 · 天文计算</h3><p>日出 {time(b.solar.sunrise)}<br />日落 {time(b.solar.sunset)}</p><dl>{([['morningBlue', '早晨蓝调'], ['morningGolden', '早晨金调'], ['eveningGolden', '傍晚金调'], ['eveningBlue', '傍晚蓝调']] as const).map(([k, l]) => <div key={k}><dt>{l}</dt><dd>{b.solar[k] ? range(b.solar[k]) : "暂无数据 / 不适用"}</dd></div>)}</dl><p>蓝调 −6°至−4°；金调 −4°至+6°。时段存在不保证天气光效。</p><Notes items={b.solar.notes}/></section>
    </div>
    <section className={styles.sunset} aria-labelledby="sunset-heading"><div><h3 id="sunset-heading">晚霞 / 火烧云机会 · 启发式推断</h3><strong>{b.sunsetOpportunity.label} {b.sunsetOpportunity.level === null ? "· 暂无法判断" : `· ${b.sunsetOpportunity.level} / 5 级`}</strong><p>目标日落 {time(b.sunsetOpportunity.targetTime)}。五级依次为很低、偏低、一般、较高、很高；未知独立于最低等级，高等级也非保证或统计概率。</p></div><div><Notes items={b.sunsetOpportunity.reasons}/><Notes items={b.sunsetOpportunity.limitations}/><p>依据完备性：{b.sunsetOpportunity.confidence === "medium" ? "中" : b.sunsetOpportunity.confidence === "low" ? "低" : "未知"}。来源 {b.sunsetOpportunity.sourceIds.join("、") || "必要依据不足"}。</p></div></section>
    <footer className={styles.footer}><span>天气与空气：模型预报 / 太阳：天文计算 / 摄影：规则推断</span><a href="#sources-heading">数据与出处 ↗</a></footer>
  </div>;
}
