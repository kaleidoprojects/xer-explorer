// Fixed arrangements of the logic, besides the free (force) layout:
//
// - timeline: a time-scaled logic diagram. Each activity sits at its early start, left to right; each WBS
//   element is a band, top to bottom in the order its work begins, and activities that would overlap in a
//   band take a row of their own. Years are marked along the top. Items that are not activities stand in a
//   column at the left.
// - logic: columns by logic depth (how many links from the start of the logic), start on the left; within a
//   column, activities follow the average place of what they link to (a few sweeps each way, so lines cross
//   less), or the largest come first.

import type { Core, NodeSingular } from 'cytoscape';

export type Arrange = 'free' | 'timeline' | 'logic';
export type FlowOrder = 'links' | 'size';

export const ARRANGE_OPTIONS: { key: Arrange; label: string; hint: string }[] = [
  { key: 'free', label: 'Free', hint: 'Items spread out and pull on each other. The magnet spreads them further.' },
  { key: 'timeline', label: 'Timeline', hint: 'Left to right by early start date, one band per WBS element: a time-scaled logic diagram.' },
  { key: 'logic', label: 'Logic levels', hint: 'Columns by how deep each activity sits in the logic, from the start on the left.' },
];

/** A heading drawn over the graph, in graph units: centre x, the top it sits above, and its width. */
export interface FlowHead {
  label: string;
  short: string;
  /** Screen pixels the full label needs; narrower than this, every heading takes its short label. */
  fits?: number;
  x: number;
  top: number;
  width: number;
}

const DAY_MS = 86400000;
const dayOf = (v: unknown) => {
  if (!v) return null;
  const t = Date.parse(String(v).slice(0, 10));
  return Number.isFinite(t) ? Math.round(t / DAY_MS) : null;
};
const natural = (a: string, b: string) => a.localeCompare(b, 'en-GB', { numeric: true });

export function flowLayout(cy: Core, arrange: Exclude<Arrange, 'free'>, order: FlowOrder, aspect: number): { positions: Map<string, { x: number; y: number }>; heads: FlowHead[] } {
  return arrange === 'timeline' ? timeline(cy, aspect) : logic(cy, order);
}

function timeline(cy: Core, aspect: number) {
  const positions = new Map<string, { x: number; y: number }>();
  const heads: FlowHead[] = [];
  const acts = cy.nodes('[kind = "activity"]').filter((n) => dayOf(n.data('start')) !== null);
  const others = cy.nodes().not(acts);
  if (!acts.nonempty()) return logic(cy, 'links');
  const dots = acts.filter(".small").nonempty();
  // Room for the largest icon in the view (icons are sized by a measure, up to 2.2 times the usual).
  const icon = Math.max(46, ...acts.map((n) => 46 * Number(n.data('scale') || 1) * 1.25));
  const rowH = dots ? 24 : Math.max(104, icon + 62);
  const minGap = dots ? 20 : Math.max(150, icon + 50);
  const starts = acts.map((n) => dayOf(n.data('start'))!);
  const first = Math.min(...starts);
  const last = Math.max(...acts.map((n) => dayOf(n.data('finish')) ?? dayOf(n.data('start'))!));
  const span = Math.max(30, last - first);

  // Bands: one per WBS element, in the order their work begins. Too many bands are merged up the WBS.
  let depth = 12;
  const laneOf = (n: NodeSingular) => String(n.data('lane') || '').split('.').slice(0, depth).join('.');
  while (depth > 1 && new Set(acts.map(laneOf)).size > 40) depth--;
  const lanes = new Map<string, NodeSingular[]>();
  acts.forEach((n) => {
    const k = laneOf(n);
    if (!lanes.has(k)) lanes.set(k, []);
    lanes.get(k)!.push(n);
  });
  const ordered = [...lanes.entries()].sort((a, b) => Math.min(...a[1].map((n) => dayOf(n.data('start'))!)) - Math.min(...b[1].map((n) => dayOf(n.data('start'))!)) || natural(a[0], b[0]));

  for (const [, list] of ordered) list.sort((a, b) => dayOf(a.data('start'))! - dayOf(b.data('start'))! || natural(a.id(), b.id()));
  // Pack each band at a given scale: activities that would sit too close take another row. Returns the height.
  const pack = (perDay: number) => {
    let y = 0;
    for (const [, list] of ordered) {
      const rowsEnd: number[] = [];
      for (const n of list) {
        const x = (dayOf(n.data('start'))! - first) * perDay;
        let r = rowsEnd.findIndex((end) => x >= end + minGap);
        if (r < 0) {
          rowsEnd.push(x);
          r = rowsEnd.length - 1;
        } else rowsEnd[r] = x;
        positions.set(n.id(), { x, y: y + r * rowH });
      }
      y += Math.max(1, rowsEnd.length) * rowH + rowH * 0.6;
    }
    return y;
  };
  // Scale time so the drawing is about the shape of the canvas. A wider scale needs fewer rows, so settle it in a few rounds.
  let perDay = Math.max(dots ? 0.6 : 2, (rowH * ordered.length * 2 * aspect) / span);
  for (let round = 0; round < 6; round++) {
    const height = Math.max(rowH * 3, pack(perDay));
    const want = Math.max(dots ? 0.6 : 2, (height * aspect) / span);
    if (Math.abs(Math.log(want / perDay)) < 0.08) break;
    perDay = Math.sqrt(perDay * want); // move half way (in proportion), so it settles rather than swings
  }
  pack(perDay);
  // Everything else in a column at the left.
  let oy = 0;
  others.forEach((n) => {
    positions.set(n.id(), { x: -260, y: oy });
    oy += 110;
  });
  // Years along the top.
  const firstYear = new Date(first * DAY_MS).getUTCFullYear();
  const lastYear = new Date(last * DAY_MS).getUTCFullYear();
  for (let yr = firstYear; yr <= lastYear; yr++) {
    const a = Math.max(first, Math.round(Date.UTC(yr, 0, 1) / DAY_MS));
    const b = Math.min(last + 1, Math.round(Date.UTC(yr + 1, 0, 1) / DAY_MS));
    if (b <= a) continue;
    heads.push({ label: String(yr), short: `’${String(yr).slice(2)}`, fits: 46, x: ((a + b) / 2 - first) * perDay, top: -(dots ? 14 : icon * 0.6), width: (b - a) * perDay });
  }
  return { positions, heads };
}

function logic(cy: Core, order: FlowOrder) {
  const positions = new Map<string, { x: number; y: number }>();
  const nodes = cy.nodes();
  const acts = nodes.filter('[kind = "activity"]');
  const others = nodes.not(acts);
  const dots = acts.filter(".small").nonempty();
  const colGap = dots ? 60 : 210;
  const rowGap = dots ? 22 : 104;
  // Depth within the view (the file's own depth would leave gaps where activities are filtered out).
  const level = new Map<string, number>();
  const inView = new Set(acts.map((n) => n.id()));
  const sorted = acts.sort((a, b) => Number(a.data('level')) - Number(b.data('level')));
  sorted.forEach((n) => {
    let l = 0;
    n.incomers('edge[type = "PRECEDES"]').sources().forEach((p) => {
      if (inView.has(p.id())) l = Math.max(l, (level.get(p.id()) ?? 0) + 1);
    });
    level.set(n.id(), l);
  });
  const columns: NodeSingular[][] = [];
  acts.forEach((n) => {
    const l = level.get(n.id()) ?? 0;
    (columns[l] ??= []).push(n);
  });
  const rank = new Map<string, number>();
  const setRanks = (list: NodeSingular[]) => list.forEach((n, i) => rank.set(n.id(), list.length > 1 ? i / (list.length - 1) : 0.5));
  for (const col of columns) if (col) {
    col.sort((a, b) => natural(String(a.data('lane')), String(b.data('lane'))) || natural(a.id(), b.id()));
    setRanks(col);
  }
  const weight = (n: NodeSingular) => Number(n.data('weight')) || 0;
  const centre = (n: NodeSingular) => {
    const ys = n
      .neighborhood('node')
      .map((m) => rank.get(m.id()))
      .filter((v): v is number => v !== undefined);
    return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : rank.get(n.id())!;
  };
  for (let sweep = 0; sweep < 4; sweep++) {
    const pass = sweep % 2 === 0 ? columns : [...columns].reverse();
    for (const col of pass) {
      if (!col) continue;
      const at = new Map(col.map((n) => [n.id(), centre(n)]));
      col.sort((a, b) => (order === 'size' ? weight(b) - weight(a) : 0) || at.get(a.id())! - at.get(b.id())! || rank.get(a.id())! - rank.get(b.id())!);
      setRanks(col);
    }
  }
  const tallest = Math.max(1, ...columns.map((c) => c?.length ?? 0));
  columns.forEach((col, l) => {
    if (!col) return;
    const offset = ((tallest - col.length) * rowGap) / 2;
    col.forEach((n, i) => positions.set(n.id(), { x: l * colGap, y: offset + i * rowGap }));
  });
  let oy = 0;
  others.forEach((n) => {
    positions.set(n.id(), { x: -260, y: oy });
    oy += 110;
  });
  return { positions, heads: [] as FlowHead[] };
}
