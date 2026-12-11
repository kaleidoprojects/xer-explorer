/// <reference lib="webworker" />
// The engine, in a worker so nothing heavy freezes the page. It reads an XER file (the bytes never leave
// this browser), works out the CPM, the graph measures and the health checks (../core), and loads the result
// into Relate, Neo4j's embedded graph database compiled to WebAssembly. After that it answers Cypher, and runs
// the Monte Carlo simulation on request, writing its figures back into the graph.

import init, { RelateDb } from '@relate/relate-wasm';
import wasmUrl from '@relate/relate-wasm/relate_bg.wasm?url';
import { analyse, type Analysis } from '../core/analyse.ts';
import { simulationRows, toCypher } from '../core/graph.ts';
import { simulate, type McsOptions } from '../core/mcs.ts';
import { toDate } from '../core/calendar.ts';
import { buildLoadPlan } from './load';
import type { OpenSummary, SimSummary } from './types';

export type WorkerRequest =
  | { id: number; type: 'open'; bytes: ArrayBuffer; name: string; demo: boolean }
  | { id: number; type: 'simulate'; options: McsOptions }
  | { id: number; type: 'export'; format: 'cypher' | 'json' }
  | { id: number; type: 'query'; cypher: string; params?: Record<string, unknown> };

export type WorkerReply =
  | { type: 'ready'; ms: number }
  | { type: 'failed'; message: string }
  | { id: number; type: 'opened'; summary: OpenSummary }
  | { id: number; type: 'progress'; done: number; of: number }
  | { id: number; type: 'simulated'; summary: SimSummary }
  | { id: number; type: 'exported'; text: string }
  | { id: number; type: 'error'; message: string }
  | { id: number; type: 'result'; envelope: Envelope };

export interface Envelope {
  columns: string[];
  rows: Record<string, unknown>[];
  error: unknown;
  stats?: Record<string, number>;
}

let db: RelateDb | null = null;
let current: Analysis | null = null;
let simulated: ReturnType<typeof simulationRows> | null = null;

function run(cypher: string, params?: Record<string, unknown>): Envelope {
  if (!db) throw new Error('No schedule is open yet.');
  return JSON.parse(db.execute(cypher, params ? JSON.stringify(params) : null)) as Envelope;
}
function must(cypher: string, params?: Record<string, unknown>) {
  const env = run(cypher, params);
  if (env.error) throw new Error(`The graph refused "${cypher.slice(0, 70)}": ${JSON.stringify(env.error).slice(0, 300)}`);
  return env;
}
const post = (msg: WorkerReply, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

function open(bytes: ArrayBuffer, name: string, demo: boolean): OpenSummary {
  const began = performance.now();
  const a = analyse(new Uint8Array(bytes), name, demo);
  const analysed = performance.now();
  db = new RelateDb(); // a fresh graph for each file
  for (const step of buildLoadPlan(a.graph)) must(step.cypher, step.params);
  current = a;
  simulated = null;
  const s = a.schedule;
  const codeTypes = new Map<string, { type: string; values: { id: string; value: string; description: string }[] }>();
  for (const c of s.codes) {
    const t = codeTypes.get(c.type) ?? { type: c.typeName, values: [] };
    t.values.push({ id: `CV:${c.key}`, value: c.value, description: c.description });
    codeTypes.set(c.type, t);
  }
  return {
    meta: a.graph.meta,
    source: s.source,
    checks: a.checks.map((c) => ({
      id: c.id,
      name: c.name,
      about: c.about,
      threshold: c.threshold,
      count: c.count,
      of: c.of,
      pass: c.pass,
      activities: c.activities.map((i) => s.activities[i].id),
      links: c.links.map((k) => [s.activities[s.links[k].pred].id, s.activities[s.links[k].succ].id] as [string, string]),
    })),
    projects: s.projects.map((p) => ({ id: `PRJ:${p.code}`, code: p.code, name: p.name })),
    wbs: s.wbs.map((w) => ({ id: `WBS:${w.path}`, path: w.path, name: w.name, depth: w.depth })),
    codes: [...codeTypes.values()],
    calendars: s.calendarSpecs.map((c) => ({ id: `CAL:${c.id}`, name: c.name })),
    hasEstimates: s.activities.some((x) => x.estimate),
    betweennessExact: a.metrics.betweennessExact,
    ids: a.graph.nodes.map((n) => n.id),
    analysisMs: Math.round(analysed - began),
    loadMs: Math.round(performance.now() - analysed),
  };
}

function runSimulation(id: number, options: McsOptions): SimSummary {
  if (!current) throw new Error('Open a schedule first.');
  const { net, schedule } = current;
  const r = simulate(net, options, (done) => post({ id, type: 'progress', done, of: options.iterations }));
  const rows = simulationRows(schedule, r);
  simulated = rows;
  must('UNWIND $rows AS r MATCH (a:Activity {id: r.id}) SET a.criticality = r.criticality, a.sensitivity = r.sensitivity, a.finish_p50 = r.finish_p50, a.finish_p80 = r.finish_p80', { rows: rows.activities });
  must('UNWIND $rows AS r MATCH (a:Activity {id: r.from})-[l:PRECEDES]->(b:Activity {id: r.to}) SET l.driving_share = r.driving_share', { rows: rows.links });
  must('MATCH (s:Simulation) DETACH DELETE s');
  const { id: nodeId, ...props } = rows.node;
  must('CREATE (s:Simulation) SET s = $props, s.id = $id', { props, id: nodeId });
  // The finish of every iteration, as dates, for the chart.
  const sorted = Float64Array.from(r.ends).sort();
  const days = new Map<string, number>();
  for (const e of sorted) {
    const d = toDate(e)!;
    days.set(d, (days.get(d) ?? 0) + 1);
  }
  return {
    options: r.options,
    planFinish: toDate(r.planEnd)!,
    percentiles: Object.fromEntries(Object.entries(r.percentiles).map(([k, v]) => [k, toDate(v)!])),
    mean: toDate(r.mean)!,
    chanceOfPlan: r.chanceOfPlan,
    finishes: [...days.entries()].map(([date, count]) => ({ date, count })),
    uncertain: r.uncertain,
    fromEstimates: r.fromEstimates,
    ms: r.ms,
  };
}

function exportText(format: 'cypher' | 'json') {
  if (!current) throw new Error('Open a schedule first.');
  const graph = structuredClone(current.graph);
  if (simulated) {
    const byId = new Map(simulated.activities.map(({ id, ...rest }) => [id, rest]));
    for (const n of graph.nodes) if (n.label === 'Activity') Object.assign(n.props, byId.get(n.id) ?? {});
    const share = new Map(simulated.links.map((l) => [`${l.from}>${l.to}`, l.driving_share]));
    for (const rel of graph.rels) if (rel.type === 'PRECEDES') rel.props.driving_share = share.get(`${rel.from}>${rel.to}`) ?? 0;
    const { id, ...props } = simulated.node;
    graph.nodes.push({ id, label: 'Simulation', props });
  }
  return format === 'cypher' ? toCypher(graph) : JSON.stringify(graph, null, 1);
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === 'open') post({ id: msg.id, type: 'opened', summary: open(msg.bytes, msg.name, msg.demo) });
    else if (msg.type === 'simulate') post({ id: msg.id, type: 'simulated', summary: runSimulation(msg.id, msg.options) });
    else if (msg.type === 'export') post({ id: msg.id, type: 'exported', text: exportText(msg.format) });
    else if (msg.type === 'query') post({ id: msg.id, type: 'result', envelope: run(msg.cypher, msg.params) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (msg.type === 'query') post({ id: msg.id, type: 'result', envelope: { columns: [], rows: [], error: { message } } });
    else post({ id: msg.id, type: 'error', message });
  }
};

const began = performance.now();
init({ module_or_path: wasmUrl })
  .then(() => post({ type: 'ready', ms: Math.round(performance.now() - began) }))
  .catch((err) => post({ type: 'failed', message: err instanceof Error ? err.message : String(err) }));
