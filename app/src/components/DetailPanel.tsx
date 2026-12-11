import { useEffect, useState, type ReactNode } from 'react';
import { ChevronsLeft, ChevronsRight, Network, Route, SlidersHorizontal } from 'lucide-react';
import { DETAIL_FOLDED, useStore, type DetailTab } from '../store';
import { rows } from '../graph/client';
import { KIND_NAME, LABEL_KIND, LINK_NAME, REL_PHRASE, STATUS_NAME, TYPE_NAME, dateText, daysText, floatBand, itemName, pct, plural, type Kind } from '../graph/model';
import { ResizeHandle } from './ResizeHandle';

const TABS: { key: DetailTab; label: string }[] = [
  { key: 'item', label: 'Selected item' },
  { key: 'answer', label: 'How Kal worked it out' },
  { key: 'about', label: 'About' },
];

export function DetailPanel({ folded }: { folded: boolean }) {
  const tab = useStore((s) => s.detailTab);
  const { setDetailTab, setDetailCollapsed } = useStore.getState();
  if (folded)
    return (
      <aside className="detail detail-folded" style={{ width: DETAIL_FOLDED }} aria-label="Details (folded)">
        <button type="button" className="icon-btn" aria-label="Open the details" onClick={() => setDetailCollapsed(false)}>
          <ChevronsLeft size={18} aria-hidden="true" />
        </button>
        <button type="button" className="detail-folded-label" onClick={() => setDetailCollapsed(false)}>
          Details
        </button>
      </aside>
    );
  return (
    <aside className="detail" aria-label="Details">
      <div className="detail-head">
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setDetailTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
        <button type="button" className="icon-btn" aria-label="Fold the details" onClick={() => setDetailCollapsed(true)}>
          <ChevronsRight size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="detail-body">
        {tab === 'item' && <ItemTab />}
        {tab === 'answer' && <AnswerTab />}
        {tab === 'about' && <AboutTab />}
      </div>
      <ResizeHandle pane="detail" />
    </aside>
  );
}

// ---------------------------------------------------------------- the selected item

interface Link {
  type: string;
  out: boolean;
  id: string;
  label: string;
  props: Record<string, unknown>;
  rel: Record<string, unknown>;
}
interface Loaded {
  id: string;
  kind: Kind;
  props: Record<string, unknown>;
  links: Link[];
}

const ITEM = 'MATCH (n {id: $id}) RETURN labels(n)[0] AS label, properties(n) AS props';
const OUT = 'MATCH (n {id: $id})-[r]->(m) RETURN type(r) AS type, m.id AS id, labels(m)[0] AS label, properties(m) AS props, properties(r) AS rel';
const IN = 'MATCH (n {id: $id})<-[r]-(m) RETURN type(r) AS type, m.id AS id, labels(m)[0] AS label, properties(m) AS props, properties(r) AS rel';

function ItemTab() {
  const id = useStore((s) => s.selectedId);
  const sim = useStore((s) => s.sim);
  const [item, setItem] = useState<Loaded | null>(null);
  useEffect(() => {
    let live = true;
    if (!id) {
      setItem(null);
      return;
    }
    void (async () => {
      const [head] = await rows<{ label: string; props: Record<string, unknown> }>(ITEM, { id });
      if (!head || !live) return;
      const out = await rows<Omit<Link, 'out'>>(OUT, { id });
      const inn = await rows<Omit<Link, 'out'>>(IN, { id });
      if (live) setItem({ id, kind: LABEL_KIND[head.label] ?? 'activity', props: head.props, links: [...out.map((l) => ({ ...l, out: true })), ...inn.map((l) => ({ ...l, out: false }))] });
    })();
    return () => {
      live = false;
    };
  }, [id, sim]);

  if (!id) return <p className="empty">Choose an activity on the graph, in the table or in Kal’s answer to see it here. Double-click an item on the graph to see what it connects to.</p>;
  if (!item || item.id !== id) return <p className="empty">Reading the graph…</p>;
  return item.kind === 'activity' ? <ActivityDetail item={item} /> : <GenericDetail item={item} />;
}

function ItemLink({ link, extra }: { link: Link; extra?: ReactNode }) {
  const select = useStore((s) => s.select);
  const setHighlight = useStore((s) => s.setHighlight);
  const kind = LABEL_KIND[link.label] ?? 'activity';
  return (
    <li>
      <button
        type="button"
        className="link-btn"
        onClick={() => {
          setHighlight([link.id]);
          select(link.id);
        }}
      >
        {kind === 'activity' ? `${link.id} ` : ''}
        {itemName(kind, link.id, link.props)}
      </button>
      {extra && <span className="muted"> {extra}</span>}
    </li>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="group">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Prop({ k, v, note }: { k: string; v: string; note?: string }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd>
        {v}
        {note && <small className="muted"> {note}</small>}
      </dd>
    </div>
  );
}

const linkText = (rel: Record<string, unknown>) => {
  const lag = Number(rel.lag_days) || 0;
  const bits = [LINK_NAME[String(rel.type)] ?? 'finish to start'];
  if (lag) bits.push(`lag ${lag > 0 ? '+' : '−'}${daysText(Math.abs(lag))}`);
  bits.push(rel.driving ? 'drives' : `slack ${daysText(rel.slack_days)}`);
  if (rel.driving_share !== undefined && rel.driving_share !== null) bits.push(`drives in ${pct(rel.driving_share)} of runs`);
  return `· ${bits.join(' · ')}`;
};

function ActivityDetail({ item }: { item: Loaded }) {
  const p = item.props;
  const { traceDrivers, showItems, setFilters } = useStore.getState();
  const summary = useStore((s) => s.summary);
  const preds = item.links.filter((l) => l.type === 'PRECEDES' && !l.out).sort((a, b) => Number(!!b.rel.driving) - Number(!!a.rel.driving));
  const succs = item.links.filter((l) => l.type === 'PRECEDES' && l.out).sort((a, b) => Number(!!b.rel.driving) - Number(!!a.rel.driving));
  const flags = item.links.filter((l) => l.type === 'FLAGGED');
  const others = item.links.filter((l) => !['PRECEDES', 'FLAGGED'].includes(l.type));
  const band = p.status === 'COMPLETED' ? 'complete' : floatBand(p.total_float_days, p.critical);
  const p6Differs = p.matches_p6 === false;
  const hasSim = p.criticality !== undefined && p.criticality !== null;
  return (
    <>
      <div className="selected-head">
        <span className="label">
          {TYPE_NAME[String(p.type)] ?? 'Activity'} · {item.id}
        </span>
        <h3 className="selected-name">{String(p.name ?? item.id)}</h3>
        <div className="tags">
          <span className={`badge badge-float-${band}`}>{band === 'critical' ? 'Critical' : band === 'near' ? 'Near-critical' : band === 'complete' ? 'Complete' : `${daysText(p.total_float_days)} float`}</span>
          {p.longest_path === true && <span className="badge badge-high">On the longest path</span>}
          <span className="badge">{STATUS_NAME[String(p.status)] ?? String(p.status)}</span>
        </div>
        <div className="head-actions">
          <button type="button" className="btn btn-tertiary btn-sm" onClick={() => traceDrivers(item.id)}>
            <Route size={16} aria-hidden="true" /> Trace what drives it
          </button>
          <button type="button" className="btn btn-tertiary btn-sm" onClick={() => void showItems([item.id], `Around ${item.id}`)}>
            <Network size={16} aria-hidden="true" /> Show what it connects to
          </button>
          {typeof p.wbs === 'string' && p.wbs && (
            <button type="button" className="btn btn-tertiary btn-sm" onClick={() => setFilters({ wbs: String(p.wbs) })}>
              <SlidersHorizontal size={16} aria-hidden="true" /> Filter to its WBS
            </button>
          )}
        </div>
      </div>
      <dl className="props props-grid">
        <Prop k="Start" v={dateText(p.start)} />
        <Prop k="Finish" v={dateText(p.finish)} />
        <Prop k="Remaining duration" v={daysText(p.duration_days)} />
        <Prop k="Total float" v={daysText(p.total_float_days)} note={p6Differs ? `(P6 stored ${daysText(p.p6_total_float_days)})` : undefined} />
        <Prop k="Free float" v={daysText(p.free_float_days)} />
        <Prop k="Late finish" v={dateText(p.late_finish)} />
        <Prop k="Critical path drag" v={p.drag_days ? daysText(p.drag_days) : '–'} />
        <Prop k="Betweenness" v={p.betweenness ? Number(p.betweenness).toFixed(2) : '–'} />
        <Prop k="Share of logic paths" v={p.path_share ? pct(p.path_share) : '–'} />
        <Prop k="Logic depth" v={String(p.level ?? '–')} />
        {p.constraint ? <Prop k="Constraint" v={`${p.constraint}${p.constraint_date ? ` ${dateText(p.constraint_date)}` : ''}`} /> : null}
        {p.est_ml_days !== null && p.est_ml_days !== undefined && <Prop k="Three-point estimate" v={`${daysText(p.est_min_days)} / ${daysText(p.est_ml_days)} / ${daysText(p.est_max_days)}`} />}
        {hasSim && <Prop k="Criticality index" v={pct(p.criticality)} />}
        {hasSim && <Prop k="Sensitivity" v={Number(p.sensitivity).toFixed(2)} />}
        {hasSim && <Prop k="Finish at P50 / P80" v={`${dateText(p.finish_p50)} / ${dateText(p.finish_p80)}`} />}
      </dl>
      {p6Differs && (
        <p className="notice">
          Our calculation differs from what P6 stored for this activity (P6’s early finish {dateText(p.p6_finish)}). Common causes: options this explorer does not apply (resource levelling, expected finish dates, external links), or the file was edited after P6 last scheduled it.
        </p>
      )}
      {summary && p.matches_p6 === true && <p className="muted small">Our CPM gives the dates and float P6 stored for this activity.</p>}
      <Section title={`Predecessors (${preds.length})`}>
        {preds.length ? (
          <ul className="link-list">
            {preds.slice(0, 60).map((l) => (
              <ItemLink key={`p${l.id}`} link={l} extra={linkText(l.rel)} />
            ))}
          </ul>
        ) : (
          <p className="muted">None: nothing in the logic drives its start.</p>
        )}
      </Section>
      <Section title={`Successors (${succs.length})`}>
        {succs.length ? (
          <ul className="link-list">
            {succs.slice(0, 60).map((l) => (
              <ItemLink key={`s${l.id}`} link={l} extra={linkText(l.rel)} />
            ))}
          </ul>
        ) : (
          <p className="muted">None: its finish drives nothing.</p>
        )}
      </Section>
      {flags.length > 0 && (
        <Section title={`Health checks that flag it (${flags.length})`}>
          <ul className="link-list">
            {flags.map((l) => (
              <ItemLink key={l.id} link={l} />
            ))}
          </ul>
        </Section>
      )}
      {others.length > 0 && (
        <Section title="In, uses and coded">
          <ul className="link-list">
            {others.map((l) => (
              <ItemLink key={`${l.type}${l.id}`} link={l} extra={`· ${REL_PHRASE[l.type]?.[0] ?? l.type.toLowerCase()}`} />
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

const SHOWN_PROPS: Partial<Record<Kind, string[]>> = {
  project: ['data_date', 'planned_start', 'must_finish', 'finish', 'activities'],
  wbs: ['path', 'depth'],
  calendar: ['hours_per_day', 'work_days', 'exceptions'],
  resource: ['code', 'kind'],
  codevalue: ['type', 'value', 'description'],
  check: ['about', 'threshold', 'count', 'of', 'pass'],
  simulation: ['iterations', 'seed', 'plan_finish', 'p50', 'p80', 'chance_of_plan'],
};

function format(k: string, v: unknown): string {
  if (v === null || v === undefined) return '–';
  if (/date|start|finish|p50$|p80$/.test(k)) return dateText(v);
  if (/chance/.test(k)) return pct(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
}

function GenericDetail({ item }: { item: Loaded }) {
  const keys = SHOWN_PROPS[item.kind] ?? [];
  const groups = new Map<string, Link[]>();
  for (const l of item.links) {
    const phrase = REL_PHRASE[l.type]?.[l.out ? 0 : 1] ?? l.type.toLowerCase();
    const key = `${phrase[0].toUpperCase()}${phrase.slice(1)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(l);
  }
  return (
    <>
      <div className="selected-head">
        <span className="label">
          {KIND_NAME[item.kind][0]} · {item.id}
        </span>
        <h3 className="selected-name">{itemName(item.kind, item.id, item.props)}</h3>
      </div>
      {keys.length > 0 && (
        <dl className="props props-grid">
          {keys.map((k) => (
            <Prop key={k} k={k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())} v={format(k, item.props[k])} />
          ))}
        </dl>
      )}
      {[...groups].map(([title, links]) => (
        <Section key={title} title={`${title} (${links.length})`}>
          <ul className="link-list">
            {links.slice(0, 60).map((l) => (
              <ItemLink key={`${l.type}${l.id}`} link={l} />
            ))}
            {links.length > 60 && <li className="muted">and {links.length - 60} more</li>}
          </ul>
        </Section>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- how Kal worked it out

function AnswerTab() {
  const turns = useStore((s) => s.turns);
  if (!turns.length) return <p className="empty">Ask Kal a question. Each step it takes, and the Cypher it runs against the graph in your browser, is listed here.</p>;
  return (
    <>
      {[...turns].reverse().map((t, i) => (
        <section key={turns.length - i} className="group">
          <h3>{t.question}</h3>
          {t.steps.length === 0 && <p className="muted">No steps yet.</p>}
          <ol className="step-list">
            {t.steps.map((s, j) => (
              <li key={j}>
                <span>{s.label}</span>
                <span className="muted">
                  {s.rows !== undefined && ` · ${plural(s.rows, 'row')}`}
                  {s.ms !== undefined && ` · ${s.ms} ms`}
                </span>
                {s.error && <div className="step-error">{s.error}</div>}
                {s.cypher && (
                  <details>
                    <summary>Cypher</summary>
                    <pre>{s.cypher}</pre>
                  </details>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- about

function AboutTab() {
  const summary = useStore((s) => s.summary);
  const engineMs = useStore((s) => s.engineMs);
  if (!summary) return null;
  const { meta, source } = summary;
  const repairs = Object.entries(source.repairs).map(([kind, by]) => `${Object.values(by).reduce((a, b) => a + b, 0)} ${kind}`);
  return (
    <>
      <Section title="This file">
        <dl className="props props-grid">
          <Prop k="File" v={meta.name} />
          <Prop k="Written by" v={source.header.byP6 ? `Primavera P6 ${source.header.version}` : `Version ${source.header.version || 'unknown'}`} />
          <Prop k="Exported" v={dateText(source.header.exported)} />
          <Prop k="Data date" v={dateText(meta.data_date)} />
          <Prop k="Finish (calculated)" v={dateText(meta.finish)} />
          <Prop k="Text" v={source.encoding === 'utf-8' ? 'UTF-8' : 'Windows-1252'} />
        </dl>
        <p className="row-text">
          {plural(meta.projects, 'project')}, {plural(meta.activities, 'activity', 'activities')} and {plural(meta.links, 'link')}. Read and analysed in {summary.analysisMs} ms, loaded into the graph in {summary.loadMs} ms; the graph database started in {engineMs} ms.
        </p>
        {repairs.length > 0 && <p className="notice">Repaired while reading: {repairs.join(', ')}. The file had values holding tabs or line breaks, which shift a row’s fields if left alone.</p>}
        {meta.warnings.map((w) => (
          <p key={w} className="notice">
            {w}
          </p>
        ))}
        {meta.demo && <p className="notice">This is the NNB pilot: a fictional nuclear new build programme (the case study of the AACE 2026 paper RISK-4731), built by Kaleido for demonstration. No client data.</p>}
      </Section>
      <Section title="How it works">
        <p className="row-text">
          The XER is read in this browser tab and never uploaded. The critical path is worked out by Kaleido’s own CPM engine (P6 conventions: calendars to the minute, all four link types, lags on the scheduling option’s calendar, the eight constraint types, retained logic or progress override, level of effort and as late as possible). It is checked against 34 hand-worked test networks and against P6’s own stored dates.
        </p>
        <p className="row-text">
          The graph measures (betweenness centrality{summary.betweennessExact ? '' : ', estimated from a sample of 600 starts for a file this size'}, share of paths, logic depth, critical path drag) and the health checks are worked out alongside, then the whole schedule is loaded into Relate by Neo4j, an embedded graph database compiled to WebAssembly. Every view, table and detail here is a Cypher query against it, and so is everything Kal looks up.
        </p>
        <p className="row-text">
          The Monte Carlo simulation spreads each remaining duration over a triangular range, with part of the spread shared by every activity in an iteration. It models no risk events: it is a quick look, not a full schedule risk analysis.
        </p>
      </Section>
      <Section title="Privacy and terms">
        <p className="row-text">
          Your file stays in this browser; Kal sends data to OpenAI only when you switch it on. <a href="/privacy.html" target="_blank" rel="noopener">Privacy and terms</a>, provided by Kaleido Projects Ltd.
        </p>
      </Section>
      <Section title="Take it to Neo4j">
        <p className="row-text">
          Export for Neo4j (top right) gives a Cypher script that loads into Neo4j Browser, Aura or cypher-shell, with the same nodes, relationships and properties as here. The command-line tool <code>xer2neo4j</code> does the same from a terminal and can load straight into a database over Bolt.
        </p>
      </Section>
    </>
  );
}
