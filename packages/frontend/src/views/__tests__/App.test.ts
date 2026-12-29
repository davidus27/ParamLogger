import { describe, it, expect, vi, afterEach, beforeEach, type Mock } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { Parameter } from '@param-logger/shared';
import { ParameterLocation } from '@param-logger/shared';

type Scope = { id: string; name: string; allowlist: string[]; denylist: string[] };

function makeParam(id: string, domain: string): Parameter {
  return {
    id,
    domain,
    method: 'GET',
    normalizedPath: '/api',
    location: ParameterLocation.QUERY,
    name: id,
    valueTypes: [],
    flags: [],
    count: 1,
    firstSeen: new Date(),
    lastSeen: new Date(),
  };
}

const everything: Scope = { id: 's1', name: 'everything', allowlist: [], denylist: [] };
const notB: Scope = { id: 's2', name: 'not b', allowlist: [], denylist: ['b.com'] };

function createCaido(parameters: Parameter[], scope: Scope | undefined) {
  let current = scope;
  const scopeListeners: Array<(e: { scopeId: string | undefined }) => void> = [];
  const caido = {
    backend: {
      getInventory: vi.fn(async () => parameters),
      getDomains: vi.fn(async () => []),
      getStats: vi.fn(async () => ({
        totalRequests: 0,
        totalParams: parameters.length,
        uniqueParams: parameters.length,
        domains: 0,
        endpoints: 0,
      })),
      getCurrentProject: vi.fn(async () => ({ projectId: 'p1', projectName: 'Project' })),
      getRequestIdsForParam: vi.fn(async (_id: string) => ['req-1', 'req-2']),
      onEvent: vi.fn(() => ({ stop: () => {} })),
    },
    replay: {
      createSession: vi.fn(async () => {}),
    },
    search: {
      setQuery: vi.fn(),
    },
    window: {
      showToast: vi.fn(),
    },
    scopes: {
      getCurrentScope: () => current,
      onCurrentScopeChange: (cb: (typeof scopeListeners)[number]) => {
        scopeListeners.push(cb);
        return { stop: () => {} };
      },
    },
    navigation: {
      onPageChange: () => ({ stop: () => {} }),
      goTo: vi.fn(),
    },
  };
  return {
    caido,
    selectScope(next: Scope | undefined) {
      current = next;
      scopeListeners.forEach(cb => cb({ scopeId: next?.id }));
    },
  };
}

let wrapper: VueWrapper | undefined;

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = '';
});

// App's composables are module singletons; reset modules for a clean slate.
async function mountApp(parameters: Parameter[], scope: Scope | undefined) {
  vi.resetModules();
  const App = (await import('../App.vue')).default;
  const sdk = createCaido(parameters, scope);
  wrapper = mount(App, { attachTo: document.body, global: { provide: { caido: sdk.caido } } });
  await flushPromises();
  return { ...sdk, wrapper };
}

const inventory = [makeParam('a1', 'a.com'), makeParam('b1', 'b.com')];

describe('App — scope changes', () => {
  it('loads the inventory once on mount, including when a scope is already selected', async () => {
    const { caido } = await mountApp(inventory, everything);
    expect(caido.backend.getInventory).toHaveBeenCalledTimes(1);
    expect(wrapper!.findAll('.table-row')).toHaveLength(2);
  });

  it('applies a new scope to the loaded inventory without refetching it', async () => {
    const { caido, selectScope } = await mountApp(inventory, everything);

    selectScope(notB);
    await flushPromises();

    expect(caido.backend.getInventory).toHaveBeenCalledTimes(1);
    const rows = wrapper!.findAll('.table-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].text()).toContain('a1');

    selectScope(undefined);
    await flushPromises();
    expect(caido.backend.getInventory).toHaveBeenCalledTimes(1);
    expect(wrapper!.findAll('.table-row')).toHaveLength(2);
  });

  it('resets the search filter on a scope change', async () => {
    const { selectScope } = await mountApp(inventory, everything);
    const search = wrapper!.find('input[type="text"]');
    await search.setValue('a1');
    expect(wrapper!.findAll('.table-row')).toHaveLength(1);

    selectScope(notB);
    await flushPromises();

    expect((search.element as HTMLInputElement).value).toBe('');
    expect(wrapper!.findAll('.table-row')).toHaveLength(1);
  });
});

describe('App — Send to Replay', () => {
  async function clickSendToReplay() {
    await wrapper!.findAll('.table-row')[0].trigger('click');
    const button = wrapper!.findAll('button').find(b => b.text().includes('Send to Replay'));
    expect(button).toBeDefined();
    await button!.trigger('click');
    await flushPromises();
  }

  it('creates a session from the first request and opens Replay by route id (#24)', async () => {
    const { caido } = await mountApp(inventory, undefined);
    await clickSendToReplay();

    expect(caido.backend.getRequestIdsForParam).toHaveBeenCalledWith('a1');
    expect(caido.replay.createSession).toHaveBeenCalledWith({ type: 'ID', id: 'req-1' });
    expect(caido.navigation.goTo).toHaveBeenCalledWith({ id: 'Replay' });
    expect(caido.navigation.goTo).not.toHaveBeenCalledWith('Replay');
  });

  it('falls back to Search when the parameter has no request ids', async () => {
    const { caido } = await mountApp(inventory, undefined);
    caido.backend.getRequestIdsForParam.mockResolvedValueOnce([]);
    await clickSendToReplay();

    expect(caido.replay.createSession).not.toHaveBeenCalled();
    expect(caido.search.setQuery).toHaveBeenCalled();
    expect(caido.navigation.goTo).toHaveBeenCalledWith({ id: 'Search' });
  });
});

describe('App — Export wordlist (#20)', () => {
  const named = (id: string, domain: string, name: string): Parameter => ({ ...makeParam(id, domain), name });
  const exportInventory = [
    named('p1', 'a.com', 'id'),
    named('p2', 'a.com', 'token'),
    named('p3', 'b.com', 'id'),
    named('p4', 'b.com', 'session'),
  ];

  let createObjectURL: Mock<(obj: Blob | MediaSource) => string>;
  let downloads: string[];
  const original = {
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  beforeEach(() => {
    createObjectURL = vi.fn((_obj: Blob | MediaSource) => 'blob:mock-url');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    downloads = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    URL.createObjectURL = original.createObjectURL;
    URL.revokeObjectURL = original.revokeObjectURL;
  });

  const exportButton = () => wrapper!.find('.inv-export-btn');

  async function exportedLines(): Promise<string[]> {
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const text = await (createObjectURL.mock.calls[0][0] as Blob).text();
    expect(text.endsWith('\n')).toBe(true);
    return text.slice(0, -1).split('\n');
  }

  it('downloads the shown names once each, named after the project', async () => {
    const { caido } = await mountApp(exportInventory, undefined);
    expect(wrapper!.findAll('.table-row')).toHaveLength(4);

    await exportButton().trigger('click');

    expect(downloads).toEqual(['params-Project.txt']);
    expect((await exportedLines()).sort()).toEqual(['id', 'session', 'token']);
    expect(caido.window.showToast).toHaveBeenCalledWith('Exported 3 unique parameter names', { variant: 'success' });
  });

  it('exports only what the active filters leave in the table', async () => {
    const { caido } = await mountApp(exportInventory, undefined);
    await wrapper!.find('input[type="text"]').setValue('b.com');
    expect(wrapper!.findAll('.table-row')).toHaveLength(2);

    await exportButton().trigger('click');

    expect((await exportedLines()).sort()).toEqual(['id', 'session']);
    expect(caido.window.showToast).toHaveBeenCalledWith('Exported 2 unique parameter names', { variant: 'success' });
  });

  it('applies the Caido scope to the export', async () => {
    await mountApp(exportInventory, notB);
    expect(wrapper!.findAll('.table-row')).toHaveLength(2);

    await exportButton().trigger('click');

    expect((await exportedLines()).sort()).toEqual(['id', 'token']);
  });

  it('disables the button when the table is empty', async () => {
    await mountApp(exportInventory, undefined);
    expect(exportButton().attributes('disabled')).toBeUndefined();

    await wrapper!.find('input[type="text"]').setValue('no-such-param');

    expect(exportButton().attributes('disabled')).toBeDefined();
    await exportButton().trigger('click');
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('shows an error toast when the download fails', async () => {
    const { caido } = await mountApp(exportInventory, undefined);
    createObjectURL.mockImplementation(() => {
      throw new Error('blocked');
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    await exportButton().trigger('click');

    expect(consoleError).toHaveBeenCalledWith('[Param Logger] export failed:', expect.any(Error));
    expect(caido.window.showToast).toHaveBeenCalledWith('Export failed, see the console for details', { variant: 'error' });
  });
});
