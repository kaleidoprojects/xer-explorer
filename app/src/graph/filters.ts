// What the Filters pane narrows. The activities that pass are found by one Cypher query, built from the
// filters that are switched on, so the query shown under the graph stays short and readable.

import { rows } from './client';
import type { Kind } from './model';

export const STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'] as const;
export const TYPES = ['TASK', 'RESOURCE_DEPENDENT', 'START_MILESTONE', 'FINISH_MILESTONE', 'LOE', 'WBS_SUMMARY'] as const;
export const FLOAT_BANDS: { key: string; label: string; max: number | null }[] = [
  { key: 'all', label: 'Any float', max: null },
  { key: 'critical', label: 'Critical (no float)', max: 0 },
  { key: 'near10', label: '10 working days or less', max: 10 },
  { key: 'near20', label: '20 working days or less', max: 20 },
  { key: 'near44', label: '44 working days or less', max: 44 },
];

export interface Filters {
  /** Other kinds of item drawn beside the activities in the Network view. */
  kinds: Set<Kind>;
  statuses: Set<string>;
  types: Set<string>;
  float: string;
  longestOnly: boolean;
  /** Projects shown (codes). Empty means every project. */
  projects: Set<string>;
  /** A WBS path: only the activities in it and below. Empty means all. */
  wbs: string;
  /** A health check id: only the activities it flags. */
  check: string;
  /** An activity code value id: only the activities coded with it. */
  code: string;
}

export const ITEM_KINDS: Kind[] = ['wbs', 'project', 'calendar', 'resource', 'codevalue', 'check'];

export const defaultFilters = (): Filters => ({
  kinds: new Set<Kind>(['activity']),
  statuses: new Set(['NOT_STARTED', 'IN_PROGRESS']),
  types: new Set(TYPES),
  float: 'all',
  longestOnly: false,
  projects: new Set(),
  wbs: '',
  check: '',
  code: '',
});

/** How many of the activity filters differ from the defaults (the kinds drawn are not counted). */
export function activeFilterCount(f: Filters): number {
  const d = defaultFilters();
  const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));
  return [!same(f.statuses, d.statuses), f.types.size < TYPES.length, f.float !== 'all', f.longestOnly, f.projects.size > 0, f.wbs !== '', f.check !== '', f.code !== ''].filter(Boolean).length;
}

export function kindsChanged(f: Filters): boolean {
  return f.kinds.size !== 1 || !f.kinds.has('activity');
}

/** The Cypher that finds the activities passing the filters, and its parameters. */
export function activityQuery(f: Filters): { cypher: string; params: Record<string, unknown> } {
  const where: string[] = ['a.status IN $statuses'];
  const params: Record<string, unknown> = { statuses: STATUSES.filter((s) => f.statuses.has(s)) };
  if (f.types.size < TYPES.length) {
    where.push('a.type IN $types');
    params.types = [...f.types];
  }
  const band = FLOAT_BANDS.find((b) => b.key === f.float);
  if (band && band.max !== null) {
    where.push('a.total_float_days <= $float_max');
    params.float_max = band.max;
  }
  if (f.longestOnly) where.push('a.longest_path');
  if (f.projects.size) {
    where.push('a.project IN $projects');
    params.projects = [...f.projects];
  }
  if (f.wbs) {
    where.push("(a.wbs = $wbs OR a.wbs STARTS WITH $wbs + '.')");
    params.wbs = f.wbs;
  }
  if (f.check) {
    where.push('$check IN a.flags');
    params.check = f.check;
  }
  if (f.code) {
    where.push('EXISTS { MATCH (a)-[:CODED]->(c:CodeValue) WHERE c.id = $code }');
    params.code = f.code;
  }
  return { cypher: `MATCH (a:Activity)\nWHERE ${where.join('\n  AND ')}\nRETURN collect(a.id) AS ids`, params };
}

/** The numbers beside the options in the Filters pane: activities in the whole file. */
export interface Facets {
  total: number;
  status: Record<string, number>;
  type: Record<string, number>;
  float: Record<string, number>;
  longest: number;
}

export async function loadFacets(): Promise<Facets> {
  const list = await rows<{ status: string; type: string; tf: number | null; longest: boolean }>(
    'MATCH (a:Activity) RETURN a.status AS status, a.type AS type, a.total_float_days AS tf, a.longest_path AS longest',
  );
  const f: Facets = { total: list.length, status: {}, type: {}, float: {}, longest: 0 };
  for (const r of list) {
    f.status[r.status] = (f.status[r.status] ?? 0) + 1;
    f.type[r.type] = (f.type[r.type] ?? 0) + 1;
    if (r.longest) f.longest++;
    for (const b of FLOAT_BANDS) if (b.max === null || (r.tf !== null && r.tf <= b.max)) f.float[b.key] = (f.float[b.key] ?? 0) + 1;
  }
  return f;
}
