import type { ComponentProps } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceGraphView } from '@/lib/intelligence/dependencies/graph-view';
import type { ServiceGraphCanvasProps } from '@/components/service-graph/ServiceGraphCanvas';

const actions = vi.hoisted(() => ({
  connectServicesAction: vi.fn(),
  disconnectDependencyAction: vi.fn(),
  reviewSuggestedDependencyAction: vi.fn(),
  getGraphNodeDetailsAction: vi.fn().mockResolvedValue(null),
  getGraphStatusesAction: vi.fn().mockResolvedValue(null),
  expandNeighboursAction: vi.fn().mockResolvedValue(null),
  getGraphAtAction: vi.fn(),
  getGraphTimelineAction: vi.fn().mockResolvedValue({ ok: false, message: 'x' }),
  diffGraphAction: vi.fn().mockResolvedValue({ ok: false, message: 'x' }),
  findSpofAction: vi.fn().mockResolvedValue({ ok: false, message: 'x' }),
  simulateFailureAction: vi.fn().mockResolvedValue({ ok: false, message: 'x' }),
  listGraphViewsAction: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  createGraphViewAction: vi.fn(),
  deleteGraphViewAction: vi.fn(),
  shareGraphViewAction: vi.fn(),
  revokeGraphShareAction: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());
const png = vi.hoisted(() => ({ svgToPngBlob: vi.fn() }));
vi.mock('@/app/(app)/services/graph/actions', () => actions);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push, replace: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/service-graph/png-export', () => png);
// React Flow cannot measure anything in jsdom; a stub shows what the explorer hands the canvas.
vi.mock('@/components/service-graph/ServiceGraphCanvas', async () => {
  const { useEffect } = await import('react');
  return {
    default: function StubCanvas(props: ServiceGraphCanvasProps) {
      const { onExportReady } = props;
      useEffect(() => {
        onExportReady?.(() => '<svg width="10" height="10"></svg>');
      }, [onExportReady]);
      return (
        <div
          data-testid="canvas"
          data-emphasis={[...(props.emphasis?.keys ?? [])].sort().join(',')}
          data-fit={props.fit ? props.fit.keys.join(',') || 'all' : ''}
          data-direction={props.direction}
          data-group={props.groupBy ?? ''}
          data-pulse={[...(props.pulse ?? [])].sort().join(',')}
        >
          {props.items.map(item => (
            <button
              key={item.key}
              type="button"
              onClick={() => props.onSelect(item.key)}
              onContextMenu={event => {
                event.preventDefault();
                props.onNodeContextMenu?.(item.key, 10, 10);
              }}
            >
              node {item.name}
            </button>
          ))}
        </div>
      );
    },
  };
});

import ServiceGraphExplorer from '@/components/service-graph/ServiceGraphExplorer';

const node = (id: string, name: string, teamId: string) => ({
  id,
  name,
  teamId,
  teamName: teamId === 't1' ? 'Storefront' : 'Data',
  openIncidents: 0,
  highestOpenUrgency: null,
  status: 'OPERATIONAL' as const,
});
const calm: ServiceGraphView = {
  nodes: [node('web', 'Web', 't1'), node('db', 'Orders DB', 't2'), node('cache', 'Cache', 't2')],
  edges: [
    {
      id: 'e1',
      upstreamServiceId: 'db',
      downstreamServiceId: 'web',
      origin: 'DECLARED',
      status: 'ACTIVE',
      confidence: 1,
    },
  ],
  truncated: false,
  businessServices: [
    {
      id: 'checkout',
      name: 'Checkout',
      teamId: 't1',
      teamName: 'Storefront',
      criticality: 'TIER_0',
      status: 'OPERATIONAL',
      reasons: [],
      openIncidents: 0,
      memberCount: 1,
    },
  ],
  memberEdges: [{ businessServiceId: 'checkout', serviceId: 'web', critical: true }],
  supportEdges: [],
  focus: null,
};
const impacted: ServiceGraphView = {
  ...calm,
  nodes: calm.nodes.map(n => (n.id === 'web' ? { ...n, status: 'MAJOR_OUTAGE' as const } : n)),
};
const viewer = {
  id: 'u1',
  isAdmin: false,
  canOrgViews: false,
  seesSuggestions: true,
  embedEnabled: false,
  teams: [],
  squireName: null,
};

type Initial = ComponentProps<typeof ServiceGraphExplorer>['initial'];
const mount = (
  over: { data?: ServiceGraphView; initial?: Partial<Initial>; canEdit?: boolean } = {}
) =>
  render(
    <ServiceGraphExplorer
      graph={over.data ?? calm}
      teams={[]}
      canEdit={over.canEdit ?? true}
      viewer={viewer}
      focusName={null}
      initial={{ q: '', team: '', impacted: false, view: 'graph', ...over.initial }}
    />
  );

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/services/graph');
});

describe('open on what is wrong', () => {
  it('fits the impacted nodes and their neighbours, dims the rest, and shows everything on request', async () => {
    mount({ data: impacted });
    const canvas = await screen.findByTestId('canvas');
    expect(canvas).toHaveAttribute('data-emphasis', 'bs:checkout,svc:db,svc:web');
    expect(canvas).toHaveAttribute('data-fit', 'svc:web,svc:db,bs:checkout');
    expect(screen.getByText('Showing what is impacted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-emphasis', '');
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-fit', 'all');
    expect(screen.queryByText('Showing what is impacted')).toBeNull();
    expect(window.location.search).toContain('scope=all');
  });

  it.each([
    ['nothing is impacted', { data: calm }],
    ['?scope=all is set', { data: impacted, initial: { scope: 'all' as const } }],
    ['a filter is set', { data: impacted, initial: { team: 't2' } }],
    ['a service is focused', { data: { ...impacted, focus: { kind: 'svc' as const, id: 'web' } } }],
  ])('behaves as before when %s', async (_name, over) => {
    mount(over);
    const canvas = await screen.findByTestId('canvas');
    expect(canvas).toHaveAttribute('data-emphasis', '');
    expect(canvas).toHaveAttribute('data-fit', '');
    expect(screen.queryByText('Showing what is impacted')).toBeNull();
  });

  it('drops the scope as soon as a filter is applied', async () => {
    mount({ data: impacted });
    await screen.findByTestId('canvas');
    fireEvent.click(screen.getByRole('button', { name: /Impacted only/ }));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-emphasis', '');
  });
});

describe('live change feedback', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => vi.useRealTimers());
  const web = (status: string, openIncidents = 0) => ({
    services: { web: { status, openIncidents, reasons: [] } },
    businessServices: {},
  });

  it('pulses a changed card and lists it in a notice that dismisses itself', async () => {
    actions.getGraphStatusesAction.mockResolvedValue(web('OPERATIONAL'));
    mount({ data: impacted });
    await screen.findByTestId('canvas');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-pulse', '');
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('1 service changed status');
    expect(notice).toHaveTextContent(/Web\s+Major outage to Operational/);
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-pulse', 'svc:web');
    await act(async () => {
      vi.advanceTimersByTime(1_600);
    });
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-pulse', '');
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('stays quiet when nothing changed, and the notice can be dismissed by hand', async () => {
    actions.getGraphStatusesAction.mockResolvedValueOnce(web('MAJOR_OUTAGE', 1));
    mount({ data: impacted });
    await screen.findByTestId('canvas');
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.queryByRole('status')).toBeNull();
    actions.getGraphStatusesAction.mockResolvedValue(web('DEGRADED'));
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('layout controls', () => {
  it('defaults to left to right with no grouping and keeps the URL clean', async () => {
    mount();
    const canvas = await screen.findByTestId('canvas');
    expect(canvas).toHaveAttribute('data-direction', 'RIGHT');
    expect(canvas).toHaveAttribute('data-group', '');
    expect(window.location.search).not.toMatch(/dir=|group=/);
  });

  it('round-trips direction and grouping through the URL and the popover', async () => {
    mount({ initial: { dir: 'DOWN', group: 'tier' } });
    const canvas = await screen.findByTestId('canvas');
    expect(canvas).toHaveAttribute('data-direction', 'DOWN');
    expect(canvas).toHaveAttribute('data-group', 'tier');
    expect(window.location.search).toContain('dir=down');
    expect(window.location.search).toContain('group=tier');
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Left to right' }));
    fireEvent.click(screen.getByRole('button', { name: 'Team' }));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-direction', 'RIGHT');
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-group', 'team');
    expect(window.location.search).not.toContain('dir=');
    expect(window.location.search).toContain('group=team');
  });

  it('saves the layout in a view', async () => {
    actions.createGraphViewAction.mockResolvedValue({ ok: true, data: null });
    mount({ initial: { dir: 'DOWN', group: 'tier' } });
    await screen.findByTestId('canvas');
    fireEvent.click(screen.getByRole('button', { name: /Views/ }));
    fireEvent.change(await screen.findByLabelText('Name for this view'), {
      target: { value: 'Tall' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(actions.createGraphViewAction).toHaveBeenCalled());
    const search = actions.createGraphViewAction.mock.calls[0][0].config.search;
    expect(search).toContain('dir=down');
    expect(search).toContain('group=tier');
  });

  it('applies the layout of a saved view', async () => {
    actions.listGraphViewsAction.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'v1',
          name: 'Wide teams',
          ownerId: 'u1',
          visibility: 'PRIVATE',
          shared: false,
          config: { focus: null, hops: null, search: 'dir=down&group=team' },
        },
      ],
    });
    mount();
    await screen.findByTestId('canvas');
    fireEvent.click(screen.getByRole('button', { name: /Views/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^Wide teams/ }));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-direction', 'DOWN');
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-group', 'team');
    actions.listGraphViewsAction.mockResolvedValue({ ok: true, data: [] });
  });
});

describe('shortcuts, context menu, PNG export and empty hint', () => {
  const press = (key: string, target: Element = document.body) =>
    fireEvent.keyDown(target, { key });

  it('/ focuses search, l toggles the legend, ? lists the shortcuts', async () => {
    mount();
    await screen.findByTestId('canvas');
    press('/');
    expect(screen.getByRole('textbox', { name: 'Search services' })).toHaveFocus();
    press('l', document.body);
    expect(screen.getByRole('button', { name: 'Legend' })).toHaveAttribute('aria-expanded', 'true');
    press('l', document.body);
    press('?');
    expect(await screen.findByText('Focus the selected service')).toBeInTheDocument();
  });

  it('f focuses the selected service and does nothing without one', async () => {
    mount();
    await screen.findByTestId('canvas');
    press('f');
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'node Web' }));
    press('f');
    expect(push).toHaveBeenCalledWith('/services/graph?focus=svc:web');
  });

  it('ignores shortcuts while typing, with a modifier, or over a dialog', async () => {
    mount();
    await screen.findByTestId('canvas');
    const legend = screen.getByRole('button', { name: 'Legend' });
    const search = screen.getByRole('textbox', { name: 'Search services' });
    press('l', search);
    fireEvent.keyDown(document.body, { key: 'l', ctrlKey: true });
    expect(legend).toHaveAttribute('aria-expanded', 'false');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    press('l');
    press('/');
    expect(legend).toHaveAttribute('aria-expanded', 'false');
    expect(search).not.toHaveFocus();
    dialog.remove();
    press('l');
    expect(legend).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens a context menu on a node, with editing actions only for editors', async () => {
    mount();
    fireEvent.contextMenu(await screen.findByRole('button', { name: 'node Web' }));
    const menu = screen.getByRole('menu', { name: 'Actions for Web' });
    expect(within(menu).getByRole('menuitem', { name: 'Open service' })).toHaveAttribute(
      'href',
      '/services/web'
    );
    expect(within(menu).getByRole('menuitem', { name: 'Open incidents' })).toHaveAttribute(
      'href',
      '/incidents?serviceId=web'
    );
    expect(within(menu).getByRole('menuitem', { name: 'Focus here' })).toHaveAttribute(
      'href',
      '/services/graph?focus=svc:web'
    );
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Show blast radius' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByText(/affected/)).toBeInTheDocument();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'node Web' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add dependency from here' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('offers no Add dependency to viewers who cannot edit, and Escape closes the menu', async () => {
    mount({ canEdit: false });
    fireEvent.contextMenu(await screen.findByRole('button', { name: 'node Checkout' }));
    expect(screen.getByRole('menuitem', { name: 'Open business service' })).toHaveAttribute(
      'href',
      '/services/business/checkout'
    );
    expect(screen.queryByRole('menuitem', { name: 'Add dependency from here' })).toBeNull();
    // Incidents filter by technical service only, so a business service has no such entry.
    expect(screen.queryByRole('menuitem', { name: 'Open incidents' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('exports the current layout as a PNG', async () => {
    png.svgToPngBlob.mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:png'), revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mount();
    await screen.findByTestId('canvas');
    fireEvent.keyDown(screen.getByRole('button', { name: /Export/ }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /PNG/ }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(png.svgToPngBlob).toHaveBeenCalledWith('<svg width="10" height="10"></svg>');
    click.mockRestore();
  });

  it('hints how to add the first dependency, only to people who can edit', async () => {
    const bare: ServiceGraphView = { ...calm, edges: [], memberEdges: [] };
    const first = mount({ data: bare });
    expect(await screen.findByText(/No dependencies yet/)).toBeInTheDocument();
    first.unmount();
    const viewerOnly = mount({ data: bare, canEdit: false });
    await screen.findByTestId('canvas');
    expect(screen.queryByText(/No dependencies yet/)).toBeNull();
    viewerOnly.unmount();
    mount();
    await screen.findByTestId('canvas');
    expect(screen.queryByText(/No dependencies yet/)).toBeNull();
  });
});
