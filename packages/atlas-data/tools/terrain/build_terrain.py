"""
Terrain rasters for the analysis tools (A3): dem.tif, slope.tif and aspect.tif as Cloud-Optimized
GeoTIFFs, built from the DEM already in the database (basemap.dem_region). FABDEM's source tiles
are not kept on the server, so the database copy is the source.

    python3 packages/atlas-data/tools/terrain/build_terrain.py --out var/terrain

Runs inside the atlas-tools image (DATABASE_URL). Streams, so memory stays small: the DEM is about
8,000 x 20,000 pixels at 1 arc-second, 660 MB as one float32 array.
1. Each database tile (ST_AsGDALRaster) is written into its window of a tiled GeoTIFF covering the
   tiles' extent; blocks no tile writes stay nodata (sparse).
2. Slope and aspect are computed in strips of rows with a one-pixel halo, so there is no seam
   between strips or between the database's tiles: Horn's 3x3 method, with the cell size in metres
   from each row's latitude. A pixel with a nodata neighbour, or on the edge, is nodata.
   - slope: degrees, rounded to 0.1;
   - aspect: degrees clockwise from north of the downhill direction, rounded to 1; nodata where the
     slope is under 1 degree (flat ground has no aspect).
3. Each is converted to a COG (DEFLATE, overviews) and moved into place atomically.
Intermediate files live in <out>/tmp, never in the container's own /tmp (on the server the
container's disk is the full root disk).
"""
import argparse
import io
import math
import os
import pathlib
import shutil
import sys
import time

import numpy as np
import psycopg2
import rasterio
from rasterio.shutil import copy as rio_copy
from rasterio.transform import from_origin
from rasterio.windows import Window

NODATA = -9999.0
FLAT_DEG = 1.0
STRIP = 1024
M_PER_DEG_LAT = 110_574.0
M_PER_DEG_LON_EQ = 111_320.0


def slope_aspect(z: np.ndarray, top_lat: float, res_deg: float, nodata: float = NODATA):
    """
    Slope (degrees) and aspect (degrees from north, clockwise, of the downhill direction) of a
    block of elevations whose first row's centre is at `top_lat`. Edges and pixels next to nodata
    come out nodata; aspect is nodata where the slope is under FLAT_DEG.
    """
    rows, cols = z.shape
    slope = np.full(z.shape, nodata, dtype='float32')
    aspect = np.full(z.shape, nodata, dtype='float32')
    if rows < 3 or cols < 3:
        return slope, aspect
    bad = (z == nodata) | np.isnan(z)
    zz = np.where(bad, 0.0, z).astype('float64')
    a, b, c = zz[:-2, :-2], zz[:-2, 1:-1], zz[:-2, 2:]
    d, f = zz[1:-1, :-2], zz[1:-1, 2:]
    g, h, i = zz[2:, :-2], zz[2:, 1:-1], zz[2:, 2:]
    lats = top_lat - np.arange(1, rows - 1) * res_deg
    dx = (res_deg * M_PER_DEG_LON_EQ * np.cos(np.radians(lats)))[:, None]
    dy = res_deg * M_PER_DEG_LAT
    dz_east = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * dx)
    dz_north = ((a + 2 * b + c) - (g + 2 * h + i)) / (8 * dy)
    s = np.degrees(np.arctan(np.hypot(dz_east, dz_north)))
    asp = (np.degrees(np.arctan2(-dz_east, -dz_north)) + 360.0) % 360.0
    near_bad = np.zeros_like(s, dtype=bool)
    for dr in (0, 1, 2):
        for dc in (0, 1, 2):
            near_bad |= bad[dr:rows - 2 + dr, dc:cols - 2 + dc]
    inner_s = np.where(near_bad, nodata, np.round(s, 1))
    inner_a = np.where(near_bad | (s < FLAT_DEG), nodata, np.round(asp) % 360)
    slope[1:-1, 1:-1] = inner_s
    aspect[1:-1, 1:-1] = inner_a
    return slope, aspect


def tile_grid(conn):
    """The tiles' extent, pixel size and count."""
    with conn.cursor() as cur:
        cur.execute(
            """SELECT ST_XMin(e), ST_YMax(e), ST_XMax(e), ST_YMin(e),
                      (SELECT ST_PixelWidth(rast) FROM basemap.dem_region LIMIT 1), count(*)
                 FROM (SELECT ST_Extent(ST_Envelope(rast))::geometry AS e FROM basemap.dem_region) s,
                      basemap.dem_region GROUP BY e"""
        )
        x0, y0, x1, y1, res, n = cur.fetchone()
    return x0, y0, x1, y1, res, n


def write_mosaic(conn, path: pathlib.Path, x0, y0, res, width, height):
    profile = dict(driver='GTiff', width=width, height=height, count=1, dtype='float32', crs='EPSG:4326',
                   transform=from_origin(x0, y0, res, res), nodata=NODATA, tiled=True, blockxsize=512,
                   blockysize=512, compress='deflate', sparse_ok=True, BIGTIFF='IF_SAFER')
    # The database disables PostGIS's GDAL drivers by default; this session needs GTiff only.
    with conn.cursor() as c:
        c.execute("SET postgis.gdal_enabled_drivers = 'GTiff'")
    with rasterio.open(path, 'w', **profile) as dst, conn.cursor(name='dem_tiles') as cur:
        cur.itersize = 200
        cur.execute("SELECT ST_AsGDALRaster(rast, 'GTiff') FROM basemap.dem_region")
        for (blob,) in cur:
            with rasterio.MemoryFile(bytes(blob)) as mem, mem.open() as t:
                col = round((t.transform.c - x0) / res)
                row = round((y0 - t.transform.f) / res)
                data = t.read(1).astype('float32')
                if t.nodata is not None and t.nodata != NODATA:
                    data[data == t.nodata] = NODATA
                dst.write(data, 1, window=Window(col, row, t.width, t.height))


def write_slope_aspect(dem_path: pathlib.Path, slope_path: pathlib.Path, aspect_path: pathlib.Path):
    with rasterio.open(dem_path) as src:
        profile = src.profile.copy()
        res = src.transform.a
        top = src.transform.f
        with rasterio.open(slope_path, 'w', **profile) as sd, rasterio.open(aspect_path, 'w', **profile) as ad:
            for r0 in range(0, src.height, STRIP):
                r1 = min(src.height, r0 + STRIP)
                h0, h1 = max(0, r0 - 1), min(src.height, r1 + 1)
                z = src.read(1, window=Window(0, h0, src.width, h1 - h0))
                s, a = slope_aspect(z, top - (h0 + 0.5) * res, res)
                keep = slice(r0 - h0, r0 - h0 + (r1 - r0))
                sd.write(s[keep], 1, window=Window(0, r0, src.width, r1 - r0))
                ad.write(a[keep], 1, window=Window(0, r0, src.width, r1 - r0))


def to_cog(src: pathlib.Path, dst: pathlib.Path):
    tmp = dst.with_suffix('.tif.part')
    rio_copy(str(src), str(tmp), driver='COG', COMPRESS='DEFLATE', BLOCKSIZE=512, OVERVIEWS='AUTO',
             OVERVIEW_RESAMPLING='AVERAGE', BIGTIFF='IF_SAFER', NUM_THREADS='ALL_CPUS')
    os.replace(tmp, dst)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[1])
    ap.add_argument('--out', required=True, help='output folder, e.g. var/terrain')
    args = ap.parse_args(argv)
    out = pathlib.Path(args.out)
    work = out / 'tmp'
    work.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault('CPL_TMPDIR', str(work))  # GDAL's own temporary files stay on the output disk
    t0 = time.time()
    conn = psycopg2.connect(os.environ['DATABASE_URL'])
    try:
        x0, y0, x1, y1, res, n = tile_grid(conn)
        width, height = round((x1 - x0) / res), round((y0 - y1) / res)
        print(f'{n} tiles, {width} x {height} px at {res * 3600:.2f} arc-seconds', flush=True)
        mosaic = work / 'dem.tif'
        write_mosaic(conn, mosaic, x0, y0, res, width, height)
        print(f'mosaic written ({time.time() - t0:.0f} s)', flush=True)
    finally:
        conn.close()
    slope, aspect = work / 'slope.tif', work / 'aspect.tif'
    write_slope_aspect(mosaic, slope, aspect)
    print(f'slope and aspect computed ({time.time() - t0:.0f} s)', flush=True)
    for name, path in (('dem', mosaic), ('slope', slope), ('aspect', aspect)):
        to_cog(path, out / f'{name}.tif')
        print(f'{name}.tif: {(out / f"{name}.tif").stat().st_size / 1e6:.0f} MB', flush=True)
    shutil.rmtree(work)
    print(f'done in {time.time() - t0:.0f} s', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
