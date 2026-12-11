// Settings and bindings of the Pages project, and small helpers shared by the functions.

export interface Env {
  OPENAI_API_KEY?: string;
  /** Optional overrides. */
  OPENAI_MODEL?: string;
  OPENAI_REASONING?: string;
  QUESTIONS_PER_HOUR?: string;
  QUESTIONS_PER_DAY?: string;
  /** KV: usage counts, so an open service cannot run up a bill. */
  USAGE?: KVNamespace;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

/** Questions each caller may ask per hour, and all callers per day; model calls each caller may make per hour. */
const QUESTIONS_PER_HOUR = 30;
const QUESTIONS_PER_DAY = 400;
const CALLS_PER_HOUR = 400;

/**
 * Count this call, and say why it must be refused, or null if it may go ahead. A new question counts
 * against the question limits; every call (each step of an answer, each embedding) against the call limit.
 * The caller is counted under a hash that changes every day: their address is not kept.
 */
export async function overLimit(env: Env, request: Request, newQuestion: boolean): Promise<string | null> {
  const kv = env.USAGE;
  if (!kv) return null;
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const caller = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${caller}|${day}`));
  const who = [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
  const hour = now.slice(0, 13);
  const keys = { day: `q-day:${day}`, mine: `q:${who}:${hour}`, calls: `c:${who}:${hour}` };
  const [all, mine, calls] = (await Promise.all([kv.get(keys.day), kv.get(keys.mine), kv.get(keys.calls)])).map((v) => Number(v) || 0);
  if (calls >= CALLS_PER_HOUR) return 'That is a lot of work in one hour. Please try again a little later.';
  if (newQuestion) {
    if (all >= (Number(env.QUESTIONS_PER_DAY) || QUESTIONS_PER_DAY)) return 'Kal has answered as many questions as it is set to today. Please try again tomorrow.';
    if (mine >= (Number(env.QUESTIONS_PER_HOUR) || QUESTIONS_PER_HOUR)) return 'That is a lot of questions in one hour. Please try again a little later.';
  }
  const writes = [kv.put(keys.calls, String(calls + 1), { expirationTtl: 7200 })];
  if (newQuestion) writes.push(kv.put(keys.day, String(all + 1), { expirationTtl: 172800 }), kv.put(keys.mine, String(mine + 1), { expirationTtl: 7200 }));
  await Promise.all(writes);
  return null;
}
