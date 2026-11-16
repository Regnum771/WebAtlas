import { describe, expect, it } from 'vitest';
import { roundSig, toneClasses } from './common';

describe('toneClasses', () => {
  it('few distinct values: one class each, spread over the tones, no repeated ranges', () => {
    const { legend, toneOf } = toneClasses([0, 1, 2, 2, 0], 'n');
    expect(legend.classes).toEqual([{ tone: 0, min: 0, max: 0 }, { tone: 1, min: 1, max: 1 }, { tone: 4, min: 2, max: 2 }]);
    expect([0, 1, 2].map(toneOf)).toEqual([0, 1, 4]);
  });

  it('many values: four quartile classes with increasing ranges', () => {
    const values = Array.from({ length: 40 }, (_, i) => i);
    const { legend, toneOf } = toneClasses(values, 'n');
    expect(legend.classes.map((c) => c.tone)).toEqual([0, 1, 2, 3, 4]);
    for (let i = 2; i < legend.classes.length; i++) expect(legend.classes[i].max).toBeGreaterThan(legend.classes[i - 1].max);
    expect(toneOf(0)).toBe(0);
    expect(toneOf(39)).toBe(4);
  });

  it('small densities keep three significant figures', () => {
    expect(roundSig(0.041234)).toBe(0.0412);
    const { legend } = toneClasses([0.0412, 0.0405, 0.0399], 'd');
    expect(new Set(legend.classes.slice(1).map((c) => c.min)).size).toBe(3);
  });
});
