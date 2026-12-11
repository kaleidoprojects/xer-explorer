// POST /api/agent  { messages: [...] }  ->  { message: { role: 'assistant', content, tool_calls } }
//
// One step of Kal's work. The page runs the loop: it sends the conversation so far, gets back either an
// answer or the tools Kal wants to use, runs those tools against the graph in the browser (Relate,
// compiled to WebAssembly), and sends the results back for the next step. The model, the instructions
// and the tools are fixed here; the page cannot change them.

import { overLimit, json, type Env } from '../../server/env';
import { RULES, SCHEMA, TOOLS } from '../../server/prompt';

const MODEL = 'gpt-5.4';
const MAX_MESSAGES = 80;
const MAX_QUESTION = 800;
const MAX_TOOL_RESULT = 16000;
/** Steps (model calls) allowed for one question, so a confused loop cannot run on. */
const MAX_STEPS = 10;

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
type Message =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

const TOOL_NAMES = new Set(TOOLS.map((t) => t.function.name));

/** Check the conversation the page sent: only the shapes this page makes, within size limits. */
function clean(raw: unknown): Message[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return 'Ask a question first.';
  if (raw.length > MAX_MESSAGES) return 'This conversation is too long. Start a new one.';
  const out: Message[] = [];
  for (const m of raw as Record<string, unknown>[]) {
    if (m?.role === 'user' && typeof m.content === 'string') {
      const text = m.content.trim();
      if (!text) return 'Type a question first.';
      if (text.length > MAX_QUESTION) return `Keep a question under ${MAX_QUESTION} characters.`;
      out.push({ role: 'user', content: text });
    } else if (m?.role === 'assistant') {
      const calls = Array.isArray(m.tool_calls) ? (m.tool_calls as ToolCall[]) : undefined;
      if (calls?.some((c) => c?.type !== 'function' || !TOOL_NAMES.has(c.function?.name) || typeof c.function?.arguments !== 'string' || typeof c.id !== 'string'))
        return 'The conversation could not be read.';
      out.push({ role: 'assistant', content: typeof m.content === 'string' ? m.content.slice(0, 8000) : null, ...(calls?.length ? { tool_calls: calls } : {}) });
    } else if (m?.role === 'tool' && typeof m.tool_call_id === 'string' && typeof m.content === 'string') {
      out.push({ role: 'tool', tool_call_id: m.tool_call_id, content: m.content.slice(0, MAX_TOOL_RESULT) });
    } else return 'The conversation could not be read.';
  }
  if (out[0].role !== 'user') return 'The conversation could not be read.';
  return out;
}

export const onRequestPost = async ({ request, env }: { request: Request; env: Env }): Promise<Response> => {
  if (!env.OPENAI_API_KEY) return json({ error: 'Kal is not switched on for this copy of the XER Explorer.' }, 503);
  let messages: Message[] | string;
  try {
    messages = clean(((await request.json()) as { messages?: unknown }).messages);
  } catch {
    messages = 'The question could not be read.';
  }
  if (typeof messages === 'string') return json({ error: messages }, 400);

  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const steps = messages.slice(lastUser).filter((m) => m.role === 'assistant').length;
  if (steps >= MAX_STEPS) return json({ error: 'Kal took too many steps over that question. Try asking it more simply.' }, 400);
  const blocked = await overLimit(env, request, lastUser === messages.length - 1);
  if (blocked) return json({ error: blocked }, 429);

  // The Responses API: gpt-5.4 reasons and calls tools in one step there (Chat Completions refuses both together).
  // The page keeps a simple chat-style history; it is translated here, both ways.
  const input = messages.flatMap((m) => {
    if (m.role === 'tool') return [{ type: 'function_call_output', call_id: m.tool_call_id, output: m.content }];
    if (m.role === 'user') return [{ role: 'user', content: m.content }];
    return [
      ...(m.content ? [{ role: 'assistant', content: m.content }] : []),
      ...(m.tool_calls ?? []).map((c) => ({ type: 'function_call', call_id: c.id, name: c.function.name, arguments: c.function.arguments })),
    ];
  });
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env.OPENAI_MODEL || MODEL,
      reasoning: { effort: env.OPENAI_REASONING || 'low' },
      // The schema comes first and never changes, so the provider can cache it between calls.
      instructions: `${SCHEMA}\n\n${RULES}`,
      input,
      tools: TOOLS.map((t) => ({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters, strict: true })),
      parallel_tool_calls: true,
      max_output_tokens: 6000,
      store: false,
    }),
  });
  if (!res.ok) {
    console.error('model:', res.status, (await res.text()).slice(0, 400));
    return json({ error: 'Kal could not answer just now. Please try again.' }, 502);
  }
  const data = (await res.json()) as { output?: { type: string; call_id?: string; name?: string; arguments?: string; content?: { type: string; text?: string }[] }[] };
  const out = data.output ?? [];
  const text = out
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content ?? [])
    .filter((c) => c.type === 'output_text')
    .map((c) => c.text ?? '')
    .join('\n')
    .trim();
  const calls: ToolCall[] = out
    .filter((o) => o.type === 'function_call' && o.call_id && o.name)
    .map((o) => ({ id: o.call_id!, type: 'function', function: { name: o.name!, arguments: o.arguments ?? '{}' } }));
  if (!text && !calls.length) return json({ error: 'Kal gave an empty reply. Please try again.' }, 502);
  return json({ message: { role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) } });
};
