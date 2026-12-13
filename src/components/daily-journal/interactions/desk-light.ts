import type { LightAssessment } from '../../../domain/types';
import type { ReadableJournal } from '../../../shared/journal-read';
import { $, clamp } from './dom';

export type HourLightInput = Pick<LightAssessment, 'phase' | 'character' | 'altitude' | 'azimuth'>;

export type DeskLightState = {
  mode: 'neutral' | 'sun' | 'diffuse' | 'blue' | 'night';
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  patchColor: string;
  crispOpacity: number;
  softOpacity: number;
  mullionOpacity: number;
  lampColor: string;
  lampOpacity: number;
  tint: string;
  dim: number;
};

const neutral: DeskLightState = {
  mode: 'neutral', x: 0, y: 0, rotation: 0, scaleX: 1,
  patchColor: 'transparent', crispOpacity: 0, softOpacity: 0, mullionOpacity: 0,
  lampColor: 'transparent', lampOpacity: 0, tint: 'transparent', dim: 0,
};
const radians = Math.PI / 180;

export function computeDeskLight({ phase, character, altitude, azimuth }: HourLightInput): DeskLightState {
  if (phase === 'night') {
    return { ...neutral, mode: 'night', lampColor: '#f5d6a0', lampOpacity: 0.16, tint: 'rgba(245, 214, 160, 0.02)', dim: 0.07 };
  }
  if (phase === 'blue') {
    return { ...neutral, mode: 'blue', tint: 'rgba(111, 134, 168, 0.05)', dim: 0.04 };
  }
  const golden = phase === 'golden';
  if ((!golden && phase !== 'day') || character === 'unknown' ||
      altitude === null || !Number.isFinite(altitude) || azimuth === null || !Number.isFinite(azimuth)) {
    return { ...neutral };
  }
  if (altitude <= 0 && (!golden || character === 'diffuse')) return { ...neutral };
  if (character === 'diffuse') {
    return { ...neutral, mode: 'diffuse', tint: 'rgba(128, 124, 116, 0.02)', dim: 0.02 };
  }

  // Direct/variable golden twilight extends below the horizon. Project it at 1°
  // so the patch reaches both caps without reversing its direction.
  const angle = Math.max(1e-6, (altitude <= 0 ? 1 : Math.min(altitude, 90)) * radians);
  const bearing = (azimuth % 360) * radians;
  const dx = -Math.sin(bearing), dy = Math.cos(bearing);
  const distance = clamp(120 / Math.tan(angle), 0, 380);
  const direct = character === 'direct';

  return {
    ...neutral, mode: 'sun', x: dx * distance, y: dy * distance,
    rotation: Math.atan2(dy, dx) / radians, scaleX: clamp(1 / Math.sin(angle), 1, 2.6),
    patchColor: golden ? '#f4c27a' : '#fff6e2',
    crispOpacity: direct ? (golden ? 0.2 : 0.14) : 0,
    softOpacity: direct ? 0 : (golden ? 0.14 : 0.09),
    mullionOpacity: direct ? 1 : 0.45,
    tint: golden ? `rgba(244, 194, 122, ${direct ? 0.04 : 0.03})` : 'transparent',
  };
}

export function createDeskLight(journal: ReadableJournal) {
  const scene = $('#desk-light').parentElement!;
  const set = (name: string, value: string | number) => scene.style.setProperty(`--light-${name}`, String(value));
  const geometry = ['x', 'y', 'rotation', 'scale-x', 'patch-color'];
  const paint = ['crisp', 'soft', 'mullion', 'lamp', 'lamp-color', 'tint', 'cool-tint', 'dim'];
  let selectedHour: number | undefined;
  let rotation: number | undefined;

  return {
    selectHour(hour: number) {
      if (hour === selectedHour) return;
      selectedHour = hour;
      const state = computeDeskLight(journal.weather.hours[hour].light);
      if (state.mode === 'sun') {
        // Unwrap the angle across ±180° so adjacent hours turn the shorter way.
        rotation = rotation === undefined ? state.rotation :
          state.rotation + 360 * Math.round((rotation - state.rotation) / 360);
        set('x', `${state.x}px`);
        set('y', `${state.y}px`);
        set('rotation', `${rotation}deg`);
        set('scale-x', state.scaleX);
        set('patch-color', state.patchColor);
      }
      // Hold the last solar projection while it fades out into ambient light.
      set('crisp', state.crispOpacity);
      set('soft', state.softOpacity);
      if (state.mode === 'sun') set('mullion', state.mullionOpacity);
      set('lamp', state.lampOpacity);
      if (state.lampOpacity) set('lamp-color', state.lampColor);
      set('tint', state.mode === 'blue' ? 'transparent' : state.tint);
      set('cool-tint', state.mode === 'blue' ? state.tint : 'transparent');
      set('dim', state.dim);
      scene.setAttribute('data-light-ready', '');
    },
    destroy() {
      scene.removeAttribute('data-light-ready');
      for (const name of [...geometry, ...paint]) scene.style.removeProperty(`--light-${name}`);
    },
  };
}
