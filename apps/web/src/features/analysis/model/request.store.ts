import { useSyncExternalStore } from 'react';
import type { RoiTool } from '../../roi/model/toolAvailability';

/**
 * A one-shot "open this analysis tool" from outside the menu (the command palette). The menu's
 * presenter takes it with takeAnalysisRequest(), so a request is acted on once.
 */
let pending: RoiTool | null = null;
const listeners = new Set<() => void>();

function emit() { for (const l of listeners) l(); }
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

export function requestAnalysisTool(tool: RoiTool): void { pending = tool; emit(); }

/** Returns the pending request, if any, and clears it. */
export function takeAnalysisRequest(): RoiTool | null {
  const tool = pending;
  if (tool !== null) { pending = null; emit(); }
  return tool;
}

export function useAnalysisRequest(): RoiTool | null { return useSyncExternalStore(subscribe, () => pending); }

/** Tests only. */
export function resetAnalysisRequest(): void { pending = null; emit(); }
