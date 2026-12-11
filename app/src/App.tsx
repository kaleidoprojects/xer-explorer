import { Fragment, useEffect, type CSSProperties, type ReactNode } from 'react';
import { Activity, Fullscreen, HeartPulse, Minimize, Network, RotateCcw, Table2 } from 'lucide-react';
import { DETAIL_FOLDED, useStore, type CentreTab } from './store';
import { TopBar } from './components/TopBar';
import { Landing } from './components/Landing';
import { ChatPanel } from './components/ChatPanel';
import { GraphPanel } from './components/GraphPanel';
import { DetailPanel } from './components/DetailPanel';
import { TablePanel } from './components/TablePanel';
import { SimPanel } from './components/SimPanel';
import { HealthPanel } from './components/HealthPanel';
import { KalIcon } from './components/KalIcon';
import './styles/tokens.css';
import './styles/app.css';
import './styles/xer.css';

const TABS: { key: CentreTab; label: string; icon: ReactNode }[] = [
  { key: 'graph', label: 'Graph', icon: <Network size={18} strokeWidth={1.75} aria-hidden="true" /> },
  { key: 'table', label: 'Table', icon: <Table2 size={18} strokeWidth={1.75} aria-hidden="true" /> },
  { key: 'simulation', label: 'Monte Carlo', icon: <Activity size={18} strokeWidth={1.75} aria-hidden="true" /> },
  { key: 'health', label: 'Health', icon: <HeartPulse size={18} strokeWidth={1.75} aria-hidden="true" /> },
];

export default function App() {
  const boot = useStore((s) => s.boot);
  const bootError = useStore((s) => s.bootError);
  const page = useStore((s) => s.page);
  const summary = useStore((s) => s.summary);
  const init = useStore((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const openMenus = () => [...document.querySelectorAll<HTMLDetailsElement>('details.menu[open]')];
    const onDown = (e: PointerEvent) => {
      for (const menu of openMenus()) if (!menu.contains(e.target as Node)) menu.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const menus = openMenus();
      for (const menu of menus) menu.open = false;
      if (!menus.length && useStore.getState().fullScreen) useStore.getState().setFullScreen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const fullScreen = useStore((s) => s.fullScreen) && page === 'workspace';

  return (
    <div className="app" data-full-screen={fullScreen || undefined}>
      {fullScreen ? <FullScreenBar /> : <TopBar />}
      {boot === 'loading' && (
        <div className="status-page" role="status">
          <div className="spinner" aria-hidden="true" />
          <h1>Starting the graph database in your browser</h1>
          <p>Relate, Neo4j’s embedded graph database, runs inside this tab: a few seconds the first time.</p>
        </div>
      )}
      {boot === 'error' && (
        <div className="status-page" role="alert">
          <h1>The explorer could not start</h1>
          <p>{bootError}</p>
          <button type="button" className="btn btn-primary" onClick={() => void init()}>
            Try again
          </button>
        </div>
      )}
      {boot === 'ready' && (page === 'landing' || !summary) && <Landing />}
      {boot === 'ready' && page === 'workspace' && summary && (
        <>
          {!fullScreen && <Ribbon />}
          <Workspace />
        </>
      )}
    </div>
  );
}

function FullScreenBar() {
  const setFullScreen = useStore((s) => s.setFullScreen);
  return (
    <div className="full-screen-bar">
      <button type="button" className="full-screen-exit" onClick={() => setFullScreen(false)} title="Show the top bar and the tools (Esc)">
        <Minimize size={14} strokeWidth={2} aria-hidden="true" />
        Exit full screen
        <kbd>Esc</kbd>
      </button>
    </div>
  );
}

function Ribbon() {
  const chatOpen = useStore((s) => s.chatOpen);
  const tab = useStore((s) => s.centreTab);
  const { toggleChat, setCentreTab, resetLayout, setFullScreen } = useStore.getState();
  return (
    <div className="ribbon" role="toolbar" aria-label="Tools">
      <button type="button" className="ribbon-btn" aria-pressed={chatOpen} onClick={toggleChat}>
        <KalIcon />
        Kal
      </button>
      {TABS.map((t) => (
        <Fragment key={t.key}>
          <span className="ribbon-sep" aria-hidden="true" />
          <button type="button" className="ribbon-btn" aria-pressed={tab === t.key} onClick={() => setCentreTab(t.key)}>
            {t.icon}
            {t.label}
          </button>
        </Fragment>
      ))}
      <button type="button" className="ribbon-reset" onClick={resetLayout}>
        <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
        Reset the layout
      </button>
      <span className="ribbon-sep" aria-hidden="true" />
      <button type="button" className="ribbon-full" onClick={() => setFullScreen(true)} title="Hide the top bar and the tools">
        <Fullscreen size={16} strokeWidth={1.75} aria-hidden="true" />
        Full screen
      </button>
    </div>
  );
}

function Workspace() {
  const chatOpen = useStore((s) => s.chatOpen);
  const tab = useStore((s) => s.centreTab);
  const detailCollapsed = useStore((s) => s.detailCollapsed);
  const chatWidth = useStore((s) => s.chatWidth);
  const detailWidth = useStore((s) => s.detailWidth);
  const columns: string[] = [];
  if (chatOpen) columns.push(`${chatWidth}px`);
  columns.push('minmax(0, 1fr)');
  columns.push(detailCollapsed ? `${DETAIL_FOLDED}px` : `${detailWidth}px`);
  // The graph stays mounted when another tab is in front, so it keeps its layout.
  return (
    <div className="workspace" style={{ gridTemplateColumns: columns.join(' ') } as CSSProperties}>
      {chatOpen && <ChatPanel />}
      <div className="centre">
        <div className="centre-body">
          <div className="centre-pane" data-hidden={tab !== 'graph' || undefined} inert={tab !== 'graph'}>
            <GraphPanel />
          </div>
          {tab === 'table' && (
            <div className="centre-pane">
              <TablePanel />
            </div>
          )}
          {tab === 'simulation' && (
            <div className="centre-pane">
              <SimPanel />
            </div>
          )}
          {tab === 'health' && (
            <div className="centre-pane">
              <HealthPanel />
            </div>
          )}
        </div>
      </div>
      <DetailPanel folded={detailCollapsed} />
    </div>
  );
}
