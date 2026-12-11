import { useRef, useState } from 'react';
import { Activity, FileUp, GitBranch, HeartPulse, Lock, Network, Route, Share2 } from 'lucide-react';
import { useStore } from '../store';
import { UseCases } from './UseCases';

const WHAT: { icon: typeof Route; title: string; text: string }[] = [
  { icon: Route, title: 'Critical path, checked against P6', text: 'Kaleido’s own CPM engine, running in your browser: early and late dates, total and free float, driving links and the longest path, compared with the dates P6 stored in the file.' },
  { icon: GitBranch, title: 'Critical path drag', text: 'How many days each longest-path activity adds to the finish: the plan is rescheduled with each at zero. Shorten the biggest first.' },
  { icon: Share2, title: 'Betweenness and path share', text: 'Graph measures of the logic: the junctions most logic routes pass through, and the share of all start-to-finish paths each activity carries.' },
  { icon: Activity, title: 'Monte Carlo in the tab', text: 'Thousands of iterations in a second or two: finish at P50 and P80, criticality index, sensitivity, and how often each link drives.' },
  { icon: HeartPulse, title: 'Health checks', text: 'After the DCMA 14-point assessment: missing logic, leads, lags, hard constraints, high float and duration, dangling ends, the critical path test.' },
  { icon: Network, title: 'To Neo4j', text: 'Export a Cypher script for Neo4j Browser or Aura, or load straight into Neo4j from the command line. Kal can ask the graph for you.' },
];

export function Landing() {
  const opening = useStore((s) => s.opening);
  const openError = useStore((s) => s.openError);
  const summary = useStore((s) => s.summary);
  const { openFile, openDemo, enter } = useStore.getState();
  const fileRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <main className="landing">
      <div className="landing-intro">
        <div className="hero">
          <div className="hero-text">
            <img className="hero-icon" src="/brand/xer-icon.svg" alt="XER Explorer" width={64} height={64} />
            <h1>Open a Primavera P6 schedule as a graph, and see what really drives it</h1>
            <p>
              Drop in an XER file. The explorer reads it, works out the critical path the way P6 does, measures the logic as a graph, checks its health and can run a Monte Carlo simulation, then loads the whole schedule into a graph database you can query, ask Kal about, or export to Neo4j.
            </p>
            <p className="hero-small">
              <Lock size={14} aria-hidden="true" /> Your file is read in this browser tab and is not uploaded. Kal, the assistant, stays off for your own files until you switch it on.
            </p>
          </div>
        </div>
      </div>

      <section className="landing-video" aria-labelledby="video-heading">
        <h2 id="video-heading">See it in 90 seconds</h2>
        <video controls preload="metadata" playsInline poster="/media/xer-explorer-demo-poster.jpg" width={1280} height={720}>
          <source src="/media/xer-explorer-demo.mp4" type="video/mp4" />
          Your browser cannot play this video. <a href="/media/xer-explorer-demo.mp4">Download it</a> instead.
        </video>
      </section>

      <div className="landing-columns">
        <section>
          <h2>Open a schedule</h2>
          <div
            className="dropzone"
            data-over={over || undefined}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void openFile(f);
            }}
          >
            <FileUp size={28} aria-hidden="true" />
            <p>
              <strong>Drop an XER file here</strong>
              <span>or</span>
            </p>
            <button type="button" className="btn btn-primary" disabled={opening} onClick={() => fileRef.current?.click()}>
              Choose a file
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".xer,.XER"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void openFile(f);
                e.target.value = '';
              }}
            />
            {opening && <p className="muted" role="status">Reading and analysing…</p>}
            {openError && (
              <p className="dropzone-error" role="alert">
                {openError}
              </p>
            )}
          </div>
          <div className="demo-card">
            <div>
              <h3>No file to hand?</h3>
              <p>Open the NNB pilot: a fictional nuclear new build programme of 262 activities and 371 links, built by Kaleido for demonstration.</p>
            </div>
            <button type="button" className="btn btn-secondary" disabled={opening} onClick={() => void openDemo()}>
              Open the demonstration
            </button>
          </div>
          {summary && (
            <button type="button" className="link-btn" onClick={() => enter()}>
              Back to {summary.meta.name}
            </button>
          )}
        </section>
        <section>
          <h2>What it works out</h2>
          <div className="what-grid">
            {WHAT.map(({ icon: Icon, title, text }) => (
              <div key={title} className="what-card">
                <Icon size={20} aria-hidden="true" />
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="landing-usecases">
        <h2>Questions it answers</h2>
        <p className="muted">Open a schedule first; each of these then runs on it, with Kal or straight on the graph.</p>
        <UseCases />
      </section>

      <footer className="landing-foot">
        <span>© 2026 Kaleido Projects Ltd</span>
        <a href="/privacy.html">Privacy and terms</a>
        <a href="https://github.com/kaleidoprojects/xer-explorer" target="_blank" rel="noopener">
          Source on GitHub
        </a>
        <a href="https://kaleidoprojects.co.uk" target="_blank" rel="noopener">
          kaleidoprojects.co.uk
        </a>
      </footer>
    </main>
  );
}
