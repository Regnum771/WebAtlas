/**
 * The analysis wire contract: POST /api/analysis/:op returns an AnalysisResult,
 * and the assistant's analysis tools summarise the same shape.
 */
import type { EditableLayerKey } from './index.js';
import type { ResultGeometry } from './map-commands.js';
export declare const ANALYSIS_OPS: readonly ["buffer", "select_within", "nearest", "elevation_profile", "zonal_elevation", "admin_summary", "density", "enrich", "version_changes", "nearest_facility", "rings", "distance", "raster_stats", "slope_aspect"];
export type AnalysisOp = (typeof ANALYSIS_OPS)[number];
/** A layer an analysis reads: one of the 8 official layers, or a vector layer of a personal map. */
export type LayerRef = {
    kind: 'official';
    layerKey: EditableLayerKey;
} | {
    kind: 'personal';
    mapId: string;
    layerId: string;
};
/** A raster an analysis reads: a single-band raster of a personal map, or a terrain raster. */
export type RasterRef = {
    kind: 'personal';
    mapId: string;
    layerId: string;
} | {
    kind: 'terrain';
    name: 'dem' | 'slope' | 'aspect';
};
/** A sequential class, 0 lightest to 4 darkest, for choropleth results. */
export type Tone = 0 | 1 | 2 | 3 | 4;
export declare const TONES: readonly Tone[];
export interface AnalysisTableColumn {
    key: string;
    label: string;
    unit?: string;
    numeric?: boolean;
}
export interface AnalysisTable {
    columns: AnalysisTableColumn[];
    rows: Record<string, string | number | null>[];
}
/** One bar series drawn from the result's table: a category column and a value column. */
export interface AnalysisChart {
    kind: 'bar';
    label: string;
    unit?: string;
    categoryKey: string;
    valueKey: string;
    /** Ordered categories (classes, a histogram): draw them in table order, not largest first. */
    keepOrder?: boolean;
}
export interface AnalysisLegend {
    label: string;
    unit?: string;
    classes: {
        tone: Tone;
        min: number;
        max: number;
    }[];
}
export interface AnalysisRow {
    layerKey?: EditableLayerKey;
    featureId?: string;
    /** A row from a personal layer names its map and layer instead of an official layerKey. */
    mapId?: string;
    layerId?: string;
    name: string | null;
    lon?: number;
    lat?: number;
    distanceKm?: number;
}
export interface ProfileSample {
    distanceM: number;
    elevationM: number | null;
}
export interface AnalysisResult {
    op: AnalysisOp;
    /** Vietnamese label → value, rendered as rows in the result card and the print page. */
    summary: Record<string, number | string>;
    geometries: ResultGeometry[];
    /** ≤ 25 listed rows. */
    rows?: AnalysisRow[];
    profile?: ProfileSample[];
    attribution?: string;
    /** More matches existed than were drawn. */
    truncated?: boolean;
    /** A full table (per unit, per cell, per feature); Xuất CSV exports it when present. */
    table?: AnalysisTable;
    chart?: AnalysisChart;
    /** The classes of the toned geometries. */
    legend?: AnalysisLegend;
}
