import { beforeEach, describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { requestAnalysisTool, resetAnalysisRequest, takeAnalysisRequest, useAnalysisRequest } from './request.store';

describe('analysis request store', () => {
  beforeEach(() => { resetAnalysisRequest(); });

  it('holds a request until it is taken, once', () => {
    requestAnalysisTool('nearest');
    expect(takeAnalysisRequest()).toBe('nearest');
    expect(takeAnalysisRequest()).toBeNull();
  });

  it('a later request replaces an untaken one', () => {
    requestAnalysisTool('nearest');
    requestAnalysisTool('elevation_profile');
    expect(takeAnalysisRequest()).toBe('elevation_profile');
  });

  it('subscribers see the request arrive and go', () => {
    const { result } = renderHook(() => useAnalysisRequest());
    expect(result.current).toBeNull();
    act(() => { requestAnalysisTool('zonal_elevation'); });
    expect(result.current).toBe('zonal_elevation');
    act(() => { takeAnalysisRequest(); });
    expect(result.current).toBeNull();
  });
});
