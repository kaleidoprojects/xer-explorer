import { ChevronDown, Database, Download, FileUp } from 'lucide-react';
import { useRef } from 'react';
import { useStore } from '../store';

export function TopBar() {
  const summary = useStore((s) => s.summary);
  const page = useStore((s) => s.page);
  const opening = useStore((s) => s.opening);
  const { goHome, openFile, download } = useStore.getState();
  const fileRef = useRef<HTMLInputElement>(null);
  const meta = summary?.meta;
  return (
    <header className="topbar">
      <span className="brand">
        <a href="https://kaleidoprojects.co.uk" target="_blank" rel="noopener" title="Kaleido (opens in a new tab)">
          <img className="kaleido-logo" src="/brand/kaleido-logo.svg" alt="Kaleido" />
        </a>
        <button type="button" className="wordmark wordmark-btn" onClick={goHome} title="Back to the start">
          <img className="xer-icon" src="/brand/xer-icon.svg" alt="" width={32} height={32} />
          XER <span>Explorer</span>
        </button>
      </span>
      {meta && page === 'workspace' && (
        <>
          <span className="project" title={meta.name}>
            {meta.name}
          </span>
          {meta.demo ? (
            <span className="badge badge-fictional" title="A fictional programme, built for demonstration">
              Fictional data
            </span>
          ) : (
            <span className="badge badge-local" title="The file was read in this browser and has not been sent anywhere">
              Read in your browser only
            </span>
          )}
        </>
      )}
      <span className="topbar-end">
        {meta && page === 'workspace' && (
          <span className="engine" title="The graph database runs inside this browser tab">
            <Database size={16} aria-hidden="true" />
            Relate · {meta.activities.toLocaleString('en-GB')} activities, {meta.links.toLocaleString('en-GB')} links
          </span>
        )}
        {meta && page === 'workspace' && (
          <details className="menu">
            <summary className="btn btn-secondary btn-sm">
              <Download size={16} aria-hidden="true" /> Export for Neo4j <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="menu-panel menu-wide">
              <button type="button" className="menu-item" onClick={() => void download('cypher')}>
                <strong>Cypher script (.cypher)</strong>
                <small>Paste or drag into Neo4j Browser or Aura, or run with cypher-shell. Includes the Monte Carlo results if you have run one.</small>
              </button>
              <button type="button" className="menu-item" onClick={() => void download('json')}>
                <strong>Graph as JSON</strong>
                <small>Every node and relationship with its properties, for your own loader.</small>
              </button>
            </div>
          </details>
        )}
        <button type="button" className="btn btn-primary btn-sm" disabled={opening} onClick={() => fileRef.current?.click()}>
          <FileUp size={16} aria-hidden="true" /> Open an XER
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
      </span>
    </header>
  );
}
