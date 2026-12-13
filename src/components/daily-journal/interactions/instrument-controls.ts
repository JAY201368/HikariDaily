/**
 * 文件作用：把表盘的指针与键盘操作映射为小时选择，同步更新仪表读数和纸面时间轴标记。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/runtime.ts 创建控制器并同步选中小时。
 * - 下游依赖：journal/instruments 提供读数渲染，graphics 生成时标，html 提供时间与转义工具，dom 和 shared/journal-read 提供交互工具与快照类型。
 */

import type { ReadableJournal } from '../../../shared/journal-read';
import { selectedHourMarker } from '../journal/graphics';
import { time } from '../journal/html';
import { selectedHourCardHtml, visibleDataNote } from '../journal/instruments';
import { $, $$, type JournalMode, type Listen } from './dom';
import { createImpeller } from './impeller';

type InstrumentOptions = {
  journal: ReadableJournal;
  initialHour: number;
  onHour: (hour: number) => void;
  mode: Pick<JournalMode, 'mobilePortrait' | 'staticMode' | 'reducedMotion'>;
  markerSheets: readonly HTMLElement[];
  selectTimelineHour: (hour: number) => void;
  refreshInstrumentDetail: () => void;
};

const electronicLcds = '.wind-lcd, .direction-lcd, .light-lcd';

export function shortestAngleStep(currentDeg: number, targetMod360: number): number {
  // Choose the equivalent target in (current - 180, current + 180].
  return targetMod360 + 360 * Math.floor((currentDeg - targetMod360 + 180) / 360);
}

export function createInstrumentControls(on: Listen, {
  journal, initialHour, onHour, mode, markerSheets, selectTimelineHour, refreshInstrumentDetail,
}: InstrumentOptions) {
  let hour = initialHour;
  let dialAngle = hour * 15;
  let renderedHour: number | null = null;
  let sunAngle: number | null = null;
  let compassAnimations: Animation[] = [];
  let lcdTimer: number | undefined;
  let commitLcd: (() => void) | null = null;
  let printing = false;
  const printMedia = matchMedia('print');
  const motionAllowed = () => !mode.staticMode && !mode.reducedMotion && !printing && !printMedia.matches;
  const impeller = createImpeller(on, $('.wind-device'), motionAllowed);
  const dial = $('#hour-dial');
  const marks = $<SVGSVGElement>('.dial-marks', dial);
  const compasses = $$('.sun-dial, .readout-compass');
  const compassHands = $$('.sun-hand, .readout-compass-hand');
  let selectedMarks: SVGElement[] = [];
  let readyFrame = requestAnimationFrame(() => {
    readyFrame = requestAnimationFrame(() => dial.classList.add('dial-ready'));
  });

  // These controls move with the bag but keep their identity for the snapshot.
  const lcds = $$(electronicLcds);
  const readouts = $$('[data-value]').map(node => ({
    node, key: node.dataset.value!, electronic: !!node.closest(electronicLcds),
  }));
  const times = $$('.selected-time');
  const devices = $$('[data-device]');

  function renderHours() {
    const ns = 'http://www.w3.org/2000/svg';
    for (let h = 0; h < 24; h++) {
      const angle = h * Math.PI / 12, major = h % 6 === 0;
      const tick = document.createElementNS(ns, 'line');
      const point = (r:number) => [120 + Math.sin(angle) * r, 120 - Math.cos(angle) * r];
      const a = point(major ? 99 : 103), b = point(110);
      ['x1','y1','x2','y2'].forEach((key,i) => tick.setAttribute(key, String([...a,...b][i])));
      tick.setAttribute('class', major ? 'major-tick' : 'minor-tick');
      tick.dataset.hourMark = String(h);
      const label = document.createElementNS(ns, 'text'), at = point(85);
      label.setAttribute('x', String(at[0])); label.setAttribute('y', String(at[1]));
      label.setAttribute('class', major ? 'major-hour' : 'minor-hour');
      label.dataset.hourMark = String(h);
      label.textContent = String(h).padStart(2,'0'); marks.append(tick,label);
    }
  }

  function setHour(h:number) {
    hour = ((Math.round(Number(h)) % 24) + 24) % 24;
    renderReadings(); onHour(hour);
  }
  let dialPointer: number | null = null;
  let dialTouchId: number | null = null;
  function dialCoords(clientX: number, clientY: number) {
    const rect = dial.getBoundingClientRect();
    return { x: (clientX - rect.left) / rect.width - .5, y: (clientY - rect.top) / rect.height - .5 };
  }
  function isDialGrabPoint(clientX: number, clientY: number) {
    const { x, y } = dialCoords(clientX, clientY);
    const radius = Math.hypot(x, y);
    if (radius >= .22) return true;
    const theta = hour * Math.PI / 12, ux = Math.sin(theta), uy = -Math.cos(theta);
    const along = x * ux + y * uy, across = Math.abs(y * ux - x * uy);
    return radius >= .10 && along >= .06 && along <= .42 && across <= .14;
  }
  function selectDialCoords(clientX: number, clientY: number, drag?: 'touch' | 'pointer') {
    const { x, y } = dialCoords(clientX, clientY);
    if (Math.hypot(x, y) < .08) return;
    const next = (Math.round(Math.atan2(x, -y) * 12 / Math.PI) + 24) % 24;
    if (drag) dial.classList.add('dial-tracking');
    if (next === hour) return;
    if (drag === 'touch' && mode.mobilePortrait && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(4);
    }
    setHour(next);
  }
  function endDialGesture() {
    const id = dialPointer;
    dialPointer = null;
    dialTouchId = null;
    dial.classList.remove('dragging', 'dial-tracking');
    if (id !== null && dial.hasPointerCapture(id)) dial.releasePointerCapture(id);
  }
  on(dial,'touchstart', event => {
    if (!mode.mobilePortrait) return;
    if (event.touches.length > 1) { endDialGesture(); return; }
    const touch = event.touches[0];
    if (!isDialGrabPoint(touch.clientX, touch.clientY)) return;
    // Native touch takes ownership from the preceding compatibility pointerdown.
    endDialGesture();
    dialTouchId = touch.identifier;
    event.preventDefault();
    dial.focus({preventScroll:true});
    dial.classList.add('dragging');
    selectDialCoords(touch.clientX, touch.clientY);
  }, {passive:false});
  on(dial,'touchmove', event => {
    if (dialTouchId === null) return;
    const touch = [...event.touches].find(t => t.identifier === dialTouchId);
    if (!touch) return;
    event.preventDefault();
    selectDialCoords(touch.clientX, touch.clientY, 'touch');
  }, {passive:false});
  for (const type of ['touchend','touchcancel'] as const) on(dial,type,event => {
    if (dialTouchId !== null && ![...event.touches].some(t => t.identifier === dialTouchId)) endDialGesture();
  });
  on(document,'pointerdown',event=>{
    if (mode.mobilePortrait && event.pointerType === 'touch' && !event.isPrimary) endDialGesture();
  },{capture:true});
  on(dial,'pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || dialPointer !== null) return;
    if (mode.mobilePortrait && event.pointerType === 'touch' &&
        (dialTouchId !== null || !isDialGrabPoint(event.clientX, event.clientY))) return;
    dialPointer = event.pointerId;
    dial.setPointerCapture(dialPointer);
    dial.focus({preventScroll:true}); dial.classList.add('dragging');
    selectDialCoords(event.clientX, event.clientY); event.preventDefault();
  });
  on(dial,'pointermove', event => {
    if (event.pointerId === dialPointer) selectDialCoords(event.clientX, event.clientY, event.pointerType === 'touch' ? 'touch' : 'pointer');
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture'] as const) on(dial,type,event => {
    if (event.pointerId === dialPointer) endDialGesture();
  });
  on(window,'blur', () => endDialGesture());
  on(dial,'keydown', event => {
    const change = ({ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1} as Record<string,number>)[event.key];
    if (change) { event.preventDefault(); setHour(hour + change); }
    else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); setHour(event.key === 'Home' ? 0 : 23); }
  });
  on($('#now-hour'),'click', () => setHour(Number(time(journal.projectedAt).slice(0,2))));
  on($('#prev-hour'),'click', () => setHour(hour - 1));
  on($('#next-hour'),'click', () => setHour(hour + 1));

  function stopCompass() {
    compassAnimations.forEach(animation => animation.cancel());
    compassAnimations = [];
  }

  function renderCompass(azimuth: number | null) {
    const from = sunAngle;
    const to = azimuth === null || from === null ? azimuth : shortestAngleStep(from, azimuth);
    sunAngle = to;
    for (const face of compasses) {
      face.classList.toggle('sun-unknown', to === null);
      if (to === null) face.style.removeProperty('--sun-angle');
      else face.style.setProperty('--sun-angle', `${to}deg`);
    }
    if (to === null || to !== from) stopCompass();
    if (from === null || to === null || from === to || !motionAllowed()) return;
    const dir = Math.sign(to - from);
    const keyframes = [
      { offset: 0, transform: `rotate(${from}deg)` },
      { offset: .45, transform: `rotate(${to + dir * 6}deg)` },
      { offset: .72, transform: `rotate(${to - dir * 3}deg)` },
      { offset: .88, transform: `rotate(${to + dir}deg)` },
      { offset: 1, transform: `rotate(${to}deg)` },
    ];
    compassAnimations = compassHands.map(hand => hand.animate(keyframes, { duration: 700, easing: 'ease-out' }));
  }

  function clearLcdRefresh() {
    clearTimeout(lcdTimer);
    const refreshing = lcds.filter(lcd => lcd.classList.contains('lcd-refresh'));
    refreshing.forEach(lcd => lcd.classList.remove('lcd-refresh'));
    return refreshing.length > 0;
  }

  function finishLcdUpdate() {
    commitLcd?.();
    commitLcd = null;
  }

  function syncMotionMode() {
    impeller.update();
    if (motionAllowed()) return;
    stopCompass();
    clearLcdRefresh();
    finishLcdUpdate();
  }

  on(window, 'beforeprint', () => { printing = true; syncMotionMode(); });
  on(window, 'afterprint', () => { printing = false; syncMotionMode(); });
  on(printMedia, 'change', syncMotionMode);
  on(document, 'animationend', event => {
    if (event.animationName === 'lcd-refresh' && event.target instanceof HTMLElement) {
      event.target.classList.remove('lcd-refresh');
    }
  });

  function renderReadings() {
    if (hour === renderedHour) return;
    const flicker = renderedHour !== null && motionAllowed();
    const deferLcd = flicker && !dial.classList.contains('dial-tracking');
    renderedHour = hour;
    const restartLcd = clearLcdRefresh();
    const h=journal.weather.hours[hour], r=journal.weather.interpretation.hours[hour], selectedTime=time(h.start);
    for (const node of times) node.textContent = selectedTime;
    const labelsByValue={'wind-label':r.wind.label,'wind-short':r.wind.short,'sun-label':r.sun.label,
      'light-label':r.light.label,'light-short':r.light.short,'sky-label':r.sky.label,
      'rain-label':r.rain.label,'visibility-label':r.visibility.label,'air-label':r.air.label};
    const paintLabels = (deferred: boolean) => {
      for (const { node, key, electronic } of readouts) {
        if (electronic !== deferred) continue;
        const value = labelsByValue[key as keyof typeof labelsByValue];
        if (value !== undefined && node.textContent !== value) node.textContent = value;
      }
    };
    paintLabels(false);
    commitLcd = () => paintLabels(true);
    if (!deferLcd) finishLcdUpdate();
    renderCompass(h.light.azimuth);
    impeller.setWind(h.weather.windSpeed.value, h.weather.windGust.value);
    $('.reading-index').innerHTML=selectedHourCardHtml(r);
    const stateNote=$('#state-note');
    const dataNote=visibleDataNote(journal);
    stateNote.hidden=journal.weather.state==='ready'||!dataNote;
    stateNote.textContent=stateNote.hidden?'':dataNote??'';
    dial.setAttribute('aria-valuenow',String(hour));
    dial.setAttribute('aria-valuetext',`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`);
    dialAngle = shortestAngleStep(dialAngle, hour * 15);
    dial.style.setProperty('--hour-angle', `${dialAngle}deg`);
    selectedMarks.forEach(mark => mark.classList.remove('is-selected'));
    selectedMarks = $$<SVGElement>(`[data-hour-mark="${hour}"]`, marks);
    selectedMarks.forEach(mark => mark.classList.add('is-selected'));
    const { left, label } = selectedHourMarker(hour);
    for (const sheet of markerSheets) {
      for (const marker of $$<HTMLElement>('[data-timeline-selected]', sheet)) {
        marker.style.left = left;
        marker.dataset.selectedHour = label;
        marker.title = label;
        marker.closest('.sky-timeline')?.setAttribute('aria-description', label);
      }
    }
    selectTimelineHour(hour);
    const labels:Record<string,string>={wind:'风温湿仪',direction:'太阳方位仪',light:'经典测光表',weather:'气象记录卡'};
    devices.forEach(n=>n.setAttribute('aria-label',`${labels[n.dataset.device!] }，${selectedTime}，打开说明`));
    refreshInstrumentDetail();
    if (flicker) {
      // Resolve the removed class before restarting an interrupted CSS animation.
      if (restartLcd && lcds[0]) void getComputedStyle(lcds[0]).animationName;
      lcds.forEach(lcd => lcd.classList.add('lcd-refresh'));
      if (deferLcd) lcdTimer = window.setTimeout(finishLcdUpdate, 80);
    }
  }

  return {
    renderHours,
    renderReadings,
    getHour: () => hour,
    setHour,
    selectHour(value: number) {
      hour = value;
      renderReadings();
    },
    endDialGesture,
    syncMotionMode,
    destroy() {
      endDialGesture();
      cancelAnimationFrame(readyFrame);
      clearLcdRefresh();
      commitLcd = null;
      stopCompass();
      impeller.destroy();
    },
  };
}
