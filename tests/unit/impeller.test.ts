import { describe, expect, it } from 'vitest';
import { gustRpsForTime, targetImpellerRps } from '../../src/components/daily-journal/interactions/impeller';
import { shortestAngleStep } from '../../src/components/daily-journal/interactions/instrument-controls';

describe('impeller speed', () => {
  it.each([null, NaN, Infinity, -1, 0, 0.49])('is stationary for %s m/s', speed => {
    expect(targetImpellerRps(speed)).toBe(0);
  });

  it('starts at 0.5 m/s, rises linearly, and caps at 3 rps', () => {
    expect(targetImpellerRps(0.5)).toBeCloseTo(0.325);
    expect(targetImpellerRps(4)).toBeCloseTo(1.2);
    expect(targetImpellerRps(11.2)).toBe(3);
    expect(targetImpellerRps(24)).toBe(3);
  });

  it('pulses to gust speed and back over the first 1.5 seconds of each 8-second cycle', () => {
    expect(gustRpsForTime(4, 7, 0)).toBeCloseTo(1.2);
    expect(gustRpsForTime(4, 7, 0.375)).toBeCloseTo(1.2 + 0.75 * Math.SQRT1_2);
    expect(gustRpsForTime(4, 7, 0.75)).toBeCloseTo(1.95);
    expect(gustRpsForTime(4, 7, 1.125)).toBeCloseTo(1.2 + 0.75 * Math.SQRT1_2);
    expect(gustRpsForTime(4, 7, 1.5)).toBeCloseTo(1.2);
    expect(gustRpsForTime(4, 7, 7.99)).toBeCloseTo(1.2);
    expect(gustRpsForTime(4, 7, 8.75)).toBeCloseTo(1.95);
    expect(gustRpsForTime(4, 30, 8.75)).toBe(3);
  });

  it('keeps base speed for missing, invalid, or insufficient gust readings', () => {
    expect(gustRpsForTime(0.4, null, 0.75)).toBe(0);
    expect(gustRpsForTime(null, 12, 0.75)).toBe(0);
    expect(gustRpsForTime(4, null, 0.75)).toBeCloseTo(1.2);
    expect(gustRpsForTime(4, Infinity, 0.75)).toBeCloseTo(1.2);
    expect(gustRpsForTime(4, 6.99, 0.75)).toBeCloseTo(1.2);
  });
});

describe('shortestAngleStep', () => {
  it.each([
    [345, 0, 360], [0, 345, -15], [705, 0, 720], [-360, 345, -375],
    [10, 180, 180], [350.5, 10.25, 370.25], [0, 180, 180], [180, 0, 360],
    [720, 0, 720],
  ])('steps from %s° toward %s° to %s°', (from, target, expected) => {
    expect(shortestAngleStep(from, target)).toBe(expected);
  });
});
