import type { ReadableJournal } from '../../../shared/journal-read';
import { $, clamp, type JournalMode, type Listen } from './dom';

const pressedStorageKey = 'hikari.pressed';
const pressedLimit = 20;
const pressClass = 'headline-pressing';
const readingThreshold = 0.75;

export function headlineEditionKey({ location, localDate, edition }: {
  location: { id: string };
  localDate: string;
  edition: { id: string } | null;
}) {
  return `${location.id}|${localDate}|${edition?.id ?? 'data-only'}`;
}

export function recordHeadlinePress(key: string, getStorage: () => Pick<Storage, 'getItem' | 'setItem'> = () => window.localStorage) {
  try {
    const storage = getStorage();
    const saved = storage.getItem(pressedStorageKey);
    let parsed: unknown;
    try { parsed = JSON.parse(saved ?? '[]'); } catch { parsed = []; }
    const keys = Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
    if (keys.includes(key)) return false;
    storage.setItem(pressedStorageKey, JSON.stringify([...keys, key].slice(-pressedLimit)));
    return true;
  } catch {
    return false;
  }
}

export function hourFromTrackRatio(ratio: number, startPct = 0, endPct = 100): number {
  const pct = startPct + clamp(ratio) * (endPct - startPct);
  return clamp(Math.floor(pct / 100 * 24), 0, 23);
}

type TimelineReading = Record<'light' | 'sky' | 'rain', { label: string }>;

export function formatTimelineReadout(hour: number, { light, sky, rain }: TimelineReading) {
  return `${String(hour).padStart(2, '0')}:00 · ${light.label} · ${sky.label} · ${rain.label}`;
}

function observeHeadlinePress(on: Listen, newspaper: HTMLElement, key: string, mode: JournalMode) {
  const headline = $('.headline h2', newspaper);
  const print = matchMedia('print');
  const canPress = () => !mode.staticMode && !mode.reducedMotion && !print.matches && !document.hidden &&
    !newspaper.inert && getComputedStyle(headline).visibility === 'visible';
  let observing = false;
  let settled = false;

  const intersection = new IntersectionObserver(entries => {
    if (settled || !canPress() || !entries.some(entry => entry.intersectionRatio >= readingThreshold)) return;
    settled = true;
    intersection.disconnect();
    visibility.disconnect();
    if (recordHeadlinePress(key)) headline.classList.add(pressClass);
  }, { threshold: readingThreshold });

  function syncObservation() {
    if (settled) return;
    const eligible = canPress();
    if (eligible === observing) return;
    observing = eligible;
    if (eligible) intersection.observe(headline);
    else intersection.unobserve(headline);
  }

  // An unfolded sheet or a motion preference change can become eligible without moving the headline.
  const visibility = new MutationObserver(syncObservation);
  visibility.observe(newspaper, { attributes: true, attributeFilter: ['aria-hidden'] });
  visibility.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', syncObservation);
  on(print, 'change', syncObservation);
  on(headline, 'animationend', event => {
    if (event.animationName === 'headline-ink-press') headline.classList.remove(pressClass);
  });
  on(headline, 'animationcancel', event => {
    if (event.animationName === 'headline-ink-press') headline.classList.remove(pressClass);
  });
  syncObservation();

  return () => {
    settled = true;
    intersection.disconnect();
    visibility.disconnect();
    document.removeEventListener('visibilitychange', syncObservation);
    headline.classList.remove(pressClass);
  };
}

export function createPaperPrint(on: Listen, journal: ReadableJournal, mode: JournalMode, setHour: (hour: number) => void) {
  const newspaper = $('#newspaper');
  const timeline = $('.sky-timeline', newspaper);
  const light = $('.tl-light', timeline);
  const sky = $('.tl-sky', timeline);
  const guide = $('.tl-hover-guide', timeline);
  const tag = $('.tl-hover-tag', guide);
  const hideGuide = () => { guide.hidden = true; };
  let hover = { hour: -1, width: 0, top: 0 };

  on(timeline, 'pointermove', event => {
    if (mode.mobilePortrait || event.pointerType !== 'mouse') return hideGuide();
    const track = sky.getBoundingClientRect();
    const lightTop = light.getBoundingClientRect().top;
    if (!track.width || !track.height || event.clientX < track.left || event.clientX >= track.right ||
        event.clientY < lightTop || event.clientY >= track.bottom) return hideGuide();

    const hour = hourFromTrackRatio((event.clientX - track.left) / track.width);
    const width = sky.clientWidth;
    // The label can make the light row taller than the strip. Track both edges in the same scale.
    const top = (lightTop - track.top) / track.height * 100;
    if (!guide.hidden && hour === hover.hour && width === hover.width && top === hover.top) return;
    hover = { hour, width, top };
    const reading = journal.weather.interpretation.hours[hour];
    const centerRatio = (hour + 0.5) / 24;
    guide.style.setProperty('--hover-hour', `${centerRatio * 100}%`);
    guide.style.setProperty('--hover-top', `${top}%`);
    tag.textContent = formatTimelineReadout(hour, reading);
    guide.hidden = false;

    const center = centerRatio * width;
    const gap = 5;
    const tagWidth = tag.offsetWidth;
    const leftSide = hour >= 18 || (hour > 5 && center + gap + tagWidth > width);
    tag.dataset.side = leftSide ? 'left' : 'right';
    tag.style.left = `${clamp(leftSide ? center - gap - tagWidth : center + gap, 0, width - tagWidth)}px`;
  });
  on(timeline, 'pointerleave', hideGuide);
  on(timeline, 'pointercancel', hideGuide);
  on(timeline, 'click', event => {
    hideGuide();
    if (event.detail === 0) return;
    const track = sky.getBoundingClientRect();
    if (!track.width || event.clientX < track.left || event.clientX >= track.right) return;
    const insideTrack = [light.getBoundingClientRect(), track].some(rect => event.clientY >= rect.top && event.clientY < rect.bottom);
    if (!insideTrack) return;

    const start = mode.mobilePortrait ? Number(timeline.dataset.activeStartPct ?? 0) : 0;
    const end = mode.mobilePortrait ? Number(timeline.dataset.activeEndPct ?? 100) : 100;
    // The delegated detail handler opens the matrix with the selection already in place.
    setHour(hourFromTrackRatio((event.clientX - track.left) / track.width, start, end));
  });

  return observeHeadlinePress(on, newspaper, headlineEditionKey(journal), mode);
}
