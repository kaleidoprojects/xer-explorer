// The schedule and what was worked out about it, as a property graph: the same nodes and relationships go
// into Relate in the browser, into the Cypher script for Neo4j, and into Neo4j over Bolt from the command line.
//
//   (:Project)<-[:PART_OF]-(:WBS)<-[:PART_OF]-(:WBS)<-[:IN]-(:Activity)
//   (:Activity)-[:PRECEDES {type, lag_days, driving, slack_days, driving_share}]->(:Activity)
//   (:Activity)-[:USES]->(:Calendar)
//   (:Activity)-[:ASSIGNED {target_qty, target_cost}]->(:Resource)
//   (:Activity)-[:CODED]->(:CodeValue)-[:OF_TYPE]->(:CodeType)
//   (:Activity)-[:FLAGGED]->(:Check)
//   (:Simulation) once a Monte Carlo run has been made; its figures are also written onto each activity.
//
// Dates are 'YYYY-MM-DD' text (they compare correctly as text); durations and float are working days on the
// activity's own calendar.

import { toDate, type Calendar } from './calendar.ts';
import type { CpmResult, Net } from './cpm.ts';
import type { Check } from './health.ts';
import type { McsResult } from './mcs.ts';
import type { Metrics } from './metrics.ts';
import type { Schedule } from './schedule.ts';

export interface GraphNode {
  id: string;
  label: string;
  props: Record<string, unknown>;
}
export interface GraphRel {
  type: string;
  from: string;
  to: string;
  props: Record<string, unknown>;
}
export interface GraphMeta {
  name: string;
  data_date: string | null;
  finish: string | null;
  projects: number;
  activities: number;
  links: number;
  counts: Record<string, number>;
  rel_counts: Record<string, number>;
  warnings: string[];
  demo: boolean;
}
export interface GraphFile {
  meta: GraphMeta;
  nodes: GraphNode[];
  rels: GraphRel[];
}

const r2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const inDays = (minutes: number | null | undefined, cal: Calendar | undefined) => (minutes === null || minutes === undefined ? null : r2(minutes / 60 / (cal?.hoursPerDay || 8)));

const CONSTRAINT_TEXT: Record<string, string> = {
  SNET: 'Start on or after',
  FNET: 'Finish on or after',
  SNLT: 'Start on or before',
  FNLT: 'Finish on or before',
  START_ON: 'Start on',
  FINISH_ON: 'Finish on',
  MANDATORY_START: 'Mandatory start',
  MANDATORY_FINISH: 'Mandatory finish',
  ALAP: 'As late as possible',
};
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const projectId = (code: string) => `PRJ:${code}`;
export const wbsId = (path: string) => `WBS:${path}`;
export const checkId = (id: string) => `CHK:${id}`;

/** Each link's slack: how far its predecessor could slip, in working minutes, before this link moved its successor. */
export function linkSlack(net: Net, plan: CpmResult): number[] {
  return net.links.map((l, k) => {
    const c = net.cal[l.pred];
    const lagCal = net.lagCal[k];
    const succAt = l.type === 'FS' || l.type === 'SS' ? plan.es[l.succ] : plan.ef[l.succ];
    const needs = l.lag === 0 ? succAt : lagCal.tStart(lagCal.w(succAt) - l.lag);
    const predAt = l.type === 'FS' || l.type === 'FF' ? plan.ef[l.pred] : plan.es[l.pred];
    return c.w(needs) - c.w(predAt);
  });
}

export function buildGraph(s: Schedule, net: Net, plan: CpmResult, m: Metrics, checks: Check[], demo = false): GraphFile {
  const nodes: GraphNode[] = [];
  const rels: GraphRel[] = [];
  const projectCode = new Map(s.projects.map((p) => [p.key, p.code]));
  const wbsPath = new Map(s.wbs.map((w) => [w.key, w.path]));
  const flags = new Map<number, string[]>();
  for (const c of checks) for (const i of c.activities) flags.set(i, [...(flags.get(i) ?? []), c.id]);
  const linkFlags = new Map<number, string[]>();
  for (const c of checks) for (const k of c.links) linkFlags.set(k, [...(linkFlags.get(k) ?? []), c.id]);

  s.projects.forEach((p, g) => {
    nodes.push({
      id: projectId(p.code),
      label: 'Project',
      props: {
        name: p.name,
        code: p.code,
        data_date: toDate(p.dataDate),
        planned_start: toDate(p.plannedStart),
        must_finish: toDate(p.mustFinish),
        finish: toDate(plan.finish[g]),
        activities: s.activities.filter((a) => a.project === p.key).length,
      },
    });
  });
  for (const w of s.wbs) {
    nodes.push({ id: wbsId(w.path), label: 'WBS', props: { code: w.code, name: w.name, path: w.path, depth: w.depth } });
    const parent = w.parent ? wbsPath.get(w.parent) : null;
    rels.push(parent ? { type: 'PART_OF', from: wbsId(w.path), to: wbsId(parent), props: {} } : { type: 'PART_OF', from: wbsId(w.path), to: projectId(projectCode.get(w.project) ?? w.project), props: {} });
  }
  for (const spec of s.calendarSpecs) {
    const c = s.calendars.get(spec.id);
    if (!c) continue;
    nodes.push({ id: `CAL:${spec.id}`, label: 'Calendar', props: { name: spec.name, hours_per_day: spec.hoursPerDay, work_days: spec.week.map((d, i) => (d.length ? WEEKDAY[i] : '')).filter(Boolean).join(' '), exceptions: Object.keys(spec.exceptions).length } });
  }
  if (s.calendars.has('__default')) nodes.push({ id: 'CAL:__default', label: 'Calendar', props: { name: 'Five-day week, 08:00 to 16:00 (assumed)', hours_per_day: 8, work_days: 'Mon Tue Wed Thu Fri', exceptions: 0 } });

  for (const a of s.activities) {
    const i = a.i;
    const cal = net.cal[i];
    const [cKind, cWhen] = a.constraints[0] ?? [];
    const matches =
      a.p6.earlyFinish === null || a.status === 'COMPLETED'
        ? null
        : a.p6.earlyFinish === plan.ef[i] && (a.p6.totalFloat === null || a.p6.totalFloat === plan.totalFloat[i]);
    nodes.push({
      id: a.id,
      label: 'Activity',
      props: {
        code: a.code,
        name: a.name,
        type: a.type,
        status: a.status,
        project: projectCode.get(a.project) ?? a.project,
        wbs: wbsPath.get(a.wbs) ?? '',
        duration_days: inDays(net.duration[i], cal),
        original_days: inDays(a.originalDuration, cal),
        percent_complete: a.percentComplete,
        actual_start: toDate(a.actualStart),
        actual_finish: toDate(a.actualFinish),
        start: toDate(a.actualStart ?? plan.es[i]),
        finish: toDate(a.actualFinish ?? plan.ef[i]),
        early_start: toDate(plan.es[i]),
        early_finish: toDate(plan.ef[i]),
        late_start: toDate(plan.ls[i]),
        late_finish: toDate(plan.lf[i]),
        total_float_days: inDays(plan.totalFloat[i], cal),
        free_float_days: inDays(plan.freeFloat[i], cal),
        critical: plan.critical[i],
        longest_path: plan.longest[i],
        p6_total_float_days: inDays(a.p6.totalFloat, cal),
        p6_finish: toDate(a.p6.earlyFinish),
        matches_p6: matches,
        constraint: cKind ? CONSTRAINT_TEXT[cKind] : null,
        constraint_date: cKind && cKind !== 'ALAP' ? toDate(cWhen) : null,
        preds: m.predCount[i],
        succs: m.succCount[i],
        level: m.level[i],
        betweenness: m.betweenness[i],
        path_share: m.pathShare[i],
        drag_days: inDays(m.drag[i], cal),
        flags: flags.get(i) ?? [],
        est_min_days: a.estimate ? inDays(a.estimate.min, cal) : null,
        est_ml_days: a.estimate ? inDays(a.estimate.ml, cal) : null,
        est_max_days: a.estimate ? inDays(a.estimate.max, cal) : null,
      },
    });
    rels.push({ type: 'IN', from: a.id, to: wbsId(wbsPath.get(a.wbs) ?? ''), props: {} });
    rels.push({ type: 'USES', from: a.id, to: `CAL:${a.calendar}`, props: {} });
  }
  const slack = linkSlack(net, plan);
  s.links.forEach((l, k) => {
    rels.push({
      type: 'PRECEDES',
      from: s.activities[l.pred].id,
      to: s.activities[l.succ].id,
      props: { type: l.type, lag_days: inDays(l.lag, net.lagCal[k] ?? net.cal[l.pred]), driving: plan.drivingLink[k], slack_days: inDays(slack[k], net.cal[l.pred]), flags: linkFlags.get(k) ?? [] },
    });
  });
  for (const r of s.resources) nodes.push({ id: `RES:${r.code}`, label: 'Resource', props: { code: r.code, name: r.name, kind: r.kind } });
  const resCode = new Map(s.resources.map((r) => [r.key, r.code]));
  for (const x of s.assignments) {
    const code = resCode.get(x.resource);
    if (code) rels.push({ type: 'ASSIGNED', from: s.activities[x.activity].id, to: `RES:${code}`, props: { target_qty: r2(x.targetQty), remaining_qty: r2(x.remainingQty), target_cost: r2(x.targetCost) } });
  }
  const types = new Map<string, string>();
  for (const c of s.codes) types.set(c.type, c.typeName);
  for (const [key, name] of types) nodes.push({ id: `CT:${key}`, label: 'CodeType', props: { name } });
  for (const c of s.codes) {
    nodes.push({ id: `CV:${c.key}`, label: 'CodeValue', props: { value: c.value, description: c.description, type: c.typeName } });
    rels.push({ type: 'OF_TYPE', from: `CV:${c.key}`, to: `CT:${c.type}`, props: {} });
  }
  for (const x of s.coded) rels.push({ type: 'CODED', from: s.activities[x.activity].id, to: `CV:${x.code}`, props: {} });
  for (const c of checks) {
    nodes.push({ id: checkId(c.id), label: 'Check', props: { name: c.name, about: c.about, threshold: c.threshold, count: c.count, of: c.of, pass: c.pass } });
    for (const i of c.activities) rels.push({ type: 'FLAGGED', from: s.activities[i].id, to: checkId(c.id), props: {} });
  }

  const count = <T,>(xs: T[], key: (x: T) => string) => xs.reduce<Record<string, number>>((acc, x) => ((acc[key(x)] = (acc[key(x)] ?? 0) + 1), acc), {});
  const dataDate = s.projects.length ? Math.min(...s.projects.map((p) => p.dataDate)) : null;
  return {
    meta: {
      name: s.source.name,
      data_date: toDate(dataDate),
      finish: toDate(plan.end),
      projects: s.projects.length,
      activities: s.activities.length,
      links: s.links.length,
      counts: count(nodes, (n) => n.label),
      rel_counts: count(rels, (r) => r.type),
      warnings: s.warnings,
      demo,
    },
    nodes,
    rels,
  };
}

/** A Monte Carlo run's figures: one Simulation node, and updates for each activity and link. */
export function simulationRows(s: Schedule, sim: McsResult) {
  const activities = s.activities.map((a) => ({
    id: a.id,
    criticality: r2(sim.criticality[a.i]),
    sensitivity: r2(sim.sensitivity[a.i]),
    finish_p50: Number.isFinite(sim.finishP50[a.i]) ? toDate(sim.finishP50[a.i]) : null,
    finish_p80: Number.isFinite(sim.finishP80[a.i]) ? toDate(sim.finishP80[a.i]) : null,
  }));
  const links = s.links.map((l, k) => ({ from: s.activities[l.pred].id, to: s.activities[l.succ].id, driving_share: r2(sim.drivingShare[k]) }));
  const p = sim.percentiles;
  const node = {
    id: 'SIM',
    iterations: sim.options.iterations,
    seed: sim.options.seed,
    low: sim.options.low,
    high: sim.options.high,
    shared: sim.options.shared,
    uncertain_activities: sim.uncertain,
    from_estimates: sim.fromEstimates,
    plan_finish: toDate(sim.planEnd),
    p10: toDate(p.P10),
    p50: toDate(p.P50),
    p80: toDate(p.P80),
    p90: toDate(p.P90),
    chance_of_plan: r2(sim.chanceOfPlan),
  };
  return { node, activities, links };
}

// ---------------------------------------------------------------------------------------------------
// The same graph as a Cypher script, for Neo4j Browser, Aura or cypher-shell.

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
export function cypherValue(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n')}'`;
  if (Array.isArray(v)) return `[${v.map(cypherValue).join(', ')}]`;
  if (typeof v === 'object')
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined)
      .map(([k, x]) => `${IDENT.test(k) ? k : '`' + k.replace(/`/g, '``') + '`'}: ${cypherValue(x)}`)
      .join(', ')}}`;
  return 'null';
}

export function toCypher(file: GraphFile, batch = 200): string {
  const out: string[] = [
    `// ${file.meta.name}: ${file.meta.activities} activities, ${file.meta.links} links. Made by the Kaleido XER Explorer.`,
    '// Load into an empty database: Neo4j Browser (paste or drag the file), Aura, or cypher-shell -f.',
    '',
  ];
  const labels = [...new Set(file.nodes.map((n) => n.label))];
  for (const l of labels) out.push(`CREATE CONSTRAINT ${l.toLowerCase()}_id IF NOT EXISTS FOR (n:${l}) REQUIRE n.id IS UNIQUE;`);
  out.push('');
  for (const l of labels) {
    const rows = file.nodes.filter((n) => n.label === l).map((n) => ({ ...n.props, id: n.id }));
    for (let i = 0; i < rows.length; i += batch) out.push(`UNWIND ${cypherValue(rows.slice(i, i + batch))} AS row CREATE (n:${l}) SET n = row;`);
  }
  out.push('');
  const labelOf = new Map(file.nodes.map((n) => [n.id, n.label]));
  const groups = new Map<string, GraphRel[]>();
  for (const r of file.rels) {
    const key = `${r.type}|${labelOf.get(r.from)}|${labelOf.get(r.to)}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const [key, rs] of groups) {
    const [type, a, b] = key.split('|');
    if (!a || !b) continue;
    for (let i = 0; i < rs.length; i += batch)
      out.push(
        `UNWIND ${cypherValue(rs.slice(i, i + batch).map((r) => ({ from: r.from, to: r.to, props: r.props })))} AS row MATCH (a:${a} {id: row.from}) MATCH (b:${b} {id: row.to}) CREATE (a)-[r:${type}]->(b) SET r = row.props;`,
      );
  }
  return out.join('\n') + '\n';
}
