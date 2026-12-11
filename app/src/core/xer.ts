// A Primavera P6 XER file, read in the browser (or in Node for the command line and the tests).
//
//   ERMHDR <tab> version <tab> export date <tab> ...      the header line
//   %T <tab> table name                                   starts a table
//   %F <tab> field <tab> field ...                        the table's field names
//   %R <tab> value <tab> value ...                        one row
//   %E                                                    end of file
//
// The hazards met in real exports, and how each is handled: text is cp1252 in most files and UTF-8 in some; a value can hold a real line break, which puts
// the rest of its row on a line that does not start with %R (joined back); a value can hold a stray tab,
// which gives its row too many values (joined back into the table's free-text field); some writers end
// every row of a table with the same empty values (dropped). Nothing is sent anywhere: the file is read
// where it is opened.

export interface XerTable {
  fields: string[];
  rows: string[][];
}

export interface Xer {
  header: string[];
  encoding: 'utf-8' | 'windows-1252';
  tables: Record<string, XerTable>;
  /** What was repaired, by kind and table, e.g. { 'joined lines': { TASK: 2 } }. */
  repairs: Record<string, Record<string, number>>;
}

export class XerError extends Error {}

// The one free-text field of each table where a stray tab is most likely to be.
const TEXT_FIELD: Record<string, string> = {
  TASK: 'task_name',
  PROJWBS: 'wbs_name',
  CALENDAR: 'clndr_name',
  RSRC: 'rsrc_name',
  ACTVCODE: 'actv_code_name',
  ACTVTYPE: 'actv_code_type',
  UDFVALUE: 'udf_text',
  TASKPRED: 'comments',
  ROLES: 'role_name',
  ACCOUNT: 'acct_name',
  PROJECT: 'proj_short_name',
};

export function decode(bytes: Uint8Array): { text: string; encoding: Xer['encoding'] } {
  let start = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3;
  const body = bytes.subarray(start);
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(body), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(body), encoding: 'windows-1252' };
  }
}

export function parseXer(input: Uint8Array | ArrayBuffer | string): Xer {
  const { text, encoding } =
    typeof input === 'string' ? { text: input.replace(/^\uFEFF/, ''), encoding: 'utf-8' as const } : decode(input instanceof Uint8Array ? input : new Uint8Array(input));
  if (!text.startsWith('ERMHDR')) throw new XerError('This is not an XER file: it does not start with the ERMHDR header that Primavera P6 writes.');
  const repairs: Xer['repairs'] = {};
  const note = (kind: string, table: string, n = 1) => {
    repairs[kind] ??= {};
    repairs[kind][table] = (repairs[kind][table] ?? 0) + n;
  };
  let header: string[] = [];
  const tables: Record<string, XerTable> = {};
  let current: XerTable | null = null;
  let currentName = '';
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.startsWith('ERMHDR')) header = line.split('\t');
    else if (line.startsWith('%T\t')) {
      currentName = line.slice(3).trim();
      if (tables[currentName]) throw new XerError(`The table ${currentName} appears twice in the file.`);
      current = tables[currentName] = { fields: [], rows: [] };
    } else if (line.startsWith('%F\t')) {
      if (!current) throw new XerError('The file has field names before any table.');
      current.fields = line.slice(3).split('\t');
    } else if (line.startsWith('%R\t')) {
      if (!current) throw new XerError('The file has a row before any table.');
      current.rows.push(line.slice(3).split('\t'));
    } else if (line.startsWith('%E')) break;
    else if (line && current && current.rows.length) {
      // The rest of a row whose value held a line break: join it to the row's last value.
      const parts = line.split('\t');
      const row = current.rows[current.rows.length - 1];
      row[row.length - 1] += ' ' + parts[0];
      row.push(...parts.slice(1));
      note('joined lines', currentName);
    }
  }
  for (const [name, table] of Object.entries(tables)) {
    const n = table.fields.length;
    const extra = new Set(table.rows.map((r) => r.length - n));
    const habit = extra.size === 1 && [...extra][0] > 0 && table.rows.every((r) => r.slice(n).every((v) => v === ''));
    table.rows = table.rows.map((row) => {
      const surplus = row.length - n;
      if (surplus > 0 && habit) {
        note('trailing empty values', name);
        return row.slice(0, n);
      }
      if (surplus > 0) {
        const i = table.fields.indexOf(TEXT_FIELD[name] ?? '');
        if (i >= 0) {
          note('stray tabs', name);
          return [...row.slice(0, i), row.slice(i, i + surplus + 1).join(' '), ...row.slice(i + surplus + 1)];
        }
        note('rows not repaired', name);
      }
      if (surplus < 0) note('short rows', name);
      return row;
    });
  }
  return { header, encoding, tables, repairs };
}

/** A table's rows as objects keyed by field name. A missing table gives no rows. */
export function records(table: XerTable | undefined): Record<string, string>[] {
  if (!table) return [];
  return table.rows.map((row) => {
    const out: Record<string, string> = {};
    table.fields.forEach((f, i) => (out[f] = row[i] ?? ''));
    return out;
  });
}

/** True when the header names Primavera P6 as the writer ("Project Management", or "... Cloud"). */
export const writtenByP6 = (xer: Xer) => xer.header.some((v) => v.trim().startsWith('Project Management'));
