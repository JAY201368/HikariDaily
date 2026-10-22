import styles from "./page.module.css";

export default function HomePage() {
  return (
    <main className={styles.paper}>
      <header className={styles.masthead}>
        <p className={styles.eyebrow}>HIKARIDAILY · 摄影与天气</p>
        <h1>逐光日刊</h1>
        <p>为每一次出发，留意天气与光线。</p>
      </header>
      <section className={styles.lead} aria-labelledby="location-heading">
        <p className={styles.label}>拍摄地点</p>
        <h2 id="location-heading">尚未选择地点</h2>
        <p>地点选择功能开发中。接入后，你可以查询中国大陆城市或区域的当天简报。</p>
      </section>
      <section className={styles.status} aria-labelledby="status-heading">
        <h2 id="status-heading">正式应用开发中</h2>
        <p>目前仅提供基础页面，尚未接入天气数据、摄影分析与物件交互。</p>
        <p>此页没有天气实况、预报或演示数值。地点与数据服务完成后，才会呈现对应简报。</p>
      </section>
      <footer className={styles.footer}>天气概览 · 随身仪表 · 摄影手册</footer>
    </main>
  );
}
