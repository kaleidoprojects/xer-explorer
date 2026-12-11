import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react';
import { useStore } from '../store';
import { rows } from '../graph/client';
import { dateText, daysText, floatBand, pct } from '../graph/model';
import { filteredActivities } from '../graph/views';

interface Row {
  id: string;
  name: string;
  wbs: string;
  status: string;
  start: string;
  finish: string;
  duration: number | null;
  tf: number | null;
  critical: boolean;
  longest: boolean;
  drag: number | null;
  betweenness: number;
  path_share: number;
  preds: number;
  succs: number;
  criticality: number | null;
  p80: string | null;
  flags: string[];
}

const TABLE = `MATCH (a:Activity) WHERE a.id IN $ids
RETURN a.id AS id, a.name AS name, a.wbs AS wbs, a.status AS status, a.start AS start, a.finish AS finish,
  a.duration_days AS duration, a.total_float_days AS tf, a.critical AS critical, a.longest_path AS longest,
  a.drag_days AS drag, a.betweenness AS betweenness, a.path_share AS path_share, a.preds AS preds, a.succs AS succs,
  a.criticality AS criticality, a.finish_p80 AS p80, a.flags AS flags`;

type Col = { key: keyof Row; label: string; num?: boolean; fmt?: (r: Row) => string; sim?: boolean };
const COLS: Col[] = [
  { key: 'id', label: 'Activity' },
  { key: 'wbs', label: 'WBS', fmt: (r) => r.wbs.split('.').slice(-2).join('.') },
  { key: 'start', label: 'Start', fmt: (r) => dateText(r.start) },
  { key: 'finish', label: 'Finish', fmt: (r) => dateText(r.finish) },
  { key: 'duration', label: 'Rem. dur.', num: true, fmt: (r) => daysText(r.duration) },
  { key: 'tf', label: 'Total float', num: true },
  { key: 'drag', label: 'Drag', num: true, fmt: (r) => (r.drag ? daysText(r.drag) : '–') },
  { key: 'betweenness', label: 'Betweenness', num: true, fmt: (r) => (r.betweenness ? r.betweenness.toFixed(2) : '–') },
  { key: 'path_share', label: 'Path share', num: true, fmt: (r) => (r.path_share ? pct(r.path_share) : '–') },
  { key: 'criticality', label: 'Criticality', num: true, fmt: (r) => (r.criticality === null ? '–' : pct(r.criticality)), sim: true },
  { key: 'p80', label: 'Finish P80', fmt: (r) => dateText(r.p80), sim: true },
  { key: 'flags', label: 'Flags', num: true, fmt: (r) => (r.flags?.length ? String(r.flags.length) : '–') },
];

export function TablePanel() {
  const view = useStore((s) => s.graphView);
  const answer = useStore((s) => s.answerView);
  const filters = useStore((s) => s.filters);
  const sim = useStore((s) => s.sim);
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const setHighlight = useStore((s) => s.setHighlight);
  const [data, setData] = useState<Row[]>([]);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ key: keyof Row; up: boolean }>({ key: 'start', up: true });

  useEffect(() => {
    let live = true;
    void (async () => {
      const ids = view === 'answer' && answer ? answer.ids : (await filteredActivities(filters)).ids;
      const list = await rows<Row>(TABLE, { ids });
      if (live) setData(list);
    })();
    return () => {
      live = false;
    };
  }, [view, answer, filters, sim]);

  const cols = COLS.filter((c) => !c.sim || sim);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = q ? data.filter((r) => `${r.id} ${r.name} ${r.wbs}`.toLowerCase().includes(q)) : data;
    const k = sort.key;
    return [...list].sort((a, b) => {
      const x = (Array.isArray(a[k]) ? (a[k] as unknown[]).length : a[k]) ?? -Infinity;
      const y = (Array.isArray(b[k]) ? (b[k] as unknown[]).length : b[k]) ?? -Infinity;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en-GB', { numeric: true });
      return sort.up ? c : -c;
    });
  }, [data, filter, sort]);

  const saveCsv = () => {
    const cell = (v: unknown) => {
      const t = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(' ') : String(v);
      return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const head = ['id', 'name', 'wbs', 'status', 'start', 'finish', 'remaining_days', 'total_float_days', 'critical', 'longest_path', 'drag_days', 'betweenness', 'path_share', 'preds', 'succs', 'criticality', 'finish_p80', 'flags'];
    const body = shown.map((r) => [r.id, r.name, r.wbs, r.status, r.start, r.finish, r.duration, r.tf, r.critical, r.longest, r.drag, r.betweenness, r.path_share, r.preds, r.succs, r.criticality, r.p80, r.flags].map(cell).join(','));
    const url = URL.createObjectURL(new Blob([[head.join(','), ...body].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'activities.csv';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  return (
    <section className="graph table-tool" aria-label="Table">
      <div className="graph-toolbar">
        <label className="search">
          <Search size={20} strokeWidth={1.75} aria-hidden="true" />
          <input type="search" value={filter} placeholder="Find activities by ID, name or WBS" aria-label="Find activities" onChange={(e) => setFilter(e.target.value)} />
        </label>
      </div>
      <div className="graph-heading">
        <h2>{view === 'answer' && answer ? `Activities in: ${answer.title}` : 'Activities'}</h2>
        <span className="graph-heading-meta">
          {shown.length.toLocaleString('en-GB')} activities, as the filters allow
          <button type="button" className="link-btn" onClick={saveCsv} disabled={!shown.length}>
            <Download size={15} aria-hidden="true" /> Save as CSV
          </button>
        </span>
      </div>
      <div className="table-scroll" tabIndex={0}>
        <table className="item-table">
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.key} className={c.num ? 'num' : undefined} aria-sort={sort.key === c.key ? (sort.up ? 'ascending' : 'descending') : undefined}>
                  <button type="button" onClick={() => setSort({ key: c.key, up: sort.key === c.key ? !sort.up : !c.num })}>
                    {c.label}
                    {sort.key === c.key && (sort.up ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 2000).map((r) => (
              <tr
                key={r.id}
                data-selected={selectedId === r.id || undefined}
                onClick={() => {
                  setHighlight([r.id]);
                  select(r.id);
                }}
              >
                <th scope="row">
                  <span className="row-id">{r.id}</span>
                  <span className="row-title">{r.name}</span>
                </th>
                {cols.slice(1).map((c) => (
                  <td key={c.key} className={c.num ? 'num' : undefined}>
                    {c.key === 'tf' ? <span className={`badge badge-float-${r.status === 'COMPLETED' ? 'complete' : floatBand(r.tf, r.critical)}`}>{daysText(r.tf)}</span> : c.fmt ? c.fmt(r) : String(r[c.key] ?? '–')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="table-empty muted">No activities match.</p>}
        {shown.length > 2000 && <p className="table-empty muted">The first 2,000 are listed; save as CSV for all of them.</p>}
      </div>
    </section>
  );
}
