import { useStore } from '../store';
import { activeFilterCount, FLOAT_BANDS, ITEM_KINDS, kindsChanged, STATUSES, TYPES } from '../graph/filters';
import { KIND_NAME, STATUS_NAME, TYPE_NAME } from '../graph/model';

const n = (value: number) => value.toLocaleString('en-GB');

const toggled = <T,>(set: Set<T>, item: T) => {
  const next = new Set(set);
  if (next.has(item)) next.delete(item);
  else next.add(item);
  return next;
};

/** The Filters tab: which activities the views and the table show. Every option carries the number of activities behind it. */
export function FilterBody() {
  const filters = useStore((s) => s.filters);
  const facets = useStore((s) => s.facets);
  const summary = useStore((s) => s.summary);
  const view = useStore((s) => s.graphView);
  const { setFilters, toggleKind, resetFilters } = useStore.getState();
  if (!facets || !summary) return null;
  const changed = activeFilterCount(filters) > 0 || kindsChanged(filters);
  const wbs = [...summary.wbs].sort((a, b) => a.path.localeCompare(b.path, 'en-GB', { numeric: true }));

  return (
    <>
      <div className="filters-body">
        <p className="hint">
          Narrow the graph views and the table. Kal’s answers are not filtered.
          {view === 'answer' && <strong> You are looking at an answer: pick another view to see the filters at work.</strong>}
        </p>

        <fieldset className="filter-group">
          <legend>Status</legend>
          {STATUSES.map((s) => (
            <label key={s} className="option">
              <input type="checkbox" checked={filters.statuses.has(s)} onChange={() => setFilters({ statuses: toggled(filters.statuses, s) })} />
              <span>{STATUS_NAME[s]}</span>
              <span className="count">{n(facets.status[s] ?? 0)}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="filter-group">
          <legend>Total float</legend>
          {FLOAT_BANDS.map((b) => (
            <label key={b.key} className="option">
              <input type="radio" name="float" checked={filters.float === b.key} onChange={() => setFilters({ float: b.key })} />
              <span>{b.label}</span>
              <span className="count">{n(facets.float[b.key] ?? 0)}</span>
            </label>
          ))}
          <Switch label="Only the longest path" count={facets.longest} on={filters.longestOnly} onChange={(longestOnly) => setFilters({ longestOnly })} />
        </fieldset>

        <fieldset className="filter-group">
          <legend>Activity type</legend>
          {TYPES.filter((t) => facets.type[t]).map((t) => (
            <label key={t} className="option">
              <input type="checkbox" checked={filters.types.has(t)} onChange={() => setFilters({ types: toggled(filters.types, t) })} />
              <span>{TYPE_NAME[t]}</span>
              <span className="count">{n(facets.type[t] ?? 0)}</span>
            </label>
          ))}
        </fieldset>

        {summary.projects.length > 1 && (
          <div className="filter-group" role="group" aria-labelledby="projects-heading">
            <div className="group-head">
              <span id="projects-heading">Projects</span>
              <button type="button" className="link-btn" disabled={filters.projects.size === 0} onClick={() => setFilters({ projects: new Set() })}>
                All
              </button>
            </div>
            {summary.projects.map((p) => (
              <div key={p.id} className="option">
                <label title={p.name}>
                  <input
                    type="checkbox"
                    checked={filters.projects.size === 0 || filters.projects.has(p.code)}
                    onChange={() => {
                      const all = summary.projects.map((x) => x.code);
                      const on = new Set(filters.projects.size ? filters.projects : all);
                      if (on.has(p.code)) on.delete(p.code);
                      else on.add(p.code);
                      setFilters({ projects: on.size === all.length ? new Set() : on });
                    }}
                  />
                  <span>{p.name}</span>
                </label>
                <button type="button" className="only-btn" onClick={() => setFilters({ projects: new Set([p.code]) })} aria-label={`Show only ${p.name}`}>
                  only
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="filter-group">
          <label className="group-head" htmlFor="wbs-filter">
            <span>WBS</span>
          </label>
          <select id="wbs-filter" className="select" value={filters.wbs} onChange={(e) => setFilters({ wbs: e.target.value })}>
            <option value="">The whole schedule</option>
            {wbs.map((w) => (
              <option key={w.id} value={w.path}>
                {'  '.repeat(w.depth)}
                {w.path.split('.').pop()} {w.name}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-group">
          <label className="group-head" htmlFor="check-filter">
            <span>Flagged by a health check</span>
          </label>
          <select id="check-filter" className="select" value={filters.check} onChange={(e) => setFilters({ check: e.target.value })}>
            <option value="">Any activity</option>
            {summary.checks
              .filter((c) => c.activities.length)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({n(c.activities.length)})
                </option>
              ))}
          </select>
        </div>

        {summary.codes.length > 0 && (
          <div className="filter-group">
            <label className="group-head" htmlFor="code-filter">
              <span>Activity code</span>
            </label>
            <select id="code-filter" className="select" value={filters.code} onChange={(e) => setFilters({ code: e.target.value })}>
              <option value="">Any code</option>
              {summary.codes.map((t) => (
                <optgroup key={t.type} label={t.type}>
                  {t.values.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.value}
                      {v.description && v.description !== v.value ? ` ${v.description}` : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        )}

        <fieldset className="filter-group">
          <legend>Also draw</legend>
          {ITEM_KINDS.map((k) => (
            <label key={k} className="option">
              <input type="checkbox" checked={filters.kinds.has(k)} onChange={() => toggleKind(k)} />
              <span>{KIND_NAME[k][1]}</span>
            </label>
          ))}
          <p className="hint">Drawn where they touch an activity that passes the filters.</p>
        </fieldset>
      </div>

      <div className="filters-foot">
        <button type="button" className="btn btn-secondary" disabled={!changed} onClick={resetFilters}>
          Reset the filters
        </button>
      </div>
    </>
  );
}

function Switch({ label, count, on, onChange }: { label: string; count: number; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="option switch" onClick={() => onChange(!on)}>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
      <span>{label}</span>
      <span className="count">{n(count)}</span>
    </button>
  );
}
