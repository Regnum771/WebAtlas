import { defineDataset } from '../schema';
import { filesExist } from '../probes';

/**
 * Terrain rasters for the analysis tools (A3): the DEM, its slope and its aspect as COGs that the
 * API reads by window (Thống kê raster, Độ dốc và hướng dốc). Built from basemap.dem_region, since
 * FABDEM's source tiles are not kept on the server, so FABDEM's licence carries over.
 */
export const terrain = defineDataset({
  id: 'terrain',
  kind: 'derived',
  dependsOn: ['dem'],
  lineage: {
    statement:
      'Độ cao, độ dốc và hướng dốc dạng COG, dựng từ basemap.dem_region (FABDEM): độ dốc theo phương pháp Horn, '
      + 'kích thước ô theo vĩ độ; phục vụ công cụ Thống kê raster và Độ dốc và hướng dốc.',
    licence: 'CC-BY-NC-SA-4.0',
    sources: [],
  },
  stages: [
    {
      type: 'run',
      in: 'tools',
      argv: ['python3', 'packages/atlas-data/tools/terrain/build_terrain.py', '--out', 'var/terrain'],
      produces: 'var/terrain/{dem,slope,aspect}.tif',
      promoteTo: 'fetch-cog',
      promoteBy: '2027-06-30',
    },
  ],
  probe: filesExist('terrain', ['var/terrain/dem.tif', 'var/terrain/slope.tif', 'var/terrain/aspect.tif']),
});
