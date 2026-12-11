import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core, type NodeSingular } from 'cytoscape';
import { ChevronDown, Code2, Download, Magnet, Maximize2, Minus, Plus, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useStore } from '../store';
import { GRAPH_STYLE, LEGEND, LOOK_COLOURS, viewElements } from '../graph/elements';
import { startLiveLayout, type LiveLayout } from '../lib/forceLayout';
import { chooseNames, heightEm, wrapName, WRAP_EM, type NameCandidate, type WrappedName } from '../lib/labels';
import { KIND_NAME, dateText, plural, truncate, type Kind } from '../graph/model';
import { activeFilterCount } from '../graph/filters';
import { SIZE_OPTIONS } from '../graph/measures';
import { ARRANGE_OPTIONS, flowLayout, type FlowHead } from '../lib/flowLayout';
import { ViewButtons } from './ViewButtons';

const MAX_FIT_ZOOM = 1.25;
/** Roughly how much larger the graph is spread out than packed, for centring it at a comfortable zoom. */
const SPREAD = 1.8;
const LINK_LABEL_PX = 12;
const LINK_LABEL_MIN_PX = 11;
const NAME_PX = 14;
const NAME_MIN_PX = 12.5;
const ICON_PX = 46;
const ICON_MIN_PX = 26;
const ICON_MAX = 110;
const COMPACT_BELOW = 0.9;
const COMPACT_LINES = 2;
const NAME_CLASSES = ['', 'compact', 'single'];
const DECLUTTER_MS = 180;
const RESHAPE_AFTER_MS = 250;
const SWAY_PX = 16;

/** Screen room kept above the columns for their headings (up to three lines). */
const HEAD_ROOM_PX = 62;

function sizesAt(zoom: number) {
  return {
    font: Math.max(NAME_PX, NAME_MIN_PX / zoom),
    icon: Math.min(Math.max(ICON_PX, ICON_MIN_PX / zoom), ICON_MAX),
    margin: Math.max(7, 4 / zoom),
    fullest: zoom < COMPACT_BELOW ? 1 : 0,
  };
}

function fitPadding(zoom: number) {
  const s = sizesAt(zoom);
  const icon = s.icon * zoom;
  const font = s.font * zoom;
  return {
    x: Math.max(icon, WRAP_EM * font + 6) / 2 + SWAY_PX,
    top: icon / 2 + SWAY_PX,
    bottom: icon / 2 + s.margin * zoom + (s.fullest ? COMPACT_LINES : 3) * 1.25 * font + SWAY_PX,
  };
}

function liveArea(cy: Core) {
  const pad = fitPadding(0.5);
  return { w: cy.width() - 2 * pad.x, h: cy.height() - pad.top - pad.bottom };
}

interface Point {
  x: number;
  y: number;
}

function fitLive(points: Point[], w: number, h: number, minZoom: number) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const p of points) {
    x1 = Math.min(x1, p.x);
    x2 = Math.max(x2, p.x);
    y1 = Math.min(y1, p.y);
    y2 = Math.max(y2, p.y);
  }
  let zoom = MAX_FIT_ZOOM;
  for (let i = 0; i < 3; i++) {
    const pad = fitPadding(zoom);
    zoom = Math.min(MAX_FIT_ZOOM, Math.max(w - 2 * pad.x, 80) / Math.max(x2 - x1, 1), Math.max(h - pad.top - pad.bottom, 80) / Math.max(y2 - y1, 1));
  }
  zoom = Math.max(zoom, minZoom);
  const pad = fitPadding(zoom);
  return { zoom, pan: { x: w / 2 - (zoom * (x1 + x2)) / 2, y: pad.top + (h - pad.top - pad.bottom) / 2 - (zoom * (y1 + y2)) / 2 } };
}

function nameCandidates(cy: Core, zoom: number, screen: (n: NodeSingular) => Point, showing = true): NameCandidate[] {
  const s = sizesAt(zoom);
  const font = s.font * zoom;
  const candidates: NameCandidate[] = [];
  cy.nodes().forEach((n) => {
    const forms = n.scratch('names') as WrappedName[] | undefined;
    if (!forms || n.hasClass('small')) return;
    const p = screen(n);
    const size = n.hasClass('sized') ? s.icon * Number(n.data('scale')) : s.icon;
    const half = (size * zoom) / 2;
    const bold = n.selected() ? 1.06 : 1;
    const top = p.y + half + s.margin * zoom - 2;
    const current = !showing || n.hasClass('far') ? -1 : n.hasClass('single') ? 2 : n.hasClass('compact') ? 1 : 0;
    candidates.push({
      id: n.id(),
      priority: n.degree(false) + (n.selected() ? 1e6 : 0) + (n.hasClass('hl') ? 1e5 : 0) + (n.hasClass('keep') ? 1e4 : 0) + (n.hasClass('dim') ? 0 : 1e3) + (current >= 0 ? 2 : 0) + (n.hasClass('sized') ? Number(n.data('size')) : 0),
      icon: { x1: p.x - half, y1: p.y - half, x2: p.x + half, y2: p.y + half },
      forms: forms.map((form) => {
        const width = form.widthEm * font * bold + 6;
        return { x1: p.x - width / 2, y1: top, x2: p.x + width / 2, y2: top + heightEm(form) * font + 4 };
      }),
      current,
      first: n.selected() || n.hasClass('hl'),
    });
  });
  // Dots are not named, but nothing may be written over them either.
  cy.nodes('.small').forEach((n) => {
    const p = screen(n);
    const r = (Number(n.data('dotSize')) * zoom) / 2;
    candidates.push({ id: n.id(), priority: -1, icon: { x1: p.x - r, y1: p.y - r, x2: p.x + r, y2: p.y + r }, forms: [], current: -1, first: false });
  });
  return candidates;
}

function rateLayout(cy: Core, at: (id: string) => Point) {
  const view = fitLive(
    cy.nodes().map((n) => at(n.id())),
    cy.width(),
    cy.height(),
    cy.minZoom(),
  );
  const candidates = nameCandidates(cy, view.zoom, (n) => ({ x: at(n.id()).x * view.zoom + view.pan.x, y: at(n.id()).y * view.zoom + view.pan.y }), false);
  let score = view.zoom;
  for (const form of chooseNames(candidates, sizesAt(view.zoom).fullest).values()) if (form >= 0) score += form === 2 ? 1 : 1.3;
  return score;
}

function prepareNames(cy: Core) {
  cy.nodes().forEach((n) => {
    if (n.hasClass('small')) return;
    const name = String(n.data('name') ?? '');
    const forms: WrappedName[] = [wrapName(name), wrapName(name, COMPACT_LINES), wrapName(name, 1)];
    n.scratch('names', forms);
    n.data({ label: forms[0].text, short: forms[1].text, tiny: forms[2].text });
  });
}

export function GraphPanel() {
  const viewData = useStore((s) => s.viewData);
  const graphView = useStore((s) => s.graphView);
  const answerView = useStore((s) => s.answerView);
  const viewLoading = useStore((s) => s.viewLoading);
  const filters = useStore((s) => s.filters);
  const sim = useStore((s) => s.sim);
  const driversTarget = useStore((s) => s.driversTarget);
  const sizeBy = useStore((s) => s.sizeBy);
  const arrange = useStore((s) => s.arrange);
  const flowOrder = useStore((s) => s.flowOrder);
  const viewEpoch = useStore((s) => s.viewEpoch);
  const reach = useStore((s) => s.reach);
  const setReach = useStore((s) => s.setReach);
  const selectedId = useStore((s) => s.selectedId);
  const highlightIds = useStore((s) => s.highlightIds);
  const totalNodes = useStore((s) => s.summary?.ids.length ?? 0);
  const { select, setHighlight, showItems, openFilters, setSizeBy, setArrange, setFlowOrder, resetView, resetFilters } = useStore.getState();

  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const liveRef = useRef<LiveLayout | null>(null);
  const fittedSize = useRef({ w: 0, h: 0 });
  const declutterTimer = useRef(0);
  const reshapeTimer = useRef(0);
  const [search, setSearch] = useState('');
  // The magnet, as in CERN: on, the graph is spread out with the original CERN forces, larger than the
  // panel, to be moved around; off, it is packed to fit. The forces are always live, so dragging pulls neighbours.
  const [spreadOn, setSpreadOn] = useState(false);
  const spreadRef = useRef(1);
  const [linkNames, setLinkNames] = useState(false);
  const [tip, setTip] = useState<{ text: string; sub: string; x: number; y: number } | null>(null);
  // Column headings of the left-to-right arrangements: page text over the graph, kept above their columns as it pans and zooms.
  const [heads, setHeads] = useState<FlowHead[]>([]);
  const headsRef = useRef<FlowHead[]>([]);
  const headsBoxRef = useRef<HTMLDivElement>(null);
  const placeHeads = () => {
    const cy = cyRef.current;
    const box = headsBoxRef.current;
    if (!cy || !box) return;
    const zoom = cy.zoom();
    const pan = cy.pan();
    // When any heading is too narrow for its full name, all take their short names, so they read alike.
    const short = headsRef.current.some((hd) => hd.width * zoom < (hd.fits ?? 150));
    headsRef.current.forEach((hd, i) => {
      const el = box.children[i] as HTMLElement | undefined;
      if (!el) return;
      const width = hd.width * zoom;
      const text = short ? hd.short : hd.label;
      if (el.textContent !== text) el.textContent = text;
      el.style.width = `${width}px`;
      el.style.left = `${hd.x * zoom + pan.x - width / 2}px`;
      el.style.top = `${hd.top * zoom + pan.y}px`;
    });
  };
  useEffect(placeHeads, [heads]);

  const elements = useMemo(() => (viewData ? viewElements(graphView, viewData, sizeBy, graphView === 'drivers' ? driversTarget : null) : []), [viewData, graphView, sizeBy, driversTarget]);
  const filterCount = activeFilterCount(filters);
  const flow = arrange !== 'free';
  const shownCount = viewData?.nodes.length ?? 0;

  const declutter = () => {
    const cy = cyRef.current;
    if (!cy) return;
    const zoom = cy.zoom();
    const candidates = nameCandidates(cy, zoom, (n) => n.renderedPosition());
    const chosen = chooseNames(candidates, sizesAt(zoom).fullest, { x1: 0, y1: 0, x2: cy.width(), y2: cy.height() });
    cy.batch(() => {
      for (const c of candidates) {
        if (!c.forms.length) continue;
        const form = chosen.get(c.id) ?? -1;
        if (form === c.current) continue;
        const n = cy.$id(c.id);
        n.removeClass('far compact single');
        n.addClass(form < 0 ? 'far' : NAME_CLASSES[form]);
      }
    });
  };

  const scheduleDeclutter = () => {
    if (declutterTimer.current) return;
    declutterTimer.current = window.setTimeout(() => {
      declutterTimer.current = 0;
      declutter();
    }, DECLUTTER_MS);
  };

  const refreshLabels = () => {
    const cy = cyRef.current;
    if (!cy) return;
    const zoom = cy.zoom();
    const s = sizesAt(zoom);
    cy.batch(() => {
      cy.nodes().forEach((n) => {
        if (!n.scratch('names') || n.hasClass('small')) return;
        if (n.hasClass('sized')) {
          const size = s.icon * Number(n.data('scale'));
          n.style({ width: size, height: size, 'background-width': size * 0.5, 'background-height': size * 0.5 });
        } else if (s.icon !== ICON_PX) n.style({ width: s.icon, height: s.icon, 'background-width': s.icon * 0.52, 'background-height': s.icon * 0.52 });
        else n.removeStyle('width height background-width background-height');
        n.style({ 'font-size': s.font, 'text-max-width': `${s.font * (WRAP_EM + 1.5)}px`, 'text-margin-y': s.margin });
      });
      const linkFont = Math.max(LINK_LABEL_PX, LINK_LABEL_MIN_PX / zoom);
      const k = linkFont / LINK_LABEL_PX;
      cy.edges().style({ 'font-size': linkFont, 'text-max-width': `${100 * k}px`, 'text-background-padding': `${2 * k}px` });
    });
    declutter();
  };

  /**
   * Bring the graph into view. Packed, that is a fit to the panel. Spread out, the graph is larger than
   * the panel: it is centred at about the zoom it would have packed, unless `all` asks for the whole of it.
   */
  const fit = (all = false) => {
    const cy = cyRef.current;
    if (!cy || cy.elements().empty()) return;
    const w = cy.width();
    const h = cy.height();
    const points = cy.nodes().map((n) => n.position());
    const k = all || headsRef.current.length ? 1 : spreadRef.current;
    let { zoom, pan } = fitLive(k === 1 ? points : points.map((pt) => ({ x: pt.x / k, y: pt.y / k })), w, h, cy.minZoom());
    if (k !== 1) {
      const xs = points.map((pt) => pt.x);
      const ys = points.map((pt) => pt.y);
      pan = { x: w / 2 - (zoom * (Math.min(...xs) + Math.max(...xs))) / 2, y: h / 2 - (zoom * (Math.min(...ys) + Math.max(...ys))) / 2 };
    }
    // Column headings sit above their columns: keep room for them at the top.
    if (headsRef.current.length) {
      for (let i = 0; i < 2; i++) {
        const above = headsRef.current.map((hd) => ({ x: hd.x, y: hd.top - HEAD_ROOM_PX / zoom }));
        ({ zoom, pan } = fitLive([...points, ...above], w, h, cy.minZoom()));
      }
    }
    fittedSize.current = { w, h };
    cy.viewport({ zoom, pan });
    refreshLabels();
  };

  const toggleSpread = () => {
    const next = !spreadOn;
    setSpreadOn(next);
    spreadRef.current = next ? SPREAD : 1;
    const live = liveRef.current;
    if (!live) return;
    // Spreading out keeps the view where it is while the nodes push apart on screen. Packing fits it to the panel again.
    if (live.setSpread(spreadRef.current) && !next) live.withSettled(() => fit());
  };

  useEffect(() => {
    if (!containerRef.current) return;
    const cy = cytoscape({ container: containerRef.current, style: GRAPH_STYLE, minZoom: 0.08, maxZoom: 3, wheelSensitivity: 0.25, boxSelectionEnabled: false });
    cyRef.current = cy;
    cy.on('tap', (evt) => {
      if (evt.target === cy) select(null, false);
    });
    cy.on('tap', 'node', (evt) => select(evt.target.id() as string));
    cy.on('dbltap', 'node', (evt) => void showItems([evt.target.id() as string], `Around ${truncate(String(evt.target.data('name')), 60)}`));
    cy.on('mouseover', 'node', (evt) => {
      const n = evt.target;
      n.connectedEdges().addClass('hover-label');
      const pos = n.renderedPosition();
      setTip({ text: String(n.data('name')), sub: KIND_NAME[n.data('kind') as Kind]?.[0] ?? '', x: pos.x, y: pos.y });
    });
    cy.on('mouseout', 'node', (evt) => {
      evt.target.connectedEdges().removeClass('hover-label');
      setTip(null);
    });
    cy.on('mouseover', 'edge', (evt) => evt.target.addClass('hover-label'));
    cy.on('mouseout', 'edge', (evt) => evt.target.removeClass('hover-label'));
    cy.on('grab drag', 'node', () => setTip(null));
    cy.on('zoom', () => {
      setTip(null);
      refreshLabels();
    });
    cy.on('pan', () => setTip(null));
    cy.on('viewport', placeHeads);
    cy.on('position', 'node', scheduleDeclutter);
    void document.fonts?.load('500 14px Poppins').then(() => {
      if (cyRef.current !== cy) return;
      prepareNames(cy);
      refreshLabels();
    });
    const observer = new ResizeObserver(() => {
      cy.resize();
      if (cy.width() === fittedSize.current.w && cy.height() === fittedSize.current.h) return;
      if (liveRef.current) liveRef.current.withSettled(fit);
      else fit();
      window.clearTimeout(reshapeTimer.current);
      reshapeTimer.current = window.setTimeout(() => {
        const live = liveRef.current;
        if (live?.reshape(liveArea(cy))) live.withSettled(fit);
      }, RESHAPE_AFTER_MS);
    });
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      window.clearTimeout(declutterTimer.current);
      window.clearTimeout(reshapeTimer.current);
      liveRef.current?.stop();
      liveRef.current = null;
      cy.destroy();
      cyRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    liveRef.current?.stop();
    liveRef.current = null;
    cy.elements().remove();
    setTip(null);
    headsRef.current = [];
    setHeads([]);
    if (!elements.length) return;
    cy.add(elements);
    prepareNames(cy);
    if (arrange === 'free') {
      liveRef.current = startLiveLayout(cy, { active: true, spread: spreadRef.current, area: liveArea(cy), rate: (at) => rateLayout(cy, at), onReady: () => fit() });
    } else {
      // A left-to-right story: each kind in its column, in an order that keeps lines short.
      const { positions, heads } = flowLayout(cy, arrange, flowOrder, Math.max(0.6, cy.width() / Math.max(cy.height(), 1)));
      cy.batch(() => {
        cy.nodes().forEach((n) => {
          const p = positions.get(n.id());
          if (p) n.position(p);
        });
      });
      headsRef.current = heads;
      setHeads(heads);
      fit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements, arrange, flowOrder]);

  useEffect(() => {
    setSearch('');
  }, [viewEpoch]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements().removeClass('dim hl keep labelled lit lit2 near');
    cy.elements(':selected').unselect();
    const picked = selectedId ? cy.$id(selectedId) : cy.collection();
    picked.select();
    if (linkNames) cy.edges().not('.structure').addClass('labelled');
    let focus = cy.collection();
    for (const id of highlightIds) focus = focus.union(cy.$id(id));
    if (picked.nonempty()) {
      // As in CERN: light up the picked item and what it connects to, one step out (or two), and let the rest fall back.
      let lit = picked;
      let ring = picked;
      for (let step = 1; step <= reach; step++) {
        const edges = ring.connectedEdges().not('.lit, .lit2');
        edges.addClass(step === 1 ? 'lit' : 'lit2');
        ring = edges.connectedNodes().not(lit);
        lit = lit.union(ring);
      }
      cy.nodes().not(lit).addClass('dim');
      cy.edges().not('.lit, .lit2').addClass('dim');
      // A connected item drawn as a dot gets a ring, so it can be found.
      lit.filter('.small').addClass('near');
      // Name the item and its first ring; a second ring can be large, so only its best connected are named.
      picked.union(picked.neighborhood('node')).addClass('keep');
    } else if (focus.nonempty()) {
      focus.addClass('hl keep');
      const near = focus.union(focus.neighborhood());
      cy.elements().not(near).addClass('dim');
    } else if (graphView === 'answer') {
      const nodes = cy.nodes().not('.small');
      (nodes.size() <= 18 ? nodes : nodes.sort((x, y) => (y as NodeSingular).degree(false) - (x as NodeSingular).degree(false)).slice(0, 12)).addClass('keep');
    } else if (graphView === 'drivers' || graphView === 'critical') {
      cy.nodes('.target').addClass('keep');
      cy.nodes('[kind = "activity"]').sort((x, y) => Number(y.data('weight')) - Number(x.data('weight'))).slice(0, 12).addClass('keep');
    } else {
      cy.nodes('[kind = "activity"]').sort((x, y) => Number(y.data('weight')) - Number(x.data('weight'))).slice(0, 10).addClass('keep');
      cy.nodes('[kind = "project"], [kind = "wbs"], [kind = "check"]').addClass('keep');
    }
    refreshLabels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements, selectedId, highlightIds, linkNames, graphView, arrange, flowOrder, reach]);

  const runSearch = (text: string, go: boolean) => {
    setSearch(text);
    const cy = cyRef.current;
    const q = text.trim().toLowerCase();
    if (!cy || q.length < 2) {
      setHighlight([]);
      return;
    }
    const matches = cy.nodes().filter((n) => String(n.data('name')).toLowerCase().includes(q) || n.id().toLowerCase() === q);
    setHighlight(matches.map((n) => n.id()).slice(0, 60));
    if (go && matches.nonempty()) {
      select(matches[0].id());
      cy.animate({ fit: { eles: matches, padding: 120 }, duration: 200 });
    }
  };

  const savePicture = () => {
    const cy = cyRef.current;
    if (!cy || cy.elements().empty()) return;
    const blob = cy.png({ output: 'blob', full: true, scale: 2, bg: '#ffffff', maxWidth: 8000, maxHeight: 8000 }) as unknown as Blob;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `risk-index-${graphView}.png`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const zoomBy = (factor: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };

  const title =
    graphView === 'answer' && answerView
      ? answerView.title
      : graphView === 'drivers'
        ? `Driving path into ${driversTarget ?? 'the finish'}`
        : graphView === 'critical'
          ? 'The longest path and near-critical work'
          : graphView === 'hubs'
            ? 'Bottlenecks: the junctions of the logic and what drags the finish'
            : 'The logic network';

  return (
    <section className="graph" aria-label="Graph">
      <div className="graph-toolbar">
        <label className="search">
          <Search size={20} strokeWidth={1.75} aria-hidden="true" />
          <input type="search" value={search} placeholder="Search the graph" aria-label="Search the graph" onChange={(e) => runSearch(e.target.value, false)} onKeyDown={(e) => e.key === 'Enter' && runSearch(search, true)} />
        </label>
        <button type="button" className="chip" aria-pressed={filterCount > 0} onClick={openFilters} title="Narrow the view by status, float, type, WBS, health check and more">
          <SlidersHorizontal size={17} strokeWidth={1.75} aria-hidden="true" />
          Filters{filterCount > 0 ? ` (${filterCount})` : ''}
        </button>
        <details className="menu">
          <summary className="chip" data-on={flow || undefined} title="Lay the graph out freely, or in columns that tell a story from left to right">
            Arrange <ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" />
          </summary>
          <div className="menu-panel menu-wide">
            <span className="menu-head">Arrange</span>
            {ARRANGE_OPTIONS.map((a) => (
              <label key={a.key} className="menu-option">
                <input type="radio" name="arrange" checked={arrange === a.key} onChange={() => setArrange(a.key)} />
                <span>
                  {a.label}
                  <small>{a.hint}</small>
                </span>
              </label>
            ))}
            <span className="menu-head menu-sep">Order within each column (logic levels)</span>
            <label className="menu-option">
              <input type="radio" name="order" disabled={arrange !== 'logic'} checked={flowOrder === 'links'} onChange={() => setFlowOrder('links')} />
              <span>Follow the links, so lines cross less</span>
            </label>
            <label className="menu-option">
              <input type="radio" name="order" disabled={arrange !== 'logic' || sizeBy === 'none'} checked={flowOrder === 'size'} onChange={() => setFlowOrder('size')} />
              <span>Largest first, by the size measure</span>
            </label>
          </div>
        </details>
        <details className="menu">
          <summary className="chip" data-on={sizeBy !== 'none' || undefined} title="What the size of each item shows">
            Size <ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" />
          </summary>
          <div className="menu-panel menu-wide">
            <span className="menu-head">Size each item by</span>
            {SIZE_OPTIONS.map((o) => (
              <label key={o.key} className="menu-option">
                <input type="radio" name="size" checked={sizeBy === o.key} disabled={o.needsSim && !sim} onChange={() => setSizeBy(o.key)} />
                <span>
                  {o.label}
                  <small>{o.needsSim && !sim ? 'Run a Monte Carlo simulation first. ' : ''}{o.hint}</small>
                </span>
              </label>
            ))}
            <p className="menu-note">Only activities are sized, against the largest in the view.</p>
          </div>
        </details>
        <button type="button" className="chip" onClick={resetView} title="Back to the Portfolio view as it first opened: no filters, free layout, sized by exposure. Your conversation with Kal stays.">
          <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
          Reset view
        </button>
        <ViewButtons />
      </div>

      <div className="graph-heading">
        <h2>{title}</h2>
        <span className="graph-heading-meta">
          {filterCount > 0 && graphView !== 'answer' && (
            <span className="filter-note">
              {plural(filterCount, 'filter')} on
              <button type="button" className="link-btn" onClick={resetFilters}>
                Clear
              </button>
            </span>
          )}
          <span>
            {flow ? `${ARRANGE_OPTIONS.find((a) => a.key === arrange)?.label.toLowerCase()} · ` : ''}
            {sizeBy !== 'none' ? `sized by ${SIZE_OPTIONS.find((o) => o.key === sizeBy)?.label.toLowerCase()} · ` : ''}
            showing {shownCount.toLocaleString('en-GB')} of {totalNodes.toLocaleString('en-GB')} items
          </span>
        </span>
      </div>

      <div className="graph-canvas-wrap">
        <div className="graph-canvas" ref={containerRef} />
        {heads.length > 0 && (
          <div className="flow-heads" ref={headsBoxRef} aria-hidden="true">
            {heads.map((hd) => (
              <span key={hd.label} className="flow-head">
                {hd.label}
              </span>
            ))}
          </div>
        )}
        {tip && (
          <div className="graph-tip" style={{ left: tip.x, top: tip.y }}>
            <small>{tip.sub}</small>
            {tip.text}
          </div>
        )}
        {viewLoading && !elements.length && <div className="graph-overlay">Querying the graph…</div>}
        {viewData?.note && <div className="graph-note graph-note-top">{viewData.note}</div>}
        {sim && graphView !== 'answer' && <SimKey />}
      </div>

      <div className="graph-footer">
        <ul className="legend" aria-label="Key">
          {LEGEND.map((l) => (
            <li key={l.look}>
              <span className="swatch" style={{ background: LOOK_COLOURS[l.look].fill, borderColor: LOOK_COLOURS[l.look].border }} aria-hidden="true" />
              {l.label}
            </li>
          ))}
          <li>
            <span className="line line-longest" aria-hidden="true" />
            Longest path
          </li>
          <li>
            <span className="line line-driving" aria-hidden="true" />
            Driving link
          </li>
          <li>
            <span className="line line-offbeat" aria-hidden="true" />
            SS, FF or SF link
          </li>
        </ul>
        <div className="zoom">
          <div className="segmented seg-sm" role="group" aria-label="When you pick an item, light up" title="When you pick an item, light up what it connects to">
            <button type="button" aria-pressed={reach === 1} onClick={() => setReach(1)}>
              1st connections
            </button>
            <button type="button" aria-pressed={reach === 2} onClick={() => setReach(2)}>
              1st and 2nd
            </button>
          </div>
          <button type="button" className="chip" aria-pressed={linkNames} onClick={() => setLinkNames(!linkNames)}>
            Link names
          </button>
          <button type="button" className="icon-btn" aria-label="Save the graph as a picture (PNG)" title="Save the graph as a picture (PNG)" onClick={savePicture}>
            <Download size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn"
            hidden={flow}
            aria-pressed={spreadOn}
            aria-label={spreadOn ? 'Spread out: on. The graph is larger than the panel; drag the background to move around it. Press to pack it back into view.' : 'Spread out: off. Press to let the items push apart.'}
            title={spreadOn ? 'Spread out. Press to pack the graph back into view.' : 'Press to spread the graph out.'}
            onClick={toggleSpread}
          >
            <Magnet size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
            <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>
            <Minus size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" aria-label="Fit to view" onClick={() => fit(true)}>
            <Maximize2 size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>
      {viewData && (
        <details className="view-query">
          <summary>
            <Code2 size={16} aria-hidden="true" /> The Cypher behind this view ({plural(viewData.queries.length, 'query', 'queries')}, run by Relate in this tab)
          </summary>
          {viewData.queries.map((q, i) => (
            <pre key={i}>{q}</pre>
          ))}
        </details>
      )}
    </section>
  );
}

function SimKey() {
  const sim = useStore((s) => s.sim);
  const [open, setOpen] = useState(true);
  if (!sim) return null;
  if (!open)
    return (
      <button type="button" className="graph-note graph-note-folded" onClick={() => setOpen(true)}>
        Monte Carlo: P80 {dateText(sim.percentiles.P80)}
      </button>
    );
  return (
    <div className="graph-note">
      <button type="button" className="graph-note-close" aria-label="Hide this note" onClick={() => setOpen(false)}>
        <X size={16} aria-hidden="true" />
      </button>
      <strong>Monte Carlo, {sim.options.iterations.toLocaleString('en-GB')} iterations</strong>
      <span>
        Plan {dateText(sim.planFinish)}; P50 {dateText(sim.percentiles.P50)}; P80 {dateText(sim.percentiles.P80)}. Chance of the plan date {Math.round(sim.chanceOfPlan * 100)}%. Size by criticality index or sensitivity to see what drives it.
      </span>
    </div>
  );
}
