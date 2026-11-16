import { fromFile, type GeoTIFFImage } from 'geotiff';
import type { GeoJsonGeometry } from '@webatlas/shared';
import { ValidationError } from '../../../errors';
import { bboxOf, mercatorLat, ringsOf, spansAt, toMercator } from './geom';

export const MAX_WINDOW_PIXELS = 16_000_000;
export const UNSUPPORTED_CRS = 'Raster dùng hệ toạ độ chưa hỗ trợ (chỉ EPSG:4326 và EPSG:3857).';

export type Crs = 'EPSG:4326' | 'EPSG:3857';

/** The pixels of a raster inside a region, one band, ready for statistics. */
export interface RegionPixels {
  values: ArrayLike<number>;
  width: number;
  height: number;
  /** 1 where the pixel's centre is inside the region. */
  inside: Uint8Array;
  /** The area of one pixel of each row, km² (it shrinks toward the poles). */
  rowAreaKm2: Float64Array;
  nodata: number | null;
  /** 0 for full resolution; n for the n-th overview. */
  level: number;
  /** The pixel size used, metres at the region's latitude. */
  resolutionM: number;
  /** Pixels whose centre is inside the region, valid or not. */
  pixelsInside: number;
}

/** The ground area of one pixel, km², at latitude `lat` (degrees), for a pixel `sx` × `sy` in the CRS's units. */
export function pixelAreaKm2(crs: Crs, sx: number, sy: number, lat: number): number {
  const cos = Math.cos((lat * Math.PI) / 180);
  return crs === 'EPSG:3857' ? (sx * sy * cos * cos) / 1e6 : sx * sy * 111.32 * cos * 110.574;
}

function crsOf(img: GeoTIFFImage): Crs {
  const k = img.getGeoKeys() as Record<string, number> | null;
  if (!k) throw new ValidationError(UNSUPPORTED_CRS);
  if (k.ProjectedCSTypeGeoKey === 3857 || k.ProjectedCSTypeGeoKey === 3785 || k.ProjectedCSTypeGeoKey === 900913) return 'EPSG:3857';
  if (!k.ProjectedCSTypeGeoKey && (k.GeographicTypeGeoKey === 4326 || k.GTModelTypeGeoKey === 2)) return 'EPSG:4326';
  throw new ValidationError(UNSUPPORTED_CRS);
}

/** The levels of a COG: full resolution first, then its overviews; masks and other bands are skipped. */
async function levelsOf(tiff: Awaited<ReturnType<typeof fromFile>>): Promise<GeoTIFFImage[]> {
  const n = await tiff.getImageCount();
  const first = await tiff.getImage(0);
  const out: GeoTIFFImage[] = [first];
  for (let i = 1; i < n; i++) {
    const img = await tiff.getImage(i);
    const sub = (img.fileDirectory as { NewSubfileType?: number }).NewSubfileType ?? 0;
    if (sub & 4) continue; // a transparency mask
    if (img.getSamplesPerPixel() !== first.getSamplesPerPixel()) continue;
    out.push(img);
  }
  return out.sort((a, b) => b.getWidth() - a.getWidth());
}

/**
 * Read band 1 of the COG at `path` over the region (GeoJSON, EPSG:4326): the window around the
 * region at the finest level whose window holds at most `maxPixels`, and which pixels' centres lie
 * inside. Overviews carry no georeferencing of their own in geotiff.js: their grid is level 0's
 * bounds divided by their size. Returns null when the region and the raster do not overlap.
 */
export async function readRegion(
  path: string, region: GeoJsonGeometry, opts: { maxPixels?: number } = {}
): Promise<RegionPixels | null> {
  const maxPixels = opts.maxPixels ?? MAX_WINDOW_PIXELS;
  const tiff = await fromFile(path);
  try {
    const levels = await levelsOf(tiff);
    const base = levels[0];
    const crs = crsOf(base);
    const rings = ringsOf(region, crs === 'EPSG:3857' ? toMercator : undefined);
    const [bx0, by0, bx1, by1] = base.getBoundingBox();
    const [rx0, ry0, rx1, ry1] = bboxOf(rings);
    const x0 = Math.max(bx0, rx0), x1 = Math.min(bx1, rx1), y0 = Math.max(by0, ry0), y1 = Math.min(by1, ry1);
    if (x0 >= x1 || y0 >= y1) return null;

    let chosen = levels.length - 1;
    let win: [number, number, number, number] = [0, 0, 0, 0];
    for (let i = 0; i < levels.length; i++) {
      const W = levels[i].getWidth(), H = levels[i].getHeight();
      const sx = (bx1 - bx0) / W, sy = (by1 - by0) / H;
      const w: [number, number, number, number] = [
        Math.max(0, Math.floor((x0 - bx0) / sx)), Math.max(0, Math.floor((by1 - y1) / sy)),
        Math.min(W, Math.ceil((x1 - bx0) / sx)), Math.min(H, Math.ceil((by1 - y0) / sy)),
      ];
      win = w;
      chosen = i;
      if ((w[2] - w[0]) * (w[3] - w[1]) <= maxPixels) break;
    }
    const img = levels[chosen];
    const sx = (bx1 - bx0) / img.getWidth(), sy = (by1 - by0) / img.getHeight();
    const width = win[2] - win[0], height = win[3] - win[1];
    const [band] = (await img.readRasters({ window: win, samples: [0] })) as unknown as ArrayLike<number>[];

    const inside = new Uint8Array(width * height);
    const rowAreaKm2 = new Float64Array(height);
    let pixelsInside = 0;
    for (let r = 0; r < height; r++) {
      const y = by1 - (win[1] + r + 0.5) * sy;
      const lat = crs === 'EPSG:3857' ? mercatorLat(y) : y;
      rowAreaKm2[r] = pixelAreaKm2(crs, sx, sy, lat);
      for (const [a, b] of spansAt(rings, y)) {
        const c0 = Math.max(0, Math.ceil((a - bx0) / sx - 0.5) - win[0]);
        const c1 = Math.min(width - 1, Math.floor((b - bx0) / sx - 0.5) - win[0]);
        for (let c = c0; c <= c1; c++) { inside[r * width + c] = 1; pixelsInside++; }
      }
    }
    const midLat = crs === 'EPSG:3857' ? mercatorLat((y0 + y1) / 2) : (y0 + y1) / 2;
    const midCos = Math.cos((midLat * Math.PI) / 180);
    return {
      values: band, width, height, inside, rowAreaKm2, nodata: base.getGDALNoData(), level: chosen,
      resolutionM: crs === 'EPSG:3857' ? sx * midCos : sx * 111_320 * midCos, pixelsInside,
    };
  } finally {
    await (tiff as unknown as { close?: () => Promise<void> }).close?.();
  }
}
