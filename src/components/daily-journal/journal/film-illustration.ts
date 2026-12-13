/**
 * 文件作用：把手册的胶卷类型和感光度建议配成可读标签及胶卷图示，列出与建议类别相符的示例。
 *
 * 模块调用关系：
 * - 上游调用方：editorial.ts 在渲染摄影手册栏目时调用。
 * - 下游依赖：shared/journal-editorial 提供胶卷建议字段的类型。
 */

import type { GenreColumn } from '../../../shared/journal-editorial';

type FilmStock = { brand: string; name: string; speed: string; image: string };

// Presentation examples only; the weather-based film advice stays brand-neutral.
function stocks(film: GenreColumn['film']): FilmStock[] {
 const low = film.sensitivity === '低感';
 const high = film.sensitivity.includes('高感');
 if (film.type === '黑白负片') {
  const speed = low ? '100' : high ? '3200' : '400';
  return [
   { brand: 'ILFORD', name: 'DELTA', speed, image: `ilford-delta-${speed}` },
   { brand: 'Kodak', name: 'T-MAX', speed: high ? 'P3200' : speed, image: `kodak-t-max-${high ? 'p3200' : speed}` },
  ];
 }
 if (film.type === '彩色反转片' && low) {
  return [{ brand: 'FUJICHROME', name: 'PROVIA', speed: '100F', image: 'fuji-provia-100f' }];
 }
 if (film.type === '彩色负片') {
  return [low
   ? { brand: 'Kodak', name: 'GOLD', speed: '200', image: 'kodak-gold-200' }
   : high
    ? { brand: 'Kodak', name: 'PORTRA', speed: '800', image: 'kodak-portra-800' }
    : { brand: 'Kodak', name: 'ULTRAMAX', speed: '400', image: 'kodak-ultramax-400' }];
 }
 return [];
}

export function filmIllustrationHtml(film: GenreColumn['film']): string {
 // The catalogue contains a low-speed reversal stock. Label the other canisters by
 // the selected film properties without printing an unrelated product or speed.
 if (film.type === '彩色反转片' && (film.sensitivity === '中感' || film.sensitivity === '较高感')) {
  const sensitivity = film.sensitivity;
  return `<div class="film-cans"><svg class="film-can" viewBox="0 0 50 67" width="50" height="67" role="img" aria-label="彩色反转片 · ${sensitivity}胶片罐示意">
<g stroke="#483c2e" stroke-linejoin="round"><path fill="#6e675d" d="M8 16 Q25 12 42 16 V58 Q26 66 8 59Z"/>
<ellipse cx="25" cy="16" rx="17" ry="5" fill="#c8c1b0"/><path fill="#5d5953" d="M18 14 V7 Q25 5 32 7 V14 Q26 17 18 14Z"/><ellipse cx="25" cy="7" rx="7" ry="2.5" fill="#c8c1b0"/>
<path fill="#e5dcc6" d="M9 23 Q25 27 41 22 V52 Q25 58 9 53Z"/><path fill="#824e38" d="M9 24 Q25 28 41 23 V28 Q25 33 9 29Z"/></g>
<g fill="#44382d" font-size="8" font-weight="700" text-anchor="middle"><text x="25" y="40">反转片</text><text x="25" y="50">${sensitivity}</text></g></svg></div>`;
 }
 const examples = stocks(film);
 if (!examples.length) return '';
 // Labels and local image paths come from the authored catalogue, never API text.
 return `<div class="film-cans${examples.length > 1 ? ' film-cans--pair' : ''}">${examples.map(stock =>
  `<img class="film-can" src="/films/illustrated/${stock.image}.webp" width="50" height="67" alt="${stock.brand} ${stock.name} ${stock.speed}" title="${stock.brand} ${stock.name} ${stock.speed}" loading="lazy" decoding="async">`
 ).join('')}</div>`;
}

export function filmLabel(film: GenreColumn['film']): string {
 return [film.type, film.sensitivity].join(' · ');
}
