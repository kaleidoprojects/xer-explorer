import { useStore, type CentreTab } from '../store';
import type { ViewKey } from '../graph/views';
import { KalIcon } from './KalIcon';

interface UseCase {
  title: string;
  text: string;
  question: string;
  /** The same thing without Kal: a graph view or a tab. */
  view?: ViewKey;
  tab?: CentreTab;
  showLabel: string;
}

export const USE_CASES: UseCase[] = [
  {
    title: 'What drives the finish?',
    text: 'Follow the driving links back from the project finish: the chain of work that sets the date, and the activities with the most drag on it.',
    question: 'What drives the project finish? Walk the driving path back and name the five activities with the most drag.',
    view: 'drivers',
    showLabel: 'Trace the driving path',
  },
  {
    title: 'Which paths could take over?',
    text: 'Near-critical work with little float: the paths that become critical after a small slip somewhere else.',
    question: 'Which near-critical paths could take over the critical path, and how much float protects each?',
    view: 'critical',
    showLabel: 'Show critical and near-critical',
  },
  {
    title: 'Where are the bottlenecks?',
    text: 'Junctions of the logic: high betweenness, a large share of all paths, or many predecessors merging, where delay spreads and merge bias bites.',
    question: 'Which activities are the bottlenecks of this schedule: high betweenness, a large share of logic paths, or many predecessors merging? Are any of them on the longest path?',
    view: 'hubs',
    showLabel: 'Show the bottlenecks',
  },
  {
    title: 'How likely is the plan date?',
    text: 'A Monte Carlo run on the remaining durations: the finish at P50 and P80, and which activities most often end up driving.',
    question: 'How likely is the planned finish? Run a simulation and tell me the P50 and P80 finish and which activities are most often critical.',
    tab: 'simulation',
    showLabel: 'Open the Monte Carlo',
  },
  {
    title: 'Is the logic sound?',
    text: 'The health checks: open ends, leads and lags, hard constraints, high float and duration, dangling ends, and whether the critical path test passes.',
    question: 'How healthy is the logic of this schedule? Name the checks that fail, why they matter, and the worst examples of each.',
    tab: 'health',
    showLabel: 'Open the health checks',
  },
  {
    title: 'Does it agree with P6?',
    text: 'The explorer works out the dates itself. Where its answer differs from what P6 stored, something in the file or its options is worth a look.',
    question: 'Does our critical-path calculation agree with the dates and float P6 stored in the file? Where not, which activities differ and what might explain it?',
    showLabel: '',
  },
];

export function UseCases({ compact = false }: { compact?: boolean }) {
  const summary = useStore((s) => s.summary);
  const kalAllowed = useStore((s) => s.kalAllowed);
  const { enter, traceDrivers, setGraphView, setCentreTab } = useStore.getState();
  const show = (u: UseCase) => {
    enter();
    if (u.view === 'drivers') traceDrivers(null);
    else if (u.view) setGraphView(u.view);
    if (u.tab) setCentreTab(u.tab);
  };
  return (
    <div className={compact ? 'use-cases use-cases-compact' : 'use-cases'}>
      {USE_CASES.map((u) => (
        <div key={u.title} className="use-case">
          <h3>{u.title}</h3>
          {!compact && <p>{u.text}</p>}
          <div className="use-case-actions">
            {summary && kalAllowed && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => enter(undefined, u.question)}>
                <KalIcon size={16} /> Ask Kal
              </button>
            )}
            {summary && u.showLabel && (
              <button type="button" className="btn btn-tertiary btn-sm" onClick={() => show(u)}>
                {u.showLabel}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
