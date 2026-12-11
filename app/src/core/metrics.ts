// Graph measures of the logic network, worked out here because Relate (like Neo4j without its Graph Data
// Science library) has no graph algorithms of its own. Each is written onto the activities in the graph,
// so it can be queried, filtered and sized by.
//
// - level: how many links deep the activity sits from the start of the logic (a topological depth);
// - betweenness: Brandes' betweenness centrality on the directed logic, counted in links. An activity many
//   shortest logic routes pass through is a junction: a delay there spreads widely. Normalised 0 to 1 against
//   the largest in the file. Exact up to 3,000 activities; above that, estimated from 600 sampled starts;
// - pathShare: the share of all start-to-finish logic paths that pass through the activity (path counting on
//   the DAG, in logs so long schedules cannot overflow). 1 means every path goes through it;
// - drag: critical path drag, the time the activity adds to its project's finish. The plan is rescheduled
//   with the activity at zero duration and the finish compared. Only activities
//   on the longest path can have drag.

import { forward, type CpmResult, type Net } from './cpm.ts';

export interface Metrics {
  level: number[];
  predCount: number[];
  succCount: number[];
  betweenness: number[];
  betweennessExact: boolean;
  pathShare: number[];
  /** Working minutes on the activity's own calendar; null where it cannot have drag. */
  drag: (number | null)[];
}

const SAMPLE_ABOVE = 3000;
const SAMPLES = 600;

export function measures(net: Net, plan: CpmResult): Metrics {
  const n = net.n;
  const out: number[][] = Array.from({ length: n }, () => []);
  const inn: number[][] = Array.from({ length: n }, () => []);
  for (const l of net.links) {
    out[l.pred].push(l.succ);
    inn[l.succ].push(l.pred);
  }
  // Depth from the start of the logic.
  const level = new Array<number>(n).fill(0);
  for (const j of net.order) for (const i of inn[j]) level[j] = Math.max(level[j], level[i] + 1);

  // Brandes on the directed, unweighted logic.
  const bc = new Array<number>(n).fill(0);
  const exact = n <= SAMPLE_ABOVE;
  let sources = Array.from({ length: n }, (_, i) => i);
  if (!exact) {
    // A fixed sample, so the same file always gives the same figures.
    let seed = 12345;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    sources = sources.map((v) => [rand(), v] as const).sort((a, b) => a[0] - b[0]).slice(0, SAMPLES).map((x) => x[1]);
  }
  const sigma = new Float64Array(n);
  const dist = new Int32Array(n);
  const delta = new Float64Array(n);
  const stack: number[] = [];
  const queue = new Int32Array(n);
  const pred: number[][] = Array.from({ length: n }, () => []);
  for (const s0 of sources) {
    stack.length = 0;
    sigma.fill(0);
    dist.fill(-1);
    delta.fill(0);
    for (const p of pred) p.length = 0;
    sigma[s0] = 1;
    dist[s0] = 0;
    let head = 0;
    let tail = 0;
    queue[tail++] = s0;
    while (head < tail) {
      const v = queue[head++];
      stack.push(v);
      for (const w of out[v]) {
        if (dist[w] < 0) {
          dist[w] = dist[v] + 1;
          queue[tail++] = w;
        }
        if (dist[w] === dist[v] + 1) {
          sigma[w] += sigma[v];
          pred[w].push(v);
        }
      }
    }
    while (stack.length) {
      const w = stack.pop()!;
      for (const v of pred[w]) delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
      if (w !== s0) bc[w] += delta[w];
    }
  }
  const maxBc = Math.max(1e-12, ...bc);
  const betweenness = bc.map((v) => Math.round((v / maxBc) * 10000) / 10000);

  // Paths through each activity, in logs.
  const lse = (xs: number[]) => {
    if (!xs.length) return -Infinity;
    const m = Math.max(...xs);
    return m === -Infinity ? m : m + Math.log(xs.reduce((s, x) => s + Math.exp(x - m), 0));
  };
  const logIn = new Array<number>(n).fill(0);
  for (const j of net.order) if (inn[j].length) logIn[j] = lse(inn[j].map((i) => logIn[i]));
  const logOut = new Array<number>(n).fill(0);
  for (let h = net.order.length - 1; h >= 0; h--) {
    const i = net.order[h];
    if (out[i].length) logOut[i] = lse(out[i].map((j) => logOut[j]));
  }
  const logTotal = lse(Array.from({ length: n }, (_, j) => j).filter((j) => !out[j].length).map((j) => logIn[j]));
  const pathShare = logIn.map((v, i) => Math.round(Math.min(1, Math.exp(v + logOut[i] - logTotal)) * 10000) / 10000);

  // Critical path drag: reschedule with each longest-path activity at zero and see what its project gains.
  const drag: (number | null)[] = new Array(n).fill(null);
  const dur = [...net.duration];
  for (let i = 0; i < n; i++) {
    if (!plan.longest[i] || net.status[i] === 'COMPLETED' || net.follows[i] || dur[i] <= 0) {
      if (net.status[i] !== 'COMPLETED' && !net.follows[i]) drag[i] = 0;
      continue;
    }
    const keep = dur[i];
    dur[i] = 0;
    const f = forward(net, dur, false);
    dur[i] = keep;
    const g = net.group[i];
    const c = net.cal[i];
    drag[i] = Math.max(0, c.w(plan.finish[g]) - c.w(f.finish[g]));
  }
  return { level, predCount: inn.map((x) => x.length), succCount: out.map((x) => x.length), betweenness, betweennessExact: exact, pathShare, drag };
}

