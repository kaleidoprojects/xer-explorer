// The CPM against our synthetic kit S1: 34 micro-networks whose early and late dates and float were worked out
// by hand (fixtures/kit-s1/cases.json). Each case's XER is read by the same code as the browser uses.
// Run: node --test test/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { scheduleFromXer } from '../src/core/schedule.ts';
import { cpm, prepare } from '../src/core/cpm.ts';
import { toIso } from '../src/core/calendar.ts';

const here = dirname(fileURLToPath(import.meta.url));
const kit = join(here, '..', '..', 'fixtures', 'kit-s1');
const cases = JSON.parse(readFileSync(join(kit, 'cases.json'), 'utf8')).cases as {
  id: string;
  tier: number;
  feature: string;
  expected: Record<string, Record<string, string | number | null>>;
}[];

for (const c of cases) {
  test(`${c.id} ${c.feature}`, () => {
    const s = scheduleFromXer(readFileSync(join(kit, 'xer', `${c.id}.xer`)), `${c.id}.xer`);
    const net = prepare(s);
    const r = cpm(net);
    const wrong: string[] = [];
    for (const [code, exp] of Object.entries(c.expected)) {
      const a = s.activities.find((x) => x.code === code);
      assert.ok(a, `${code} is in the file`);
      const i = a.i;
      const days = (m: number | null) => (m === null ? null : Math.round((m / 480) * 1000) / 1000);
      const got: Record<string, string | number | null> = {
        early_start: toIso(r.es[i]),
        early_finish: toIso(r.ef[i]),
        late_start: toIso(r.ls[i]),
        late_finish: toIso(r.lf[i]),
        total_float_days: days(r.totalFloat[i]),
        free_float_days: days(r.freeFloat[i]),
      };
      for (const [k, v] of Object.entries(exp)) {
        if (!(k in got) || v === null || v === undefined) continue;
        if (got[k] !== v) wrong.push(`${code}.${k}: expected ${v}, got ${got[k]}`);
      }
    }
    assert.deepEqual(wrong, []);
  });
}
