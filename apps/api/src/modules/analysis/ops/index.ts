import type { ZodTypeAny } from 'zod';
import type { AnalysisOp, AnalysisResult } from '@webatlas/shared';
import type { Queryable } from '../../assistant/tools/data/helpers';
import type { AnalysisContext } from '../layerSource';
import { AdminSummaryInput, BufferInput, DensityInput, DistanceInput, EnrichInput, NearestFacilityInput, RasterStatsInput, RingsInput, SlopeAspectInput, VersionChangesInput, NearestInput, ProfileInput, SelectWithinInput, ZonalInput } from '../schemas';
import { adminSummaryOp } from './adminSummary';
import { ringsOp } from './rings';
import { densityOp } from './density';
import { enrichOp } from './enrich';
import { versionChangesOp } from './versionChanges';
import { distanceOp, nearestFacilityOp } from './facilityDistance';
import { rasterStatsOp } from './rasterStats';
import { slopeAspectOp } from './slopeAspect';
import { bufferOp } from './buffer';
import { elevationProfileOp } from './elevationProfile';
import { nearestOp } from './nearest';
import { selectWithinOp } from './selectWithin';
import { zonalElevationOp } from './zonalElevation';

export interface OpDef {
  schema: ZodTypeAny;
  // Each op's input type is enforced by its own schema at the route.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run: (db: Queryable, input: any, ctx: AnalysisContext) => Promise<AnalysisResult>;
  /** Statement timeout for this op; ANALYSIS_TIMEOUT_MS when absent. */
  timeoutMs?: number;
}

/** One entry per op. The HTTP route and the assistant tools both call through here. */
export const OPS: Partial<Record<AnalysisOp, OpDef>> = {
  buffer: { schema: BufferInput, run: bufferOp },
  select_within: { schema: SelectWithinInput, run: selectWithinOp },
  nearest: { schema: NearestInput, run: nearestOp },
  elevation_profile: { schema: ProfileInput, run: elevationProfileOp },
  zonal_elevation: { schema: ZonalInput, run: zonalElevationOp },
  admin_summary: { schema: AdminSummaryInput, run: adminSummaryOp, timeoutMs: 10_000 },
  rings: { schema: RingsInput, run: ringsOp },
  density: { schema: DensityInput, run: densityOp, timeoutMs: 10_000 },
  enrich: { schema: EnrichInput, run: enrichOp, timeoutMs: 15_000 },
  version_changes: { schema: VersionChangesInput, run: versionChangesOp, timeoutMs: 10_000 },
  nearest_facility: { schema: NearestFacilityInput, run: nearestFacilityOp },
  distance: { schema: DistanceInput, run: distanceOp },
  raster_stats: { schema: RasterStatsInput, run: rasterStatsOp, timeoutMs: 15_000 },
  slope_aspect: { schema: SlopeAspectInput, run: slopeAspectOp, timeoutMs: 15_000 },
};
