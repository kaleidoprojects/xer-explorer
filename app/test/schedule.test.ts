// Reading whole files: the NNB pilot schedule against the dates its file holds, and our synthetic kit S2 ingestion
// cases (three-point estimates in user-defined fields, two projects in one file, UTF-8 text).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { scheduleFromXer } from '../src/core/schedule.ts';
import { cpm, prepare } from '../src/core/cpm.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

test('NNB pilot: our CPM gives the dates and float the file holds, on every activity', () => {
  const s = scheduleFromXer(readFileSync(join(root, 'app', 'public', 'demo', 'nnb-pilot.xer')));
  assert.equal(s.activities.length, 262);
  assert.equal(s.links.length, 371);
  const r = cpm(prepare(s));
  const off: string[] = [];
  for (const a of s.activities) {
    const i = a.i;
    const checks: [string, number | null, number | null][] = [
      ['early start', a.p6.earlyStart, r.es[i]],
      ['early finish', a.p6.earlyFinish, r.ef[i]],
      ['late start', a.p6.lateStart, r.ls[i]],
      ['late finish', a.p6.lateFinish, r.lf[i]],
      ['total float', a.p6.totalFloat, r.totalFloat[i]],
    ];
    for (const [what, file, ours] of checks) if (file !== null && file !== ours) off.push(`${a.code} ${what}: file ${file}, ours ${ours}`);
  }
  assert.deepEqual(off.slice(0, 10), [], `${off.length} differences`);
});

test('S2-UDF: three-point estimates are read from user-defined fields', () => {
  const s = scheduleFromXer(readFileSync(join(root, 'fixtures', 'S2-UDF.xer')));
  const withEstimate = s.activities.filter((a) => a.estimate);
  assert.ok(withEstimate.length > 0, 'some activities have an estimate');
  for (const a of withEstimate) assert.ok(a.estimate!.min <= a.estimate!.ml && a.estimate!.ml <= a.estimate!.max);
});

test('S2-MULTI: two projects in one file, each scheduled to its own finish', () => {
  const s = scheduleFromXer(readFileSync(join(root, 'fixtures', 'S2-MULTI.xer')));
  assert.equal(s.projects.length, 2);
  const r = cpm(prepare(s));
  assert.equal(r.finish.length, 2);
});

test('S2-UTF8: UTF-8 text reads as written', () => {
  const s = scheduleFromXer(readFileSync(join(root, 'fixtures', 'S2-UTF8.xer')));
  assert.equal(s.source.encoding, 'utf-8');
  assert.ok(s.activities.some((a) => [...a.name].some((c) => c.charCodeAt(0) > 0x7f)), 'a name holds a character beyond ASCII');
});
