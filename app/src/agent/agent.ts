// Kal's loop, run in the page. Each step asks the server (/api/agent) what to do next; the tools Kal
// chooses run here, against the schedule graph held by Relate in this tab, and their results go back.

import { query, rows } from '../graph/client';
import { compactValue } from '../graph/model';
import type { McsOptions } from '../core/mcs.ts';
import type { SimSummary } from '../graph/types';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
export type Message =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface Step {
  tool: string;
  /** What the step did, in plain words. */
  label: string;
  /** The Cypher it ran, if any. */
  cypher?: string;
  rows?: number;
  ms?: number;
  error?: string;
}

export interface Hooks {
  onStep: (step: Step) => void;
  show: (ids: string[], title: string) => Promise<number>;
  simulate: (patch: Partial<McsOptions>) => Promise<SimSummary | null>;
}

const MAX_ROWS = 40;
const MAX_STEPS = 10;
const WRITES = /\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP|FOREACH|ALTER|GRANT|DENY|REVOKE|LOAD\s+CSV|IN\s+TRANSACTIONS)\b/i;

const stripStrings = (q: string) => q.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g, "''");

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `The server said ${res.status}.`);
  return data;
}

/** Words only, for the full-text index: its own operators (AND, ~, *) are not wanted from free text. */
const words = (text: string) =>
  text
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !/^(AND|OR|NOT|the|and|for|with|that|from)$/i.test(w))
    .slice(0, 12)
    .join(' ');

const SEARCH = `MATCH (a:Activity) SEARCH a IN (FULLTEXT INDEX activity_text FOR $q LIMIT 25) SCORE AS s
RETURN a.id AS id, a.name AS name, a.wbs AS wbs, a.status AS status, a.early_start AS start, a.early_finish AS finish,
  a.total_float_days AS total_float_days, a.longest_path AS longest_path ORDER BY s DESC LIMIT $k`;

export async function searchActivities(text: string, limit: number) {
  const q = words(text);
  if (!q) return { rows: [], cypher: SEARCH };
  const k = Math.min(Math.max(limit || 10, 1), 25);
  return { rows: await rows(SEARCH, { q, k }), cypher: SEARCH.replace('$q', JSON.stringify(q)).replace('$k', String(k)) };
}

function brief(result: { rows: Record<string, unknown>[] }, total: number) {
  const seen = new Set<string>();
  const out = result.rows.slice(0, MAX_ROWS).map((r) => compactValue(r, seen));
  return { row_count: total, rows: out, ...(total > MAX_ROWS ? { note: `Only the first ${MAX_ROWS} of ${total} rows are shown. Aggregate or add LIMIT.` } : {}) };
}

async function runTool(call: ToolCall, hooks: Hooks): Promise<unknown> {
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(call.function.arguments || '{}');
  } catch {
    return { error: 'The tool arguments were not valid JSON.' };
  }
  const name = call.function.name;
  if (name === 'run_cypher') {
    const cypher = String(args.cypher ?? '');
    const label = String(args.purpose ?? 'Query the graph');
    if (WRITES.test(stripStrings(cypher))) {
      hooks.onStep({ tool: name, label, cypher, error: 'Refused: the graph is read-only here.' });
      return { error: 'Refused: only read-only queries are allowed. Use MATCH / WITH / RETURN.' };
    }
    const r = await query(cypher);
    hooks.onStep({ tool: name, label, cypher, rows: r.rows.length, ms: r.ms, error: r.error ?? undefined });
    return r.error ? { error: r.error } : brief(r, r.rows.length);
  }
  if (name === 'search_activities') {
    const text = String(args.text ?? '');
    const began = performance.now();
    const r = await searchActivities(text, Number(args.limit));
    hooks.onStep({ tool: name, label: `Search the activities for “${text}”`, cypher: r.cypher, rows: r.rows.length, ms: Math.round(performance.now() - began) });
    return { rows: r.rows };
  }
  if (name === 'run_simulation') {
    const iterations = Math.min(Math.max(Number(args.iterations) || 1000, 100), 5000);
    const low = Number(args.low_multiplier) || 0.9;
    const high = Number(args.high_multiplier) || 1.25;
    const shared = Math.min(Math.max(Number(args.shared_share ?? 0.3), 0), 1);
    const began = performance.now();
    const sim = await hooks.simulate({ iterations, low: Math.min(low, 1), high: Math.max(high, 1), shared });
    hooks.onStep({
      tool: name,
      label: `Run a Monte Carlo simulation: ${iterations.toLocaleString('en-GB')} iterations, ${Math.round(low * 100)}% to ${Math.round(high * 100)}% of plan, ${Math.round(shared * 100)}% shared`,
      ms: Math.round(performance.now() - began),
    });
    if (!sim) return { error: 'The simulation did not run.' };
    return {
      plan_finish: sim.planFinish,
      p10: sim.percentiles.P10,
      p50: sim.percentiles.P50,
      p80: sim.percentiles.P80,
      p90: sim.percentiles.P90,
      chance_of_plan: Math.round(sim.chanceOfPlan * 100) / 100,
      uncertain_activities: sim.uncertain,
      from_file_estimates: sim.fromEstimates,
      note: 'Each activity now has criticality, sensitivity, finish_p50 and finish_p80; each PRECEDES link has driving_share. Query them with run_cypher.',
    };
  }
  if (name === 'show_on_graph') {
    const ids = (Array.isArray(args.ids) ? args.ids : []).map(String).slice(0, 40);
    const title = String(args.title ?? 'What this answer is about');
    const shown = await hooks.show(ids, title);
    hooks.onStep({ tool: name, label: `Show ${shown} items on the graph: ${title}`, rows: shown });
    return { shown, missing: ids.length - shown };
  }
  return { error: `Unknown tool ${name}` };
}

/** Ask Kal one question, carrying on from `history`. Returns the new history and the answer. */
export async function ask(history: Message[], question: string, hooks: Hooks): Promise<{ messages: Message[]; answer: string }> {
  const messages: Message[] = [...history, { role: 'user', content: question }];
  for (let step = 0; step < MAX_STEPS; step++) {
    const { message } = await post<{ message: Message & { role: 'assistant' } }>('/api/agent', { messages });
    messages.push(message);
    if (!message.tool_calls?.length) return { messages, answer: message.content?.trim() || 'Kal had nothing to say to that.' };
    for (const call of message.tool_calls) {
      let result: unknown;
      try {
        result = await runTool(call, hooks);
      } catch (err) {
        result = { error: err instanceof Error ? err.message : String(err) };
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 15000) });
    }
  }
  return { messages, answer: 'Kal ran out of steps on that question. Try asking it more simply.' };
}
