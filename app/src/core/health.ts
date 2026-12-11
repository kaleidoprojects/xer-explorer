// Schedule health checks, after the DCMA 14-point assessment as planners commonly apply it. Each check
// names the activities (or links) it flags, so they can be drawn and queried in the graph. Checks that need
// a baseline or earned value (missed tasks, CPLI, BEI) are left out: an XER's own dates cannot answer them.
// Thresholds are the usual DCMA ones; 44 working days is two months.

import { forward, type CpmResult, type Net } from './cpm.ts';
import type { Schedule } from './schedule.ts';

export interface Check {
  id: string;
  name: string;
  /** What is counted and why it matters, in one or two sentences. */
  about: string;
  threshold: string;
  count: number;
  of: number;
  pass: boolean;
  /** Activity indices flagged. */
  activities: number[];
  /** Link indices flagged. */
  links: number[];
}

const HIGH_DAYS = 44;

export function healthChecks(s: Schedule, net: Net, plan: CpmResult): Check[] {
  const acts = s.activities;
  const live = acts.filter((a) => net.status[a.i] !== 'COMPLETED' && !net.follows[a.i]);
  const tasks = live.filter((a) => a.type === 'TASK' || a.type === 'RESOURCE_DEPENDENT');
  const inn = new Map<number, number[]>();
  const out = new Map<number, number[]>();
  s.links.forEach((l, k) => {
    inn.set(l.succ, [...(inn.get(l.succ) ?? []), k]);
    out.set(l.pred, [...(out.get(l.pred) ?? []), k]);
  });
  const hpd = (i: number) => (net.cal[i]?.hoursPerDay || 8) * 60;
  const pct = (count: number, of: number) => (of ? count / of : 0);
  const checks: Check[] = [];
  const add = (c: Omit<Check, 'pass'>, ok: (c: Omit<Check, 'pass'>) => boolean) => checks.push({ ...c, pass: ok(c) });

  // 1. Logic: open ends. The first and last activity of each project may have one.
  const firstLast = new Set<number>();
  for (let g = 0; g < net.groups; g++) {
    const mine = live.filter((a) => net.group[a.i] === g);
    if (!mine.length) continue;
    firstLast.add(mine.reduce((m, a) => (plan.es[a.i] < plan.es[m.i] ? a : m)).i);
    firstLast.add(mine.reduce((m, a) => (plan.ef[a.i] > plan.ef[m.i] ? a : m)).i);
  }
  const openEnds = live.filter((a) => !firstLast.has(a.i) && (!(inn.get(a.i)?.length) || !(out.get(a.i)?.length)));
  add(
    { id: 'logic', name: 'Missing logic', about: 'Activities with no predecessor or no successor, other than each project’s first and last. Their dates are not driven by logic, so a delay elsewhere never reaches them.', threshold: '5% or fewer', count: openEnds.length, of: live.length, activities: openEnds.map((a) => a.i), links: [] },
    (c) => pct(c.count, c.of) <= 0.05,
  );

  // 2. Leads (negative lags).
  const leads = s.links.map((l, k) => (l.lag < 0 ? k : -1)).filter((k) => k >= 0);
  add({ id: 'leads', name: 'Leads', about: 'Links with a negative lag: the successor starts before its predecessor is done. They hide overlaps the logic should show.', threshold: 'None', count: leads.length, of: s.links.length, activities: [], links: leads }, (c) => c.count === 0);

  // 3. Lags.
  const lags = s.links.map((l, k) => (l.lag > 0 ? k : -1)).filter((k) => k >= 0);
  add({ id: 'lags', name: 'Lags', about: 'Links with a positive lag. A lag is time with no activity behind it: no one owns it and it cannot be progressed.', threshold: '5% of links or fewer', count: lags.length, of: s.links.length, activities: [], links: lags }, (c) => pct(c.count, c.of) <= 0.05);

  // 4. Relationship types.
  const notFs = s.links.map((l, k) => (l.type !== 'FS' ? k : -1)).filter((k) => k >= 0);
  add(
    { id: 'types', name: 'Links other than finish-to-start', about: 'Start-to-start, finish-to-finish and start-to-finish links. A schedule should be mostly finish-to-start; start-to-finish is almost never right.', threshold: '10% of links or fewer', count: notFs.length, of: s.links.length, activities: [], links: notFs },
    (c) => pct(c.count, c.of) <= 0.1,
  );

  // 5. Hard constraints.
  const HARD = new Set(['SNLT', 'FNLT', 'START_ON', 'FINISH_ON', 'MANDATORY_START', 'MANDATORY_FINISH']);
  const hard = live.filter((a) => a.constraints.some(([k]) => HARD.has(k)));
  add({ id: 'constraints', name: 'Hard constraints', about: 'Constraints that cap or fix a date (on or before, on, mandatory). They stop the logic moving dates, so delays turn into negative float instead of a later finish.', threshold: '5% or fewer', count: hard.length, of: live.length, activities: hard.map((a) => a.i), links: [] }, (c) => pct(c.count, c.of) <= 0.05);

  // 6. High float.
  const highFloat = live.filter((a) => (plan.totalFloat[a.i] ?? 0) > HIGH_DAYS * hpd(a.i));
  add({ id: 'high_float', name: 'High float', about: `Activities with more than ${HIGH_DAYS} working days of total float: usually missing logic, so the float is not real.`, threshold: '5% or fewer', count: highFloat.length, of: live.length, activities: highFloat.map((a) => a.i), links: [] }, (c) => pct(c.count, c.of) <= 0.05);

  // 7. Negative float.
  const negative = live.filter((a) => (plan.totalFloat[a.i] ?? 0) < 0);
  add({ id: 'negative_float', name: 'Negative float', about: 'Activities that cannot meet a date they are held to: the plan as it stands is already late against a constraint.', threshold: 'None', count: negative.length, of: live.length, activities: negative.map((a) => a.i), links: [] }, (c) => c.count === 0);

  // 8. High duration.
  const long = tasks.filter((a) => net.duration[a.i] > HIGH_DAYS * hpd(a.i));
  add({ id: 'high_duration', name: 'High duration', about: `Tasks with more than ${HIGH_DAYS} working days still to run. Long tasks hide detail and are hard to progress honestly.`, threshold: '5% or fewer', count: long.length, of: tasks.length, activities: long.map((a) => a.i), links: [] }, (c) => pct(c.count, c.of) <= 0.05);

  // 9. Invalid dates.
  const invalid = acts.filter((a) => {
    const dd = net.dataDate[a.i];
    if ((a.actualStart !== null && a.actualStart > dd) || (a.actualFinish !== null && a.actualFinish > dd)) return true;
    return net.status[a.i] === 'NOT_STARTED' && a.p6.earlyStart !== null && a.p6.earlyStart < dd;
  });
  add({ id: 'invalid_dates', name: 'Invalid dates', about: 'Actual dates after the data date, or forecast dates before it. Either one means the progress update is wrong.', threshold: 'None', count: invalid.length, of: acts.length, activities: invalid.map((a) => a.i), links: [] }, (c) => c.count === 0);

  // 10. Resources (only when the file has any assignments).
  if (s.assignments.length) {
    const assigned = new Set(s.assignments.map((x) => x.activity));
    const bare = tasks.filter((a) => net.duration[a.i] > 0 && !assigned.has(a.i));
    add({ id: 'resources', name: 'No resources', about: 'Tasks with work to do and no resource or cost loaded. Informative: some schedules are not resourced on purpose.', threshold: 'Informative', count: bare.length, of: tasks.length, activities: bare.map((a) => a.i), links: [] }, () => true);
  }

  // 11. Dangling ends: a start no link drives, or a finish that drives nothing.
  const dangling = live.filter((a) => {
    const ins = (inn.get(a.i) ?? []).map((k) => s.links[k].type);
    const outs = (out.get(a.i) ?? []).map((k) => s.links[k].type);
    const startDriven = ins.some((t) => t === 'FS' || t === 'SS');
    const finishDrives = outs.some((t) => t === 'FS' || t === 'FF');
    return (ins.length > 0 && !startDriven) || (outs.length > 0 && !finishDrives);
  });
  add({ id: 'dangling', name: 'Dangling ends', about: 'Activities whose start no link drives (only finish links come in) or whose finish drives nothing (only start links go out). Their duration can change without moving anything.', threshold: '5% or fewer', count: dangling.length, of: live.length, activities: dangling.map((a) => a.i), links: [] }, (c) => pct(c.count, c.of) <= 0.05);

  // 12. Critical path test: put 600 working days on the first longest-path activity; the finish should move by as much.
  const first = live.filter((a) => plan.longest[a.i] && net.duration[a.i] > 0).sort((x, y) => plan.es[x.i] - plan.es[y.i])[0];
  if (first) {
    const extra = 600 * hpd(first.i);
    const dur = [...net.duration];
    dur[first.i] += extra;
    const f = forward(net, dur, false);
    const g = net.group[first.i];
    const c = net.cal[first.i];
    const moved = c.w(f.finish[g]) - c.w(plan.finish[g]);
    // Measured on the first activity's calendar: where the path crosses calendars the finish can move a little less.
    const held = moved < extra * 0.95;
    add(
      { id: 'critical_path_test', name: 'Critical path test', about: `600 working days added to ${first.id}, the first activity on the longest path. The project finish should move by about the same; it moved ${Math.round(moved / hpd(first.i))} on that activity’s calendar. Much less means a constraint or broken logic is holding the path.`, threshold: 'Moves in full', count: held ? 1 : 0, of: 1, activities: held ? [first.i] : [], links: [] },
      (c2) => c2.count === 0,
    );
  }
  return checks;
}

