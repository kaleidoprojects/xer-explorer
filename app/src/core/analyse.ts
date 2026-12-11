// Everything the explorer works out from one XER file, in one call: the schedule, its CPM, the graph
// measures, the health checks and the graph rows. The Monte Carlo simulation is run separately, on demand.

import { cpm, prepare, type CpmResult, type Net } from './cpm.ts';
import { buildGraph, type GraphFile } from './graph.ts';
import { healthChecks, type Check } from './health.ts';
import { measures, type Metrics } from './metrics.ts';
import { scheduleFromXer, type Schedule } from './schedule.ts';

export interface Analysis {
  schedule: Schedule;
  net: Net;
  plan: CpmResult;
  metrics: Metrics;
  checks: Check[];
  graph: GraphFile;
  ms: number;
}

export function analyse(input: Uint8Array | ArrayBuffer | string, name: string, demo = false): Analysis {
  const began = performance.now();
  const schedule = scheduleFromXer(input, name);
  const net = prepare(schedule);
  const plan = cpm(net);
  const metrics = measures(net, plan);
  const checks = healthChecks(schedule, net, plan);
  const graph = buildGraph(schedule, net, plan, metrics, checks, demo);
  return { schedule, net, plan, metrics, checks, graph, ms: Math.round(performance.now() - began) };
}
