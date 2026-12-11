import { CheckCircle2, XCircle } from 'lucide-react';
import { useStore } from '../store';
import { plural } from '../graph/model';

/** The schedule health checks, after the DCMA 14-point assessment. Each can be shown on the graph or used as a filter. */
export function HealthPanel() {
  const summary = useStore((s) => s.summary);
  const { showItems, setFilters, setCentreTab } = useStore.getState();
  if (!summary) return null;
  const checks = summary.checks;
  const failing = checks.filter((c) => !c.pass).length;
  const pctOf = (c: (typeof checks)[number]) => (c.of ? `${Math.round((c.count / c.of) * 1000) / 10}%` : '–');
  return (
    <section className="graph health-tool" aria-label="Schedule health">
      <div className="graph-heading">
        <h2>Schedule health</h2>
        <span>
          {checks.length - failing} of {checks.length} checks pass · after the DCMA 14-point assessment
        </span>
      </div>
      <div className="health-body">
        <p className="hint">
          Checks that need a baseline or earned value (missed tasks, CPLI, BEI) are left out: the dates in one XER cannot answer them. Thresholds are the usual DCMA ones; 44 working days is two months.
        </p>
        <ul className="checks">
          {checks.map((c) => {
            const ids = [...c.activities, ...c.links.flat()];
            return (
              <li key={c.id} className="check" data-pass={c.pass || undefined}>
                <div className="check-head">
                  {c.pass ? <CheckCircle2 size={20} className="ok" aria-label="Passes" /> : <XCircle size={20} className="bad" aria-label="Fails" />}
                  <h3>{c.name}</h3>
                  <span className="check-figure">
                    {c.count.toLocaleString('en-GB')} of {c.of.toLocaleString('en-GB')} ({pctOf(c)})
                  </span>
                  <span className="muted">threshold: {c.threshold}</span>
                </div>
                <p>{c.about}</p>
                {ids.length > 0 && (
                  <div className="check-actions">
                    <button type="button" className="btn btn-tertiary btn-sm" onClick={() => void showItems([...new Set(ids)].slice(0, 120), c.name)}>
                      Show {c.links.length ? plural(c.links.length, 'link') : plural(c.activities.length, 'activity', 'activities')} on the graph
                    </button>
                    {c.activities.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-tertiary btn-sm"
                        onClick={() => {
                          setFilters({ check: c.id });
                          setCentreTab('table');
                        }}
                      >
                        List them in the table
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
