import { describe, expect, it } from 'vitest';
import { computeDeskLight, type HourLightInput } from '../../src/components/daily-journal/interactions/desk-light';

const sunlight: HourLightInput = { phase: 'day', character: 'direct', azimuth: 150, altitude: 30 };
const characters = ['direct', 'variable', 'diffuse', 'unknown'] as const;
const neutral = {
  mode: 'neutral', x: 0, y: 0, rotation: 0, scaleX: 1,
  patchColor: 'transparent', crispOpacity: 0, softOpacity: 0, mullionOpacity: 0,
  lampColor: 'transparent', lampOpacity: 0, tint: 'transparent', dim: 0,
};

describe('computeDeskLight', () => {
  it.each([
    ['golden', 'direct', '#f4c27a', 0.20, 0, 1, 'rgba(244, 194, 122, 0.04)'],
    ['golden', 'variable', '#f4c27a', 0, 0.14, 0.45, 'rgba(244, 194, 122, 0.03)'],
    ['day', 'direct', '#fff6e2', 0.14, 0, 1, 'transparent'],
    ['day', 'variable', '#fff6e2', 0, 0.09, 0.45, 'transparent'],
  ] as const)('projects a %s %s patch', (phase, character, patchColor, crispOpacity, softOpacity, mullionOpacity, tint) => {
    const state = computeDeskLight({ ...sunlight, phase, character });
    expect(state).toMatchObject({ mode: 'sun', patchColor, crispOpacity, softOpacity, mullionOpacity, tint, lampOpacity: 0, dim: 0 });
    expect(state.scaleX).toBeCloseTo(2);
    expect(state.rotation).toBeCloseTo(-120);
    expect(state.x).toBeCloseTo(-60 * Math.sqrt(3));
    expect(state.y).toBeCloseTo(-180);
  });

  it.each(['golden', 'day'] as const)('dims %s diffuse light without projecting a patch', phase => {
    expect(computeDeskLight({ ...sunlight, phase, character: 'diffuse' })).toEqual({
      ...neutral, mode: 'diffuse', tint: 'rgba(128, 124, 116, 0.02)', dim: 0.02,
    });
  });

  it.each(characters)('gives blue hour a cool tint with %s light', character => {
    expect(computeDeskLight({ phase: 'blue', character, altitude: null, azimuth: null })).toEqual({
      ...neutral, mode: 'blue', tint: 'rgba(111, 134, 168, 0.05)', dim: 0.04,
    });
  });

  it.each(characters)('lights the night lamp with %s light', character => {
    expect(computeDeskLight({ phase: 'night', character, altitude: -28, azimuth: 270 })).toEqual({
      ...neutral, mode: 'night', lampColor: '#f5d6a0', lampOpacity: 0.16, tint: 'rgba(245, 214, 160, 0.02)', dim: 0.07,
    });
  });

  it.each(characters)('leaves an unknown phase neutral with %s light', character => {
    expect(computeDeskLight({ ...sunlight, phase: 'unknown', character })).toEqual(neutral);
  });

  describe.each(['golden', 'day'] as const)('%s light with unavailable inputs', phase => {
    it.each<[string, Partial<HourLightInput>]>([
      ['unknown character', { character: 'unknown' }],
      ['missing azimuth', { azimuth: null }],
      ['missing altitude', { altitude: null }],
      ['a missing diffuse bearing', { character: 'diffuse', azimuth: null }],
      ['a non-finite bearing', { azimuth: Infinity }],
      ['a non-finite altitude', { altitude: NaN }],
    ])('stays neutral with %s', (_name, input) => {
      expect(computeDeskLight({ ...sunlight, phase, ...input })).toEqual(neutral);
    });
  });

  it.each(characters)('keeps daytime %s light neutral below the horizon', character => {
    expect(computeDeskLight({ ...sunlight, character, altitude: -2 })).toEqual(neutral);
    expect(computeDeskLight({ ...sunlight, character, altitude: 0 })).toEqual(neutral);
  });

  it.each(['direct', 'variable'] as const)('uses a 1° projection for %s golden twilight', character => {
    const input = { ...sunlight, phase: 'golden', character, azimuth: 90 } as const;
    for (const altitude of [0, -2, -4]) {
      const state = computeDeskLight({ ...input, altitude });
      expect(state).toEqual(computeDeskLight({ ...input, altitude: 1 }));
      expect(state).toMatchObject({ mode: 'sun', x: -380, scaleX: 2.6 });
      expect(state.y).toBeCloseTo(0);
      expect(state.rotation).toBeCloseTo(180);
    }
  });

  it('keeps diffuse golden twilight neutral below the horizon', () => {
    expect(computeDeskLight({ ...sunlight, phase: 'golden', character: 'diffuse', altitude: -2 })).toEqual(neutral);
  });

  it.each([
    [0, 0, 120, 90],
    [90, -120, 0, 180],
    [180, 0, -120, -90],
    [270, 120, 0, 0],
  ])('propagates away from a solar bearing of %s°', (azimuth, x, y, rotation) => {
    const state = computeDeskLight({ ...sunlight, azimuth, altitude: 45 });
    expect(state.x).toBeCloseTo(x);
    expect(state.y).toBeCloseTo(y);
    expect(state.rotation).toBeCloseTo(rotation);
  });

  it('shortens the projection as the sun rises', () => {
    const low = computeDeskLight({ ...sunlight, altitude: 12 });
    const high = computeDeskLight({ ...sunlight, altitude: 75 });
    const zenith = computeDeskLight({ ...sunlight, altitude: 90 });
    expect(Math.hypot(low.x, low.y)).toBeCloseTo(380);
    expect(low.scaleX).toBe(2.6);
    expect(Math.hypot(high.x, high.y)).toBeCloseTo(120 / Math.tan(75 * Math.PI / 180));
    expect(high.scaleX).toBeCloseTo(1 / Math.sin(75 * Math.PI / 180));
    expect(Math.hypot(zenith.x, zenith.y)).toBeCloseTo(0);
    expect(zenith.scaleX).toBe(1);
  });

  it('keeps even a subnormal positive altitude finite', () => {
    const state = computeDeskLight({ ...sunlight, altitude: Number.MIN_VALUE });
    expect(Math.hypot(state.x, state.y)).toBeCloseTo(380);
    expect(state.scaleX).toBe(2.6);
    expect(Number.isFinite(state.rotation)).toBe(true);
  });
});
