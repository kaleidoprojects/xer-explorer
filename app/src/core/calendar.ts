// Working time on a calendar, to the minute.
//
// Time is whole minutes from 1970-01-01 00:00 with no time zone: a schedule's times are wall-clock times.
// A calendar is a list of working intervals, and three functions do all the arithmetic:
//
//   w(t)        the working minutes of the calendar that have passed by the instant t (its work offset)
//   tStart(w)   the instant at which work offset w begins. At a boundary between two working periods this is
//               the start of the later one (08:00 the next working day)
//   tEnd(w)     the instant at which work offset w is reached. At a boundary this is the end of the earlier
//               period (16:00 the same day)
//
// So an activity that starts at offset s and lasts d minutes starts at tStart(s) and finishes at tEnd(s + d),
// and its finish-to-start successor starts at tStart(s + d): the next working time.

export const DAY = 1440;

export type Interval = [number, number]; // minutes of the day, end after start (1440 = midnight)

export interface CalendarSpec {
  id: string;
  name: string;
  /** Working intervals for each weekday, Sunday first (0) as JavaScript counts. */
  week: Interval[][];
  /** Days that differ from the week, by 'YYYY-MM-DD': [] for a day off, or the day's working intervals. */
  exceptions: Record<string, Interval[]>;
  hoursPerDay: number;
}

export interface Calendar {
  readonly id: string;
  readonly name: string;
  readonly hoursPerDay: number;
  w(t: number): number;
  tStart(w: number): number;
  tEnd(w: number): number;
}

/** Minutes from 1970-01-01 for 'YYYY-MM-DD HH:mm' (or with a T, or a date alone). Empty gives null. */
export function toMinutes(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(text.trim());
  if (!m) return null;
  return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0) / 60000);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DDTHH:mm' for minutes from 1970-01-01. */
export function toIso(minutes: number | null | undefined): string | null {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return null;
  const d = new Date(minutes * 60000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export const toDate = (minutes: number | null | undefined) => toIso(minutes)?.slice(0, 10) ?? null;

function bisectRight(a: number[], x: number) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (x < a[mid]) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
function bisectLeft(a: number[], x: number) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Working intervals laid out over a span of days (first and last as minutes at midnight). */
export function buildCalendar(spec: CalendarSpec, firstDay: number, lastDay: number): Calendar {
  const starts: number[] = [];
  const ends: number[] = [];
  for (let base = firstDay; base <= lastDay; base += DAY) {
    const date = toIso(base)!.slice(0, 10);
    const day = spec.exceptions[date] ?? spec.week[new Date(base * 60000).getUTCDay()] ?? [];
    for (const [a, b] of [...day].sort((x, y) => x[0] - y[0])) {
      if (ends.length && ends[ends.length - 1] === base + a) ends[ends.length - 1] = base + b; // work through midnight is one period
      else {
        starts.push(base + a);
        ends.push(base + b);
      }
    }
  }
  if (!starts.length) throw new Error(`The calendar "${spec.name}" has no working time.`);
  const cumEnd: number[] = [];
  const cumStart: number[] = [];
  let total = 0;
  for (let k = 0; k < starts.length; k++) {
    cumStart.push(total);
    total += ends[k] - starts[k];
    cumEnd.push(total);
  }
  const last = starts.length - 1;
  return {
    id: spec.id,
    name: spec.name,
    hoursPerDay: spec.hoursPerDay,
    w(t) {
      const k = bisectRight(starts, t) - 1;
      if (k < 0) return 0;
      return cumStart[k] + Math.min(t - starts[k], ends[k] - starts[k]);
    },
    tStart(w) {
      const k = Math.min(bisectRight(cumEnd, w), last);
      return starts[k] + (w - cumStart[k]);
    },
    tEnd(w) {
      const k = Math.min(bisectLeft(cumEnd, w), last);
      return starts[k] + (w - cumStart[k]);
    },
  };
}

/** Every minute works: for lags measured in elapsed time (the 24-hour lag calendar). */
export const ELAPSED: Calendar = { id: '24h', name: '24-hour', hoursPerDay: 24, w: (t) => t, tStart: (t) => t, tEnd: (t) => t };

// ---------------------------------------------------------------------------------------------------
// P6's calendar text (CALENDAR.clndr_data), e.g.
//   (0||CalendarData()( (0||DaysOfWeek()( (0||1()()) (0||2()( (0||0(s|08:00|f|16:00)())) ) ...))
//                       (0||Exceptions()( (0||0(d|45658)()) ... )) ))
// A node is "(0||name(attributes)(children))". Days of the week are 1 (Sunday) to 7 (Saturday); an
// exception's day is a serial number counted from 30 December 1899; an exception with no intervals is a
// day off. Line breaks inside the text (P6 writes 0x7F 0x7F) are only spacing.

interface PNode {
  name: string;
  attrs: string[];
  children: PNode[];
}

function parseNodes(text: string): PNode[] {
  let i = 0;
  const skip = () => {
    while (i < text.length && text[i] !== '(' && text[i] !== ')') i++;
  };
  const node = (): PNode | null => {
    // at '('
    i++;
    const bar = text.indexOf('||', i);
    const open = text.indexOf('(', bar);
    if (bar < 0 || open < 0) return null;
    const name = text.slice(bar + 2, open).trim();
    const close = text.indexOf(')', open);
    const attrs = text.slice(open + 1, close).split('|').map((s) => s.trim());
    i = close + 1;
    const children: PNode[] = [];
    if (text[i] === '(') {
      i++; // children list
      for (;;) {
        skip();
        if (i >= text.length) break;
        if (text[i] === ')') {
          i++;
          break;
        }
        const child = node();
        if (child) children.push(child);
        else break;
      }
    }
    skip();
    if (text[i] === ')') i++;
    return { name, attrs, children };
  };
  const out: PNode[] = [];
  for (;;) {
    skip();
    if (i >= text.length || text[i] !== '(') break;
    const n = node();
    if (!n) break;
    out.push(n);
  }
  return out;
}

const clock = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  return m ? +m[1] * 60 + +m[2] : null;
};

function intervalsOf(nodes: PNode[]): Interval[] {
  const out: Interval[] = [];
  for (const n of nodes) {
    const kv: Record<string, string> = {};
    for (let k = 0; k + 1 < n.attrs.length; k += 2) kv[n.attrs[k]] = n.attrs[k + 1];
    const a = clock(kv.s ?? '');
    let b = clock(kv.f ?? '');
    if (a === null || b === null) continue;
    if (b <= a) b += DAY; // an end of 00:00 is midnight
    out.push([a, Math.min(b, DAY)]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}

function find(nodes: PNode[], name: string): PNode | undefined {
  for (const n of nodes) {
    if (n.name === name) return n;
    const inner = find(n.children, name);
    if (inner) return inner;
  }
  return undefined;
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** A calendar from a CALENDAR row. With no calendar text, a Monday-to-Friday week of its hours per day from 08:00. */
export function calendarFromP6(row: Record<string, string>): CalendarSpec {
  const hoursPerDay = Number(row.day_hr_cnt) || 8;
  const spec: CalendarSpec = { id: row.clndr_id, name: row.clndr_name || `Calendar ${row.clndr_id}`, week: [[], [], [], [], [], [], []], exceptions: {}, hoursPerDay };
  const text = (row.clndr_data ?? '').replace(/\x7f/g, ' ');
  const tree = text ? parseNodes(text) : [];
  const days = find(tree, 'DaysOfWeek');
  if (days) {
    for (const d of days.children) {
      const n = Number(d.name);
      if (n >= 1 && n <= 7) spec.week[n - 1] = intervalsOf(d.children);
    }
  }
  const exceptions = find(tree, 'Exceptions');
  if (exceptions) {
    for (const e of exceptions.children) {
      const k = e.attrs.indexOf('d');
      const serial = k >= 0 ? Number(e.attrs[k + 1]) : NaN;
      if (!Number.isFinite(serial)) continue;
      const date = new Date(EXCEL_EPOCH + serial * 86400000).toISOString().slice(0, 10);
      spec.exceptions[date] = intervalsOf(e.children);
    }
  }
  if (!spec.week.some((d) => d.length)) {
    const day: Interval[] = [[480, Math.min(DAY, 480 + Math.round(hoursPerDay * 60))]];
    spec.week = [[], day, day, day, day, day, []];
  }
  return spec;
}
