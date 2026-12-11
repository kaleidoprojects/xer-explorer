// What the engine tells the page about an opened schedule and a simulation run.

import type { GraphMeta } from '../core/graph.ts';
import type { McsOptions } from '../core/mcs.ts';

export interface CheckSummary {
  id: string;
  name: string;
  about: string;
  threshold: string;
  count: number;
  of: number;
  pass: boolean;
  activities: string[];
  links: [string, string][];
}

export interface OpenSummary {
  meta: GraphMeta;
  source: { name: string; header: { version: string; exported: string; byP6: boolean }; encoding: string; repairs: Record<string, Record<string, number>>; tables: Record<string, number> };
  checks: CheckSummary[];
  projects: { id: string; code: string; name: string }[];
  wbs: { id: string; path: string; name: string; depth: number }[];
  codes: { type: string; values: { id: string; value: string; description: string }[] }[];
  calendars: { id: string; name: string }[];
  hasEstimates: boolean;
  betweennessExact: boolean;
  ids: string[];
  analysisMs: number;
  loadMs: number;
}

export interface SimSummary {
  options: McsOptions;
  planFinish: string;
  percentiles: Record<string, string>;
  mean: string;
  chanceOfPlan: number;
  /** How many iterations finished on each date. */
  finishes: { date: string; count: number }[];
  uncertain: number;
  fromEstimates: number;
  ms: number;
}
