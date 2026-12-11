// An XER file as a schedule: projects, WBS, activities, relationships, calendars, resources, activity codes
// and any three-point duration estimates held in user-defined fields. Field names and their meanings follow
// P6's XER export.

import { buildCalendar, calendarFromP6, DAY, toMinutes, type Calendar, type CalendarSpec } from './calendar.ts';
import { parseXer, records, writtenByP6, type Xer } from './xer.ts';

export type ActivityType = 'TASK' | 'RESOURCE_DEPENDENT' | 'START_MILESTONE' | 'FINISH_MILESTONE' | 'LOE' | 'WBS_SUMMARY';
export type Status = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
export type LinkType = 'FS' | 'SS' | 'FF' | 'SF';
export type ConstraintKind =
  | 'SNET'
  | 'FNET'
  | 'SNLT'
  | 'FNLT'
  | 'START_ON'
  | 'FINISH_ON'
  | 'MANDATORY_START'
  | 'MANDATORY_FINISH'
  | 'ALAP';

export interface Activity {
  /** Position in schedule.activities. */
  i: number;
  /** P6's internal task_id. */
  key: string;
  /** The activity ID people see (task_code), made unique across projects when the file holds several. */
  id: string;
  code: string;
  name: string;
  type: ActivityType;
  status: Status;
  project: string;
  wbs: string;
  calendar: string;
  /** Remaining duration in working minutes (what scheduling uses). */
  duration: number;
  /** Original (planned) duration in working minutes. */
  originalDuration: number;
  actualStart: number | null;
  actualFinish: number | null;
  constraints: [ConstraintKind, number][];
  percentComplete: number;
  /** What P6 itself calculated, as held in the file. */
  p6: {
    earlyStart: number | null;
    earlyFinish: number | null;
    lateStart: number | null;
    lateFinish: number | null;
    totalFloat: number | null; // minutes
    freeFloat: number | null;
    start: number | null; // the activity's current start (actual or forecast)
    finish: number | null;
    driving: boolean;
  };
  /** A three-point duration estimate, in working minutes, when the file holds one (user-defined fields). */
  estimate?: { min: number; ml: number; max: number; shape?: string };
}

export interface Link {
  key: string;
  pred: number;
  succ: number;
  type: LinkType;
  lag: number; // working minutes
}

export interface Project {
  key: string;
  code: string;
  name: string;
  dataDate: number;
  plannedStart: number | null;
  mustFinish: number | null;
  options: {
    retainedLogic: boolean;
    lagCalendar: 'PREDECESSOR' | 'SUCCESSOR' | 'TWENTY_FOUR_HOUR' | 'PROJECT_DEFAULT';
    floatType: 'FINISH_SLACK' | 'START_SLACK' | 'SMALLEST_SLACK';
    criticalFloatLimit: number; // minutes
    longestPath: boolean;
    defaultCalendar: string;
  };
}

export interface Wbs {
  key: string;
  code: string;
  name: string;
  parent: string | null;
  project: string;
  /** Codes from the top down, e.g. NNB-PILOT.NIC.WP01 */
  path: string;
  depth: number;
}

export interface Resource {
  key: string;
  code: string;
  name: string;
  kind: string;
}
export interface Assignment {
  activity: number;
  resource: string;
  targetQty: number;
  remainingQty: number;
  targetCost: number;
}
export interface CodeValue {
  key: string;
  type: string;
  typeName: string;
  value: string;
  description: string;
}

export interface Schedule {
  source: { name: string; header: { version: string; exported: string; byP6: boolean }; encoding: string; repairs: Xer['repairs']; tables: Record<string, number> };
  projects: Project[];
  wbs: Wbs[];
  activities: Activity[];
  links: Link[];
  /** Links whose other end is not in the file (to another project), left out of the network. */
  externalLinks: number;
  calendars: Map<string, Calendar>;
  calendarSpecs: CalendarSpec[];
  resources: Resource[];
  assignments: Assignment[];
  codes: CodeValue[];
  coded: { activity: number; code: string }[];
  /** Where the three-point estimates came from, if the file has them. */
  estimateFields: string | null;
  warnings: string[];
}

const TYPE: Record<string, ActivityType> = {
  TT_Task: 'TASK',
  TT_Rsrc: 'RESOURCE_DEPENDENT',
  TT_Mile: 'START_MILESTONE',
  TT_FinMile: 'FINISH_MILESTONE',
  TT_LOE: 'LOE',
  TT_WBS: 'WBS_SUMMARY',
};
const STATUS: Record<string, Status> = { TK_NotStart: 'NOT_STARTED', TK_Active: 'IN_PROGRESS', TK_Complete: 'COMPLETED' };
const CONSTRAINT: Record<string, ConstraintKind> = {
  CS_MSOA: 'SNET',
  CS_MEOA: 'FNET',
  CS_MSOB: 'SNLT',
  CS_MEOB: 'FNLT',
  CS_MSO: 'START_ON',
  CS_MEO: 'FINISH_ON',
  CS_MANDSTART: 'MANDATORY_START',
  CS_MANDFIN: 'MANDATORY_FINISH',
  CS_ALAP: 'ALAP',
};
const LAG_CAL: Record<string, Project['options']['lagCalendar']> = {
  rcal_Predecessor: 'PREDECESSOR',
  rcal_Successor: 'SUCCESSOR',
  rcal_24Hour: 'TWENTY_FOUR_HOUR',
  rcal_ProjDefault: 'PROJECT_DEFAULT',
};
const FLOAT: Record<string, Project['options']['floatType']> = { FT_FF: 'FINISH_SLACK', FT_SF: 'START_SLACK', FT_SmallestFloat: 'SMALLEST_SLACK' };

const num = (v: string | undefined) => {
  const n = Number(v);
  return v === undefined || v === '' || !Number.isFinite(n) ? null : n;
};
const hours = (v: string | undefined) => {
  const n = num(v);
  return n === null ? null : Math.round(n * 60);
};

// User-defined fields that hold a three-point estimate, by their titles (as the S2-UDF test file has them).
const ESTIMATE_TITLES = {
  min: /^(dur(ation)?[ _-]*)?(min|minimum|optimistic|low)$/i,
  ml: /^(dur(ation)?[ _-]*)?(ml|most[ _-]*likely|likely)$/i,
  max: /^(dur(ation)?[ _-]*)?(max|maximum|pessimistic|high)$/i,
  shape: /^(shape|distribution)$/i,
};

export function scheduleFromXer(input: Uint8Array | ArrayBuffer | string, name = 'schedule.xer'): Schedule {
  const xer = parseXer(input);
  const t = xer.tables;
  const warnings: string[] = [];
  if (!t.TASK) throw new Error('The file holds no activities (no TASK table).');
  const projectRows = records(t.PROJECT);
  const options = new Map(records(t.SCHEDOPTIONS).map((r) => [r.proj_id, r]));
  const multi = projectRows.length > 1;

  const projects: Project[] = projectRows.map((r) => {
    const o = options.get(r.proj_id) ?? {};
    const dataDate = toMinutes(r.last_recalc_date) ?? toMinutes(r.plan_start_date) ?? 0;
    return {
      key: r.proj_id,
      code: r.proj_short_name || `Project ${r.proj_id}`,
      name: r.proj_short_name || `Project ${r.proj_id}`,
      dataDate,
      plannedStart: toMinutes(r.plan_start_date),
      mustFinish: toMinutes(r.plan_end_date),
      options: {
        retainedLogic: (o.sched_progress_override ?? 'N') !== 'Y' && (o.sched_retained_logic ?? 'Y') !== 'N',
        lagCalendar: LAG_CAL[o.sched_calendar_on_relationship_lag] ?? 'PREDECESSOR',
        floatType: FLOAT[o.sched_float_type] ?? 'FINISH_SLACK',
        criticalFloatLimit: hours(r.critical_drtn_hr_cnt) ?? 0,
        longestPath: r.critical_path_type === 'CT_DrivPath',
        defaultCalendar: r.clndr_id,
      },
    };
  });
  const projectOf = new Map(projects.map((p) => [p.key, p]));

  // WBS, with each node's path of codes from the top.
  const wbsRows = records(t.PROJWBS);
  const wbsById = new Map(wbsRows.map((r) => [r.wbs_id, r]));
  const pathOf = (id: string): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    let cur = wbsById.get(id);
    while (cur && !seen.has(cur.wbs_id)) {
      seen.add(cur.wbs_id);
      out.unshift(cur.wbs_short_name || cur.wbs_id);
      cur = cur.parent_wbs_id ? wbsById.get(cur.parent_wbs_id) : undefined;
    }
    return out;
  };
  const wbs: Wbs[] = wbsRows.map((r) => {
    const path = pathOf(r.wbs_id);
    return { key: r.wbs_id, code: r.wbs_short_name || r.wbs_id, name: r.wbs_name || r.wbs_short_name || r.wbs_id, parent: r.parent_wbs_id && wbsById.has(r.parent_wbs_id) ? r.parent_wbs_id : null, project: r.proj_id, path: path.join('.'), depth: path.length - 1 };
  });

  // Three-point estimates in user-defined fields on activities.
  const udfTypes = records(t.UDFTYPE).filter((r) => (r.table_name ?? 'TASK') === 'TASK');
  const udfField: Record<string, string> = {};
  for (const r of udfTypes) {
    const title = (r.udf_type_label || r.udf_type_name || '').trim();
    for (const [k, re] of Object.entries(ESTIMATE_TITLES)) if (re.test(title) && !Object.values(udfField).includes(k)) udfField[r.udf_type_id] = k;
  }
  const estimates = new Map<string, Record<string, string>>();
  if (Object.keys(udfField).length)
    for (const r of records(t.UDFVALUE)) {
      const k = udfField[r.udf_type_id];
      if (!k) continue;
      const e = estimates.get(r.fk_id) ?? {};
      e[k] = r.udf_number || r.udf_text;
      estimates.set(r.fk_id, e);
    }

  const taskRows = records(t.TASK);
  const codeCount = new Map<string, number>();
  for (const r of taskRows) codeCount.set(r.task_code, (codeCount.get(r.task_code) ?? 0) + 1);
  const activities: Activity[] = taskRows.map((r, i) => {
    const project = projectOf.get(r.proj_id);
    const constraints: [ConstraintKind, number][] = [];
    for (const [type, date] of [
      [r.cstr_type, r.cstr_date],
      [r.cstr_type2, r.cstr_date2],
    ]) {
      const kind = CONSTRAINT[type];
      const when = toMinutes(date);
      if (kind && (when !== null || kind === 'ALAP')) constraints.push([kind, when ?? 0]);
    }
    const status = STATUS[r.status_code] ?? 'NOT_STARTED';
    const remaining = hours(r.remain_drtn_hr_cnt);
    const original = hours(r.target_drtn_hr_cnt) ?? remaining ?? 0;
    const e = estimates.get(r.task_id);
    let estimate: Activity['estimate'];
    if (e && e.min !== undefined && e.ml !== undefined && e.max !== undefined) {
      // Estimates are taken to be in days unless they look like hours (larger than the duration in days by far).
      const days = original / 60 / 8;
      const ml = Number(e.ml);
      const scale = days > 0 && ml > days * 4 ? 60 : 60 * 8;
      const [a, m, b] = [Number(e.min), ml, Number(e.max)].map((v) => Math.round(v * scale));
      if ([a, m, b].every(Number.isFinite) && a <= m && m <= b) estimate = { min: a, ml: m, max: b, shape: e.shape };
    }
    return {
      i,
      key: r.task_id,
      id: multi && (codeCount.get(r.task_code) ?? 0) > 1 ? `${project?.code ?? r.proj_id}:${r.task_code}` : r.task_code || r.task_id,
      code: r.task_code,
      name: r.task_name,
      type: TYPE[r.task_type] ?? 'TASK',
      status,
      project: r.proj_id,
      wbs: r.wbs_id,
      calendar: r.clndr_id || project?.options.defaultCalendar || '',
      duration: status === 'COMPLETED' ? 0 : (remaining ?? original),
      originalDuration: original,
      actualStart: toMinutes(r.act_start_date),
      actualFinish: toMinutes(r.act_end_date),
      constraints,
      percentComplete: num(r.phys_complete_pct) ?? 0,
      p6: {
        earlyStart: toMinutes(r.early_start_date) ?? toMinutes(r.restart_date),
        earlyFinish: toMinutes(r.early_end_date) ?? toMinutes(r.reend_date),
        lateStart: toMinutes(r.late_start_date) ?? toMinutes(r.rem_late_start_date),
        lateFinish: toMinutes(r.late_end_date) ?? toMinutes(r.rem_late_end_date),
        totalFloat: hours(r.total_float_hr_cnt),
        freeFloat: hours(r.free_float_hr_cnt),
        start: toMinutes(r.act_start_date) ?? toMinutes(r.restart_date) ?? toMinutes(r.early_start_date) ?? toMinutes(r.target_start_date),
        finish: toMinutes(r.act_end_date) ?? toMinutes(r.reend_date) ?? toMinutes(r.early_end_date) ?? toMinutes(r.target_end_date),
        driving: r.driving_path_flag === 'Y',
      },
      estimate,
    };
  });
  const byKey = new Map(activities.map((a) => [a.key, a.i]));

  let externalLinks = 0;
  const links: Link[] = [];
  for (const r of records(t.TASKPRED)) {
    const pred = byKey.get(r.pred_task_id);
    const succ = byKey.get(r.task_id);
    if (pred === undefined || succ === undefined) {
      externalLinks++;
      continue;
    }
    const type = (r.pred_type || 'PR_FS').replace('PR_', '') as LinkType;
    links.push({ key: r.task_pred_id, pred, succ, type: ['FS', 'SS', 'FF', 'SF'].includes(type) ? type : 'FS', lag: hours(r.lag_hr_cnt) ?? 0 });
  }
  if (externalLinks) warnings.push(`${externalLinks} relationships lead to activities in projects the file does not hold; they are left out.`);

  // Calendars, laid out over the schedule's dates and generous margins either side.
  const specs = records(t.CALENDAR).map(calendarFromP6);
  const known: number[] = [];
  for (const p of projects) for (const d of [p.dataDate, p.plannedStart, p.mustFinish]) if (d) known.push(d);
  for (const a of activities) for (const d of [a.actualStart, a.actualFinish, a.p6.earlyFinish, a.p6.lateFinish]) if (d) known.push(d);
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  const first = Math.floor(lo / DAY) * DAY - 3 * 366 * DAY;
  const last = Math.floor(hi / DAY) * DAY + 30 * 366 * DAY;
  const calendars = new Map<string, Calendar>();
  for (const spec of specs) {
    try {
      calendars.set(spec.id, buildCalendar(spec, first, last));
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : String(err));
    }
  }
  const fallback = buildCalendar(
    { id: '__default', name: 'Five-day week, 08:00 to 16:00 (assumed)', week: [[], [[480, 960]], [[480, 960]], [[480, 960]], [[480, 960]], [[480, 960]], []], exceptions: {}, hoursPerDay: 8 },
    first,
    last,
  );
  let missing = 0;
  for (const a of activities)
    if (!calendars.has(a.calendar)) {
      missing++;
      a.calendar = '__default';
    }
  if (missing) {
    calendars.set('__default', fallback);
    warnings.push(`${missing} activities name a calendar the file does not hold; they are given a five-day week of 08:00 to 16:00.`);
  }

  const resources: Resource[] = records(t.RSRC).map((r) => ({ key: r.rsrc_id, code: r.rsrc_short_name || r.rsrc_id, name: r.rsrc_name || r.rsrc_short_name, kind: (r.rsrc_type || '').replace('RT_', '') }));
  const assignments: Assignment[] = [];
  for (const r of records(t.TASKRSRC)) {
    const a = byKey.get(r.task_id);
    if (a === undefined || !r.rsrc_id) continue;
    assignments.push({ activity: a, resource: r.rsrc_id, targetQty: num(r.target_qty) ?? 0, remainingQty: num(r.remain_qty) ?? 0, targetCost: num(r.target_cost) ?? 0 });
  }
  const types = new Map(records(t.ACTVTYPE).map((r) => [r.actv_code_type_id, r.actv_code_type]));
  const codes: CodeValue[] = records(t.ACTVCODE).map((r) => ({
    key: r.actv_code_id,
    type: r.actv_code_type_id,
    typeName: types.get(r.actv_code_type_id) ?? `Code ${r.actv_code_type_id}`,
    value: r.short_name || r.actv_code_name,
    description: r.actv_code_name || r.short_name,
  }));
  const codeKeys = new Set(codes.map((c) => c.key));
  const coded: Schedule['coded'] = [];
  for (const r of records(t.TASKACTV)) {
    const a = byKey.get(r.task_id);
    if (a !== undefined && codeKeys.has(r.actv_code_id)) coded.push({ activity: a, code: r.actv_code_id });
  }

  const withEstimates = activities.filter((a) => a.estimate).length;
  return {
    source: {
      name,
      header: { version: xer.header[1] ?? '', exported: xer.header[2] ?? '', byP6: writtenByP6(xer) },
      encoding: xer.encoding,
      repairs: xer.repairs,
      tables: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.rows.length])),
    },
    projects,
    wbs,
    activities,
    links,
    externalLinks,
    calendars,
    calendarSpecs: specs,
    resources,
    assignments,
    codes,
    coded,
    estimateFields: withEstimates ? `${withEstimates} activities have a three-point estimate in user-defined fields` : null,
    warnings,
  };
}

/** Working minutes as working days on a calendar (hours per day). */
export const days = (minutes: number | null | undefined, cal: Calendar | undefined) =>
  minutes === null || minutes === undefined ? null : Math.round((minutes / 60 / (cal?.hoursPerDay || 8)) * 100) / 100;
