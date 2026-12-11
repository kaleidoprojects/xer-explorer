import { create } from 'zustand';
import { exportGraph, openXer, runSimulation, startEngine } from './graph/client';
import { criticalView, driversView, hubsView, itemsView, networkView, type ViewData, type ViewKey } from './graph/views';
import type { Kind } from './graph/model';
import { defaultFilters, loadFacets, type Facets, type Filters } from './graph/filters';
import type { SizeBy } from './graph/measures';
import type { Arrange, FlowOrder } from './lib/flowLayout';
import type { OpenSummary, SimSummary } from './graph/types';
import { DEFAULT_OPTIONS, type McsOptions } from './core/mcs.ts';
import { ask as askKal, type Message, type Step } from './agent/agent';

export type CentreTab = 'graph' | 'table' | 'simulation' | 'health';
export type Pane = 'chat' | 'detail';
export type DetailTab = 'item' | 'answer' | 'about';
export type LeftTab = 'kal' | 'filters';

export const PANE_DEFAULT: Record<Pane, number> = { chat: 380, detail: 420 };
export const PANE_LIMITS: Record<Pane, [number, number]> = { chat: [300, 640], detail: [320, 680] };
export const DETAIL_FOLDED = 44;
export const DEMO_URL = '/demo/nnb-pilot.xer';
export const DEMO_NAME = 'NNB pilot (fictional).xer';

export interface Turn {
  question: string;
  steps: Step[];
  answer?: string;
  error?: string;
  view?: { ids: string[]; title: string };
}

interface Layout {
  chatOpen: boolean;
  chatWidth: number;
  detailWidth: number;
}
const LAYOUT_KEY = 'xer-explorer.layout';
const DEFAULT_LAYOUT: Layout = { chatOpen: true, chatWidth: PANE_DEFAULT.chat, detailWidth: PANE_DEFAULT.detail };

const load = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v ? { ...fallback, ...JSON.parse(v) } : fallback;
  } catch {
    return fallback;
  }
};
const save = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private window: the layout is simply not remembered */
  }
};

interface State extends Layout {
  boot: 'loading' | 'ready' | 'error';
  bootError: string;
  engineMs: number;
  page: 'landing' | 'workspace';
  opening: boolean;
  openError: string;
  summary: OpenSummary | null;
  facets: Facets | null;
  knownIds: Set<string>;
  /** Kal sends questions and query results to the AI service, so it is off for a file of your own until you allow it. */
  kalAllowed: boolean;

  fullScreen: boolean;
  centreTab: CentreTab;
  detailCollapsed: boolean;
  detailTab: DetailTab;
  leftTab: LeftTab;

  graphView: ViewKey;
  viewData: ViewData | null;
  viewLoading: boolean;
  answerView: { ids: string[]; title: string } | null;
  /** The activity the driving-path view traces back from; null for the project finish. */
  driversTarget: string | null;
  filters: Filters;
  facetsReady: boolean;
  sizeBy: SizeBy;
  arrange: Arrange;
  flowOrder: FlowOrder;
  reach: 1 | 2;
  viewEpoch: number;

  selectedId: string | null;
  highlightIds: string[];

  sim: SimSummary | null;
  simProgress: { done: number; of: number } | null;
  simOptions: McsOptions;
  simError: string;

  turns: Turn[];
  history: Message[];
  asking: boolean;

  init: () => Promise<void>;
  openFile: (file: File) => Promise<void>;
  openDemo: () => Promise<void>;
  enter: (tab?: CentreTab, question?: string) => void;
  goHome: () => void;
  setCentreTab: (t: CentreTab) => void;
  toggleChat: () => void;
  setDetailCollapsed: (v: boolean) => void;
  setDetailTab: (t: DetailTab) => void;
  setPaneWidth: (pane: Pane, width: number) => void;
  resetLayout: () => void;
  setFullScreen: (v: boolean) => void;
  setLeftTab: (t: LeftTab) => void;
  openFilters: () => void;
  allowKal: () => void;

  setGraphView: (v: ViewKey) => void;
  traceDrivers: (id: string | null) => void;
  toggleKind: (k: Kind) => void;
  setFilters: (patch: Partial<Filters>) => void;
  resetFilters: () => void;
  setSizeBy: (s: SizeBy) => void;
  setArrange: (a: Arrange) => void;
  setFlowOrder: (o: FlowOrder) => void;
  setReach: (r: 1 | 2) => void;
  resetView: () => void;
  refreshView: () => Promise<void>;
  showItems: (ids: string[], title: string) => Promise<number>;
  select: (id: string | null, reveal?: boolean) => void;
  setHighlight: (ids: string[]) => void;

  setSimOptions: (patch: Partial<McsOptions>) => void;
  simulate: (patch?: Partial<McsOptions>) => Promise<SimSummary | null>;
  download: (format: 'cypher' | 'json') => Promise<void>;

  ask: (question: string) => Promise<void>;
  newConversation: () => void;
}

const layoutOf = (s: Layout): Layout => ({ chatOpen: s.chatOpen, chatWidth: s.chatWidth, detailWidth: s.detailWidth });

const VIEW_DEFAULTS = { arrange: 'free' as Arrange, flowOrder: 'links' as FlowOrder, reach: 1 as 1 | 2, sizeBy: 'drag' as SizeBy };

export const useStore = create<State>((set, get) => ({
  ...load(LAYOUT_KEY, DEFAULT_LAYOUT),
  boot: 'loading',
  bootError: '',
  engineMs: 0,
  page: 'landing',
  opening: false,
  openError: '',
  summary: null,
  facets: null,
  knownIds: new Set(),
  kalAllowed: false,

  fullScreen: false,
  centreTab: 'graph',
  detailCollapsed: true,
  detailTab: 'item',
  leftTab: 'kal',

  graphView: 'network',
  viewData: null,
  viewLoading: false,
  answerView: null,
  driversTarget: null,
  filters: defaultFilters(),
  facetsReady: false,
  ...VIEW_DEFAULTS,
  viewEpoch: 0,

  selectedId: null,
  highlightIds: [],

  sim: null,
  simProgress: null,
  simOptions: { ...DEFAULT_OPTIONS },
  simError: '',

  turns: [],
  history: [],
  asking: false,

  init: async () => {
    set({ boot: 'loading', bootError: '' });
    try {
      const engineMs = await startEngine();
      set({ boot: 'ready', engineMs });
    } catch (err) {
      set({ boot: 'error', bootError: err instanceof Error ? err.message : String(err) });
    }
  },

  openFile: async (file) => {
    if (get().opening) return;
    set({ opening: true, openError: '' });
    try {
      await afterOpen(await openXer(await file.arrayBuffer(), file.name, false), false);
    } catch (err) {
      set({ openError: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ opening: false });
    }
  },
  openDemo: async () => {
    if (get().opening) return;
    set({ opening: true, openError: '' });
    try {
      const res = await fetch(DEMO_URL);
      if (!res.ok) throw new Error(`The demonstration schedule did not load (${res.status}).`);
      await afterOpen(await openXer(await res.arrayBuffer(), DEMO_NAME, true), true);
    } catch (err) {
      set({ openError: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ opening: false });
    }
  },

  enter: (tab, question) => {
    set({ page: 'workspace', ...(tab ? { centreTab: tab } : {}) });
    if (question) void get().ask(question);
  },
  goHome: () => set({ page: 'landing', fullScreen: false }),
  setCentreTab: (centreTab) => set({ centreTab }),
  toggleChat: () => {
    set({ chatOpen: !get().chatOpen });
    save(LAYOUT_KEY, layoutOf(get()));
  },
  setDetailCollapsed: (detailCollapsed) => set({ detailCollapsed }),
  setDetailTab: (detailTab) => set({ detailTab, detailCollapsed: false }),
  setPaneWidth: (pane, width) => {
    const [lo, hi] = PANE_LIMITS[pane];
    set({ [pane === 'chat' ? 'chatWidth' : 'detailWidth']: Math.round(Math.min(hi, Math.max(lo, width))) } as Partial<State>);
    save(LAYOUT_KEY, layoutOf(get()));
  },
  resetLayout: () => {
    set({ ...DEFAULT_LAYOUT, centreTab: 'graph', detailCollapsed: true });
    save(LAYOUT_KEY, DEFAULT_LAYOUT);
  },
  setFullScreen: (fullScreen) => set({ fullScreen }),
  setLeftTab: (leftTab) => set({ leftTab, chatOpen: true }),
  openFilters: () => {
    set({ leftTab: 'filters', chatOpen: true });
    save(LAYOUT_KEY, layoutOf(get()));
  },
  allowKal: () => set({ kalAllowed: true }),

  setGraphView: (graphView) => {
    if (graphView === get().graphView && get().viewData) return;
    set({ graphView, highlightIds: [], centreTab: 'graph' });
    void get().refreshView();
  },
  traceDrivers: (driversTarget) => {
    // A driving path is a chain through time, so it is drawn on the timeline.
    set({ driversTarget, graphView: 'drivers', centreTab: 'graph', highlightIds: [], arrange: 'timeline' });
    void get().refreshView();
  },
  toggleKind: (k) => {
    const kinds = new Set(get().filters.kinds);
    if (kinds.has(k)) kinds.delete(k);
    else kinds.add(k);
    kinds.add('activity');
    get().setFilters({ kinds });
  },
  setFilters: (patch) => {
    set({ filters: { ...get().filters, ...patch } });
    void get().refreshView();
  },
  resetFilters: () => {
    set({ filters: defaultFilters() });
    void get().refreshView();
  },
  setSizeBy: (sizeBy) => set({ sizeBy }),
  setArrange: (arrange) => set({ arrange }),
  setFlowOrder: (flowOrder) => set({ flowOrder }),
  setReach: (reach) => set({ reach }),
  resetView: () => {
    set({ filters: defaultFilters(), ...VIEW_DEFAULTS, graphView: 'network', driversTarget: null, selectedId: null, highlightIds: [], viewEpoch: get().viewEpoch + 1 });
    void get().refreshView();
  },
  refreshView: async () => {
    const { graphView, filters, answerView, driversTarget } = get();
    if (!get().summary) return;
    set({ viewLoading: true });
    try {
      let data: ViewData;
      if (graphView === 'critical') data = await criticalView(filters);
      else if (graphView === 'hubs') data = await hubsView(filters);
      else if (graphView === 'drivers') {
        const d = await driversView(filters, driversTarget);
        data = d;
        if (!driversTarget && d.target) set({ driversTarget: d.target });
      } else if (graphView === 'answer' && answerView) data = await itemsView(answerView.ids);
      else data = await networkView(filters);
      if (get().graphView === graphView && get().filters === filters) set({ viewData: data });
    } finally {
      set({ viewLoading: false });
    }
  },
  showItems: async (ids, title) => {
    const known = get().knownIds;
    const found = ids.filter((id) => known.has(id));
    if (!found.length) return 0;
    set({ answerView: { ids: found, title }, graphView: 'answer', centreTab: 'graph', highlightIds: [] });
    await get().refreshView();
    return found.length;
  },
  select: (selectedId, reveal = true) => {
    set({ selectedId, ...(selectedId && reveal ? { detailTab: 'item' as DetailTab, detailCollapsed: false } : {}) });
  },
  setHighlight: (highlightIds) => set({ highlightIds }),

  setSimOptions: (patch) => set({ simOptions: { ...get().simOptions, ...patch } }),
  simulate: async (patch) => {
    if (get().simProgress) return null;
    const options = { ...get().simOptions, ...(patch ?? {}) };
    set({ simOptions: options, simProgress: { done: 0, of: options.iterations }, simError: '' });
    try {
      const sim = await runSimulation(options, (done, of) => set({ simProgress: { done, of } }));
      set({ sim, sizeBy: get().sizeBy === 'drag' ? 'criticality' : get().sizeBy });
      void get().refreshView();
      return sim;
    } catch (err) {
      set({ simError: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      set({ simProgress: null });
    }
  },
  download: async (format) => {
    const text = await exportGraph(format);
    const base = (get().summary?.source.name ?? 'schedule').replace(/\.xer$/i, '');
    const url = URL.createObjectURL(new Blob([text], { type: format === 'cypher' ? 'text/plain;charset=utf-8' : 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}.${format === 'cypher' ? 'cypher' : 'graph.json'}`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  },

  ask: async (question) => {
    const q = question.trim();
    if (!q || get().asking || !get().kalAllowed) return;
    const turn: Turn = { question: q, steps: [] };
    set({ asking: true, turns: [...get().turns, turn], chatOpen: true, leftTab: 'kal', detailTab: 'answer', detailCollapsed: false });
    const update = (patch: Partial<Turn>) => {
      const turns = [...get().turns];
      turns[turns.length - 1] = { ...turns[turns.length - 1], ...patch };
      set({ turns });
    };
    try {
      const { messages, answer } = await askKal(get().history, q, {
        onStep: (step) => update({ steps: [...get().turns[get().turns.length - 1].steps, step] }),
        show: async (ids, title) => {
          const n = await get().showItems(ids, title);
          update({ view: { ids, title } });
          return n;
        },
        simulate: async (patch) => get().simulate(patch),
      });
      const firstKept = messages.map((m, i) => (m.role === 'user' ? i : -1)).filter((i) => i >= 0).slice(-4)[0] ?? 0;
      set({ history: messages.slice(firstKept) });
      update({ answer });
    } catch (err) {
      update({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ asking: false });
    }
  },
  newConversation: () => {
    const wasAnswer = get().graphView === 'answer';
    set({ turns: [], history: [], answerView: null, ...(wasAnswer ? { graphView: 'network' as ViewKey } : {}) });
    if (wasAnswer) void get().refreshView();
  },
}));

/** A file has been read and loaded: reset everything that belonged to the last one, and draw the new one. */
async function afterOpen(summary: OpenSummary, demo: boolean) {
  const { getState: get, setState: set } = useStore;
  set({
    summary,
    knownIds: new Set(summary.ids),
    kalAllowed: demo,
    page: 'workspace',
    filters: defaultFilters(),
    ...VIEW_DEFAULTS,
    graphView: 'network',
    driversTarget: null,
    answerView: null,
    selectedId: null,
    highlightIds: [],
    sim: null,
    simError: '',
    turns: [],
    history: [],
    viewData: null,
    viewEpoch: get().viewEpoch + 1,
  });
  set({ facets: await loadFacets(), facetsReady: true });
  await get().refreshView();
}

