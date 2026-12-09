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

type InstrumentOptions = {
  journal: ReadableJournal;
  initialHour: number;
  onHour: (hour: number) => void;
  mode: Pick<JournalMode, 'mobilePortrait'>;
  markerSheets: readonly HTMLElement[];
  selectTimelineHour: (hour: number) => void;
  refreshInstrumentDetail: () => void;
};

export function createInstrumentControls(on: Listen, {
  journal, initialHour, onHour, mode, markerSheets, selectTimelineHour, refreshInstrumentDetail,
}: InstrumentOptions) {
  let hour = initialHour;

  function text(selector:string, value:string) { $$(selector).forEach(n => { n.textContent = value; }); }

  function renderHours() {
    const svg = $('.dial-marks'), ns = 'http://www.w3.org/2000/svg';
    for (let h = 0; h < 24; h++) {
      const angle = h * Math.PI / 12, major = h % 6 === 0;
      const tick = document.createElementNS(ns, 'line');
      const point = (r:number) => [120 + Math.sin(angle) * r, 120 - Math.cos(angle) * r];
      const a = point(major ? 99 : 103), b = point(110);
      ['x1','y1','x2','y2'].forEach((key,i) => tick.setAttribute(key, String([...a,...b][i])));
      tick.setAttribute('class', major ? 'major-tick' : 'minor-tick');
      const label = document.createElementNS(ns, 'text'), at = point(85);
      label.setAttribute('x', String(at[0])); label.setAttribute('y', String(at[1]));
      label.setAttribute('class', major ? 'major-hour' : 'minor-hour');
      label.textContent = String(h).padStart(2,'0'); svg.append(tick,label);
    }
  }

  function setHour(h:number) {
    hour = ((Math.round(Number(h)) % 24) + 24) % 24;
    renderReadings(); onHour(hour);
  }
  const dial = $('#hour-dial');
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
  function selectDialCoords(clientX: number, clientY: number) {
    const { x, y } = dialCoords(clientX, clientY);
    if (Math.hypot(x, y) < .08) return;
    const next = (Math.round(Math.atan2(x, -y) * 12 / Math.PI) + 24) % 24;
    if (next !== hour) setHour(next);
  }
  function endDialGesture() {
    const id = dialPointer;
    dialPointer = null;
    dialTouchId = null;
    dial.classList.remove('dragging');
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
    selectDialCoords(touch.clientX, touch.clientY);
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
    if (event.pointerId === dialPointer) selectDialCoords(event.clientX, event.clientY);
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
  function renderReadings() {
    const h=journal.weather.hours[hour], r=journal.weather.interpretation.hours[hour], selectedTime=time(h.start);
    text('.selected-time',selectedTime);
    const labelsByValue={'wind-label':r.wind.label,'wind-short':r.wind.short,'sun-label':r.sun.label,
      'light-label':r.light.label,'light-short':r.light.short,'sky-label':r.sky.label,
      'rain-label':r.rain.label,'visibility-label':r.visibility.label,'air-label':r.air.label};
    Object.entries(labelsByValue).forEach(([key,value])=>text(`[data-value="${key}"]`,value));
    $$('.sun-dial,.readout-compass').forEach(n=>{n.classList.toggle('sun-unknown',h.light.azimuth===null);if(h.light.azimuth===null)n.style.removeProperty('--sun-angle');else n.style.setProperty('--sun-angle',`${h.light.azimuth}deg`);});
    text('.card-source',`预报 · ${time(journal.weatherCheckedAt)}`);
    $('.reading-index').innerHTML=selectedHourCardHtml(r);
    const stateNote=$('#state-note');
    const dataNote=visibleDataNote(journal);
    stateNote.hidden=journal.weather.state==='ready'||!dataNote;
    stateNote.textContent=stateNote.hidden?'':dataNote??'';
    dial.setAttribute('aria-valuenow',String(hour));
    dial.setAttribute('aria-valuetext',`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`);
    dial.style.setProperty('--hour-angle',`${hour*15}deg`);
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
    $$('[data-device]').forEach(n=>n.setAttribute('aria-label',`${labels[n.dataset.device!] }，${selectedTime}，打开说明`));
    refreshInstrumentDetail();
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
  };
}
