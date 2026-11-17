import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { generationFixture } from '../fixtures/journal-generation/synthetic';
import { analyzeEvidencePhotography } from '../../src/domain/photography/evidence-analysis';
import { DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS } from '../../src/domain/photography/evidence-types';
import { photographyTimeSelection, projectEvidencePhotography } from '../../src/domain/photography/time-projection';
import { assessPhysicalSunset } from '../../src/domain/photography/sunset-physics';
import { projectPhysicalSunset, projectPhysicalSunsetWindows, physicalSunsetTimeSelection } from '../../src/domain/photography/sunset-physics/time-projection';

const fixture = generationFixture();
const photography = (now: string) => analyzeEvidencePhotography({ ...fixture, now });
const sunset = assessPhysicalSunset({ ...fixture, now: fixture.now, parameters: fixture.sunsetParameters });
const times = ['00:00', '08:00', '16:30', '16:58', '17:15', '23:59'].map(t => `2026-11-17T${t}:00+08:00`);

describe('journal pure clock projection', () => {
  it.each(times)('matches a fresh full photography calculation at %s while preserving identity', now => {
    const original = photography(fixture.now), before = structuredClone(original);
    const projected = projectEvidencePhotography(original, now, DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS);
    const fresh = photography(now);
    const { projectedAt, ...result } = projected;
    expect(result).toEqual({ ...fresh, assessedAt: original.assessedAt, inputHash: original.inputHash });
    expect(Date.parse(projectedAt)).toBe(Date.parse(now));
    expect(original).toEqual(before);
    expect(projected.windows.map(w => w.id)).toEqual(original.windows.map(w => w.id));
  });
  it('updates sunset remaining level, extent, waiting and record state without repeating optics', () => {
    const sequence = sunset.sequence.map((f, index) => ({ ...f, score: index ? .3 : .1, level: 4 as const, qualification: 'eligible' as const, blockers: [],
      extent: { solidAngleSr: 1, skyFraction: 1 / (2 * Math.PI), sectors: [{ azimuthRange: [0, 90] as [number, number], elevationRange: [0, 30] as [number, number] }] } }));
    const windows = projectPhysicalSunsetWindows(sequence, Date.parse(fixture.now), sunset.input.evidenceHash, sunset.parameters);
    expect(windows.length).toBeGreaterThan(0);
    const original = { ...sunset, sequence, windows }, before = structuredClone(original);
    const start = Date.parse(windows[0].range.start), end = Date.parse(windows[0].range.end);
    for (const now of [start - 1, start, start + (end - start) / 2, end, end + 1]) {
      const projected = projectPhysicalSunset(original, now);
      const fresh = projectPhysicalSunsetWindows(sequence, now, sunset.input.evidenceHash, sunset.parameters);
      expect(projected.windows).toEqual(fresh);
      expect(projected.selection).toEqual(physicalSunsetTimeSelection(sequence, fresh, sunset.overall.score, now));
      expect(projected.input).toEqual(original.input);
      expect(projected.assessedAt).toBe(original.assessedAt);
    }
    const ended = projectPhysicalSunset(original, end);
    expect(ended.windows[0]).toMatchObject({ status: 'past', remainingLevel: null, remainingMinutes: 0, waitingValue: 'none', remainingExtent: { sectors: [] } });
    expect(ended.selection.recordWindowIds).toContain(windows[0].id);
    expect(original).toEqual(before);
  });
  it('preserves a genre with no opportunities when only an upstream failure adds an unknown', () => {
    const input = generationFixture();
    input.evidence.failures.push({ sourceId: 'synthetic-other', field: null, pointId: null, range: input.evidence.requestedRange, code: 'upstream-unavailable', message: '另一来源暂时无法获取。' });
    const computed = analyzeEvidencePhotography({ ...input, goals: ['distant-layers'] });
    // Reproduce the existing assembly boundary: genre decisions use local model
    // unknowns, then upstream failures are appended to the stored artifact.
    const original = { ...computed, ...photographyTimeSelection({ ...computed, unknowns: [] }), unknowns: ['另一来源暂时无法获取。'] };
    expect(original.opportunities.some(o => o.genre === 'portrait')).toBe(false);
    expect(original.components.some(c => c.phase !== 'night')).toBe(true);
    expect(original.genres.portrait.state).toBe('no-opportunity');
    expect(original.unknowns).toContain('另一来源暂时无法获取。');
    for (const now of times) {
      const projected = projectEvidencePhotography(original, now, DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS);
      const calculated = analyzeEvidencePhotography({ ...input, goals: ['distant-layers'], now });
      const fresh = { ...calculated, ...photographyTimeSelection({ ...calculated, unknowns: [] }) };
      expect(projected.genres).toEqual(fresh.genres);
      expect(projected.selection).toEqual(fresh.selection);
    }
  });
  it('rejects mismatched projection parameters' , () => {
    expect(() => projectEvidencePhotography(photography(fixture.now), fixture.now, { ...DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS, parameterVersion: 'other' })).toThrow();
  });
});
