// XER to Neo4j from the command line, with the same reading, CPM, graph measures and health checks as the
// browser explorer (../app/src/core). Needs Node 22.18 or later (it runs TypeScript as it is).
//
//   node xer2neo4j.ts schedule.xer                       writes schedule.cypher next to the file
//   node xer2neo4j.ts schedule.xer --json graph.json     the nodes and relationships as JSON as well
//   node xer2neo4j.ts schedule.xer --simulate 2000       adds a Monte Carlo run (criticality, P50/P80, ...)
//   node xer2neo4j.ts schedule.xer --bolt neo4j+s://xxxx.databases.neo4j.io --user neo4j
//                                                        loads into Neo4j or Aura; the password is read from
//                                                        the NEO4J_PASSWORD environment variable, never an argument
//   add --wipe to delete everything in the target database first (asked for explicitly, never by default).

import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyse } from '../app/src/core/analyse.ts';
import { simulationRows, toCypher, type GraphFile } from '../app/src/core/graph.ts';
import { DEFAULT_OPTIONS, simulate } from '../app/src/core/mcs.ts';
import { toDate } from '../app/src/core/calendar.ts';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? '') : null;
};
const file = args.find((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1].startsWith('--')));
if (!file) {
  console.error('usage: node xer2neo4j.ts <file.xer> [--cypher out.cypher] [--json out.json] [--simulate N] [--bolt URI --user NAME [--database NAME] [--wipe]]');
  process.exit(2);
}

const a = analyse(readFileSync(file), basename(file));
const graph: GraphFile = a.graph;
console.log(`${basename(file)}: ${a.schedule.activities.length} activities, ${a.schedule.links.length} links, data date ${graph.meta.data_date}, finish ${graph.meta.finish} (${a.ms} ms)`);
for (const w of a.schedule.warnings) console.log(`  note: ${w}`);
const failing = a.checks.filter((c) => !c.pass).map((c) => `${c.name} (${c.count})`);
console.log(`  health: ${a.checks.length - failing.length} of ${a.checks.length} checks pass${failing.length ? `; not: ${failing.join(', ')}` : ''}`);

let sim: ReturnType<typeof simulationRows> | null = null;
const iterations = flag('simulate');
if (iterations !== null) {
  const r = simulate(a.net, { ...DEFAULT_OPTIONS, iterations: Number(iterations) || 1000 });
  sim = simulationRows(a.schedule, r);
  console.log(`  simulation: ${r.options.iterations} iterations, P50 ${toDate(r.percentiles.P50)}, P80 ${toDate(r.percentiles.P80)}, chance of the plan ${Math.round(r.chanceOfPlan * 100)}% (${r.ms} ms)`);
  const byId = new Map(sim.activities.map((x) => [x.id, x]));
  for (const n of graph.nodes) if (n.label === 'Activity') Object.assign(n.props, byId.get(n.id) ?? {}, { id: undefined });
  const share = new Map(sim.links.map((l) => [`${l.from}>${l.to}`, l.driving_share]));
  for (const rel of graph.rels) if (rel.type === 'PRECEDES') rel.props.driving_share = share.get(`${rel.from}>${rel.to}`) ?? 0;
  const { id, ...props } = sim.node;
  graph.nodes.push({ id, label: 'Simulation', props });
}
for (const n of graph.nodes) delete (n.props as Record<string, unknown>).id;

const out = flag('cypher') || file.replace(/\.xer$/i, '') + '.cypher';
writeFileSync(out, toCypher(graph));
console.log(`  wrote ${out}`);
const json = flag('json');
if (json) {
  writeFileSync(json, JSON.stringify(graph));
  console.log(`  wrote ${json}`);
}

const bolt = flag('bolt');
if (bolt) {
  const password = process.env.NEO4J_PASSWORD;
  if (!password) {
    console.error('Set the NEO4J_PASSWORD environment variable to load into Neo4j.');
    process.exit(2);
  }
  const neo4j = (await import('neo4j-driver')).default;
  const driver = neo4j.driver(bolt, neo4j.auth.basic(flag('user') || 'neo4j', password));
  const session = driver.session({ database: flag('database') || undefined });
  try {
    if (args.includes('--wipe')) await session.run('MATCH (n) CALL (n) { DETACH DELETE n } IN TRANSACTIONS OF 5000 ROWS');
    const labels = [...new Set(graph.nodes.map((n) => n.label))];
    for (const l of labels) await session.run(`CREATE CONSTRAINT ${l.toLowerCase()}_id IF NOT EXISTS FOR (n:${l}) REQUIRE n.id IS UNIQUE`);
    for (const l of labels) {
      const rows = graph.nodes.filter((n) => n.label === l).map((n) => ({ ...n.props, id: n.id }));
      for (let i = 0; i < rows.length; i += 1000) await session.run(`UNWIND $rows AS row CREATE (n:${l}) SET n = row`, { rows: rows.slice(i, i + 1000) });
    }
    const labelOf = new Map(graph.nodes.map((n) => [n.id, n.label]));
    const groups = new Map<string, { from: string; to: string; props: Record<string, unknown> }[]>();
    for (const r of graph.rels) {
      const key = `${r.type}|${labelOf.get(r.from)}|${labelOf.get(r.to)}`;
      groups.set(key, [...(groups.get(key) ?? []), { from: r.from, to: r.to, props: r.props }]);
    }
    for (const [key, rows] of groups) {
      const [type, from, to] = key.split('|');
      for (let i = 0; i < rows.length; i += 1000)
        await session.run(`UNWIND $rows AS row MATCH (a:${from} {id: row.from}) MATCH (b:${to} {id: row.to}) CREATE (a)-[r:${type}]->(b) SET r = row.props`, { rows: rows.slice(i, i + 1000) });
    }
    console.log(`  loaded into ${bolt}: ${graph.nodes.length} nodes, ${graph.rels.length} relationships`);
  } finally {
    await session.close();
    await driver.close();
  }
}
