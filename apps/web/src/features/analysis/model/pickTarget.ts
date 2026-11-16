import { useCallback, useEffect, useRef, useState } from 'react';
import type OlMap from 'ol/Map';
import type MapBrowserEvent from 'ol/MapBrowserEvent';
import { toLonLat } from 'ol/proj';
import { EDITABLE_LAYER_KEYS, type EditableLayerKey } from '@webatlas/shared';
import { useMapContext } from '../../../app/providers/MapProvider';
import { claimDrawing, releaseDrawing } from '../../map/model/drawingState';
import { foldContentsFor, releaseContentsFold } from '../../shell/model/shell.store';
import { OVERLAY_LAYER_IDS, isPersonalLayer } from '../../map/model/overlayLayers';
import { personalFeatureAt } from '../../my-maps/model/personalLayers';
import type { DistanceTarget } from './tools';

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/**
 * What a click picks for Khoảng cách: a personal feature under the cursor (with the personal
 * cards' own tolerance), else an official thematic feature, else the clicked point.
 */
export function pickAt(map: OlMap, pixel: number[], coordinate: number[]): DistanceTarget {
  const personal = personalFeatureAt(map, pixel);
  if (personal) {
    const name = personal.feature.properties?.ten ?? personal.feature.properties?.name;
    return {
      personalFeature: { mapId: personal.mapId, layerId: personal.layerId, featureId: String(personal.feature.id) },
      label: typeof name === 'string' && name ? name : 'Đối tượng của tôi',
    };
  }
  let official: DistanceTarget | null = null;
  map.forEachFeatureAtPixel(pixel, (f, layer) => {
    if (isPersonalLayer(layer) || OVERLAY_LAYER_IDS.has(layer?.get('id'))) return undefined;
    const p = f.getProperties();
    const id = p.id ?? String(f.getId() ?? '').split('.').pop();
    if (typeof p.layerKey === 'string' && (EDITABLE_LAYER_KEYS as readonly string[]).includes(p.layerKey) && id) {
      official = { feature: { layerKey: p.layerKey as EditableLayerKey, featureId: String(id) }, label: p.name ?? p.layerKey };
      return true;
    }
    return undefined;
  });
  if (official) return official;
  const [lon, lat] = toLonLat(coordinate);
  return { point: [round5(lon), round5(lat)], label: `${round5(lat)}, ${round5(lon)}` };
}

/**
 * Arms one map click for Khoảng cách: while armed, the click belongs to the pick (the popup
 * stands aside, as it does for drawing), and Esc cancels.
 */
export function usePickTarget(onPick: (t: DistanceTarget) => void): { picking: boolean; start: () => void; cancel: () => void } {
  const { map } = useMapContext();
  const [picking, setPicking] = useState(false);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  const cancel = useCallback(() => setPicking(false), []);
  const start = useCallback(() => setPicking(true), []);

  // Below 1100 px Mục lục and the menu leave too little map to click on, as for drawing (F3).
  useEffect(() => {
    if (!picking || window.matchMedia?.('(max-width: 1099.98px)').matches !== true) return;
    foldContentsFor('drawing');
    return () => releaseContentsFold('drawing');
  }, [picking]);

  useEffect(() => {
    if (!picking || !map) return;
    claimDrawing('pick');
    const onClick = (e: MapBrowserEvent) => {
      onPickRef.current(pickAt(map, e.pixel, e.coordinate));
      setPicking(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPicking(false); };
    map.on('singleclick', onClick);
    window.addEventListener('keydown', onKey);
    return () => {
      map.un('singleclick', onClick);
      window.removeEventListener('keydown', onKey);
      releaseDrawing('pick');
    };
  }, [picking, map]);

  return { picking, start, cancel };
}
