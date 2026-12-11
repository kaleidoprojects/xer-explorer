// How the graph rows become a Relate graph: one UNWIND per label and per relationship type, in batches.
// The Neo4j Cypher export (core/graph.ts toCypher) and the command-line loader use the same shape.

import type { GraphFile } from '../core/graph.ts';

const BATCH = 500;

export function buildLoadPlan(file: GraphFile): { cypher: string; params?: Record<string, unknown> }[] {
  const steps: { cypher: string; params?: Record<string, unknown> }[] = [];
  const byLabel = new Map<string, { id: string; props: Record<string, unknown> }[]>();
  const labelOf = new Map<string, string>();
  for (const n of file.nodes) {
    labelOf.set(n.id, n.label);
    if (!byLabel.has(n.label)) byLabel.set(n.label, []);
    byLabel.get(n.label)!.push({ id: n.id, props: n.props });
  }
  for (const label of byLabel.keys()) steps.push({ cypher: `CREATE INDEX ${label}_id IF NOT EXISTS FOR (n:${label}) ON (n.id)` });
  for (const [label, rows] of byLabel)
    for (let i = 0; i < rows.length; i += BATCH)
      steps.push({ cypher: `UNWIND $rows AS row CREATE (n:${label}) SET n = row.props, n.id = row.id`, params: { rows: rows.slice(i, i + BATCH) } });
  const byType = new Map<string, { from: string; to: string; props: Record<string, unknown> }[]>();
  for (const r of file.rels) {
    const key = `${r.type}|${labelOf.get(r.from)}|${labelOf.get(r.to)}`;
    if (!byType.has(key)) byType.set(key, []);
    byType.get(key)!.push({ from: r.from, to: r.to, props: r.props });
  }
  for (const [key, rows] of byType) {
    const [type, a, b] = key.split('|');
    if (a === 'undefined' || b === 'undefined') continue;
    for (let i = 0; i < rows.length; i += BATCH)
      steps.push({
        cypher: `UNWIND $rows AS row MATCH (a:${a} {id: row.from}) MATCH (b:${b} {id: row.to}) CREATE (a)-[r:${type}]->(b) SET r = row.props`,
        params: { rows: rows.slice(i, i + BATCH) },
      });
  }
  steps.push({ cypher: 'CREATE FULLTEXT INDEX activity_text IF NOT EXISTS FOR (a:Activity) ON EACH [a.name, a.code, a.wbs]' });
  return steps;
}
