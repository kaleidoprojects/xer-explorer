// The critical-path calculation in working minutes,
// Primavera P6 conventions, FAITHFUL mode (the file's constraints and options as P6 applies them).
//
// Forward pass, per activity in logic order:
// - a completed activity keeps its actual start and finish;
// - nothing that is not complete starts before its project's data date;
// - a relationship bounds the successor's start (FS, SS) or finish (FF, SF), from the predecessor's finish
//   (FS, FF) or start (SS, SF) plus the lag, measured on the calendar the scheduling option names;
// - an activity in progress keeps its actual start; its remaining work follows its logic (retained logic) or
//   starts at the data date whatever its predecessors (progress override). SS and SF no longer bind it;
// - constraints on an activity not started: on or after raise the early dates, on or before cap the late
//   dates, start on and finish on do both, the mandatory ones set the date whatever the logic says;
// - a start milestone sits at the start of working time, a finish milestone at the finish of what drives it.
// Backward pass: an activity with no successor finishes late at its project's finish (or its must-finish
// date). Total float is late finish less early finish in working minutes on the activity's own calendar.
// Tier 2: as late as possible (moved later by its free float); level of effort and WBS summary activities
// span the work they are tied to and never move it.
//
// prepare() does the work that does not depend on durations once, so the Monte Carlo simulation and the
// drag calculation can run the forward pass thousands of times.

import { ELAPSED, type Calendar } from './calendar.ts';
import type { Activity, Link, Schedule } from './schedule.ts';

const NEG = -Number.MAX_SAFE_INTEGER;
const POS = Number.MAX_SAFE_INTEGER;
const START_LOWER = new Set(['SNET', 'START_ON', 'MANDATORY_START']);
const FINISH_LOWER = new Set(['FNET', 'FINISH_ON', 'MANDATORY_FINISH']);
const START_UPPER = new Set(['SNLT', 'START_ON', 'MANDATORY_START']);
const FINISH_UPPER = new Set(['FNLT', 'FINISH_ON', 'MANDATORY_FINISH']);

export class CpmError extends Error {}

export interface Net {
  n: number;
  acts: Activity[];
  links: Link[];
  order: number[];
  preds: number[][]; // link indices into each activity
  succs: number[][];
  cal: Calendar[];
  lagCal: Calendar[]; // per link
  follows: boolean[]; // LOE and WBS summary: their dates come from other activities
  status: Activity['status'][];
  dataDate: number[];
  group: number[]; // project index
  groups: number;
  retained: boolean[];
  mustFinish: (number | null)[];
  floatType: string[];
  critLimit: number[];
  longestPath: boolean[];
  spans: number[][]; // for WBS summary activities
  duration: number[]; // the plan's durations, as the file gives them
}

export interface CpmResult {
  es: number[];
  ef: number[];
  ls: number[];
  lf: number[];
  totalFloat: (number | null)[];
  freeFloat: (number | null)[];
  critical: boolean[];
  /** Activity indices whose relationship sets each activity's early dates. */
  drivers: number[][];
  /** For each link, whether it drives its successor on these dates. */
  drivingLink: boolean[];
  /** Each project's finish (the latest early finish of its live activities). */
  finish: number[];
  /** The latest finish over the whole file. */
  end: number;
  /** Activities on a driving path to a project finish (the longest path). */
  longest: boolean[];
}

/** Activity indices with every predecessor before its successors. A cycle is an error. */
export function logicOrder(n: number, links: Link[]): number[] {
  const indegree = new Array(n).fill(0);
  const out: number[][] = Array.from({ length: n }, () => []);
  for (const l of links) {
    indegree[l.succ]++;
    out[l.pred].push(l.succ);
  }
  const ready: number[] = [];
  for (let i = 0; i < n; i++) if (indegree[i] === 0) ready.push(i);
  const order: number[] = [];
  for (let h = 0; h < ready.length; h++) {
    const i = ready[h];
    order.push(i);
    for (const j of out[i]) if (--indegree[j] === 0) ready.push(j);
  }
  if (order.length !== n) throw new CpmError(`The logic has a loop: ${n - order.length} activities are in or behind one, so the schedule cannot be calculated.`);
  return order;
}

export function prepare(s: Schedule): Net {
  const acts = s.activities;
  const n = acts.length;
  const order = logicOrder(n, s.links);
  const preds: number[][] = Array.from({ length: n }, () => []);
  const succs: number[][] = Array.from({ length: n }, () => []);
  s.links.forEach((l, k) => {
    preds[l.succ].push(k);
    succs[l.pred].push(k);
  });
  const projectIndex = new Map(s.projects.map((p, k) => [p.key, k]));
  const projectOf = (a: Activity) => s.projects[projectIndex.get(a.project) ?? 0];
  const cal = acts.map((a) => s.calendars.get(a.calendar)!);
  const lagCal = s.links.map((l) => {
    const p = projectOf(acts[l.succ]);
    switch (p?.options.lagCalendar) {
      case 'TWENTY_FOUR_HOUR':
        return ELAPSED;
      case 'SUCCESSOR':
        return cal[l.succ];
      case 'PROJECT_DEFAULT':
        return s.calendars.get(p.options.defaultCalendar) ?? cal[l.pred];
      default:
        return cal[l.pred];
    }
  });
  const status = acts.map((a) => {
    if (a.status === 'COMPLETED' && (a.actualStart === null || a.actualFinish === null)) return 'NOT_STARTED';
    if (a.status === 'IN_PROGRESS' && a.actualStart === null) return 'NOT_STARTED';
    return a.status;
  });
  // A WBS summary activity spans the activities in its WBS and below.
  const children = new Map<string, string[]>();
  for (const w of s.wbs) if (w.parent) children.set(w.parent, [...(children.get(w.parent) ?? []), w.key]);
  const under = (key: string) => {
    const out = new Set<string>([key]);
    const stack = [key];
    while (stack.length)
      for (const c of children.get(stack.pop()!) ?? [])
        if (!out.has(c)) {
          out.add(c);
          stack.push(c);
        }
    return out;
  };
  const spans = acts.map((a) => {
    if (a.type !== 'WBS_SUMMARY') return [];
    const inside = under(a.wbs);
    return acts.filter((b) => b.i !== a.i && inside.has(b.wbs) && b.type !== 'WBS_SUMMARY' && b.type !== 'LOE').map((b) => b.i);
  });
  return {
    n,
    acts,
    links: s.links,
    order,
    preds,
    succs,
    cal,
    lagCal,
    follows: acts.map((a) => a.type === 'LOE' || a.type === 'WBS_SUMMARY'),
    status,
    dataDate: acts.map((a) => projectOf(a)?.dataDate ?? 0),
    group: acts.map((a) => projectIndex.get(a.project) ?? 0),
    groups: Math.max(1, s.projects.length),
    retained: acts.map((a) => projectOf(a)?.options.retainedLogic ?? true),
    mustFinish: s.projects.map((p) => p.mustFinish),
    floatType: acts.map((a) => projectOf(a)?.options.floatType ?? 'FINISH_SLACK'),
    critLimit: acts.map((a) => projectOf(a)?.options.criticalFloatLimit ?? 0),
    longestPath: acts.map((a) => projectOf(a)?.options.longestPath ?? false),
    spans,
    duration: acts.map((a) => (a.type === 'LOE' || a.type === 'WBS_SUMMARY' ? 0 : Math.max(0, Math.round(a.duration)))),
  };
}

const addLag = (c: Calendar, t: number, lag: number) => (lag === 0 ? t : c.tEnd(c.w(t) + lag));
const subLag = (c: Calendar, t: number, lag: number) => (lag === 0 ? t : c.tStart(c.w(t) - lag));

export interface Forward {
  es: number[];
  ef: number[];
  remainingStart: (number | null)[];
  drivers: number[][];
  finish: number[];
  end: number;
}

/**
 * The forward pass alone, for the given durations (working minutes; the plan's when left out). This is what
 * the Monte Carlo simulation and the drag calculation repeat; it fills `drivers` only when asked.
 */
export function forward(net: Net, duration: ArrayLike<number> = net.duration, withDrivers = true): Forward {
  const { n, acts, links, order, preds, cal, lagCal, follows, status, dataDate, retained } = net;
  const es = new Array<number>(n);
  const ef = new Array<number>(n);
  const remainingStart: (number | null)[] = new Array(n).fill(null);
  const drivers: number[][] = withDrivers ? Array.from({ length: n }, () => []) : [];
  const bounds: [boolean, number, number][] = [];
  for (const j of order) {
    const a = acts[j];
    const c = cal[j];
    const d = follows[j] ? 0 : Math.max(0, Math.round(duration[j]));
    if (status[j] === 'COMPLETED') {
      es[j] = a.actualStart!;
      ef[j] = a.actualFinish!;
      continue;
    }
    let lowStart = c.w(dataDate[j]);
    let lowFinish = NEG;
    let pointW = lowStart;
    let pointT = dataDate[j];
    bounds.length = 0;
    if (!(status[j] === 'IN_PROGRESS' && !retained[j])) {
      for (const k of preds[j]) {
        const l = links[k];
        const i = l.pred;
        if (es[i] === undefined || (status[j] === 'IN_PROGRESS' && (l.type === 'SS' || l.type === 'SF'))) continue;
        if (follows[i] && !follows[j]) continue; // it takes its dates from others and moves none
        const base = l.type === 'FS' || l.type === 'FF' ? ef[i] : es[i];
        const instant = addLag(lagCal[k], base, l.lag);
        const offset = c.w(instant);
        if (offset > pointW || (offset === pointW && instant > pointT)) {
          pointW = offset;
          pointT = instant;
        }
        const byStart = l.type === 'FS' || l.type === 'SS';
        bounds.push([byStart, offset, i]);
        if (byStart) lowStart = Math.max(lowStart, offset);
        else lowFinish = Math.max(lowFinish, offset);
      }
    }
    let mandatory: number | null = null;
    if (status[j] === 'NOT_STARTED')
      for (const [kind, when] of a.constraints) {
        if (kind === 'ALAP') continue;
        if (START_LOWER.has(kind)) {
          lowStart = Math.max(lowStart, c.w(when));
          if (kind === 'MANDATORY_START') mandatory = c.w(when);
        }
        if (FINISH_LOWER.has(kind)) {
          lowFinish = Math.max(lowFinish, c.w(when));
          if (kind === 'MANDATORY_FINISH') mandatory = c.w(when) - d;
        }
      }
    let start = lowFinish > NEG ? Math.max(lowStart, lowFinish - d) : lowStart;
    if (mandatory !== null) start = mandatory;
    if (withDrivers) for (const [byStart, offset, i] of bounds) if (offset === (byStart ? start : start + d)) drivers[j].push(i);
    if (status[j] === 'IN_PROGRESS') {
      es[j] = a.actualStart!;
      remainingStart[j] = c.tStart(start);
      ef[j] = c.tEnd(start + d);
    } else if (a.type === 'FINISH_MILESTONE') {
      const at = pointW === start && mandatory === null ? pointT : null;
      es[j] = ef[j] = at !== null && (at === c.tStart(start) || at === c.tEnd(start)) ? at : c.tEnd(start);
    } else {
      es[j] = c.tStart(start);
      ef[j] = a.type === 'START_MILESTONE' || d === 0 ? es[j] : c.tEnd(start + d);
    }
  }
  const finish = new Array(net.groups).fill(NEG);
  for (let j = 0; j < n; j++) if (status[j] !== 'COMPLETED' && ef[j] > finish[net.group[j]]) finish[net.group[j]] = ef[j];
  let end = NEG;
  for (const f of finish) if (f > end) end = f;
  return { es, ef, remainingStart, drivers, finish, end };
}

/** The full calculation for the plan's durations (or those given): both passes, float, the critical flag, driving links. */
export function cpm(net: Net, duration: ArrayLike<number> = net.duration): CpmResult {
  const { n, acts, links, order, succs, preds, cal, lagCal, follows, status } = net;
  const f = forward(net, duration, true);
  const { es, ef, remainingStart, drivers } = f;
  const finish = f.finish;
  const dur = (j: number) => (follows[j] ? 0 : Math.max(0, Math.round(duration[j])));
  const ls = new Array<number>(n);
  const lf = new Array<number>(n);
  const alive = status.map((s) => s !== 'COMPLETED');
  const target = finish.map((v, g) => net.mustFinish[g] ?? v);

  for (let h = order.length - 1; h >= 0; h--) {
    const i = order[h];
    if (!alive[i]) continue;
    const a = acts[i];
    const c = cal[i];
    let highFinish = c.w(target[net.group[i]]);
    let highStart = POS;
    for (const k of succs[i]) {
      const l = links[k];
      const j = l.succ;
      if (!alive[j] || ls[j] === undefined) continue;
      if (status[j] === 'IN_PROGRESS' && !net.retained[j]) continue;
      if (follows[j] && !follows[i]) continue;
      const base = l.type === 'FS' || l.type === 'SS' ? ls[j] : lf[j];
      const offset = c.w(subLag(lagCal[k], base, l.lag));
      if (l.type === 'FS' || l.type === 'FF') highFinish = Math.min(highFinish, offset);
      else highStart = Math.min(highStart, offset);
    }
    if (status[i] === 'NOT_STARTED')
      for (const [kind, when] of a.constraints) {
        if (START_UPPER.has(kind)) highStart = Math.min(highStart, c.w(when));
        if (FINISH_UPPER.has(kind)) highFinish = Math.min(highFinish, c.w(when));
      }
    const d = dur(i);
    const end = highStart < POS ? Math.min(highFinish, highStart + d) : highFinish;
    if (a.type === 'FINISH_MILESTONE') ls[i] = lf[i] = c.tEnd(end);
    else if (a.type === 'START_MILESTONE' || d === 0) ls[i] = lf[i] = c.tStart(end);
    else {
      lf[i] = c.tEnd(end);
      ls[i] = c.tStart(end - d);
    }
  }

  const startOf = (j: number) => remainingStart[j] ?? es[j];

  // Tier 2: as late as possible, successors first so a chain packs up against what follows.
  for (let h = order.length - 1; h >= 0; h--) {
    const i = order[h];
    const a = acts[i];
    if (status[i] !== 'NOT_STARTED' || follows[i] || !a.constraints.some(([k]) => k === 'ALAP')) continue;
    const c = cal[i];
    let slack = c.w(finish[net.group[i]]) - c.w(ef[i]);
    for (const k of succs[i]) {
      const l = links[k];
      const j = l.succ;
      if (!alive[j] || follows[j]) continue;
      const needs = subLag(lagCal[k], l.type === 'FS' || l.type === 'SS' ? startOf(j) : ef[j], l.lag);
      slack = Math.min(slack, c.w(needs) - c.w(l.type === 'FS' || l.type === 'FF' ? ef[i] : es[i]));
    }
    if (slack > 0) {
      const at = c.w(es[i]) + slack;
      const d = dur(i);
      if (a.type === 'FINISH_MILESTONE') es[i] = ef[i] = c.tEnd(at);
      else {
        es[i] = c.tStart(at);
        ef[i] = a.type === 'START_MILESTONE' || d === 0 ? es[i] : c.tEnd(at + d);
      }
    }
  }

  // Tier 2: activities that span others.
  for (let i = 0; i < n; i++) {
    if (!follows[i] || status[i] === 'COMPLETED') continue;
    const inside = net.spans[i].filter((k) => !follows[k] && es[k] !== undefined);
    if (inside.length) {
      if (status[i] !== 'IN_PROGRESS') es[i] = Math.min(...inside.map((k) => es[k]));
      ef[i] = Math.max(...inside.map((k) => ef[k]));
      const late = inside.filter((k) => ls[k] !== undefined);
      if (late.length) {
        ls[i] = Math.min(...late.map((k) => ls[k]));
        lf[i] = Math.max(...late.map((k) => lf[k]));
      } else {
        ls[i] = es[i];
        lf[i] = ef[i];
      }
      continue;
    }
    if (acts[i].type !== 'LOE') continue;
    const starts: number[] = [];
    const ends: number[] = [];
    const lateStarts: number[] = [];
    const lateEnds: number[] = [];
    for (const k of preds[i]) {
      const l = links[k];
      const p = l.pred;
      if (follows[p] || es[p] === undefined) continue;
      const early = l.type === 'FS' || l.type === 'FF' ? ef[p] : es[p];
      const late = l.type === 'FS' || l.type === 'FF' ? lf[p] : ls[p];
      (l.type === 'FS' || l.type === 'SS' ? starts : ends).push(addLag(lagCal[k], early, l.lag));
      (l.type === 'FS' || l.type === 'SS' ? lateStarts : lateEnds).push(addLag(lagCal[k], late ?? early, l.lag));
    }
    for (const k of succs[i]) {
      const l = links[k];
      const sj = l.succ;
      if (follows[sj] || es[sj] === undefined) continue;
      const early = l.type === 'FS' || l.type === 'SS' ? startOf(sj) : ef[sj];
      const late = l.type === 'FS' || l.type === 'SS' ? ls[sj] : lf[sj];
      (l.type === 'FS' || l.type === 'FF' ? ends : starts).push(subLag(lagCal[k], early, l.lag));
      (l.type === 'FS' || l.type === 'FF' ? lateEnds : lateStarts).push(subLag(lagCal[k], late ?? early, l.lag));
    }
    if (starts.length && status[i] !== 'IN_PROGRESS') es[i] = Math.min(...starts);
    if (ends.length) ef[i] = Math.max(Math.max(...ends), es[i]);
    else if (ef[i] === undefined || ef[i] < es[i]) ef[i] = es[i];
    ls[i] = lateStarts.length ? Math.min(...lateStarts) : es[i];
    lf[i] = Math.max(lateEnds.length ? Math.max(...lateEnds) : ef[i], ls[i]);
    if (remainingStart[i] !== null) remainingStart[i] = Math.max(remainingStart[i]!, es[i]);
  }

  // Float, the critical flag, the driving relationships.
  const totalFloat: (number | null)[] = new Array(n).fill(null);
  const freeFloat: (number | null)[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (!alive[i]) continue;
    const c = cal[i];
    const startNow = remainingStart[i] ?? es[i];
    const byFinish = c.w(lf[i]) - c.w(ef[i]);
    const byStart = c.w(ls[i]) - c.w(startNow);
    totalFloat[i] = net.floatType[i] === 'START_SLACK' ? byStart : net.floatType[i] === 'SMALLEST_SLACK' ? Math.min(byFinish, byStart) : byFinish;
    if (follows[i]) totalFloat[i] = byFinish;
    let slack = c.w(finish[net.group[i]]) - c.w(ef[i]);
    for (const k of succs[i]) {
      const l = links[k];
      const j = l.succ;
      if (!alive[j] || (follows[j] && !follows[i])) continue;
      const theirs = remainingStart[j] ?? es[j];
      const needs = subLag(lagCal[k], l.type === 'FS' || l.type === 'SS' ? theirs : ef[j], l.lag);
      slack = Math.min(slack, c.w(needs) - c.w(l.type === 'FS' || l.type === 'FF' ? ef[i] : startNow));
    }
    freeFloat[i] = slack;
  }
  const ends: number[] = [];
  for (let j = 0; j < n; j++) if (alive[j] && ef[j] === finish[net.group[j]]) ends.push(j);
  const longest = drivingSet(drivers, ends, n);
  const critical = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) if (alive[i]) critical[i] = net.longestPath[i] ? longest[i] : totalFloat[i] !== null && totalFloat[i]! <= net.critLimit[i];
  const isDriver = new Set<string>();
  for (let j = 0; j < n; j++) for (const i of drivers[j]) isDriver.add(`${i}>${j}`);
  const drivingLink = links.map((l) => isDriver.has(`${l.pred}>${l.succ}`));
  // Report an activity in progress by the start of its remaining work, as P6 shows it.
  const esOut = es.map((v, i) => remainingStart[i] ?? v);
  return { es: esOut, ef, ls, lf, totalFloat, freeFloat, critical, drivers, drivingLink, finish, end: f.end, longest };
}

/** Activities on a driving path into any of the given activities: follow the relationships that set each one's dates. */
export function drivingSet(drivers: number[][], ends: number[], n: number): boolean[] {
  const seen = new Array<boolean>(n).fill(false);
  const stack = [...ends];
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i]) continue;
    seen[i] = true;
    for (const d of drivers[i]) if (!seen[d]) stack.push(d);
  }
  return seen;
}
