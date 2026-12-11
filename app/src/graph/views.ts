// The graph views. Each is worked out by Cypher queries against Relate in this tab; the queries are shown
// under the graph so anyone can see (and copy into Neo4j) what a view is made of.

import { rows } from './client';
import { activityQuery, type Filters } from './filters';
import { LABEL_KIND, itemName, type Kind } from './model';

export type ViewKey = 'network' | 'critical' | 'drivers' | 'hubs' | 'answer';

export interface ViewNode {
  id: string;
  kind: Kind;
  name: string;
  props: Record<string, unknown>;
}
export interface ViewRel {
  from: string;
  to: string;
  type: string;
  props: Record<string, unknown>;
}
export interface ViewData {
  nodes: ViewNode[];
  rels: ViewRel[];
  queries: string[];
  /** Said above the graph when the view had to leave things out. */
  note?: string;
}

/** The most activities a view draws. Larger files are cut to the least float first. */
export const MAX_DRAWN = 700;
const NEAR_DAYS = 10;
const HUBS = 30;

const KIND_TO_LABEL: Record<string, string> = Object.fromEntries(Object.entries(LABEL_KIND).map(([l, k]) => [k, l]));

const BY_IDS = `MATCH (n) WHERE n.id IN $ids RETURN n.id AS id, labels(n)[0] AS label, properties(n) AS props`;
const RELS = `MATCH (a)-[r]->(b) WHERE a.id IN $ids AND b.id IN $ids
RETURN a.id AS from, type(r) AS type, b.id AS to, properties(r) AS props`;
const LINKED = `MATCH (a:Activity)-[]->(n) WHERE a.id IN $ids AND labels(n)[0] IN $labels RETURN collect(DISTINCT n.id) AS ids`;
const WBS_UP = `MATCH (w:WBS)-[:PART_OF*0..12]->(x) WHERE w.id IN $ids RETURN collect(DISTINCT x.id) AS ids`;
const LEAST_FLOAT = `MATCH (a:Activity) WHERE a.id IN $ids
RETURN a.id AS id ORDER BY a.longest_path DESC, a.total_float_days ASC, a.early_start ASC LIMIT $limit`;
const CRITICAL = `MATCH (a:Activity) WHERE a.id IN $ids AND (a.longest_path OR a.total_float_days <= $near)
RETURN collect(a.id) AS ids`;
const DRIVERS = `MATCH (t:Activity {id: $id})
OPTIONAL MATCH (x:Activity)-[:PRECEDES*1..80 {driving: true}]->(t)
RETURN t.id AS target, collect(DISTINCT x.id) AS ids`;
const FINISH = `MATCH (a:Activity) WHERE a.longest_path AND NOT EXISTS { MATCH (a)-[:PRECEDES]->(b:Activity) WHERE b.longest_path }
RETURN a.id AS id ORDER BY a.early_finish DESC, a.type DESC LIMIT 1`;
const TOP = (prop: string) => `MATCH (a:Activity) WHERE a.id IN $ids AND a.${prop} > 0
RETURN a.id AS id ORDER BY a.${prop} DESC LIMIT $k`;
const NEIGHBOURS = `MATCH (n {id: $id})-[r]-(m)
RETURN m.id AS id ORDER BY CASE labels(m)[0] WHEN 'Activity' THEN 0 ELSE 1 END LIMIT $limit`;

interface NodeRow {
  id: string;
  label: string;
  props: Record<string, unknown>;
}

function toNodes(list: NodeRow[]): ViewNode[] {
  return list.map((r) => {
    const kind = LABEL_KIND[r.label] ?? 'activity';
    return { id: r.id, kind, name: itemName(kind, r.id, r.props), props: r.props ?? {} };
  });
}

const show = (q: string, params: Record<string, unknown>) =>
  q.replace(/\$(\w+)/g, (_, k) => {
    const v = params[k];
    return Array.isArray(v) && v.length > 8 ? `[${v.slice(0, 3).map((x) => JSON.stringify(x)).join(', ')}, … ${v.length} in all]` : JSON.stringify(v);
  });

/** The ids of the activities passing the filters, and the query that found them. */
export async function filteredActivities(f: Filters): Promise<{ ids: string[]; query: string }> {
  const { cypher, params } = activityQuery(f);
  const [{ ids }] = await rows<{ ids: string[] }>(cypher, params);
  return { ids, query: show(cypher, params) };
}

async function assemble(activityIds: string[], f: Filters, queries: string[], note?: string): Promise<ViewData> {
  let ids = activityIds;
  if (ids.length > MAX_DRAWN) {
    const kept = await rows<{ id: string }>(LEAST_FLOAT, { ids, limit: MAX_DRAWN });
    queries.push(show(LEAST_FLOAT, { ids, limit: MAX_DRAWN }));
    note = `${note ? note + ' ' : ''}Showing the ${MAX_DRAWN.toLocaleString('en-GB')} with least float of ${ids.length.toLocaleString('en-GB')} activities: narrow it with the filters.`;
    ids = kept.map((r) => r.id);
  }
  const labels = [...f.kinds].filter((k) => k !== 'activity').map((k) => KIND_TO_LABEL[k]);
  let extra: string[] = [];
  if (labels.length && ids.length) {
    const [{ ids: linked }] = await rows<{ ids: string[] }>(LINKED, { ids, labels });
    queries.push(show(LINKED, { ids, labels }));
    extra = linked;
    if (f.kinds.has('wbs') || f.kinds.has('project')) {
      const wbs = linked.filter((x) => x.startsWith('WBS:'));
      const [{ ids: up }] = await rows<{ ids: string[] }>(WBS_UP, { ids: wbs });
      queries.push(show(WBS_UP, { ids: wbs }));
      extra = [...extra, ...up.filter((x) => (x.startsWith('WBS:') && f.kinds.has('wbs')) || (x.startsWith('PRJ:') && f.kinds.has('project')))];
    }
  }
  const all = [...new Set([...ids, ...extra])];
  const nodes = toNodes(await rows<NodeRow>(BY_IDS, { ids: all }));
  const shown = nodes.map((n) => n.id);
  const rels = (await rows<ViewRel>(RELS, { ids: shown })).map((r) => ({ ...r, props: r.props ?? {} }));
  queries.push(show(BY_IDS, { ids: all }), show(RELS, { ids: shown }));
  return { nodes, rels, queries, note };
}

export async function networkView(f: Filters): Promise<ViewData> {
  const acts = await filteredActivities(f);
  return assemble(acts.ids, f, [acts.query]);
}

export async function criticalView(f: Filters): Promise<ViewData> {
  const acts = await filteredActivities(f);
  const [{ ids }] = await rows<{ ids: string[] }>(CRITICAL, { ids: acts.ids, near: NEAR_DAYS });
  return assemble(ids, f, [acts.query, show(CRITICAL, { ids: acts.ids, near: NEAR_DAYS })]);
}

/** What drives an activity: every activity on a driving path into it. With none named, the project's finish. */
export async function driversView(f: Filters, target: string | null): Promise<ViewData & { target: string | null }> {
  const queries: string[] = [];
  let id = target;
  if (!id) {
    const [last] = await rows<{ id: string }>(FINISH);
    queries.push(FINISH);
    id = last?.id ?? null;
  }
  if (!id) return { nodes: [], rels: [], queries, target: null, note: 'No activity is on the longest path.' };
  const [r] = await rows<{ target: string; ids: string[] }>(DRIVERS, { id });
  queries.push(show(DRIVERS, { id }));
  const data = await assemble([...(r?.ids ?? []), id], { ...f, kinds: new Set(['activity']) }, queries);
  return { ...data, target: id };
}

/** Bottlenecks: the junctions of the logic (betweenness, share of paths) and what drags the finish. */
export async function hubsView(f: Filters): Promise<ViewData> {
  const acts = await filteredActivities(f);
  const queries = [acts.query];
  const picked = new Set<string>();
  for (const prop of ['betweenness', 'path_share', 'drag_days']) {
    const list = await rows<{ id: string }>(TOP(prop), { ids: acts.ids, k: HUBS });
    queries.push(show(TOP(prop), { ids: acts.ids, k: HUBS }));
    for (const x of list) picked.add(x.id);
  }
  return assemble([...picked], f, queries);
}

/** The items an answer is about, with every link between them. A lone item is shown with its neighbours. */
export async function itemsView(ids: string[]): Promise<ViewData> {
  let wanted = [...new Set(ids)];
  const queries: string[] = [];
  if (wanted.length === 1) {
    const near = await rows<{ id: string }>(NEIGHBOURS, { id: wanted[0], limit: 40 });
    queries.push(show(NEIGHBOURS, { id: wanted[0], limit: 40 }));
    wanted = [...new Set([...wanted, ...near.map((r) => r.id)])];
  }
  const nodes = toNodes(await rows<NodeRow>(BY_IDS, { ids: wanted }));
  const shown = nodes.map((n) => n.id);
  queries.push(show(BY_IDS, { ids: wanted }), show(RELS, { ids: shown }));
  const rels = (await rows<ViewRel>(RELS, { ids: shown })).map((r) => ({ ...r, props: r.props ?? {} }));
  return { nodes, rels, queries };
}
