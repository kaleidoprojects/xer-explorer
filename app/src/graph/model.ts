// What the schedule graph holds, and how its items are named and described on screen.

export type Kind = 'project' | 'wbs' | 'activity' | 'calendar' | 'resource' | 'codetype' | 'codevalue' | 'check' | 'simulation';

export const LABEL_KIND: Record<string, Kind> = {
  Project: 'project',
  WBS: 'wbs',
  Activity: 'activity',
  Calendar: 'calendar',
  Resource: 'resource',
  CodeType: 'codetype',
  CodeValue: 'codevalue',
  Check: 'check',
  Simulation: 'simulation',
};
export const KIND_LABEL: Record<Kind, string> = Object.fromEntries(Object.entries(LABEL_KIND).map(([l, k]) => [k, l])) as Record<Kind, string>;

export const KIND_NAME: Record<Kind, [string, string]> = {
  project: ['Project', 'Projects'],
  wbs: ['WBS element', 'WBS elements'],
  activity: ['Activity', 'Activities'],
  calendar: ['Calendar', 'Calendars'],
  resource: ['Resource', 'Resources'],
  codetype: ['Activity code type', 'Activity code types'],
  codevalue: ['Activity code', 'Activity codes'],
  check: ['Health check', 'Health checks'],
  simulation: ['Monte Carlo run', 'Monte Carlo runs'],
};

export const TYPE_NAME: Record<string, string> = {
  TASK: 'Task',
  RESOURCE_DEPENDENT: 'Resource-dependent task',
  START_MILESTONE: 'Start milestone',
  FINISH_MILESTONE: 'Finish milestone',
  LOE: 'Level of effort',
  WBS_SUMMARY: 'WBS summary',
};
export const STATUS_NAME: Record<string, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', COMPLETED: 'Complete' };
export const LINK_NAME: Record<string, string> = { FS: 'finish to start', SS: 'start to start', FF: 'finish to finish', SF: 'start to finish' };

/** What a relationship means, read forwards and backwards. */
export const REL_PHRASE: Record<string, [string, string]> = {
  PART_OF: ['part of', 'includes'],
  IN: ['in', 'holds'],
  PRECEDES: ['precedes', 'follows'],
  USES: ['uses', 'used by'],
  ASSIGNED: ['uses resource', 'assigned to'],
  CODED: ['coded', 'code of'],
  OF_TYPE: ['of type', 'type of'],
  FLAGGED: ['flagged by', 'flags'],
};

export function itemName(kind: Kind, id: string, p: Record<string, unknown>): string {
  if (kind === 'activity') return String(p.name ?? id);
  if (kind === 'wbs') return String(p.name ?? p.code ?? id);
  if (kind === 'codevalue') return `${p.value ?? ''} ${p.description && p.description !== p.value ? p.description : ''}`.trim() || id;
  return String(p.name ?? id);
}

export const pct = (v: unknown) => (v === null || v === undefined || v === '' ? '–' : `${Math.round(Number(v) * 100)}%`);

export const dateText = (v: unknown) => {
  if (!v) return '–';
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const daysText = (v: unknown) => {
  if (v === null || v === undefined || v === '') return '–';
  const n = Number(v);
  if (!Number.isFinite(n)) return '–';
  const r = Math.abs(n) >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${r.toLocaleString('en-GB')} d`;
};

export const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? word : many}`;

export const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Float bands, in working days: critical (0 or less), near-critical (up to 10), and the rest. */
export function floatBand(tf: unknown, critical?: unknown): 'critical' | 'near' | 'normal' | 'complete' {
  if (tf === null || tf === undefined) return 'complete';
  const v = Number(tf);
  if (critical === true || v <= 0) return 'critical';
  return v <= 10 ? 'near' : 'normal';
}

/** A node as Relate returns it inside a result row. */
export interface WireNode {
  id: number;
  kind: 'node';
  labels: string[];
  properties: Record<string, unknown>;
}
export interface WireRel {
  kind: 'relationship';
  type: string;
  properties: Record<string, unknown>;
}
export const isWireNode = (v: unknown): v is WireNode => !!v && typeof v === 'object' && (v as WireNode).kind === 'node';
export const isWireRel = (v: unknown): v is WireRel => !!v && typeof v === 'object' && (v as WireRel).kind === 'relationship';

/** Make a result small enough to hand to the AI: nodes become {label, id, ...properties}; paths become lists. */
export function compactValue(v: unknown, seen: Set<string>, depth = 0): unknown {
  if (Array.isArray(v)) {
    if (v.length > 12 && v.every((x) => typeof x === 'number')) return `[${v.length} numbers]`;
    return v.slice(0, 60).map((x) => compactValue(x, seen, depth + 1));
  }
  if (isWireNode(v)) {
    const out: Record<string, unknown> = { label: v.labels[0] };
    for (const [k, val] of Object.entries(v.properties)) if (val !== null && !(Array.isArray(val) && !val.length)) out[k] = val;
    if (typeof v.properties.id === 'string') seen.add(v.properties.id);
    return out;
  }
  if (isWireRel(v)) return { type: v.type, ...(v.properties ?? {}) };
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o.kind === 'path' && Array.isArray(o.nodes)) return { path: (o.nodes as unknown[]).map((n) => compactValue(n, seen, depth + 1)) };
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(o)) out[k] = compactValue(val, seen, depth + 1);
    return out;
  }
  return v;
}
