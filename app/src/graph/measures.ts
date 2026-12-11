// What the size of an activity shows. Each measure is a property the engine wrote onto the activities
// (the Monte Carlo ones once a simulation has run), so sizing needs no extra query. Items are sized against
// the largest of the same kind in the view.

export type SizeBy = 'none' | 'duration' | 'drag' | 'betweenness' | 'path_share' | 'urgency' | 'criticality' | 'sensitivity';

export const SIZE_OPTIONS: { key: SizeBy; label: string; hint: string; needsSim?: boolean }[] = [
  { key: 'drag', label: 'Critical path drag', hint: 'How many days the activity adds to its project’s finish. Only activities on the longest path have drag.' },
  { key: 'betweenness', label: 'Betweenness', hint: 'How many shortest logic routes pass through the activity: junctions where a delay spreads widely.' },
  { key: 'path_share', label: 'Share of logic paths', hint: 'The share of all start-to-finish logic paths that run through the activity.' },
  { key: 'duration', label: 'Remaining duration', hint: 'Working days still to run.' },
  { key: 'urgency', label: 'Lack of float', hint: 'The less total float, the larger: critical activities largest.' },
  { key: 'criticality', label: 'Criticality index', hint: 'The share of Monte Carlo iterations in which the activity drove the finish.', needsSim: true },
  { key: 'sensitivity', label: 'Sensitivity', hint: 'How strongly the activity’s duration moved the finish across the Monte Carlo iterations.', needsSim: true },
  { key: 'none', label: 'Same size', hint: 'Every activity the same size.' },
];

/** The value an activity is sized by, from its properties. */
export function measureOf(key: SizeBy, p: Record<string, unknown>): number | null {
  const n = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  switch (key) {
    case 'duration':
      return n(p.duration_days);
    case 'drag':
      return n(p.drag_days);
    case 'betweenness':
      return n(p.betweenness);
    case 'path_share':
      return n(p.path_share);
    case 'criticality':
      return n(p.criticality);
    case 'sensitivity': {
      const v = n(p.sensitivity);
      return v === null ? null : Math.max(0, v);
    }
    case 'urgency': {
      const tf = n(p.total_float_days);
      return tf === null ? null : 1 / (1 + Math.max(0, tf) / 10);
    }
    default:
      return null;
  }
}
