// The graph measures, the health checks and the Monte Carlo simulation on the NNB pilot schedule.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { scheduleFromXer } from '../src/core/schedule.ts';
import { cpm, prepare } from '../src/core/cpm.ts';
import { measures } from '../src/core/metrics.ts';
import { healthChecks } from '../src/core/health.ts';
import { DEFAULT_OPTIONS, simulate, triangular } from '../src/core/mcs.ts';
import { toDate } from '../src/core/calendar.ts';

const here = dirname(fileURLToPath(import.meta.url));
const s = scheduleFromXer(readFileSync(join(here, '..', 'public', 'demo', 'nnb-pilot.xer')));
const net = prepare(s);
const plan = cpm(net);

test('measures: depth, betweenness, path share and drag are sensible', () => {
  const m = measures(net, plan);
  assert.ok(m.betweennessExact);
  assert.equal(Math.max(...m.betweenness), 1);
  assert.ok(m.pathShare.every((v) => v >= 0 && v <= 1));
  // Drag only on the longest path, and never more than the activity's own duration.
  for (let i = 0; i < net.n; i++) {
    if (!plan.longest[i]) assert.ok(!m.drag[i], `${s.activities[i].id} is off the longest path but has drag`);
    else if (m.drag[i]) assert.ok(m.drag[i]! <= net.duration[i], `${s.activities[i].id} drag exceeds its duration`);
  }
  const top = [...m.drag.keys()].sort((a, b) => (m.drag[b] ?? 0) - (m.drag[a] ?? 0)).slice(0, 3);
  console.log('most drag:', top.map((i) => `${s.activities[i].id} ${Math.round((m.drag[i] ?? 0) / 480)}d`).join(', '));
  const hub = [...m.betweenness.keys()].sort((a, b) => m.betweenness[b] - m.betweenness[a]).slice(0, 3);
  console.log('most between:', hub.map((i) => `${s.activities[i].id} ${m.betweenness[i]}`).join(', '));
});

test('health checks run and name what they flag', () => {
  const checks = healthChecks(s, net, plan);
  assert.ok(checks.length >= 10);
  for (const c of checks) assert.ok(c.count === c.activities.length + c.links.length || c.id === 'critical_path_test');
  console.log(checks.map((c) => `${c.id} ${c.count}/${c.of} ${c.pass ? 'pass' : 'FAIL'}`).join('; '));
});

test('Monte Carlo: no spread gives the plan; the same seed gives the same answer', () => {
  const flat = simulate(net, { ...DEFAULT_OPTIONS, iterations: 50, low: 1, high: 1, useEstimates: false });
  assert.ok([...flat.ends].every((e) => e === plan.end));
  const a = simulate(net, { ...DEFAULT_OPTIONS, iterations: 300 });
  const b = simulate(net, { ...DEFAULT_OPTIONS, iterations: 300 });
  assert.deepEqual([...a.ends], [...b.ends]);
  assert.ok(a.percentiles.P80 >= a.percentiles.P50 && a.percentiles.P50 >= plan.end - 1);
  console.log(`plan ${toDate(plan.end)}, P50 ${toDate(a.percentiles.P50)}, P80 ${toDate(a.percentiles.P80)}, chance of plan ${Math.round(a.chanceOfPlan * 100)}%, ${a.ms} ms for 300`);
});

test('triangular inverse CDF hits its ends and mode', () => {
  assert.equal(triangular(0, 1, 2, 4), 1);
  assert.ok(Math.abs(triangular(0.9999999, 1, 2, 4) - 4) < 1e-3);
  assert.ok(Math.abs(triangular(1 / 3, 1, 2, 4) - 2) < 1e-9);
});
