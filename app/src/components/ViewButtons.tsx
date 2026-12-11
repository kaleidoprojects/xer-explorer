import { useStore } from '../store';
import type { ViewKey } from '../graph/views';

const VIEWS: { key: ViewKey; label: string; title: string }[] = [
  { key: 'network', label: 'Network', title: 'The logic network: every activity that passes the filters, with its links' },
  { key: 'critical', label: 'Critical', title: 'The longest path and near-critical work (10 working days of float or less)' },
  { key: 'drivers', label: 'Driving path', title: 'Everything on a driving path into the picked activity, or into the project finish' },
  { key: 'hubs', label: 'Bottlenecks', title: 'The junctions of the logic (betweenness, share of paths) and the activities with most drag' },
  { key: 'answer', label: 'Answer', title: 'What Kal showed for the latest answer' },
];

/** The views of the graph. */
export function ViewButtons() {
  const view = useStore((s) => s.graphView);
  const answer = useStore((s) => s.answerView);
  const { setGraphView, traceDrivers } = useStore.getState();
  return (
    <div className="segmented" role="group" aria-label="View">
      {VIEWS.map((v) => (
        <button
          key={v.key}
          type="button"
          title={v.title}
          className={v.key === 'answer' ? 'seg-answer' : undefined}
          aria-pressed={view === v.key}
          disabled={v.key === 'answer' && !answer}
          onClick={() => (v.key === 'drivers' && view !== 'drivers' ? traceDrivers(null) : setGraphView(v.key))}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}
