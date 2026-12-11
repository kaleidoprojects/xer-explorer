<p align="center">
  <img src="docs/images/icon.png" width="96" height="96" alt="XER Explorer icon">
</p>

<h1 align="center">XER Explorer</h1>

<p align="center">
  <strong>Open a Primavera P6 schedule as a graph, and see what really drives it.</strong><br>
  Critical path, bottlenecks, health checks and Monte Carlo, all in your browser with Relate. The file never leaves your machine.
</p>

<p align="center">
  <a href="https://xer.kaleidoprojects.co.uk"><img alt="Live demo" src="https://img.shields.io/badge/live%20demo-xer.kaleidoprojects.co.uk-263a95"></a>
  <a href="https://xer.kaleidoprojects.co.uk/media/xer-explorer-demo.mp4"><img alt="Watch the 90-second video" src="https://img.shields.io/badge/video-90%20seconds-9860a7"></a>
  <img alt="Built on Relate" src="https://img.shields.io/badge/built%20on-Relate-0a6190">
  <img alt="Exports to Neo4j" src="https://img.shields.io/badge/exports%20to-Neo4j%20%26%20Aura-0a6190">
  <a href="LICENSE"><img alt="Licence: PolyForm Noncommercial 1.0.0" src="https://img.shields.io/badge/licence-PolyForm%20Noncommercial%201.0.0-4a5070"></a>
</p>

<p align="center">
  <a href="https://xer.kaleidoprojects.co.uk/media/xer-explorer-demo.mp4"><img src="docs/images/banner.png" width="820" alt="XER Explorer: click to watch the 90-second demo"></a><br>
  <sub>Click the image to watch the 90-second demo, or <a href="https://xer.kaleidoprojects.co.uk">open the live explorer</a>.</sub>
</p>

The file is read in the browser tab and never uploaded. The explorer works out the critical path the way P6 does, measures the logic as a graph, checks its health and can run a Monte Carlo simulation, then loads the whole schedule into Relate (Neo4j's embedded graph database, compiled to WebAssembly) in the same tab. Every view, table and detail is a Cypher query against it. Kal, Kaleido's assistant, can query the graph and run simulations for you; it is off for your own files until you switch it on, because it sends questions and query results to the AI service.

The same graph exports to Neo4j as a Cypher script, or loads into Neo4j or Aura from the command line.

## Try it

- **Live:** https://xer.kaleidoprojects.co.uk. Press *Open the demonstration* (a fictional nuclear new build programme, 262 activities), or drop in an XER of your own. Nothing is uploaded.
- **On your machine** (Node 22.18 or later): no account and no API key needed for anything except Kal.

```
git clone https://github.com/kaleidoprojects/xer-explorer
cd xer-explorer/app
npm install
npm run dev            # http://localhost:5173: open the demonstration, or your own XER
npm test               # 42 tests: the CPM against 34 hand-worked networks, whole files, the analysis
```

- **Kal, the AI assistant (optional, needs your own key).** Provider: OpenAI, model `gpt-5.4`, through the Responses API (`app/functions/api/agent.ts`). Copy `app/.dev.vars.example` to `app/.dev.vars`, put your key in it, then run `npm run pages:dev` and open http://localhost:8791. The key stays on the server side (a Cloudflare Pages Function); the page never sees it. Everything else works without it.

## Why

Planners and schedule risk analysts get a P6 schedule as an XER file and need to know what really drives the finish, where the logic is weak and how likely the dates are. The answers are graph questions (driving paths, junctions, knock-on), but a schedule tool shows bars, not a network. The XER Explorer puts the whole schedule, and what is worked out about it, into a graph you can see, filter, query in Cypher, ask in plain words, and take to Neo4j.

## Screenshots

| | |
|---|---|
| ![The logic network: critical work in red, sized by critical path drag](docs/images/network.png) | ![The driving path into the finish, drawn on a timeline](docs/images/driving-path.png) |
| **The logic network.** Critical work is red, sized by the days it adds to the finish. | **The driving path.** Everything that sets the finish date, on a timeline. |
| ![Monte Carlo: finish dates at each confidence level](docs/images/monte-carlo.png) | ![Schedule health checks after the DCMA 14-point assessment](docs/images/health.png) |
| **Monte Carlo.** P50 and P80 finish, criticality and sensitivity, in the browser. | **Health checks.** After the DCMA 14-point assessment, each listing what it flags. |
| ![Bottlenecks: betweenness and path share](docs/images/bottlenecks.png) | ![Kal answers in plain words and shows its steps](docs/images/kal.png) |
| **Bottlenecks.** Betweenness and share of paths find where delay spreads. | **Kal.** Plain answers, drawn on the graph, with every step and its Cypher. |

## What it works out

| | How |
|---|---|
| Critical path | Kaleido's own CPM engine, in TypeScript (P6 conventions): working time to the minute on each activity's calendar, FS/SS/FF/SF with lags on the calendar the scheduling option names, the eight constraint types, retained logic or progress override, data date, must-finish date, level of effort, WBS summary, as late as possible. Total and free float, driving links, the longest path. |
| Checked | Against 34 hand-worked networks (our synthetic test kit, one CPM feature each: all pass, including progress override where MPXJ differs), and against the dates and float P6 stored in the file (the NNB pilot: every one of 262 activities matches). Each activity carries `matches_p6`. |
| Critical path drag | The days each longest-path activity adds to its project's finish: the plan is rescheduled with the activity at zero duration. |
| Betweenness centrality | Brandes' algorithm on the directed logic, normalised to the largest (exact to 3,000 activities, then estimated from 600 sampled starts). |
| Share of logic paths | The share of all start-to-finish paths through each activity (path counting on the DAG, in logs). |
| Logic depth | Topological level from the start of the logic. |
| Health checks | After the DCMA 14-point assessment: missing logic, leads, lags, links other than FS, hard constraints, high float, negative float, high duration, invalid dates, resources, dangling ends, the critical path test. (Missed tasks, CPLI and BEI need a baseline and are left out.) |
| Monte Carlo | Triangular durations (the file's own three-point estimates from user-defined fields where present, else a preset spread), part of each spread shared by all activities in an iteration, seeded. Finish at P5 to P95, chance of the plan date, criticality index, sensitivity, finish P50/P80 per activity, driving share per link. 1,000 iterations of the NNB pilot take about 0.2 s. No risk events: it is a quick look, not a full schedule risk analysis. |

## The graph

```
(:Project)<-[:PART_OF]-(:WBS)<-[:PART_OF]-(:WBS)<-[:IN]-(:Activity)
(:Activity)-[:PRECEDES {type, lag_days, driving, slack_days, driving_share}]->(:Activity)
(:Activity)-[:USES]->(:Calendar)
(:Activity)-[:ASSIGNED {target_qty, remaining_qty, target_cost}]->(:Resource)
(:Activity)-[:CODED]->(:CodeValue)-[:OF_TYPE]->(:CodeType)
(:Activity)-[:FLAGGED]->(:Check)
(:Simulation)   after a Monte Carlo run
```

Activities carry their dates (ours and P6's), float, `critical`, `longest_path`, `drag_days`, `betweenness`, `path_share`, `level`, `flags`, any three-point estimate, and after a simulation `criticality`, `sensitivity`, `finish_p50`, `finish_p80`. Dates are `YYYY-MM-DD` text; durations and float are working days on the activity's calendar. The full schema, as Kal sees it, is in `app/server/prompt.ts`.

Some questions in Cypher:

```cypher
// What drives the finish: every activity on a driving path into it
MATCH (x:Activity)-[:PRECEDES*1..80 {driving: true}]->(f:Activity {id: 'NIC-MS-9990'}) RETURN DISTINCT x.id, x.name, x.drag_days ORDER BY x.drag_days DESC

// Bottlenecks on the longest path
MATCH (a:Activity) WHERE a.longest_path RETURN a.id, a.name, a.betweenness, a.path_share, a.preds ORDER BY a.betweenness DESC LIMIT 10

// Near-critical work that could take over (after a simulation)
MATCH (a:Activity) WHERE NOT a.longest_path AND a.criticality >= 0.2 RETURN a.id, a.name, a.total_float_days, a.criticality ORDER BY a.criticality DESC
```

## To Neo4j

In the app, *Export for Neo4j* gives a Cypher script that loads into an empty Neo4j or Aura database (Neo4j Browser, or `cypher-shell -f`), with the Monte Carlo results if you ran one. The same script also loads into a Relate store.

### From the command line

```
cd cli
npm install
node xer2neo4j.ts schedule.xer                       # writes schedule.cypher
node xer2neo4j.ts schedule.xer --simulate 2000 --json graph.json
NEO4J_PASSWORD=... node xer2neo4j.ts schedule.xer --bolt neo4j+s://<id>.databases.neo4j.io --user neo4j
```

The CLI uses the same code as the browser (`app/src/core`); it needs Node 22.18 or later, which runs TypeScript as it is. `--wipe` empties the target database first, and only when asked.

## Layout

```
app/src/core/      XER reader, calendars, schedule model, CPM, measures, health checks, Monte Carlo, graph rows and Cypher export
app/src/graph/     the engine worker (analysis + Relate), views, filters, styles
app/src/components the page: Kal, filters, graph, table, Monte Carlo, health, details
app/server, app/functions   Kal's instructions and the /api/agent function (OpenAI Responses API)
app/test/          node --test suites
cli/               xer2neo4j
fixtures/          synthetic test files (see fixtures/PROVENANCE.md)
```

## How it uses Relate

**Mode: in memory.** Relate runs in memory, in WebAssembly in the browser. A P6 schedule is often confidential, so the file is read and analysed in the page: nothing is written to disk or sent to a server, and closing the tab removes it.

**Saved store: [`data/nnb-pilot.rl`](data/nnb-pilot.rl).** Because the in-memory graph disappears when the tab closes, the demonstration graph is also saved as a single-file Relate store: the fictional NNB programme, 337 nodes and 2,286 relationships, with a 1,000-run Monte Carlo written back onto the activities. Open it without the app:

```sh
relate query --database data/nnb-pilot.rl --read-only \
  "MATCH (a:Activity) WHERE a.longest_path RETURN a.id, a.name, a.drag_days ORDER BY a.early_start"

relate serve --database data/nnb-pilot.rl --mcp stdio --read-only   # the same graph for an AI agent, over MCP
```

It is rebuilt from the XER with the CLI and `scripts/build_store.py` (Python `relate-db` 1.2.0); `data/nnb-pilot.cypher` is the same graph as a Cypher script.

- **Embedded, in the browser.** Relate compiled to WebAssembly (`@relate/relate-wasm`) runs in a Web Worker next to the analysis. Each file opened gets a fresh graph, loaded with batched `UNWIND ... CREATE` statements (`app/src/graph/load.ts`).
- **Connected context.** Every view, the table, the details pane, the filters and everything Kal looks up is a Cypher query against that graph, shown under the graph ("The Cypher behind this view"). The driving path is a variable-length traversal with the filter in the pattern (`(x)-[:PRECEDES*1..80 {driving: true}]->(t)`); filters use `EXISTS {}` subqueries; activity search uses Relate's full-text index.
- **The agent.** Kal plans each step with an LLM; its tools run in the page against Relate: read-only Cypher (writes are refused), full-text search, a Monte Carlo run that writes its results back onto the graph, and showing items on the graph.
- **Out to Neo4j.** The same nodes and relationships export as a Cypher script, or load over Bolt with the CLI (`neo4j-driver`).

## What we reused, and how it was built

This project was started on 5 December 2026. It reuses our own earlier code, adapted:

- the critical-path engine and calendar arithmetic are ported to TypeScript from our own earlier scheduling engine, as are its approach to repairing malformed XER files and its synthetic test networks (`fixtures/`);
- the page layout, graph panel and force layout come from Kaleido's earlier graph apps (DocWeave, CERN and the Risk Index).

Third-party: Relate (Apache-2.0), React, Cytoscape.js, d3-force, zustand, lucide icons, Vite, Cloudflare Pages Functions, neo4j-driver, the Poppins font (SIL OFL), OpenAI for Kal.

**AI-assisted development.** Built with Claude Code (Anthropic), working with the author: the engine, the app and the tests were written with it, and checked against hand-worked answers and P6's own dates.

Relate and Neo4j are trademarks of Neo4j, Inc. This project is not endorsed by Neo4j.

## Privacy

The schedule file is read in the browser and never uploaded. Kal sends questions and query results to OpenAI only when the user switches it on for their file. No cookies, no analytics. The full notice is at [/privacy.html](https://xer.kaleidoprojects.co.uk/privacy.html) (`app/public/privacy.html`).

## Licence

[PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0): free to use, change and share for any non-commercial purpose (personal use, research, evaluation, education, charities, public bodies). Commercial use needs a licence from Kaleido: [contact us](https://kaleidoprojects.co.uk/contact). See `LICENSE`.

## Data

The demonstration schedule is Kaleido's NNB pilot: a fictional nuclear new build programme (the case study of the AACE 2026 paper RISK-4731). Every file in this repository is synthetic; see `fixtures/PROVENANCE.md`. Never commit a client schedule.
