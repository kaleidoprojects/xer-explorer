import { useEffect, useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import { useStore } from '../store';
import { rows } from '../graph/client';
import { PRESETS } from '../core/mcs.ts';
import { dateText, pct } from '../graph/model';
import type { SimSummary } from '../graph/types';

const TOP_CRITICAL = `MATCH (a:Activity) WHERE a.criticality > 0 AND a.status <> 'COMPLETED'
RETURN a.id AS id, a.name AS name, a.criticality AS v, a.total_float_days AS tf ORDER BY v DESC, a.early_start LIMIT 12`;
const TOP_SENSITIVE = `MATCH (a:Activity) WHERE a.sensitivity > 0 AND a.status <> 'COMPLETED'
RETURN a.id AS id, a.name AS name, a.sensitivity AS v ORDER BY v DESC LIMIT 12`;
const TAKEOVER = `MATCH (a:Activity) WHERE a.criticality >= 0.2 AND a.criticality <= 0.8 AND NOT a.longest_path
RETURN a.id AS id, a.name AS name, a.criticality AS v ORDER BY v DESC LIMIT 12`;
const TOP_LINKS = `MATCH (a:Activity)-[l:PRECEDES]->(b:Activity) WHERE l.driving_share > 0
RETURN a.id + ' → ' + b.id AS id, a.name + ' → ' + b.name AS name, l.driving_share AS v ORDER BY v DESC LIMIT 12`;

interface Item {
  id: string;
  name: string;
  v: number;
}

export function SimPanel() {
  const sim = useStore((s) => s.sim);
  const progress = useStore((s) => s.simProgress);
  const options = useStore((s) => s.simOptions);
  const error = useStore((s) => s.simError);
  const summary = useStore((s) => s.summary);
  const { setSimOptions, simulate } = useStore.getState();
  const preset = Object.entries(PRESETS).find(([, p]) => p.low === options.low && p.high === options.high)?.[0] ?? 'custom';

  return (
    <section className="graph sim-tool" aria-label="Monte Carlo simulation">
      <div className="graph-heading">
        <h2>Monte Carlo schedule simulation</h2>
        <span>Runs in this browser tab, on the critical-path engine the graph uses</span>
      </div>
      <div className="sim-body">
        <form
          className="sim-controls"
          onSubmit={(e) => {
            e.preventDefault();
            void simulate();
          }}
        >
          <div className="field">
            <label htmlFor="sim-iter">Iterations</label>
            <select id="sim-iter" className="select" value={options.iterations} onChange={(e) => setSimOptions({ iterations: Number(e.target.value) })}>
              {[500, 1000, 2000, 5000, 10000].map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString('en-GB')}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sim-range">Spread of each duration</label>
            <select
              id="sim-range"
              className="select"
              value={preset}
              onChange={(e) => {
                const p = PRESETS[e.target.value as keyof typeof PRESETS];
                if (p) setSimOptions({ low: p.low, high: p.high });
              }}
            >
              {Object.entries(PRESETS).map(([k, p]) => (
                <option key={k} value={k}>
                  {p.label}
                </option>
              ))}
              {preset === 'custom' && <option value="custom">{`Custom: ${Math.round(options.low * 100)}% to ${Math.round(options.high * 100)}%`}</option>}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sim-shared">
              Shared driver: {Math.round(options.shared * 100)}% of the spread common to all activities
            </label>
            <input id="sim-shared" type="range" min={0} max={100} step={10} value={Math.round(options.shared * 100)} onChange={(e) => setSimOptions({ shared: Number(e.target.value) / 100 })} />
          </div>
          <div className="field">
            <label htmlFor="sim-seed">Seed</label>
            <input id="sim-seed" type="number" value={options.seed} onChange={(e) => setSimOptions({ seed: Math.max(1, Math.round(Number(e.target.value) || 1)) })} />
          </div>
          {summary?.hasEstimates && (
            <label className="option">
              <input type="checkbox" checked={options.useEstimates} onChange={(e) => setSimOptions({ useEstimates: e.target.checked })} />
              <span>Use the file’s own three-point estimates where it has them</span>
            </label>
          )}
          <button type="submit" className="btn btn-primary" disabled={!!progress}>
            <Play size={16} aria-hidden="true" /> {progress ? `Running… ${Math.round((progress.done / progress.of) * 100)}%` : sim ? 'Run again' : 'Run the simulation'}
          </button>
          <p className="hint">
            Each remaining duration is drawn from a triangular range around its plan; part of the spread is shared by every activity in an iteration, as a shared driver would be. No risk events are modelled: it is a quick look, not a full schedule risk analysis. The same seed always gives the same answer.
          </p>
          {error && <p className="dropzone-error">{error}</p>}
        </form>
        <div className="sim-results">{sim ? <Results sim={sim} /> : <p className="empty">Run the simulation to see the finish date at each confidence level, and which activities most often drive it.</p>}</div>
      </div>
    </section>
  );
}

function Results({ sim }: { sim: SimSummary }) {
  const [lists, setLists] = useState<Record<string, Item[]>>({});
  const { select, setHighlight, showItems } = useStore.getState();
  useEffect(() => {
    let live = true;
    void (async () => {
      const out: Record<string, Item[]> = {};
      for (const [k, q] of Object.entries({ critical: TOP_CRITICAL, sensitive: TOP_SENSITIVE, takeover: TAKEOVER, links: TOP_LINKS })) out[k] = await rows<Item>(q);
      if (live) setLists(out);
    })();
    return () => {
      live = false;
    };
  }, [sim]);
  const pick = (id: string) => {
    const first = id.split(' → ')[0];
    setHighlight([first]);
    select(first);
  };
  return (
    <>
      <div className="stats sim-stats">
        <div className="stat">
          <strong>{dateText(sim.planFinish)}</strong>
          <span>planned finish (deterministic)</span>
        </div>
        <div className="stat">
          <strong>{dateText(sim.percentiles.P50)}</strong>
          <span>P50: half the runs finish by then</span>
        </div>
        <div className="stat">
          <strong>{dateText(sim.percentiles.P80)}</strong>
          <span>P80: four runs in five finish by then</span>
        </div>
        <div className="stat">
          <strong>{pct(sim.chanceOfPlan)}</strong>
          <span>chance of finishing by the plan</span>
        </div>
      </div>
      <FinishChart sim={sim} />
      <p className="muted small">
        {sim.options.iterations.toLocaleString('en-GB')} iterations in {(sim.ms / 1000).toFixed(1)} s; {sim.uncertain.toLocaleString('en-GB')} activities uncertain{sim.fromEstimates ? `, ${sim.fromEstimates.toLocaleString('en-GB')} from the file’s own estimates` : ''}; seed {sim.options.seed}. P10 {dateText(sim.percentiles.P10)}, P90 {dateText(sim.percentiles.P90)}.
      </p>
      <div className="sim-lists">
        <RankList title="Most often critical" hint="Criticality index: the share of runs in which the activity was on the path that set the finish." items={lists.critical} fmt={pct} onPick={pick} onShow={(ids) => void showItems(ids, 'Most often critical in the Monte Carlo')} />
        <RankList title="Most sensitive" hint="How strongly each activity’s duration moved the finish across the runs (correlation, 0 to 1)." items={lists.sensitive} fmt={(v) => Number(v).toFixed(2)} onPick={pick} onShow={(ids) => void showItems(ids, 'Most sensitive in the Monte Carlo')} />
        <RankList title="Could take over" hint="Critical in some runs but not on the planned longest path: the paths that become critical when things go differently." items={lists.takeover} fmt={pct} onPick={pick} onShow={(ids) => void showItems(ids, 'Paths that could take over')} />
        <RankList title="Links that most often drive" hint="The share of runs in which each link set its successor’s dates on the path to the finish." items={lists.links} fmt={pct} onPick={pick} />
      </div>
    </>
  );
}

function RankList({ title, hint, items, fmt, onPick, onShow }: { title: string; hint: string; items?: Item[]; fmt: (v: number) => string; onPick: (id: string) => void; onShow?: (ids: string[]) => void }) {
  const max = Math.max(1e-9, ...(items ?? []).map((i) => i.v));
  return (
    <section className="rank-list">
      <h3>{title}</h3>
      <p className="hint">{hint}</p>
      {!items ? (
        <p className="muted">Reading the graph…</p>
      ) : !items.length ? (
        <p className="muted">None.</p>
      ) : (
        <ol>
          {items.map((i) => (
            <li key={i.id}>
              <button type="button" className="rank-row" onClick={() => onPick(i.id)} title={i.name}>
                <span className="rank-label">
                  <strong>{i.id}</strong> {i.name}
                </span>
                <span className="rank-bar" aria-hidden="true">
                  <span style={{ width: `${(i.v / max) * 100}%` }} />
                </span>
                <span className="rank-value">{fmt(i.v)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {onShow && items && items.length > 0 && (
        <button type="button" className="link-btn" onClick={() => onShow(items.map((i) => i.id))}>
          Show these on the graph
        </button>
      )}
    </section>
  );
}

/** The spread of finish dates: runs per month as bars, the share finished by each date as a line, with the plan, P50 and P80 marked. */
function FinishChart({ sim }: { sim: SimSummary }) {
  const W = 720;
  const H = 240;
  const pad = { l: 44, r: 16, t: 16, b: 34 };
  const data = useMemo(() => {
    const months = new Map<string, number>();
    for (const f of sim.finishes) months.set(f.date.slice(0, 7), (months.get(f.date.slice(0, 7)) ?? 0) + f.count);
    const plan = sim.planFinish.slice(0, 7);
    const keys = [...months.keys(), plan].sort();
    const first = keys[0];
    const last = keys[keys.length - 1];
    const all: string[] = [];
    for (let d = new Date(`${first}-01T00:00:00Z`); d <= new Date(`${last}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1)) all.push(d.toISOString().slice(0, 7));
    let cum = 0;
    const total = sim.finishes.reduce((s, f) => s + f.count, 0);
    return all.map((m) => {
      cum += months.get(m) ?? 0;
      return { m, n: months.get(m) ?? 0, cum: cum / total };
    });
  }, [sim]);
  const maxN = Math.max(1, ...data.map((d) => d.n));
  const bw = (W - pad.l - pad.r) / data.length;
  const x = (i: number) => pad.l + i * bw;
  const y = (v: number) => pad.t + (1 - v) * (H - pad.t - pad.b);
  const at = (date: string) => {
    const i = data.findIndex((d) => d.m === date.slice(0, 7));
    return i < 0 ? null : x(i) + bw / 2;
  };
  const marks = [
    { key: 'Plan', date: sim.planFinish, cls: 'mark-plan' },
    { key: 'P50', date: sim.percentiles.P50, cls: 'mark-p' },
    { key: 'P80', date: sim.percentiles.P80, cls: 'mark-p' },
  ];
  const step = Math.max(1, Math.ceil(data.length / 10));
  return (
    <figure className="finish-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Finish dates over ${sim.options.iterations} runs: plan ${sim.planFinish}, P50 ${sim.percentiles.P50}, P80 ${sim.percentiles.P80}`}>
        {[0, 0.5, 0.8, 1].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="axis">
              {Math.round(v * 100)}%
            </text>
          </g>
        ))}
        {data.map((d, i) => (
          <rect key={d.m} x={x(i) + 1} width={Math.max(1, bw - 2)} y={y((d.n / maxN) * 0.9)} height={H - pad.b - y((d.n / maxN) * 0.9)} className="bar">
            <title>{`${d.m}: ${d.n} runs finish`}</title>
          </rect>
        ))}
        <polyline points={data.map((d, i) => `${x(i) + bw},${y(d.cum)}`).join(' ')} className="cum" />
        {data.map((d, i) =>
          i % step === 0 ? (
            <text key={d.m} x={x(i) + bw / 2} y={H - pad.b + 16} textAnchor="middle" className="axis">
              {new Date(`${d.m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' })}
            </text>
          ) : null,
        )}
        {marks.map((m) => {
          const mx = at(m.date);
          return mx === null ? null : (
            <g key={m.key} className={m.cls}>
              <line x1={mx} x2={mx} y1={pad.t} y2={H - pad.b} />
              <text x={mx + 4} y={pad.t + 10}>
                {m.key}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="muted small">Bars: runs finishing in each month. Line: the share of runs finished by then (the S-curve).</figcaption>
    </figure>
  );
}
