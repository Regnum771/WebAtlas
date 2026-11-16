import { describe, expect, it } from 'vitest';
import type { RegionPixels } from './cog';
import { classShares, thresholdShare, valueStats } from './stats';

/** A 2-row grid: row 0 pixels weigh 1 km², row 1 pixels 3 km². */
const px = (values: number[], inside = values.map(() => 1), nodata: number | null = -9999): RegionPixels => ({
  values, width: values.length / 2, height: 2, inside: Uint8Array.from(inside),
  rowAreaKm2: Float64Array.from([1, 3]), nodata, level: 0, resolutionM: 30, pixelsInside: inside.filter(Boolean).length,
});

describe('raster statistics', () => {
  it('weights by area and skips nodata, NaN and pixels outside', () => {
    const s = valueStats(px([10, 20, -9999, NaN, 40, 50], [1, 1, 1, 1, 1, 0]))!;
    // valid: 10 (1), 20 (1), 40 (3) → mean = (10 + 20 + 120) / 5 = 30
    expect(s).toMatchObject({ min: 10, max: 40, mean: 30, validKm2: 5, validCount: 3 });
    expect(s.histogram.reduce((a, b) => a + b.km2, 0)).toBe(5);
    expect(s.histogram[0].from).toBe(10);
    expect(s.histogram.at(-1)!.to).toBe(40);
  });

  it('classes by value add up to 100%, by area', () => {
    const c = classShares(px([1, 2, 1, 2]))!;
    expect(c.kind).toBe('values');
    expect(c.classes.map((x) => [x.label, x.km2, x.share])).toEqual([['1', 4, 50], ['2', 4, 50]]);
  });

  it('more distinct values than the limit fall into equal intervals', () => {
    const c = classShares(px([1, 2, 3, 4, 5, 6]), { maxDistinct: 3, intervals: 2 })!;
    expect(c.kind).toBe('intervals');
    expect(c.classes).toHaveLength(2);
    expect(c.classes.reduce((a, x) => a + x.share, 0)).toBeCloseTo(100);
  });

  it('given breaks and labels, classes follow them; the top includes its edge', () => {
    const c = classShares(px([0, 3, 8, 30]), { breaks: [0, 3, 8, 90], labels: ['bằng', 'thoải', 'dốc'] })!;
    expect(c.classes.map((x) => [x.label, x.km2])).toEqual([['bằng', 1], ['thoải', 1], ['dốc', 6]]);
  });

  it('threshold: area at or above a value and its share', () => {
    expect(thresholdShare(px([1, 5, 5, 9]), 'gte', 5)).toEqual({ km2: 7, share: 87.5, validKm2: 8 });
    expect(thresholdShare(px([1, 5, 5, 9]), 'lte', 1)).toEqual({ km2: 1, share: 12.5, validKm2: 8 });
  });
});
