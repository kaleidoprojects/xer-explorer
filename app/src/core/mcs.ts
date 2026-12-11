// A Monte Carlo schedule simulation (QSRA) over the same CPM, run in the browser.
//
// Each iteration draws every remaining duration from a triangular distribution and runs the forward pass.
// The range is the activity's own three-point estimate when the file has one (user-defined fields), else a
// preset spread around the planned duration. Activities are not independent in real life: a shared driver
// (productivity, ground conditions, approvals) moves many at once. Here a share of each activity's spread
// comes from one draw common to all activities in the iteration (the "shared driver" weight); with it at 0
// every activity is independent and the result is narrower than it should be. There are no risk events:
// this is a quick look, not a full schedule risk analysis.
//
// Results: the finish date at each percentile, the chance of finishing by the plan, and per activity its
// criticality index (the share of iterations it is on the driving path to the finish), its sensitivity (the
// correlation between its duration and the finish), and its finish at P50 and P80; per link, how often it
// drives. The same seed always gives the same answer.

import { drivingSet, forward, type Net } from './cpm.ts';

export interface McsOptions {
  iterations: number;
  seed: number;
  /** Multipliers on the planned duration for activities with no estimate of their own. */
  low: number;
  high: number;
  /** 0 to 1: how much of each activity's spread is common to all activities in an iteration. */
  shared: number;
  /** Use the file's own three-point estimates where it has them. */
  useEstimates: boolean;
}

export const PRESETS = {
  tight: { label: 'Tight: 95% to 110% of plan', low: 0.95, high: 1.1 },
  typical: { label: 'Typical: 90% to 125% of plan', low: 0.9, high: 1.25 },
  wide: { label: 'Wide: 85% to 150% of plan', low: 0.85, high: 1.5 },
} as const;

export const DEFAULT_OPTIONS: McsOptions = { iterations: 1000, seed: 4731, low: 0.9, high: 1.25, shared: 0.3, useEstimates: true };

export interface McsResult {
  options: McsOptions;
  /** Latest finish over the file, in each iteration (minutes from 1970). */
  ends: Float64Array;
  /** The plan's finish (deterministic). */
  planEnd: number;
  percentiles: Record<string, number>; // P5..P95 of the finish, minutes
  mean: number;
  /** Share of iterations finishing on or before the plan's finish. */
  chanceOfPlan: number;
  criticality: Float32Array;
  sensitivity: Float32Array;
  finishP50: Float64Array;
  finishP80: Float64Array;
  /** For each link, the share of iterations in which it drives on the path to the finish. */
  drivingShare: Float32Array;
  /** How many activities were given an uncertain duration, and how many used the file's own estimate. */
  uncertain: number;
  fromEstimates: number;
  ms: number;
}

/** mulberry32: small, fast, and the same everywhere. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Inverse CDF of a triangular distribution with min a, mode m, max b, at u in [0, 1). */
export function triangular(u: number, a: number, m: number, b: number) {
  if (b <= a) return m;
  const f = (m - a) / (b - a);
  return u < f ? a + Math.sqrt(u * (b - a) * (m - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - m));
}

const quantile = (sorted: Float64Array | number[], p: number) => {
  if (!sorted.length) return NaN;
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (h - lo);
};

export function simulate(net: Net, opts: McsOptions, onProgress?: (done: number) => void): McsResult {
  const began = performance.now();
  const { n } = net;
  const iters = Math.max(10, Math.min(20000, Math.round(opts.iterations)));
  const random = rng(opts.seed);
  const plan = forward(net, net.duration, false);

  // Each activity's range as multipliers (min, mode, max) of its planned duration.
  const lo = new Float64Array(n);
  const mode = new Float64Array(n);
  const hi = new Float64Array(n);
  let uncertain = 0;
  let fromEstimates = 0;
  for (let i = 0; i < n; i++) {
    const d = net.duration[i];
    const a = net.acts[i];
    if (net.status[i] === 'COMPLETED' || net.follows[i] || d <= 0 || a.type === 'START_MILESTONE' || a.type === 'FINISH_MILESTONE') {
      lo[i] = mode[i] = hi[i] = 1;
      continue;
    }
    uncertain++;
    if (opts.useEstimates && a.estimate && a.estimate.ml > 0) {
      fromEstimates++;
      lo[i] = a.estimate.min / a.estimate.ml;
      mode[i] = 1;
      hi[i] = a.estimate.max / a.estimate.ml;
    } else {
      lo[i] = opts.low;
      mode[i] = 1;
      hi[i] = opts.high;
    }
  }

  const keep = n * iters <= 6_000_000; // per-activity finishes, kept for percentiles when they fit in memory
  const base = plan.end;
  const finishes = keep ? new Float32Array(n * iters) : null;
  const ends = new Float64Array(iters);
  const critical = new Uint32Array(n);
  const linkCount = new Uint32Array(net.links.length);
  // Streaming sums for the correlation of each duration with the finish.
  const sx = new Float64Array(n);
  const sxx = new Float64Array(n);
  const sxy = new Float64Array(n);
  let sy = 0;
  let syy = 0;
  const dur = new Float64Array(n);
  const ratio = new Float64Array(n);
  const w = Math.max(0, Math.min(1, opts.shared));

  for (let it = 0; it < iters; it++) {
    const common = random();
    for (let i = 0; i < n; i++) {
      if (lo[i] === hi[i]) {
        dur[i] = net.duration[i];
        ratio[i] = 1;
        continue;
      }
      const own = triangular(random(), lo[i], mode[i], hi[i]);
      const shared = triangular(common, lo[i], mode[i], hi[i]);
      ratio[i] = w * shared + (1 - w) * own;
      dur[i] = net.duration[i] * ratio[i];
    }
    const f = forward(net, dur, true);
    ends[it] = f.end;
    const y = (f.end - base) / 480;
    sy += y;
    syy += y * y;
    for (let i = 0; i < n; i++) {
      const x = ratio[i];
      sx[i] += x;
      sxx[i] += x * x;
      sxy[i] += x * y;
    }
    // The driving path to whichever activities finish last.
    const last: number[] = [];
    for (let i = 0; i < n; i++) if (net.status[i] !== 'COMPLETED' && f.ef[i] === f.end) last.push(i);
    const on = drivingSet(f.drivers, last, n);
    for (let i = 0; i < n; i++) if (on[i]) critical[i]++;
    net.links.forEach((l, k) => {
      if (on[l.succ] && on[l.pred] && f.drivers[l.succ].includes(l.pred)) linkCount[k]++;
    });
    if (finishes) for (let i = 0; i < n; i++) finishes[i * iters + it] = f.ef[i] - base;
    if (onProgress && (it + 1) % 100 === 0) onProgress(it + 1);
  }

  const sorted = Float64Array.from(ends).sort();
  const percentiles: Record<string, number> = {};
  for (const p of [5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95]) percentiles[`P${p}`] = quantile(sorted, p / 100);
  let atOrBefore = 0;
  for (const e of ends) if (e <= plan.end) atOrBefore++;
  const criticality = new Float32Array(n);
  const sensitivity = new Float32Array(n);
  const finishP50 = new Float64Array(n).fill(NaN);
  const finishP80 = new Float64Array(n).fill(NaN);
  const vy = syy / iters - (sy / iters) ** 2;
  const column = new Float64Array(iters);
  for (let i = 0; i < n; i++) {
    criticality[i] = critical[i] / iters;
    const vx = sxx[i] / iters - (sx[i] / iters) ** 2;
    const cov = sxy[i] / iters - (sx[i] / iters) * (sy / iters);
    sensitivity[i] = vx > 1e-12 && vy > 1e-12 ? cov / Math.sqrt(vx * vy) : 0;
    if (finishes) {
      for (let it = 0; it < iters; it++) column[it] = finishes[i * iters + it];
      column.sort();
      finishP50[i] = base + quantile(column, 0.5);
      finishP80[i] = base + quantile(column, 0.8);
    }
  }
  return {
    options: { ...opts, iterations: iters },
    ends,
    planEnd: plan.end,
    percentiles,
    mean: ends.reduce((s, v) => s + v, 0) / iters,
    chanceOfPlan: atOrBefore / iters,
    criticality,
    sensitivity,
    finishP50,
    finishP80,
    drivingShare: Float32Array.from(linkCount, (c) => c / iters),
    uncertain,
    fromEstimates,
    ms: Math.round(performance.now() - began),
  };
}
