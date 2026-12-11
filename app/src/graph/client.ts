// The page's side of the engine worker: open a file, run Cypher, simulate, export.

import type { McsOptions } from '../core/mcs.ts';
import type { Envelope, WorkerReply, WorkerRequest } from './worker';
import type { OpenSummary, SimSummary } from './types';

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  error: string | null;
  ms: number;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (msg: WorkerReply) => void; progress?: (done: number, of: number) => void }>();
let readyPromise: Promise<number> | null = null;

/** Start the engine (Relate, compiled to WebAssembly) in its worker. Resolves with the start-up time. */
export function startEngine(): Promise<number> {
  if (readyPromise) return readyPromise;
  readyPromise = new Promise<number>((resolve, reject) => {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const msg = e.data;
      if (msg.type === 'ready') resolve(msg.ms);
      else if (msg.type === 'failed') reject(new Error(msg.message));
      else if (msg.type === 'progress') pending.get(msg.id)?.progress?.(msg.done, msg.of);
      else {
        pending.get(msg.id)?.resolve(msg);
        pending.delete(msg.id);
      }
    };
    worker.onerror = (e) => reject(new Error(e.message || 'The engine could not start in this browser.'));
  });
  return readyPromise;
}

type Request = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

function send(req: Request, transfer: Transferable[] = [], progress?: (done: number, of: number) => void): Promise<WorkerReply> {
  if (!worker) return Promise.reject(new Error('The engine has not been started.'));
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, { resolve, progress });
    worker!.postMessage({ ...req, id } as WorkerRequest, transfer);
  });
}

const fail = (msg: WorkerReply): never => {
  throw new Error(msg.type === 'error' ? msg.message : 'The engine gave an unexpected reply.');
};

/** Read and analyse an XER file in the worker, and load it into the graph. The bytes stay in this browser. */
export async function openXer(bytes: ArrayBuffer, name: string, demo: boolean): Promise<OpenSummary> {
  const msg = await send({ type: 'open', bytes, name, demo }, [bytes]);
  return msg.type === 'opened' ? msg.summary : fail(msg);
}

export async function runSimulation(options: McsOptions, progress?: (done: number, of: number) => void): Promise<SimSummary> {
  const msg = await send({ type: 'simulate', options }, [], progress);
  return msg.type === 'simulated' ? msg.summary : fail(msg);
}

export async function exportGraph(format: 'cypher' | 'json'): Promise<string> {
  const msg = await send({ type: 'export', format });
  return msg.type === 'exported' ? msg.text : fail(msg);
}

function errorText(err: unknown): string | null {
  if (!err) return null;
  if (typeof err === 'string') return err;
  const e = err as { message?: string; code?: string };
  return [e.code, e.message].filter(Boolean).join(': ') || JSON.stringify(err);
}

/** Run one Cypher statement against the graph in this tab. Errors come back in `error`, not as exceptions. */
export async function query(cypher: string, params?: Record<string, unknown>): Promise<QueryResult> {
  const began = performance.now();
  const msg = await send({ type: 'query', cypher, params });
  const env: Envelope = msg.type === 'result' ? msg.envelope : { columns: [], rows: [], error: 'No reply' };
  return { columns: env.columns ?? [], rows: env.rows ?? [], error: errorText(env.error), ms: Math.round((performance.now() - began) * 10) / 10 };
}

/** As `query`, but throws on an error. For the app's own queries, which should never fail. */
export async function rows<T = Record<string, unknown>>(cypher: string, params?: Record<string, unknown>): Promise<T[]> {
  const r = await query(cypher, params);
  if (r.error) throw new Error(`${r.error}\n${cypher}`);
  return r.rows as T[];
}
