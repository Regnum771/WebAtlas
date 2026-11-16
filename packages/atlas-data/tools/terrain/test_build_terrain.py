"""
Checks for build_terrain.py's slope and aspect (A3 Review Focus 4). No pytest (see
flood_scenario/test_depth.py); runs inside the atlas-tools image:

    python3 packages/atlas-data/tools/terrain/test_build_terrain.py

Synthetic planes of known gradient: the slope must come out within 0.5 degrees and the aspect
within 1 degree, and a plane computed in two strips must match it computed whole (no seam).
"""
import math
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from build_terrain import FLAT_DEG, NODATA, slope_aspect  # noqa: E402

RES = 1 / 3600
LAT = 12.0
DX = RES * 111_320 * math.cos(math.radians(LAT))
DY = RES * 110_574


def plane(east_per_m: float, north_per_m: float, rows=40, cols=40):
    """Elevations rising `east_per_m` per metre eastward and `north_per_m` northward (rows go south)."""
    r, c = np.mgrid[0:rows, 0:cols]
    return (100 + c * DX * east_per_m - r * DY * north_per_m).astype('float32')


def check(name, ok, detail=''):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail and not ok else ''}")
    return ok


def main():
    ok = True
    # Rising eastward at 10%: slope atan(0.1) = 5.71 deg, facing (downhill) west, 270.
    s, a = slope_aspect(plane(0.1, 0.0), LAT, RES)
    inner_s, inner_a = s[5:-5, 5:-5], a[5:-5, 5:-5]
    ok &= check('slope of a 10% plane', abs(float(inner_s.mean()) - math.degrees(math.atan(0.1))) < 0.5, str(inner_s.mean()))
    ok &= check('aspect points downhill (west)', abs(float(inner_a.mean()) - 270) < 1, str(inner_a.mean()))
    # Rising northward at 30%: slope 16.7 deg, facing south, 180.
    s, a = slope_aspect(plane(0.0, 0.3), LAT, RES)
    ok &= check('slope of a 30% plane', abs(float(s[5:-5, 5:-5].mean()) - math.degrees(math.atan(0.3))) < 0.5)
    ok &= check('aspect points downhill (south)', abs(float(a[5:-5, 5:-5].mean()) - 180) < 1)
    # Flat: no aspect.
    s, a = slope_aspect(np.full((20, 20), 50, dtype='float32'), LAT, RES)
    ok &= check('flat ground has slope 0 and no aspect', float(s[5, 5]) == 0 and float(a[5, 5]) == NODATA)
    # Edges and nodata neighbours are nodata.
    z = plane(0.1, 0.1)
    z[10, 10] = NODATA
    s, _ = slope_aspect(z, LAT, RES)
    ok &= check('edges are nodata', float(s[0, 5]) == NODATA and float(s[5, 0]) == NODATA)
    ok &= check('a nodata neighbour makes nodata', float(s[11, 11]) == NODATA and float(s[13, 13]) != NODATA)
    # Two strips with a one-row halo equal the whole.
    z = plane(0.05, 0.2, rows=60)
    whole, _ = slope_aspect(z, LAT, RES)
    top, _ = slope_aspect(z[0:31], LAT, RES)
    bottom, _ = slope_aspect(z[29:60], LAT - 29 * RES, RES)
    seam = np.vstack([top[1:30], bottom[1:30]])
    ok &= check('no seam between strips', np.allclose(seam, whole[1:59], atol=0.05))
    ok &= check('flat threshold is 1 degree', FLAT_DEG == 1.0)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
