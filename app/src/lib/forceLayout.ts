// A live force layout for the Whole estate and Answer views.
//
// Nodes repel each other like magnets, links pull connected items together, and
// the simulation keeps running: the graph spreads out from the centre, then drifts
// gently. Dragging a node pulls its neighbours along. Cytoscape still draws
// everything; d3-force only supplies the positions.

import type { Core, EventObject } from 'cytoscape';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';

interface SimNode extends SimulationNodeDatum {
  id: string;
  small: boolean;
  /** The item a view has been narrowed to: everything else hangs from it, so it is given room for its name. */
  hub: boolean;
  /** How much larger than usual the item is drawn (sizes by volume); larger items keep a larger clear zone. */
  vol: number;
  phase: number;
  period: number;
}

export interface LiveLayout {
  stop: () => void;
  /** True while nodes are easing into place. The view must not be re-fitted to them until they arrive. */
  isMoving: () => boolean;
  /** The magnet. On: forces are live. Off: nodes stay exactly where they are put. */
  setActive: (on: boolean) => void;
  /** Run something (a fit) as if every node had already arrived. Nodes carry on easing in afterwards. */
  withSettled: (fn: () => void) => void;
  /**
   * The panel has changed shape (a side pane was opened, closed or dragged). With the magnet on, the
   * nodes re-settle to fill the new shape and ease across; returns true if they are doing so, and
   * the view should then be fitted with `withSettled`. With the magnet off nothing moves.
   */
  reshape: (area: { w: number; h: number }) => boolean;
  /**
   * Spread the graph out (more than 1) or pack it again (1). The nodes ease to their new places about
   * the centre of the graph. Returns true if they are moving.
   */
  setSpread: (k: number) => boolean;
}

export interface LiveLayoutOptions {
  /** Whether the forces start switched on (the magnet). */
  active: boolean;
  /** The screen space the nodes will be fitted into, in pixels. The layout settles to this shape. */
  area: { w: number; h: number };
  /** Give each dot room for a name beside its neighbours. For a view where every dot matters. */
  roomyDots?: boolean;
  /** How far apart everything is kept: 1 packs the graph to fit its panel, more spreads it out. */
  spread?: number;
  /**
   * How well a settled layout would read, given where each node would be drawn: higher is better.
   * The forces start from a random scatter and some scatters settle better than others, so a few
   * are tried out of sight and the best is kept.
   */
  rate?: (at: (id: string) => { x: number; y: number }) => number;
  /** Called once, with every node at its settled position, so the view can be fitted before anything moves. */
  onReady: () => void;
}

// The forces are the CERN tool's (tools/CERN, useNetworkGraph.ts): links, repulsion, a clear zone
// around every node and a pull to the centre. The strengths are not CERN's. CERN writes each name
// inside its node and opens at a fixed zoom, so only the gap between circles matters. DocWeave
// fits the whole graph to its panel and writes each name under its icon, so what matters is how
// evenly the nodes fill the panel: a long chain that stretches the outline, or a tight knot of
// well-cited documents, costs every other node its space on screen.
//
// So a firm pull to the centre packs the graph, and the clear zone around each node, not the
// link length, sets the spacing.
const LINK_DISTANCE = 240;
const CHARGE = -800;
const COLLIDE_RADIUS = 100;
/** The clear zone around a node drawn as a dot. The vertical squeeze (STRETCH) brings dots closer
 *  on screen than this, so it is sized to keep a 24-unit dot clear of its neighbours above and below. */
const SMALL_COLLIDE_RADIUS = 27;
/** The same for a dot that is to carry a short name underneath. */
const NAMED_DOT_COLLIDE_RADIUS = 46;
const HUB_COLLIDE_RADIUS = 170;
const CENTRE_PULL = 0.1;

// Spread out (the magnet): the original CERN tool's own forces (tools/CERN/client, useNetworkGraph.ts),
// not the packed ones above made larger. Long links, strong repulsion and only a faint pull to the
// centre, so clusters fan out and well-linked items push each other apart, as they did there.
const CERN_LINK_DISTANCE = 500;
const CERN_CHARGE = -1500;
const CERN_COLLIDE_RADIUS = 85;
const CERN_CENTRE_PULL = 0.015;
/** Dots are many and small: the same idea at a smaller scale, so they fan out without flinging the graph apart. */
const CERN_SMALL = { link: 320, charge: -1000, collide: 2 };
/** Spreading out runs on screen, from a full restart, as CERN's did: you see the nodes push apart. */
const SPREAD_ALPHA = 1;
/** A node with its name underneath is wider than it is tall, so nodes are kept further apart
 *  sideways than up and down. The forces run in a space stretched vertically by this much: the
 *  round clear zone there is a wide oval on screen. */
const STRETCH = 1.6;
/** How much firmer the pull may be on one axis than the other, to shape the outline to the panel. */
const MAX_SHAPING = 9;
const DRAG_ALPHA = 0.3; // CERN: 0.3, so dragging re-energises the whole graph
const MAGNET_ALPHA = 0.3; // CERN: switching the forces on restarts the simulation at 0.3

/** CERN's graph comes to rest. DocWeave keeps a faint sway so it reads as live. Zero under reduced motion. */
const AMBIENT_ALPHA = 0.006;
const DRIFT = 0.03;

// Opening. Letting the forces sort out a random scatter on screen makes the graph lurch, and
// re-fitting the view while it does so makes it worse. So the layout is settled out of sight,
// the view is fitted once to where things will end up, and the nodes then ease outwards into place.
const SETTLE_TICKS = 320;
const RESETTLE_TICKS = 240;
/** How many random scatters to settle and compare, how long that may take in all, and the largest graph it is done for. */
const TRIES = 10;
const TRIES_BUDGET_MS = 250;
const TRIES_MAX_NODES = 150;
const UNFOLD_MS = 1100;
const UNFOLD_FROM = 0.4; // nodes start at 40% of their final distance from the centre

// When the panel changes shape the same thing happens in miniature: settle out of sight from
// where the nodes are, fit once, ease across.
const RESHAPE_THRESHOLD = 0.08; // ignore changes in proportion smaller than about 8%
const RESHAPE_ALPHA = 0.5;
const RESHAPE_MS = 600;

interface Point {
  x: number;
  y: number;
}

export function startLiveLayout(cy: Core, opts: LiveLayoutOptions): LiveLayout {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ambient = calm ? 0 : AMBIENT_ALPHA;
  let active = opts.active;

  // Like CERN, the forces start from a random scatter; here that happens before anything is drawn.
  const SCATTER = 600;
  const nodes: SimNode[] = cy.nodes().map((n) => ({
    id: n.id(),
    small: n.hasClass('small'),
    hub: n.hasClass('hub'),
    vol: Number(n.data('vol') ?? 1) || 1,
    x: (Math.random() - 0.5) * SCATTER,
    y: (Math.random() - 0.5) * SCATTER,
    phase: Math.random() * Math.PI * 2,
    period: 5000 + Math.random() * 4000,
  }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links: SimulationLinkDatum<SimNode>[] = cy.edges().map((e) => ({
    source: byId.get(e.source().id())!,
    target: byId.get(e.target().id())!,
  }));
  const isSmallLink = (l: SimulationLinkDatum<SimNode>) => (l.source as SimNode).small || (l.target as SimNode).small;

  // Shape the outline to the panel. Packed nodes settle into an oval whose proportions follow the
  // pull on each axis, so pull harder across the panel's short side. `outline` is width over
  // height in the stretched space the forces run in.
  // How far apart everything is kept. 1 packs the graph to fit its panel; more than 1 is spread out, with CERN's own forces.
  let spread = opts.spread ?? 1;
  const loose = () => spread > 1;
  let areaW = 0;
  let areaH = 0;
  let outline = 1;
  const pullX = forceX<SimNode>(0);
  const pullY = forceY<SimNode>(0);
  const shapeTo = (area: { w: number; h: number }) => {
    areaW = Math.max(area.w, 200);
    areaH = Math.max(area.h, 150);
    outline = areaW / areaH / STRETCH;
    const shaping = Math.min(MAX_SHAPING, Math.max(outline, 1 / outline) ** 2);
    const pull = loose() ? CERN_CENTRE_PULL : CENTRE_PULL;
    pullX.strength(outline >= 1 ? pull : pull * shaping);
    pullY.strength(outline >= 1 ? pull * shaping : pull);
  };
  shapeTo(opts.area);
  /** The zoom at which a layout of this width and height (in the stretched space) fits the panel. */
  const fitZoom = (w: number, h: number) => Math.min(areaW / Math.max(w, 1), areaH / Math.max(h / STRETCH, 1));

  /** A slow, smooth sway for each node, so the settled graph is never quite still. */
  const drift = () => {
    if (calm) return;
    const now = performance.now();
    for (const n of nodes) {
      if (n.fx != null) continue;
      const t = (now / n.period) * Math.PI * 2 + n.phase;
      n.vx = (n.vx ?? 0) + Math.cos(t) * DRIFT;
      n.vy = (n.vy ?? 0) + Math.sin(t * 0.8) * DRIFT;
    }
  };

  const linkDistance = (l: SimulationLinkDatum<SimNode>) => (loose() ? (isSmallLink(l) ? CERN_SMALL.link : CERN_LINK_DISTANCE) : isSmallLink(l) ? 60 : LINK_DISTANCE);
  const chargeOf = (n: SimNode) => (loose() ? (n.small ? CERN_SMALL.charge : CERN_CHARGE) : n.small ? -120 : CHARGE);
  // An item drawn larger than usual keeps its neighbours further off by however much its half-width grows
  // (icons are at most 110 units across, dots 24); a smaller one keeps the usual zone, which its name needs anyway.
  const growth = (n: SimNode) => Math.max(0, n.vol - 1) * (n.small ? 12 : 55);
  const dotZone = () => (opts.roomyDots ? NAMED_DOT_COLLIDE_RADIUS : SMALL_COLLIDE_RADIUS);
  const clearZone = (n: SimNode) =>
    (n.small ? dotZone() * (loose() ? CERN_SMALL.collide : 1) : n.hub ? HUB_COLLIDE_RADIUS : loose() ? CERN_COLLIDE_RADIUS : COLLIDE_RADIUS) + growth(n);
  const linkForce = forceLink<SimNode, SimulationLinkDatum<SimNode>>(links).distance(linkDistance);
  const chargeForce = forceManyBody<SimNode>().strength(chargeOf);
  // Dots are pulled hard by several links at once. Extra passes each tick keep them off each other.
  const collideForce = forceCollide<SimNode>(clearZone).strength(1).iterations(3);

  // Link strength, velocity decay and cooling rate are d3's defaults, as in CERN.
  const simulation = forceSimulation(nodes)
    .force('link', linkForce)
    .force('charge', chargeForce)
    .force('center', forceCenter<SimNode>(0, 0))
    .force('collide', collideForce)
    .force('x', pullX)
    .force('y', pullY)
    .stop();

  /** Where a node is drawn: the forces' space, squeezed back vertically. */
  const drawn = (n: SimNode): Point => ({ x: n.x ?? 0, y: (n.y ?? 0) / STRETCH });

  // 1. Settle out of sight.
  const span = (pick: (n: SimNode) => number) => Math.max(...nodes.map(pick)) - Math.min(...nodes.map(pick));
  const settle = () => {
    // Cool to the level the live simulation idles at, not to zero. The pull to the centre weakens
    // as the simulation cools but the clear zone around each node does not, so the graph is a
    // little larger at rest than when warm: settling to any other level would make it shift
    // when the live simulation takes over, after the view has been fitted.
    simulation.alphaTarget(ambient).alpha(1);
    simulation.tick(SETTLE_TICKS);
    // The links can hold the graph at right angles to the panel. If it would fit noticeably larger
    // turned on its side, turn it.
    const w = span((n) => n.x ?? 0);
    const h = span((n) => n.y ?? 0);
    if (nodes.length > 1 && fitZoom(h, w) > fitZoom(w, h) * 1.1) {
      for (const n of nodes) {
        [n.x, n.y] = [n.y, n.x];
        n.vx = 0;
        n.vy = 0;
      }
      // The pull differs between the axes, so the turned layout is slightly off balance.
      // Let it find its rest again before anything is drawn.
      simulation.alpha(0.25);
      simulation.tick(RESETTLE_TICKS);
    }
  };
  settle();
  // Some scatters settle into a better shape than others. Try a few more and keep the best.
  if (opts.rate && nodes.length > 2 && nodes.length <= TRIES_MAX_NODES) {
    const rate = () => opts.rate!((id) => drawn(byId.get(id)!));
    const snapshot = () => nodes.map((n) => [n.x ?? 0, n.y ?? 0]);
    const began = performance.now();
    let best = snapshot();
    let bestScore = rate();
    for (let i = 1; i < TRIES && performance.now() - began < TRIES_BUDGET_MS; i++) {
      for (const n of nodes) {
        n.x = (Math.random() - 0.5) * SCATTER;
        n.y = (Math.random() - 0.5) * SCATTER;
        n.vx = 0;
        n.vy = 0;
      }
      settle();
      const score = rate();
      if (score > bestScore) {
        best = snapshot();
        bestScore = score;
      }
    }
    nodes.forEach((n, i) => {
      [n.x, n.y] = best[i];
      n.vx = 0;
      n.vy = 0;
    });
  }

  const place = (points: Point[]) => {
    cy.batch(() => nodes.forEach((n, i) => cy.$id(n.id).position(points[i])));
  };

  // 2. Fit the view once, to the settled layout. The zoom does not change again on its own.
  let settled: Point[] = nodes.map(drawn);
  place(settled);
  opts.onReady();

  // 3. The live simulation: a faint sway, and a response to dragging. It only runs while the magnet is on.
  simulation.force('drift', drift).on('tick', () => {
    cy.batch(() => {
      for (const n of nodes) {
        if (n.fx != null) continue; // being dragged: Cytoscape is moving it
        cy.$id(n.id).position(drawn(n));
      }
    });
  });
  const goLive = () => {
    if (active && !calm) simulation.alpha(ambient).alphaTarget(ambient).restart();
  };

  // Nodes ease to their settled positions, then the live simulation takes over.
  let frame = 0;
  let moving = false;
  const arrive = () => {
    if (!moving) return;
    moving = false;
    cancelAnimationFrame(frame);
    place(settled);
    goLive();
  };
  const easeFrom = (from: Point[], ms: number) => {
    cancelAnimationFrame(frame);
    if (calm) {
      place(settled);
      goLive();
      return;
    }
    moving = true;
    const started = performance.now();
    const at = (k: number) => place(settled.map((p, i) => ({ x: from[i].x + (p.x - from[i].x) * k, y: from[i].y + (p.y - from[i].y) * k })));
    at(0);
    const step = (now: number) => {
      if (!moving) return;
      const t = Math.min(1, (now - started) / ms);
      at(1 - (1 - t) ** 3); // ease-out: quick at first, gentle on arrival
      if (t < 1) frame = requestAnimationFrame(step);
      else arrive();
    };
    frame = requestAnimationFrame(step);
  };
  // Open by easing the nodes outwards from the centre.
  easeFrom(
    settled.map((p) => ({ x: p.x * UNFOLD_FROM, y: p.y * UNFOLD_FROM })),
    UNFOLD_MS,
  );

  /** Take the nodes' positions from Cytoscape, where they may have been moved by hand, and let go of any that were held. */
  const readPositions = (): Point[] =>
    nodes.map((n) => {
      const p = cy.$id(n.id).position();
      n.x = p.x;
      n.y = p.y * STRETCH;
      n.vx = 0;
      n.vy = 0;
      n.fx = null;
      n.fy = null;
      return { x: p.x, y: p.y };
    });

  const reshape = (area: { w: number; h: number }) => {
    const before = { w: areaW, h: areaH, outline };
    shapeTo(area);
    // The same proportions at a different size need no new layout: the fit takes care of size.
    if (Math.abs(Math.log(outline / before.outline)) < RESHAPE_THRESHOLD) {
      shapeTo(before);
      return false;
    }
    // Magnet off: nothing moves now. The new shape is used when the magnet is switched back on.
    if (!active) return false;
    arrive();
    simulation.stop();
    // Settle out of sight from where the nodes are now, then ease them across.
    const from = readPositions();
    simulation.alphaTarget(ambient).alpha(RESHAPE_ALPHA);
    simulation.tick(RESETTLE_TICKS);
    settled = nodes.map(drawn);
    easeFrom(from, RESHAPE_MS);
    return true;
  };

  /** Keep the simulation's idea of a node in step with where Cytoscape has it. */
  const follow = (evt: EventObject, pinned: boolean) => {
    const n = byId.get(evt.target.id());
    if (!n) return;
    const p = evt.target.position();
    n.x = p.x;
    n.y = p.y * STRETCH;
    n.fx = pinned ? n.x : null;
    n.fy = pinned ? n.y : null;
  };
  const onGrab = (evt: EventObject) => {
    arrive();
    follow(evt, active);
    if (active) simulation.alphaTarget(DRAG_ALPHA).restart(); // wake the neighbours so they follow
  };
  const onDrag = (evt: EventObject) => follow(evt, active);
  const onFree = (evt: EventObject) => {
    // Magnet on: release the node back to the forces. Magnet off: it stays where it was dropped.
    follow(evt, false);
    if (active) simulation.alphaTarget(ambient);
  };
  cy.on('grab', 'node', onGrab);
  cy.on('drag', 'node', onDrag);
  cy.on('free', 'node', onFree);

  const setSpread = (k: number) => {
    if (k === spread) return false;
    arrive();
    simulation.stop();
    const from = readPositions();
    spread = k;
    shapeTo({ w: areaW, h: areaH });
    linkForce.distance(linkDistance);
    chargeForce.strength(chargeOf);
    collideForce.radius(clearZone);
    if (loose()) {
      // Spreading out happens on screen, from where the nodes are, with the forces live: as CERN did.
      settled = from;
      if (calm) {
        simulation.alphaTarget(0).alpha(1).tick(SETTLE_TICKS);
        settled = nodes.map(drawn);
        place(settled);
        return true;
      }
      simulation.alpha(SPREAD_ALPHA).alphaTarget(ambient).restart();
      return true;
    }
    // Packing again is settled out of sight and eased into place, so the view can be fitted to it.
    simulation.alphaTarget(ambient).alpha(RESHAPE_ALPHA);
    simulation.tick(RESETTLE_TICKS);
    settled = nodes.map(drawn);
    easeFrom(from, RESHAPE_MS);
    return true;
  };

  const setActive = (on: boolean) => {
    if (on === active) return;
    active = on;
    arrive();
    if (!on) {
      simulation.stop();
      return;
    }
    // Start from where the nodes are now (they may have been moved by hand), then let the forces
    // spread them out again, as CERN does when its magnet is switched on.
    readPositions();
    simulation.alpha(MAGNET_ALPHA).alphaTarget(ambient).restart();
  };

  return {
    isMoving: () => moving,
    setActive,
    setSpread,
    reshape,
    withSettled: (fn) => {
      // While nodes are easing in they are bunched in the middle. Put them where they will end up,
      // run the fit, and let the next frame carry on the easing from where it was.
      if (moving) place(settled);
      fn();
    },
    stop: () => {
      moving = false;
      cancelAnimationFrame(frame);
      simulation.stop();
      cy.off('grab', 'node', onGrab);
      cy.off('drag', 'node', onDrag);
      cy.off('free', 'node', onFree);
    },
  };
}
