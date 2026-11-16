import type { GeoJsonGeometry } from '@webatlas/shared';

/** A ring as flat [x, y] pairs. */
export type Ring = [number, number][];

const R = 6378137;
/** EPSG:4326 lon/lat to EPSG:3857 metres. */
export function toMercator([lon, lat]: [number, number]): [number, number] {
  return [(lon * Math.PI / 180) * R, R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
}
/** The latitude (degrees) of an EPSG:3857 northing. */
export function mercatorLat(y: number): number {
  return (Math.atan(Math.sinh(y / R)) * 180) / Math.PI;
}

/** Every ring of a Polygon or MultiPolygon, holes included (even-odd fill makes them holes). */
export function ringsOf(g: GeoJsonGeometry, project?: (p: [number, number]) => [number, number]): Ring[] {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
  if (!polys) throw new Error(`not an area: ${g.type}`);
  return (polys as number[][][][]).flatMap((poly) =>
    poly.map((ring) => ring.map(([x, y]) => (project ? project([x, y]) : [x, y]) as [number, number])));
}

export function bboxOf(rings: Ring[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const [x, y] of r) {
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

/**
 * The spans of a horizontal line at `y` inside the rings (even-odd): sorted [xStart, xEnd] pairs.
 * One pass over the edges per row, so masking a window costs rows × edges, not pixels × edges.
 */
export function spansAt(rings: Ring[], y: number): [number, number][] {
  const xs: number[] = [];
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y)) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
  }
  xs.sort((a, b) => a - b);
  const spans: [number, number][] = [];
  for (let k = 0; k + 1 < xs.length; k += 2) spans.push([xs[k], xs[k + 1]]);
  return spans;
}
