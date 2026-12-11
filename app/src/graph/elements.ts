// Cytoscape elements and styles for the schedule graph.

import type { ElementDefinition, StylesheetJson } from 'cytoscape';
import { floatBand, truncate, type Kind } from './model';
import { measureOf, type SizeBy } from './measures';
import type { ViewData, ViewKey } from './views';

// Lucide outline icons (24px grid), drawn inside nodes.
const ICON_PATHS: Record<string, string> = {
  task: '<path d="M3 5h12"/><path d="M7 12h14"/><path d="M5 19h9"/>',
  milestone: '<path d="M12 2.7 21.3 12 12 21.3 2.7 12z"/>',
  loe: '<path d="M2 12h20"/><path d="m5 9-3 3 3 3"/><path d="m19 9 3 3-3 3"/>',
  wbs: '<rect width="8" height="5" x="8" y="2" rx="1"/><rect width="8" height="5" x="2" y="17" rx="1"/><rect width="8" height="5" x="14" y="17" rx="1"/><path d="M6 17v-3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3"/><path d="M12 13V7"/>',
  project: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  resource: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  code: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5"/>',
  check: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  checkok: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
};

const icon = (name: string, stroke: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name]}</svg>`,
  )}`;

export const NAVY = '#263A95';
const INK = '#11152b';
export const VIOLET = '#9860A7';
const VIOLET_900 = '#6f3f85';
const DANGER = '#c23a3a';
const WARNING = '#b8820a';
const SUCCESS = '#0f8a5f';
const GREY = '#b8bdd0';

interface Look {
  fill: string;
  border: string;
  borderWidth: number;
  icon: string;
  shape: string;
  dot: string;
}

/** Fill, border and icon for each kind and state. Float bands differ in lightness and fill as well as hue. */
const LOOK: Record<string, Look> = {
  'task-critical': { fill: DANGER, border: DANGER, borderWidth: 0, icon: icon('task', '#fff'), shape: 'round-rectangle', dot: DANGER },
  'task-near': { fill: '#fbf1d6', border: WARNING, borderWidth: 2, icon: icon('task', '#8a5f00'), shape: 'round-rectangle', dot: WARNING },
  'task-normal': { fill: '#fff', border: '#7c8bc6', borderWidth: 2, icon: icon('task', NAVY), shape: 'round-rectangle', dot: '#7c8bc6' },
  'task-complete': { fill: '#f6f7fb', border: GREY, borderWidth: 1.5, icon: icon('task', '#4a5070'), shape: 'round-rectangle', dot: GREY },
  'milestone-critical': { fill: DANGER, border: DANGER, borderWidth: 0, icon: icon('milestone', '#fff'), shape: 'round-diamond', dot: DANGER },
  'milestone-near': { fill: '#fbf1d6', border: WARNING, borderWidth: 2, icon: icon('milestone', '#8a5f00'), shape: 'round-diamond', dot: WARNING },
  'milestone-normal': { fill: '#fff', border: NAVY, borderWidth: 2, icon: icon('milestone', NAVY), shape: 'round-diamond', dot: NAVY },
  'milestone-complete': { fill: '#f6f7fb', border: GREY, borderWidth: 1.5, icon: icon('milestone', '#4a5070'), shape: 'round-diamond', dot: GREY },
  loe: { fill: '#eef0f7', border: '#7c8bc6', borderWidth: 1, icon: icon('loe', NAVY), shape: 'barrel', dot: '#7c8bc6' },
  wbs: { fill: '#eef0f7', border: NAVY, borderWidth: 1.5, icon: icon('wbs', NAVY), shape: 'round-rectangle', dot: NAVY },
  project: { fill: INK, border: INK, borderWidth: 0, icon: icon('project', '#fff'), shape: 'round-rectangle', dot: INK },
  calendar: { fill: '#fff', border: '#4a5070', borderWidth: 1.5, icon: icon('calendar', '#4a5070'), shape: 'round-rectangle', dot: '#4a5070' },
  resource: { fill: '#eef0f7', border: NAVY, borderWidth: 1.5, icon: icon('resource', NAVY), shape: 'ellipse', dot: NAVY },
  codevalue: { fill: '#fff', border: '#7c8bc6', borderWidth: 1, icon: icon('code', NAVY), shape: 'round-tag', dot: '#7c8bc6' },
  'check-fail': { fill: '#fae5e5', border: DANGER, borderWidth: 2, icon: icon('check', DANGER), shape: 'round-rectangle', dot: DANGER },
  'check-pass': { fill: '#e2f4ec', border: SUCCESS, borderWidth: 2, icon: icon('checkok', SUCCESS), shape: 'round-rectangle', dot: SUCCESS },
  simulation: { fill: VIOLET, border: VIOLET_900, borderWidth: 2, icon: icon('task', '#fff'), shape: 'round-rectangle', dot: VIOLET },
};

/** The look an item gets, from its kind and properties. */
export function lookKey(kind: Kind, p: Record<string, unknown>): string {
  if (kind === 'activity') {
    if (p.type === 'LOE' || p.type === 'WBS_SUMMARY') return 'loe';
    const shape = p.type === 'START_MILESTONE' || p.type === 'FINISH_MILESTONE' ? 'milestone' : 'task';
    const band = p.status === 'COMPLETED' ? 'complete' : floatBand(p.total_float_days, p.critical);
    return `${shape}-${band}`;
  }
  if (kind === 'check') return p.pass ? 'check-pass' : 'check-fail';
  return kind;
}

export const LEGEND: { look: string; label: string }[] = [
  { look: 'task-critical', label: 'Critical' },
  { look: 'task-near', label: 'Near-critical (10 d or less)' },
  { look: 'task-normal', label: 'Has float' },
  { look: 'task-complete', label: 'Complete' },
  { look: 'milestone-normal', label: 'Milestone' },
];

export const LOOK_COLOURS = Object.fromEntries(Object.entries(LOOK).map(([k, v]) => [k, { fill: v.fill, border: v.border }]));

export const GRAPH_STYLE: StylesheetJson = [
  {
    selector: 'node',
    style: {
      width: 46,
      height: 46,
      shape: 'data(shape)' as never,
      'background-color': 'data(fill)',
      'border-color': 'data(border)',
      'border-width': 'data(borderWidth)' as never,
      'background-image': 'data(icon)',
      'background-width': 24,
      'background-height': 24,
      'background-clip': 'none',
      label: 'data(label)',
      'font-family': 'Poppins, system-ui, sans-serif',
      'font-size': 14,
      'font-weight': 500,
      color: '#020202',
      'text-valign': 'bottom',
      'text-halign': 'center',
      'text-margin-y': 7,
      'text-wrap': 'wrap',
      'text-max-width': '112px',
      'line-height': 1.25,
      'text-background-color': '#ffffff',
      'text-background-opacity': 0.9,
      'text-background-padding': '2px',
      'text-background-shape': 'roundrectangle',
      'min-zoomed-font-size': 7,
    },
  },
  // Crowded views draw activities as dots in their colour; hovering names them.
  {
    selector: 'node.small',
    style: { width: 'data(dotSize)' as never, height: 'data(dotSize)' as never, 'background-image': 'none', 'background-color': 'data(dot)', 'border-width': 0, label: '', shape: 'ellipse' },
  },
  { selector: 'node.small[shapeKind = "milestone"]', style: { shape: 'diamond' } },
  { selector: 'node.sized', style: { width: 'data(size)' as never, height: 'data(size)' as never } },
  // The activity a driving-path view traces back from.
  { selector: 'node.target', style: { 'border-color': VIOLET_900, 'border-width': 5 } },
  {
    selector: 'edge',
    style: {
      width: 1.3,
      'line-color': '#a5afd6',
      'target-arrow-color': '#a5afd6',
      'target-arrow-shape': 'triangle',
      'arrow-scale': 0.8,
      'curve-style': 'bezier',
      label: '',
      'font-family': 'Poppins, system-ui, sans-serif',
      'font-size': 12,
      'font-weight': 500,
      color: '#2a2f4a',
      'text-rotation': 'autorotate',
      'text-wrap': 'wrap',
      'text-max-width': '100px',
      'text-background-color': '#ffffff',
      'text-background-opacity': 0.92,
      'text-background-padding': '2px',
      'text-background-shape': 'roundrectangle',
    },
  },
  { selector: 'edge.structure', style: { 'line-color': '#e1e5f1', 'target-arrow-shape': 'none', width: 1 } },
  { selector: 'edge.flag', style: { 'line-color': '#f0c9c9', 'target-arrow-shape': 'none', width: 1, 'line-style': 'dashed' } },
  // Logic: a link that sets its successor's dates is drawn firmer; one along the longest path is red.
  { selector: 'edge.driving', style: { 'line-color': '#4a5070', 'target-arrow-color': '#4a5070', width: 1.8 } },
  { selector: 'edge.longest', style: { 'line-color': DANGER, 'target-arrow-color': DANGER, width: 2.6 } },
  { selector: 'edge.offbeat', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4] } },
  { selector: 'edge.labelled, edge.hover-label', style: { label: 'data(label)', 'z-index-compare': 'manual', 'z-index': 20 } },
  { selector: 'node.compact', style: { label: 'data(short)' } },
  { selector: 'node.single', style: { label: 'data(tiny)' } },
  { selector: 'node.far', style: { label: '' } },
  { selector: '.dim', style: { opacity: 0.14 } },
  { selector: 'node.small.near', style: { 'border-width': 3, 'border-color': VIOLET_900, 'z-index-compare': 'manual', 'z-index': 11 } },
  { selector: 'edge.lit', style: { 'line-color': VIOLET, 'target-arrow-color': VIOLET, 'line-style': 'solid', width: 2.4, opacity: 1, 'z-index-compare': 'manual', 'z-index': 10 } },
  { selector: 'edge.lit2', style: { 'line-color': '#c9a9d3', 'target-arrow-color': '#c9a9d3', 'line-style': 'solid', width: 1.6, opacity: 1, 'z-index-compare': 'manual', 'z-index': 9 } },
  { selector: 'edge:selected', style: { label: 'data(label)', width: 4, 'line-color': VIOLET_900, 'target-arrow-color': VIOLET_900, opacity: 1, 'z-index-compare': 'manual', 'z-index': 30 } },
  { selector: 'node.hl', style: { 'overlay-color': VIOLET, 'overlay-opacity': 0.24, 'overlay-padding': 8 } },
  { selector: 'node:selected', style: { 'overlay-color': NAVY, 'overlay-opacity': 0.18, 'overlay-padding': 9, 'font-weight': 700 } },
];

const STRUCTURE = new Set(['PART_OF', 'IN', 'USES', 'ASSIGNED', 'CODED', 'OF_TYPE']);

/** How many activities make a view draw them as dots. */
const DOTS_FROM = 90;

const linkLabel = (p: Record<string, unknown>) => {
  const lag = Number(p.lag_days) || 0;
  const share = p.driving_share !== undefined && p.driving_share !== null ? ` · drives ${Math.round(Number(p.driving_share) * 100)}%` : '';
  return `${p.type ?? 'FS'}${lag ? ` ${lag > 0 ? '+' : '−'}${Math.abs(lag)}d` : ''}${share}`;
};

/** How many times the size of an ordinary icon an item is drawn: its area follows its value. */
const scaleOf = (v: number, max: number) => 0.6 + 1.6 * Math.sqrt(Math.max(0, v) / max);

export function viewElements(view: ViewKey, data: ViewData, sizeBy: SizeBy, target: string | null): ElementDefinition[] {
  const activities = data.nodes.filter((n) => n.kind === 'activity');
  const dotted = activities.length > DOTS_FROM;
  const values = new Map<string, number>();
  for (const a of activities) {
    const v = measureOf(sizeBy, a.props);
    if (v !== null) values.set(a.id, v);
  }
  const max = Math.max(0, ...values.values());
  const longest = new Set(activities.filter((a) => a.props.longest_path).map((a) => a.id));

  const els: ElementDefinition[] = [];
  for (const n of data.nodes) {
    const look = LOOK[lookKey(n.kind, n.props)] ?? LOOK.wbs;
    const isAct = n.kind === 'activity';
    const small = isAct && dotted;
    const label = isAct ? `${n.id} ${truncate(n.name, 60)}` : truncate(n.name, 70);
    const sized = isAct && max > 0;
    const v = values.get(n.id) ?? 0;
    const scale = sized ? scaleOf(v, max) : 1;
    const classes = [small ? 'small' : '', sized && !small ? 'sized' : '', n.id === target ? 'target' : ''].filter(Boolean).join(' ');
    els.push({
      data: {
        id: n.id,
        kind: n.kind,
        name: label,
        label,
        fill: look.fill,
        border: look.border,
        borderWidth: look.borderWidth,
        icon: look.icon,
        shape: look.shape,
        dot: look.dot,
        shapeKind: n.props.type === 'START_MILESTONE' || n.props.type === 'FINISH_MILESTONE' ? 'milestone' : 'task',
        dotSize: sized ? 6 + 10 * scale : 12,
        scale,
        vol: scale,
        size: 46 * scale,
        weight: v,
        // For the timeline arrangement: where the activity sits in time.
        start: n.props.early_start ?? n.props.start ?? null,
        finish: n.props.early_finish ?? n.props.finish ?? null,
        lane: n.props.wbs ?? '',
        level: n.props.level ?? 0,
      },
      classes,
    });
  }
  const ids = new Set(data.nodes.map((n) => n.id));
  data.rels.forEach((r, i) => {
    if (!ids.has(r.from) || !ids.has(r.to) || r.from === r.to) return;
    const isLogic = r.type === 'PRECEDES';
    const cls = isLogic
      ? [r.props.driving ? 'driving' : '', r.props.driving && longest.has(r.from) && longest.has(r.to) ? 'longest' : '', r.props.type && r.props.type !== 'FS' ? 'offbeat' : ''].filter(Boolean).join(' ')
      : r.type === 'FLAGGED'
        ? 'flag structure'
        : STRUCTURE.has(r.type)
          ? 'structure'
          : '';
    els.push({
      data: { id: `e${i}:${r.from}>${r.to}`, source: r.from, target: r.to, type: r.type, label: isLogic ? linkLabel(r.props) : r.type.toLowerCase().replace('_', ' ') },
      classes: cls,
    });
  });
  void view;
  return els;
}
