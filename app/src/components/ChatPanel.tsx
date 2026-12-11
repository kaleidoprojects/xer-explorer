import { useEffect, useRef, useState } from 'react';
import { ArrowUp, RotateCcw } from 'lucide-react';
import { useStore, type Turn } from '../store';
import { ResizeHandle } from './ResizeHandle';
import { KalIcon } from './KalIcon';
import { RichText } from './RichText';
import { UseCases } from './UseCases';
import { FilterBody } from './FilterPanel';
import { activeFilterCount } from '../graph/filters';

export const SUGGESTIONS = [
  'What drives the finish date, and what would most bring it in?',
  'Which activities are the biggest bottlenecks of the logic?',
  'Which near-critical activities have the least float, and what do they lead to?',
  'Where is the logic weakest, and which activities should a planner fix first?',
];

export function ChatPanel() {
  const turns = useStore((s) => s.turns);
  const asking = useStore((s) => s.asking);
  const ask = useStore((s) => s.ask);
  const newConversation = useStore((s) => s.newConversation);
  const tab = useStore((s) => s.leftTab);
  const filterCount = useStore((s) => activeFilterCount(s.filters));
  const setLeftTab = useStore((s) => s.setLeftTab);
  const kalAllowed = useStore((s) => s.kalAllowed);
  const allowKal = useStore((s) => s.allowKal);
  const [text, setText] = useState('');
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [turns]);

  const send = (q: string) => {
    if (!q.trim() || asking) return;
    void ask(q);
    setText('');
  };

  return (
    <aside className="chat" aria-label={tab === 'kal' ? 'Kal' : 'Filters'}>
      <div className="detail-head left-head">
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'kal'} onClick={() => setLeftTab('kal')}>
            <KalIcon /> Kal
          </button>
          <button type="button" role="tab" aria-selected={tab === 'filters'} onClick={() => setLeftTab('filters')}>
            Filters{filterCount > 0 && <span className="tab-count">{filterCount}</span>}
          </button>
        </div>
        {tab === 'kal' && turns.length > 0 && (
          <button type="button" className="btn btn-tertiary btn-sm" onClick={newConversation} disabled={asking}>
            <RotateCcw size={15} aria-hidden="true" /> New conversation
          </button>
        )}
      </div>
      {tab === 'filters' ? (
        <FilterBody />
      ) : (
        <>
      <div className="chat-scroll" ref={scroller}>
        {!kalAllowed && (
          <div className="consent">
            <h3>Kal is off for this file</h3>
            <p>
              Your schedule was read in this browser and has not been sent anywhere. To answer questions, Kal sends your question and the results of the queries it runs (activity names, dates, float) to the AI service Kaleido uses (OpenAI). Nothing is kept there.
            </p>
            <p>
              The graph, the table, the Monte Carlo and the health checks all work without Kal. See <a href="/privacy.html" target="_blank" rel="noopener">privacy and terms</a>.
            </p>
            <button type="button" className="btn btn-secondary" onClick={allowKal}>
              Let Kal read this schedule
            </button>
          </div>
        )}
        {kalAllowed && turns.length === 0 && (
          <>
            <p className="chat-intro">
              Ask about the schedule in plain words. Kal queries the graph in your browser, can run a Monte Carlo simulation, shows what it found on the graph, and says how it worked it out.
            </p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="suggestion" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
            <h3 className="chat-subhead">Planners’ questions</h3>
            <UseCases compact />
          </>
        )}
        {turns.map((t, i) => (
          <TurnView key={i} turn={t} live={asking && i === turns.length - 1} />
        ))}
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <div className="field">
          <label htmlFor="ask">Ask Kal</label>
          <input id="ask" value={text} maxLength={800} placeholder="e.g. What drives NIC-01-1140?" disabled={!kalAllowed} onChange={(e) => setText(e.target.value)} />
        </div>
        <button type="submit" className="icon-btn icon-btn-accent icon-btn-lg" aria-label="Ask" disabled={asking || !text.trim()}>
          <ArrowUp size={22} aria-hidden="true" />
        </button>
      </form>
        </>
      )}
      <ResizeHandle pane="chat" />
    </aside>
  );
}

function TurnView({ turn, live }: { turn: Turn; live: boolean }) {
  const setDetailTab = useStore((s) => s.setDetailTab);
  const showItems = useStore((s) => s.showItems);
  return (
    <>
      <div className="bubble bubble-user">{turn.question}</div>
      {turn.error ? (
        <div className="bubble bubble-error">{turn.error}</div>
      ) : (
        <div className="bubble bubble-reply" aria-live={live ? 'polite' : undefined}>
          {turn.answer ? (
            <RichText text={turn.answer} />
          ) : (
            <p className="working">
              <span className="dots" aria-hidden="true" />
              {turn.steps.length ? turn.steps[turn.steps.length - 1].label : 'Thinking about how to answer…'}
            </p>
          )}
          {(turn.steps.length > 0 || turn.view) && (
            <div className="bubble-actions">
              {turn.steps.length > 0 && (
                <button type="button" className="link-btn" onClick={() => setDetailTab('answer')}>
                  How this was worked out ({turn.steps.length} {turn.steps.length === 1 ? 'step' : 'steps'})
                </button>
              )}
              {turn.view && !live && (
                <button type="button" className="link-btn" onClick={() => void showItems(turn.view!.ids, turn.view!.title)}>
                  Show on the graph
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
