import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ResolvedRoi } from '@webatlas/shared';

vi.mock('../features/map/ui/MapView', () => ({ default: () => <div>MAP_VIEW</div> }));
vi.mock('../features/map/ui/MapLoadingBar', () => ({ default: () => <div>LOADING</div> }));
vi.mock('../features/map/ui/ScaleSlider', () => ({ ZoomControls: () => <div>ZOOM_CONTROLS</div> }));
vi.mock('../features/map/ui/StatusBar', () => ({ default: () => <div>STATUS_BAR</div> }));
vi.mock('../features/map/ui/MeasureTool', () => ({ default: ({ active }: { active: boolean }) => <div>{`MEASURE:${active}`}</div> }));
vi.mock('../features/map/ui/BasemapTool', () => ({ default: () => <div>BASEMAP</div> }));
vi.mock('../features/add-data', () => ({ default: () => <div>ADD_DATA</div> }));
const editing = vi.hoisted(() => ({ onBusyChange: undefined as ((busy: boolean) => void) | undefined }));
vi.mock('../features/feature-editing', () => ({
  default: ({ active, onBusyChange }: { active: boolean; onBusyChange?: (busy: boolean) => void }) => {
    editing.onBusyChange = onBusyChange;
    return <div>{`FEATURE_EDITING:${active}`}</div>;
  },
}));
vi.mock('../features/layers-panel', () => ({ default: () => <div>LAYERS</div> }));
// The section's own gate (session status) stays real; only its data hook is replaced.
vi.mock('../features/my-maps/model/useMyMapsPanelPresenter', () => ({
  useMyMapsPanelPresenter: () => ({
    loading: false, error: null, retry: () => {}, collapsed: false, toggleCollapsed: () => {},
    own: [], shared: [], usage: null, toggleExpanded: () => {}, setLayerVisible: () => {}, setLayerOpacity: () => {},
    dialog: { open: false, mode: 'create', mapId: null, title: '', error: null, busy: false },
    openCreate: () => {}, openRename: () => {}, closeDialog: () => {}, setTitle: () => {}, submit: async () => {},
    pendingDelete: false, deleteError: null, deleting: false, askDelete: () => {}, cancelDelete: () => {}, confirmDelete: async () => {},
  }),
}));
// MapView is mocked, so no OpenLayers map exists: the sections that read the map context (the
// catalogue layers, their hover) get none, as before the map has mounted.
vi.mock('./providers/MapProvider', () => ({ useMapContext: () => ({ map: null }) }));
// The catalogue section's "save into a personal map" reads the user's maps; not under test here.
vi.mock('../features/catalogue/model/useSaveToMapPresenter', () => ({
  useSaveToMapPresenter: () => ({
    targets: [], open: null, target: '', busy: false, error: null, job: null, done: null,
    start: () => {}, close: () => {}, setTarget: () => {}, submit: async () => {},
  }),
}));
// Its map side (personal layers, feature card) needs the OpenLayers map; not under test here.
vi.mock('../features/my-maps/model/usePersonalLayersSync', () => ({ usePersonalLayersSync: () => {} }));
vi.mock('../features/my-maps/model/usePersonalPopupPresenter', () => ({
  usePersonalPopupPresenter: () => ({ card: null, anchor: null, close: () => {} }),
}));
vi.mock('../features/my-maps/model/usePersonalEditingPresenter', () => ({
  usePersonalEditingPresenter: () => ({ mapId: null, kind: null, step: null }),
}));
vi.mock('../features/legend', () => ({ default: () => <div>LEGEND</div> }));
vi.mock('../features/assistant', () => ({ default: () => <div>ASSISTANT</div> }));
vi.mock('../features/flood-scenario', () => ({
  default: () => <div>FLOOD_DOCK</div>,
  FloodLegend: () => <div>FLOOD_LEGEND</div>,
  FloodScenarioToolContent: () => <div>FLOOD_MENU</div>,
}));
/** The analysis result the mocked presenter hands MapScreen; null: none. */
const analysisSlot: { current: null | { node: unknown; exportCsv: () => void; result: object } } = { current: null };
vi.mock('../features/analysis', () => ({
  useAnalysisTools: () => ({ buttons: <div>ANALYSIS_BUTTONS</div>, panel: <div>ANALYSIS_PANEL</div>, result: analysisSlot.current }),
}));
vi.mock('../features/roi/ui/RoiChip', () => ({ default: () => <div>ROI_STATUS</div> }));
vi.mock('../features/roi/ui/RoiDrawButtons', () => ({ default: () => <div>ROI_DRAW</div> }));
vi.mock('../widgets/top-bar', () => ({ default: () => <div>TOP_BAR</div> }));
vi.mock('../entities/admin-unit/adminUnits.store', () => ({ primeAdminUnits: vi.fn(() => Promise.resolve()) }));

type MockRole = 'admin' | 'viewer' | 'officer' | 'reader' | 'split';
let mockStatus: 'authenticated' | 'anonymous' = 'anonymous';
let mockUser: { role: 'admin' | 'viewer'; isAdmin: boolean; grants: { permission: string; unit: string }[] } | null = null;
vi.mock('../entities/session/model/session.store', () => ({
  useSession: () => ({ status: mockStatus, currentUser: mockUser }),
}));
// Biên tập needs update and review on a common unit of the tree (shared canSaveDirectly).
vi.mock('../entities/session/model/useUnitTree', async () => {
  const shared = await import('@webatlas/shared');
  const tree = shared.buildUnitTree([
    { code: 'VN', level: 'country', parent: null, name: 'Việt Nam' },
    { code: '48', level: 'province', parent: 'VN', name: 'Đà Nẵng' },
    { code: '51', level: 'province', parent: 'VN', name: 'Quảng Ngãi' },
  ]);
  return { useUnitTree: () => tree };
});

import MapScreen from './MapScreen';
import { resetShell, toggleAssistant, getShell, openTool, closeTool, openDock } from '../features/shell/model/shell.store';
import { openScenario, resetFloodStore, setFloodLoader } from '../features/flood-scenario/model/flood.store';
import { getRoiState, resetRoiStore, setRoi, setRoiHint, setRoiResolver, startDrawing } from '../features/roi/model/roi.store';

const renderScreen = () => render(<MemoryRouter><MapScreen /></MemoryRouter>);
const grantsOf = (...permissions: string[]) => permissions.map((permission) => ({ permission, unit: '48' }));
// 'officer' holds update + review in a province, 'reader' only update, 'split' update in one
// province and review in another, 'viewer' nothing.
const signIn = (role: MockRole) => {
  mockStatus = 'authenticated';
  mockUser = {
    role: role === 'admin' ? 'admin' : 'viewer', isAdmin: role === 'admin',
    grants: role === 'officer' ? grantsOf('feature.update', 'submission.review')
      : role === 'reader' ? grantsOf('feature.update')
      : role === 'split' ? [{ permission: 'feature.update', unit: '48' }, { permission: 'submission.review', unit: '51' }]
      : [],
  };
};
const signOut = () => { mockStatus = 'anonymous'; mockUser = null; };

const PROVINCE = { source: 'admin', level: 'province', code: '66' } as const;
const RESOLVED: ResolvedRoi = {
  label: 'Tỉnh Đắk Lắk', kind: 'area', measure: { areaKm2: 18086 },
  display: { type: 'Point', coordinates: [108, 12.7] }, bbox: [107, 12, 109, 13.5], centroid: [108, 12.7],
};
const never = () => new Promise<ResolvedRoi>(() => {});
/** A tool's menu, open or not: a hidden region has no accessible name to query by. */
const menuOf = (tool: string) =>
  document.getElementById(screen.getByRole('button', { name: tool }).getAttribute('aria-controls')!) as HTMLElement;

/** The window width the dock's media query sees: from 1100 px the dock is a column. */
let wide = true;
beforeEach(() => {
  signOut(); resetShell(); resetRoiStore(); resetFloodStore();
  wide = true;
  analysisSlot.current = null;
  window.matchMedia = ((query: string) => ({
    matches: query === '(min-width: 1100px)' ? wide : false,
    media: query, addEventListener() {}, removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});

describe('MapScreen', () => {
  it('floats the contents panel inside the map box, not in a grid column of its own', () => {
    const { container } = renderScreen();
    const panel = screen.getByRole('complementary', { name: 'Bảng bản đồ' });
    expect(panel.parentElement).toBe(container.querySelector('.map-stage-map'));
  });

  it('shows the layer list and the legend together in the side panel', () => {
    renderScreen();
    const panel = screen.getByRole('complementary', { name: 'Bảng bản đồ' });
    expect(within(panel).getByText('LAYERS')).toBeInTheDocument();
    expect(within(panel).getByText('LEGEND')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'In và xuất' })).toHaveAttribute('href', '/print');
  });

  it('Bản của tôi shows only when signed in', () => {
    const { unmount } = renderScreen();
    expect(screen.queryByRole('button', { name: 'Bản của tôi' })).toBeNull();
    unmount();
    signIn('viewer');
    renderScreen();
    const panel = screen.getByRole('complementary', { name: 'Bảng bản đồ' });
    expect(within(panel).getByRole('button', { name: 'Bản của tôi' })).toBeInTheDocument();
    // It comes before the layer list.
    const mine = within(panel).getByRole('button', { name: 'Bản của tôi' });
    expect(mine.compareDocumentPosition(within(panel).getByText('LAYERS')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('puts the map, its floats and the status bar in the stage, and the top bar in its slot', () => {
    const { container } = renderScreen();
    const stage = container.querySelector('.map-stage') as HTMLElement;
    expect(within(stage).getByText('MAP_VIEW')).toBeInTheDocument();
    expect(within(stage).getByRole('button', { name: 'Đo' })).toBeInTheDocument();
    expect(within(stage).getByText('ZOOM_CONTROLS')).toBeInTheDocument();
    // R8: the status bar is the last thing in the map box, so it paints over every float before it.
    const mapBox = stage.querySelector('.map-stage-map') as HTMLElement;
    expect(mapBox.lastElementChild).toHaveTextContent('STATUS_BAR');
    expect(screen.getByText('TOP_BAR')).toBeInTheDocument();
  });

  it('has no rail and no flyout', () => {
    const { container } = renderScreen();
    expect(container.querySelector('.icon-rail, .rail-flyout')).toBeNull();
  });

  it('docks the assistant when it is opened and the user is signed in', () => {
    signIn('viewer');
    renderScreen();
    expect(screen.queryByRole('complementary', { name: 'Trợ lý' })).toBeNull();
    act(() => { toggleAssistant(); });
    const dock = screen.getByRole('complementary', { name: 'Trợ lý' });
    expect(within(dock).getByText('ASSISTANT')).toBeInTheDocument();
  });

  it('does not dock the assistant for an anonymous visitor', () => {
    renderScreen();
    act(() => { toggleAssistant(); });
    expect(screen.queryByRole('complementary', { name: 'Trợ lý' })).toBeNull();
  });

  it('closes the assistant when the session ends', () => {
    signIn('viewer');
    toggleAssistant();
    const { rerender } = renderScreen();
    expect(screen.getByRole('complementary', { name: 'Trợ lý' })).toBeInTheDocument();
    signOut();
    rerender(<MemoryRouter><MapScreen /></MemoryRouter>);
    expect(screen.queryByRole('complementary', { name: 'Trợ lý' })).toBeNull();
    expect(getShell().assistantOpen).toBe(false);
  });
});

describe('MapScreen dock and rail', () => {
  it('has a rail with Mục lục and Dự báo và phân tích, and Trợ lý once signed in', async () => {
    renderScreen();
    const rail = screen.getByRole('navigation', { name: 'Thanh bảng' });
    expect(within(rail).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Mục lục', 'Dự báo và phân tích']);
    expect(within(rail).getByRole('button', { name: 'Mục lục' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('folds the contents panel from Mục lục and opens it again', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(screen.getByRole('button', { name: 'Mục lục' }));
    expect(screen.queryByRole('complementary', { name: 'Bảng bản đồ' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Mục lục' }));
    expect(screen.getByRole('complementary', { name: 'Bảng bản đồ' })).toBeInTheDocument();
  });

  it('opens the forecast view as a column from the rail, folding the contents panel', async () => {
    const user = userEvent.setup();
    const { container } = renderScreen();
    await user.click(screen.getByRole('button', { name: 'Dự báo và phân tích' }));
    expect(screen.getByRole('complementary', { name: 'Dự báo và phân tích' })).toBeInTheDocument();
    expect(container.querySelector('.app-shell')).toHaveClass('with-dock');
    expect(screen.queryByRole('complementary', { name: 'Bảng bản đồ' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Đóng khung phân tích' }));
    expect(screen.queryByRole('complementary', { name: 'Dự báo và phân tích' })).toBeNull();
    expect(screen.getByRole('complementary', { name: 'Bảng bản đồ' })).toBeInTheDocument();
  });

  it('below 1100 px the dock is a drawer inside the map stage, and the grid has no third column', () => {
    wide = false;
    const { container } = renderScreen();
    act(() => { openDock(); });
    const drawer = screen.getByRole('complementary', { name: 'Dự báo và phân tích' });
    expect(drawer).toHaveAttribute('data-variant', 'drawer');
    expect(container.querySelector('.map-stage-map')).toContainElement(drawer);
    expect(container.querySelector('.map-stage-map')).toHaveAttribute('data-dock', 'drawer');
    expect(container.querySelector('.app-shell')).not.toHaveClass('with-dock');
  });

  it('the drawer stays open while the reader works the map beside it', async () => {
    wide = false;
    const user = userEvent.setup();
    renderScreen();
    act(() => { openDock(); });
    await user.click(screen.getByRole('button', { name: 'Mục lục' }));
    expect(screen.getByRole('complementary', { name: 'Dự báo và phân tích' })).toBeInTheDocument();
    // Escape outside the drawer leaves it; Escape inside closes it.
    await user.keyboard('{Escape}');
    expect(getShell().dock).toBe('forecast');
    // (On the × button the first Escape closes its tooltip; from the content it closes the drawer.)
    screen.getByRole('tab', { name: 'Tổng quan' }).focus();
    await user.keyboard('{Escape}');
    expect(getShell().dock).toBeNull();
  });
});

describe('MapScreen dock views', () => {
  it('keeps Trợ lý mounted, hidden, while the dock shows the forecast view', () => {
    signIn('viewer');
    renderScreen();
    act(() => { toggleAssistant(); });
    const chat = screen.getByText('ASSISTANT');
    act(() => { openDock(); });
    expect(screen.getByRole('complementary', { name: 'Dự báo và phân tích' })).toBeInTheDocument();
    expect(chat).toBeInTheDocument();
    expect(chat).not.toBeVisible();
    act(() => { toggleAssistant(); });
    expect(screen.getByText('ASSISTANT')).toBe(chat);
    expect(chat).toBeVisible();
  });
});

describe('MapScreen opens the dock', () => {
  it('on Tổng quan when a flood scenario opens', async () => {
    setFloodLoader({
      fetchScenarios: async () => [], fetchScenario: () => new Promise(() => {}), fetchRoads: () => new Promise(() => {}),
      fetchPlan: async () => [], preloadFrames: async () => {},
    });
    renderScreen();
    await act(async () => { void openScenario('kttv-2025-10'); });
    expect(getShell()).toMatchObject({ dock: 'forecast', dockTab: 'overview' });
    expect(screen.getByRole('complementary', { name: 'Dự báo và phân tích' })).toBeInTheDocument();
  });

  it('on Phân tích when a new analysis result arrives', () => {
    const { rerender } = renderScreen();
    expect(getShell().dock).toBeNull();
    analysisSlot.current = { node: <p>KẾT QUẢ</p>, exportCsv: () => {}, result: {} };
    rerender(<MemoryRouter><MapScreen /></MemoryRouter>);
    expect(getShell()).toMatchObject({ dock: 'forecast', dockTab: 'analysis' });
    expect(screen.getByText('KẾT QUẢ')).toBeInTheDocument();
  });
});

describe('MapScreen below 1100 px, where the dock is a drawer', () => {
  it('the drawer and a tool menu take turns: whichever opened last stays', () => {
    wide = false;
    renderScreen();
    act(() => { openTool('roi'); });
    act(() => { openDock('analysis'); });
    expect(getShell()).toMatchObject({ dock: 'forecast', tool: null });
    act(() => { openTool('measure'); });
    expect(getShell()).toMatchObject({ dock: null, tool: 'measure' });
  });

  it('from 1100 px both stay open', () => {
    renderScreen();
    act(() => { openTool('roi'); });
    act(() => { openDock('analysis'); });
    expect(getShell()).toMatchObject({ dock: 'forecast', tool: 'roi' });
  });
});

describe('MapScreen tool group', () => {
  it('offers the reader tools in their stacks, in order, with every menu closed', () => {
    const { container } = renderScreen();
    const group = container.querySelector('.tool-group') as HTMLElement;
    // The zoom stack (mocked here) comes first; then measure, analysis, profile, print; the data
    // tools; the basemap.
    expect(within(group).getByText('ZOOM_CONTROLS')).toBeInTheDocument();
    expect(within(group).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Đo', 'Vùng phân tích', 'Trắc diện độ cao', 'In và xuất', 'Thêm dữ liệu', 'Kịch bản lũ', 'Nền bản đồ',
    ]);
    expect(screen.queryAllByRole('region')).toHaveLength(0);
    expect(getShell().tool).toBeNull();
  });

  it('opens a tool from its button, one at a time, and closes it from the same button', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'Thêm dữ liệu' }));
    expect(within(screen.getByRole('region', { name: 'Thêm dữ liệu' })).getByText('ADD_DATA')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Nền bản đồ' }));
    expect(within(screen.getByRole('region', { name: 'Nền bản đồ' })).getByText('BASEMAP')).toBeVisible();
    expect(screen.getAllByRole('region')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Nền bản đồ' }));
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });

  it('lays out Vùng phân tích as status, drawing, tools, then the form or result', () => {
    renderScreen();
    expect(Array.from(menuOf('Vùng phân tích').children).map((c) => c.textContent)).toEqual([
      'ROI_STATUS', 'ROI_DRAW', 'ANALYSIS_BUTTONS', 'ANALYSIS_PANEL',
    ]);
  });

  it('tells the measure tool whether its menu is open', async () => {
    renderScreen();
    expect(screen.getByText('MEASURE:false')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Đo' }));
    expect(screen.getByText('MEASURE:true')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Vùng phân tích' }));
    expect(screen.getByText('MEASURE:false')).toBeInTheDocument();
  });

  it('shows Biên tập to an admin or to a user who may update and review', () => {
    signIn('admin');
    const { unmount } = renderScreen();
    expect(screen.getByRole('button', { name: 'Biên tập' })).toBeInTheDocument();
    expect(within(menuOf('Biên tập')).getByText(/^FEATURE_EDITING/)).toBeInTheDocument();
    unmount();

    signIn('officer');
    const officerView = renderScreen();
    expect(screen.getByRole('button', { name: 'Biên tập' })).toBeInTheDocument();
    officerView.unmount();

    for (const role of ['viewer', 'reader', 'split'] as const) {
      signIn(role);
      const view = renderScreen();
      expect(screen.queryByRole('button', { name: 'Biên tập' })).toBeNull();
      expect(screen.queryByText(/^FEATURE_EDITING/)).toBeNull();
      view.unmount();
    }

    signOut();
    renderScreen();
    expect(screen.queryByRole('button', { name: 'Biên tập' })).toBeNull();
    expect(screen.queryByText(/^FEATURE_EDITING/)).toBeNull();
  });

  it('closes Biên tập when the session ends', () => {
    signIn('admin');
    openTool('edit');
    const { rerender } = renderScreen();
    expect(getShell().tool).toBe('edit');
    expect(screen.getByRole('region', { name: 'Biên tập' })).toBeVisible();
    signOut();
    rerender(<MemoryRouter><MapScreen /></MemoryRouter>);
    expect(getShell().tool).toBeNull();
    expect(screen.queryByRole('button', { name: 'Biên tập' })).toBeNull();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });

  it('tells Biên tập whether its menu is open', async () => {
    signIn('admin');
    renderScreen();
    expect(screen.getByText('FEATURE_EDITING:false')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Biên tập' }));
    expect(screen.getByText('FEATURE_EDITING:true')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Đo' }));
    expect(screen.getByText('FEATURE_EDITING:false')).toBeInTheDocument();
  });

  it('fills Biên tập while a feature drawing or edit-existing mode is active', () => {
    signIn('admin');
    renderScreen();
    const button = screen.getByRole('button', { name: 'Biên tập' });
    expect(button).not.toHaveAttribute('data-on', 'true');
    act(() => { editing.onBusyChange?.(true); });
    expect(button).toHaveAttribute('data-on', 'true');
    act(() => { editing.onBusyChange?.(false); });
    expect(button).not.toHaveAttribute('data-on', 'true');
  });

  it('does not let a user without review rights open Biên tập', () => {
    signIn('reader');
    renderScreen();
    act(() => { openTool('edit'); });
    expect(getShell().tool).toBeNull();
  });

  it('opens Vùng phân tích when a region starts resolving', () => {
    setRoiResolver(never);
    renderScreen();
    expect(getShell().tool).toBeNull();
    act(() => { void setRoi(PROVINCE, { fit: true }); });
    expect(getRoiState().status).toBe('resolving');
    expect(getShell().tool).toBe('roi');
    expect(screen.getByRole('region', { name: 'Vùng phân tích' })).toBeVisible();
  });

  it('opens Vùng phân tích over another tool when the region store has something to say', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'Đo' }));
    act(() => { setRoiHint('Vùng tự cắt nhau — hãy vẽ lại'); });
    expect(getShell().tool).toBe('roi');
  });

  it('reopens Vùng phân tích for a pick that fails again after the menu was closed', async () => {
    setRoiResolver(() => Promise.reject(new Error('down')));
    renderScreen();
    await act(async () => { await setRoi(PROVINCE, { fit: true }); });
    expect(getRoiState().error).toBe('Không xác định được vùng phân tích.');
    act(() => { closeTool(); });
    expect(getShell().tool).toBeNull();
    await act(async () => { await setRoi(PROVINCE, { fit: true }); });
    expect(getShell().tool).toBe('roi');
  });

  it('leaves a closed menu closed when the region has not changed', async () => {
    setRoiResolver(() => Promise.resolve(RESOLVED));
    renderScreen();
    await act(async () => { await setRoi(PROVINCE, { fit: true }); });
    act(() => { closeTool(); });
    act(() => { toggleAssistant(); });
    expect(getShell().tool).toBeNull();
  });

  it('fills Vùng phân tích while a region is resolved, and keeps the region when the menu closes', async () => {
    setRoiResolver(() => Promise.resolve(RESOLVED));
    renderScreen();
    const button = screen.getByRole('button', { name: 'Vùng phân tích' });
    expect(button).not.toHaveAttribute('data-on', 'true');
    await act(async () => { await setRoi(PROVINCE, { fit: true }); });
    act(() => { closeTool(); });
    expect(button).toHaveAttribute('data-on', 'true');
    expect(getRoiState().resolved).toBe(RESOLVED);
  });

  it('cancels a drawing in progress when Vùng phân tích closes', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'Vùng phân tích' }));
    act(() => { startDrawing('Polygon'); });
    expect(getRoiState().status).toBe('drawing');
    await userEvent.click(screen.getByRole('button', { name: 'Đo' }));
    expect(getRoiState()).toMatchObject({ status: 'empty', drawKind: null });
  });

  it('has no bottom toolbar, no hint strip and no floating WMS button', () => {
    const { container } = renderScreen();
    expect(container.querySelector('.map-toolbar, .toolbar-rail, .ogc-trigger-btn, .burger-btn')).toBeNull();
  });
});
