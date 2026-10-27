import type { GenreAdvice } from '../../domain/types';

type FilmStock = { brand: string; name: string; speed: string; style: string };

// Presentation examples only; the weather-based film advice stays brand-neutral.
function stocks(film: GenreAdvice['film']): FilmStock[] {
 const low = film.sensitivity === '低感';
 const high = film.sensitivity.includes('高感');
 if (film.type === '黑白负片') {
  const speed = low ? '100' : high ? '3200' : '400';
  return [
   { brand: 'ILFORD', name: 'DELTA', speed, style: 'delta' },
   { brand: 'Kodak', name: 'T-MAX', speed: high ? 'P3200' : speed, style: 'tmax' },
  ];
 }
 if (film.type === '彩色反转片' || film.type === '彩色正片') {
  return [{ brand: 'FUJICHROME', name: 'PROVIA', speed: '100F', style: 'provia' }];
 }
 if (film.type === '彩色负片') {
  return [low
   ? { brand: 'Kodak', name: 'GOLD', speed: '200', style: 'gold' }
   : high
    ? { brand: 'Kodak', name: 'PORTRA', speed: '800', style: 'portra' }
    : { brand: 'Kodak', name: 'ULTRAMAX', speed: '400', style: 'ultramax' }];
 }
 return [];
}

export function filmIllustrationHtml(film: GenreAdvice['film']): string {
 const examples = stocks(film);
 if (!examples.length) return '';
 // All labels and classes below come from the authored catalogue, never API text.
 return `<div class="film-cans${examples.length > 1 ? ' film-cans--pair' : ''}">${examples.map(stock =>
  `<div class="film-can film-can--${stock.style}" role="img" aria-label="${stock.brand} ${stock.name} ${stock.speed}" title="${stock.brand} ${stock.name} ${stock.speed}"><span class="film-can-brand">${stock.brand}</span><span class="film-can-name">${stock.name}</span><span class="film-can-speed">${stock.speed}</span></div>`
 ).join('')}</div>`;
}
