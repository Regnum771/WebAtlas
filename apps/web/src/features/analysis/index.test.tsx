import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ResolvedRoi } from '@webatlas/shared';

vi.mock('../dictionary', async () => {
  const shared = await import('@webatlas/shared');
  return { useDictionary: () => shared.DICTIONARY };
});
vi.mock('../map/model/useMapCommands', () => ({ useMapCommands: () => vi.fn() }));
vi.mock('../../entities/session/model/session.store', () => ({ useSession: () => ({ status: 'anonymous' }) }));
vi.mock('../../app/providers/MapProvider', () => ({ useMapContext: () => ({ map: null }) }));

import { useAnalysisTools } from './index';
import { getRoiState, resetRoiStore, setRoi, setRoiResolver } from '../roi/model/roi.store';
import { requestAnalysisTool, resetAnalysisRequest } from './model/request.store';

const line: ResolvedRoi = {
  label: 'Sông Thu Bồn', kind: 'line', measure: { lengthKm: 212.4 },
  display: { type: 'LineString', coordinates: [[108, 15], [108.1, 15.1]] }, bbox: [108, 15, 108.1, 15.1], centroid: [108.05, 15.05],
};

function Tools() {
  const { buttons, panel } = useAnalysisTools();
  return <>{buttons}{panel}</>;
}
function Harness() {
  return <QueryClientProvider client={new QueryClient()}><Tools /></QueryClientProvider>;
}

describe('useAnalysisTools', () => {
  beforeEach(() => resetRoiStore());

  it('with no region, the tools share the one line that asks for a region', () => {
    render(<Harness />);
    expect(screen.getAllByText('Vẽ hoặc chọn một vùng trước.')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Gần nhất' })).toHaveAccessibleDescription('Vẽ hoặc chọn một vùng trước.');
  });

  it('with a region, each tool it does not suit gives its own reason', async () => {
    setRoiResolver(() => Promise.resolve(line));
    render(<Harness />);
    await act(async () => { await setRoi({ source: 'feature', layerKey: 'rivers', featureId: 'r1', whole: true }, { fit: false }); });
    expect(screen.queryByText('Vẽ hoặc chọn một vùng trước.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Thống kê độ cao' })).toHaveAccessibleDescription('Cần một vùng — thêm bán kính');
    expect(screen.getByRole('button', { name: 'Gần nhất' })).not.toHaveAttribute('aria-disabled');
  });

  describe('a tool asked for from the command palette', () => {
    beforeEach(() => resetAnalysisRequest());

    it('opens when the region suits it, and its button takes focus', async () => {
      setRoiResolver(() => Promise.resolve(line));
      render(<Harness />);
      await act(async () => { await setRoi({ source: 'feature', layerKey: 'rivers', featureId: 'r1', whole: true }, { fit: false }); });
      await act(async () => {
        requestAnalysisTool('elevation_profile');
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      });
      expect(screen.getByRole('region', { name: 'Trắc diện độ cao' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Trắc diện độ cao' })).toHaveFocus();
    });

    it('with no region it opens nothing, says why, and focuses the tool', async () => {
      render(<Harness />);
      await act(async () => {
        requestAnalysisTool('nearest');
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      });
      expect(screen.queryByRole('button', { name: 'Chạy' })).toBeNull();
      expect(getRoiState().hint).toBe('Chưa có vùng phân tích');
      expect(screen.getByRole('button', { name: 'Gần nhất' })).toHaveFocus();
    });
  });
});
