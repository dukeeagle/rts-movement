import { length2D, bearing, sine, cosine } from "./geometry.js";
import type { Point } from "./index.js";
export type Rect = { x: number; y: number; w: number; h: number };
export type Formation = "block" | "line" | "split" | "staggered";
export type Agent = Point & {
  id: number;
  // Only order endpoints carry the requested formation center. Navigation
  // corners don't become waypoints, even after a JSON save and reload.
  path: (Point & {
    destination?: Point;
    pace?: number;
    waitTicks?: number;
    /** Pace for a tight turn when contacts are enabled. */
    contactPace?: number;
    /** End of a generated route, independent of player waypoint semantics. */
    routed?: boolean;
    /** Consecutive stationary contacts on this sample, for save/replay. */
    blockedTicks?: number;
  })[];
  speed: number;
  heading: number;
};
// The visibility graph allows corner grazing. A contact projection must
// also leave the outgoing leg clear for every intermediate tick.
const grazing = 0.00001;
const distance = (a: Point, b: Point) => length2D(a.x - b.x, a.y - b.y);
export const inside = (p: Point, r: Rect) =>
  Math.abs(p.x - r.x) < r.w / 2 && Math.abs(p.y - r.y) < r.h / 2;
const clamp = (x: number, h: number) => Math.max(-h, Math.min(h, x));

// Keep the nearest face outside the box even when subtraction rounds
// inward, e.g. (center + 0.5) - center with center = 0.69 - 0.3.
function outside(center: number, offset: number, clearance: number) {
  const sign = offset < 0 ? -1 : 1;
  const face = center + sign * clearance;
  if (Math.abs(face - center) >= clearance) return face;
  return face + sign * Number.EPSILON * Math.max(1, Math.abs(face));
}

// Keep a tile of overlap around every cell. A segment up to two tiles
// long on each axis then needs only the cell containing its midpoint.
const cell = (value: number, half: number, count: number) =>
  Math.max(
    0,
    Math.min(count - 1, Math.floor((value / half + 1) * (count / 2))),
  );

// Budget and cost are in units of unconstrained travel at this leg's pace.
// Spend the entire budget or reach the waypoint and return its actual cost.
export type Travel = (
  from: Point,
  to: Point,
  length: number,
  budget: number,
) => { distance: number; cost: number };

export class Field {
  declare travel?: Travel;
  readonly obstacles: Rect[];
  private corners: Point[] = [];
  private divisions = 0;
  private cells: Rect[][] = [];
  // 0 = unknown, 1 = visible, 2 = blocked.
  private edges: Uint8Array[] = [];
  constructor(
    public halfWidth: number,
    public halfHeight: number,
    walls: Rect[],
    public radius = 0.25,
  ) {
    this.obstacles = walls.map((r) => ({
      ...r,
      w: r.w + 2 * radius,
      h: r.h + 2 * radius,
    }));
    if (walls.length >= 16) {
      const n = Math.min(32, Math.ceil(Math.sqrt(walls.length)));
      this.divisions = n;
      this.cells = Array.from({ length: n * n }, () => []);
      // Include a little extra padding for roundoff at cell boundaries.
      for (const r of this.obstacles) {
        const w = r.w / 2 + 1.0001,
          h = r.h / 2 + 1.0001;
        const left = cell(r.x - w, halfWidth, n),
          right = cell(r.x + w, halfWidth, n),
          top = cell(r.y - h, halfHeight, n),
          bottom = cell(r.y + h, halfHeight, n);
        for (let y = top; y <= bottom; y++)
          for (let x = left; x <= right; x++) this.cells[y * n + x].push(r);
      }
    }
    for (const r of this.obstacles)
      for (const i of [-1, 1])
        for (const j of [-1, 1]) {
          const p = {
            x: r.x + i * (r.w / 2 + 0.015),
            y: r.y + j * (r.h / 2 + 0.015),
          };
          if (this.valid(p)) this.corners.push(p);
        }
  }
  private nearby(x: number, y: number) {
    const n = this.divisions;
    return n
      ? this.cells[cell(y, this.halfHeight, n) * n + cell(x, this.halfWidth, n)]
      : this.obstacles;
  }
  valid(p: Point) {
    return (
      Math.abs(p.x) <= this.halfWidth - this.radius &&
      Math.abs(p.y) <= this.halfHeight - this.radius &&
      !this.nearby(p.x, p.y).some((r) => inside(p, r))
    );
  }
  // Screen clicks may land in scenery beyond the map or on a solid prop.
  // Only input adapters snap. Replayed and networked orders stay strict.
  groundTarget(point: Point): Point {
    const x = clamp(point.x, this.halfWidth - this.radius);
    const y = clamp(point.y, this.halfHeight - this.radius);
    if (this.valid({ x, y })) return { x, y };
    // The closest free point lies on a face or at an intersection of
    // faces, including intersections of overlapping clearance margins.
    const xs = [x], ys = [y];
    for (const r of this.obstacles) {
      xs.push(r.x - r.w / 2 - 1e-6, r.x + r.w / 2 + 1e-6);
      ys.push(r.y - r.h / 2 - 1e-6, r.y + r.h / 2 + 1e-6);
    }
    let best = { x, y }, cost = Infinity;
    for (const u of xs) for (const v of ys) {
      const d = (point.x - u) ** 2 + (point.y - v) ** 2;
      if (d < cost && this.valid({ x: u, y: v })) {
        cost = d;
        best = { x: u, y: v };
      }
    }
    return best;
  }
  // Test the physical wall, without the clearance reserved for walking.
  clearLine(a: Point, b: Point) {
    return this.visible(a, b, this.radius);
  }
  private visible(a: Point, b: Point, inset = 0) {
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const x0 = Math.min(0, dx),
      x1 = Math.max(0, dx),
      y0 = Math.min(0, dy),
      y1 = Math.max(0, dy);
    const candidates =
      Math.abs(dx) <= 2 && Math.abs(dy) <= 2
        ? this.nearby(a.x + dx * 0.5, a.y + dy * 0.5)
        : this.obstacles;
    for (const r of candidates) {
      // Most segments are short separation steps. Reject disjoint boxes
      // before dividing, in the same coordinates as the exact slab test.
      const x = r.x - a.x,
        w = r.w * 0.5 - inset - grazing;
      if (x - Math.abs(w) >= x1 || x + Math.abs(w) <= x0) continue;
      const y = r.y - a.y,
        h = r.h * 0.5 - inset - grazing;
      if (y - Math.abs(h) >= y1 || y + Math.abs(h) <= y0) continue;
      // Only intersect the open interior. Grazing a corner is legal.
      let lo = 0,
        hi = 1;
      if (Math.abs(dx) < 1e-8) {
        if (Math.abs(x) >= w) continue;
      } else {
        const l = (x - w) / dx,
          t = (x + w) / dx;
        lo = Math.max(lo, Math.min(l, t));
        hi = Math.min(hi, Math.max(l, t));
      }
      if (Math.abs(dy) < 1e-8) {
        if (Math.abs(y) >= h) continue;
      } else {
        const l = (y - h) / dy,
          t = (y + h) / dy;
        lo = Math.max(lo, Math.min(l, t));
        hi = Math.min(hi, Math.max(l, t));
      }
      if (lo < hi) return false;
    }
    return true;
  }
  // Round geometric detours once. Simulation and overlay consume the same
  // samples. Never round through an explicit queued command destination.
  private smoothRoute(start: Point, path: Point[]) {
    const route: Point[] = [];
    const mix = (a: Point, b: Point, t: number) => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    });
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i - 1] ?? start,
        b = path[i],
        c = path[i + 1];
      const incoming = distance(a, b),
        outgoing = distance(b, c);
      let rounded = false;
      for (
        let radius = Math.min(1.35, 0.42 * incoming, 0.42 * outgoing);
        radius > 0.04;
        radius *= 0.5
      ) {
        const left = mix(b, a, radius / incoming),
          right = mix(b, c, radius / outgoing);
        // Extend the tangents beyond the obstacle corner to leave clearance.
        const p = mix(left, b, 1.48),
          q = mix(right, b, 1.48);
        const segment = [left];
        let clear = true;
        for (let j = 1; j <= 12; j++) {
          const t = j / 12;
          const middle = mix(p, q, t);
          const v =
            j === 12
              ? right
              : mix(
                  mix(mix(left, p, t), middle, t),
                  mix(middle, mix(q, right, t), t),
                  t,
                );
          if (!this.valid(v) || !this.visible(segment[j - 1], v)) {
            clear = false;
            break;
          }
          segment.push(v);
        }
        if (clear) {
          route.push(...segment);
          rounded = true;
          break;
        }
      }
      if (!rounded) route.push(b);
    }
    // Raw steering paths (work, pursuit) have no formation destination.
    // Mark the end of the bend so contact handling can recognize its samples
    // after a save, without treating arbitrary points as disposable.
    const end = { ...path[path.length - 1], routed: true };
    route.push(end);
    return route;
  }
  // A destination between bodies can be valid but cut off from the field.
  // Follow possible final edges backwards, testing visibility in the same
  // direction as A*. Only exhausting the incoming component proves failure.
  // Stop at three corners so ordinary detours still use the original search.
  private sealed(a: Point, b: Point) {
    const pocket = [b];
    for (let i = 0; i < pocket.length; i++) {
      const end = pocket[i];
      if (i && this.visible(a, end)) return false;
      for (const corner of this.corners) {
        if (pocket.includes(corner) || !this.visible(corner, end)) continue;
        if (pocket.length === 4) return false;
        pocket.push(corner);
      }
    }
    return true;
  }
  route(a: Point, b: Point): Point[] {
    if (!this.valid(b)) return [];
    if (this.visible(a, b)) return [b];
    const nodes = [a, b, ...this.corners],
      // Euclidean distance is admissible for this visibility graph.
      remaining = nodes.map((p) => distance(p, b)),
      cost = nodes.map(() => Infinity),
      from = nodes.map(() => -1);
    cost[0] = 0;
    let expanded = 0;
    while (true) {
      let u = -1;
      for (let i = 0; i < nodes.length; i++)
        if (cost[i] + remaining[i] < (u < 0 ? Infinity : cost[u] + remaining[u]))
          u = i;
      if (u < 0) return [];
      if (u === 1) break;
      // Skip the reverse probe on small fields and easy detours.
      if (
        ++expanded === 4 &&
        cost[1] === Infinity &&
        this.corners.length >= 32 &&
        this.sealed(a, b)
      )
        return [];
      // An infinite priority closes this node without a second visited set.
      remaining[u] = Infinity;
      // Only corners are fixed for the lifetime of this Field. Reuse each
      // directed test exactly as evaluated, even on grazing paths. Allocate
      // on first expansion and cap the full graph at 4 MiB.
      const row =
        u >= 2 && nodes.length <= 2048
          ? (this.edges[u] ??= new Uint8Array(nodes.length))
          : undefined;
      for (let i = 1; i < nodes.length; i++) {
        const alt = cost[u] + distance(nodes[u], nodes[i]);
        if (!(alt < cost[i])) continue;
        if (row && i >= 2) {
          row[i] ||= this.visible(nodes[u], nodes[i]) ? 1 : 2;
          if (row[i] === 2) continue;
        } else if (!this.visible(nodes[u], nodes[i])) continue;
        cost[i] = alt;
        from[i] = u;
      }
    }
    const path: Point[] = [];
    for (let i = 1; i > 0; i = from[i]) path.unshift(nodes[i]);
    return this.smoothRoute(a, path);
  }
  // Stable spatial ordering keeps neighboring troops together across orders.
  order(units: Agent[], at: Point, form: Formation, queue = false, synchronize = false) {
    if (!units.length || !this.valid(at)) return false;
    const n = units.length,
      cols = Math.ceil(Math.sqrt(n * (form === "line" ? 0.24 : 1))),
      rows = Math.ceil(n / cols),
      gap = form === "staggered" ? 0.89 : 0.69;
    const slots: Point[] = [];
    const cx = clamp(
      at.x,
      Math.max(0, this.halfWidth - this.radius - ((cols - 1) * gap) / 2),
    );
    const cy = clamp(
      at.y,
      Math.max(
        0,
        this.halfHeight -
          this.radius -
          ((rows - 1) * gap) / 2 -
          (form === "split" ? 1.25 : 0),
      ),
    );
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / cols),
        dy = (row - (rows - 1) * 0.5) * gap;
      const p = {
        x:
          cx +
          (form === "staggered" ? (row % 2 ? 0.25 : -0.25) * gap : 0) +
          ((i % cols) - (Math.min(cols, n - row * cols) - 1) * 0.5) * gap,
        y: cy + dy + (form === "split" ? Math.sign(dy || 1) * 1.25 : 0),
      };
      if (this.valid(p)) slots.push(p);
    }
    // Fill clipped ranks with the nearest free spaces around the destination.
    for (
      let ring = 0;
      slots.length < n &&
      ring <= Math.ceil((2 * Math.max(this.halfWidth, this.halfHeight)) / gap);
      ring++
    ) {
      for (let i = -ring; i <= ring && slots.length < n; i++)
        for (let j = -ring; j <= ring && slots.length < n; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          const p = { x: cx + i * gap, y: cy + j * gap };
          if (this.valid(p) && !slots.some((q) => distance(q, p) < gap * 0.87))
            slots.push(p);
        }
    }
    if (slots.length < n) return false;
    const start = (a: Agent) => (queue ? (a.path.at(-1) ?? a) : a);
    const sorted = [...units].sort(
      (a, b) => start(a).y - start(b).y || a.id - b.id,
    );
    slots.sort((a, b) => a.y - b.y || a.x - b.x);
    const plans: Point[][] = [];
    for (let i = 0; i < n; i += cols) {
      const rank = sorted
        .slice(i, i + cols)
        .sort((a, b) => start(a).x - start(b).x);
      sorted.splice(i, rank.length, ...rank);
      for (const a of rank) {
        const path = this.route(start(a), slots[plans.length]);
        if (!path.length) return false;
        plans.push(path);
      }
    }
    // Equalise arrival time at the next rank, including the distance each
    // unit must walk around obstacles. A replacement order discards its pace.
    // Tight ranks can request a common arrival even at equal speeds, so a
    // short inside route doesn't strand the outer file behind its own line.
    const mixed = sorted.some((u) => u.speed !== sorted[0].speed);
    // Diagonally adjacent slots can seal off an inner slot while its owner
    // is still rounding a bend. Let the leading files land first. Keep mixed
    // speeds, explicit synchronization and the soft solver unchanged.
    const tight =
      !mixed &&
      !synchronize &&
      cols >= 2 &&
      rows >= 2 &&
      gap * Math.SQRT2 < 4 * this.radius &&
      plans.some((p) => p.length > 1);
    if ((mixed || synchronize || tight) && sorted.every((u) => u.speed > 0)) {
      const lengths = plans.map((path, i) => {
        let from = start(sorted[i]),
          total = 0;
        for (const p of path) {
          total += distance(from, p);
          from = p;
        }
        return total;
      });
      const duration = Math.max(...lengths.map((n, i) => n / sorted[i].speed));
      let delays: number[] | undefined;
      if (tight) {
        const ax = cx - sorted.reduce((sum, a) => sum + start(a).x, 0) / n;
        const ay = cy - sorted.reduce((sum, a) => sum + start(a).y, 0) / n;
        const mag = length2D(ax, ay) || 1;
        const depths = slots.map(
          (p) => ((p.x - cx) * ax + (p.y - cy) * ay) / mag,
        );
        const front = Math.max(...depths);
        // For each rank of depth allow one stride plus a body of clearance.
        delays = depths.map(
          (depth, i) =>
            ((1 + (this.radius * 2) / gap) * (front - depth)) / sorted[i].speed,
        );
      }
      if (tight && delays && rows >= 3 && cols >= 3) {
        // Four neighbors can seal an interior slot while its owner is
        // still rounding a bend. Estimate positions at the first turn
        // using the planned pace, before contact corrections.
        const waits = delays;
        const legs = plans.map((path, i) => {
          if (path.length < 2) return;
          const a = start(sorted[i]);
          const time =
            (distance(a, path[0]) * (duration + waits[i])) / lengths[i];
          if (!(time > 0)) return;
          return {
            a, time, exit: path[path.length - 2],
            vx: (path[0].x - a.x) / time,
            vy: (path[0].y - a.y) / time,
          };
        });
        for (let i = 0; i < n; i++) {
          const leg = legs[i];
          if (!leg) continue;
          let neighbors = 0, shared = 0, crowded = false;
          for (let j = 0; j < n; j++) {
            if (Math.abs(distance(slots[i], slots[j]) - gap) > 1e-6) continue;
            neighbors++;
            const other = legs[j];
            if (!other || distance(leg.exit, other.exit) >= 2 * this.radius)
              continue;
            shared++;
            // Only a nearby trailing file can overtake the inner unit
            // and close its approach before the scheduled landing.
            if (
              (waits[j] - waits[i]) * sorted[i].speed < gap ||
              distance(leg.a, other.a) >= 4 * this.radius
            )
              continue;
            const t = Math.min(leg.time, other.time);
            if (
              length2D(
                leg.a.x - other.a.x + (leg.vx - other.vx) * t,
                leg.a.y - other.a.y + (leg.vy - other.vy) * t,
              ) < this.radius
            )
              crowded = true;
          }
          // Join the front rank only when two neighbors share the exit.
          if (neighbors === 4 && shared >= 2 && crowded) waits[i] = 0;
        }
      }
      if (duration > 0)
        plans.forEach((path, i) => {
          const pace = Math.min(
            sorted[i].speed,
            lengths[i] / (duration + (delays?.[i] ?? 0)),
          );
          if (pace > 0)
            plans[i] = path.map((p) =>
              tight ? { ...p, contactPace: pace } : { ...p, pace },
            );
        });
    }
    sorted.forEach((u, i) => {
      const end: Agent["path"][number] = plans[i].at(-1)!;
      delete end.routed;
      Object.assign(end, { destination: { x: at.x, y: at.y } });
      if (queue) u.path.push(...plans[i]);
      else u.path = plans[i];
    });
    return true;
  }
  // Close pursuit targets a reachable spot on the near side of the target.
  // A blocked approach can fan out to either flank without moving the front rank.
  approach(
    a: Agent,
    target: Agent,
    reach: number,
    neighbors: readonly Agent[],
  ) {
    const radius = Math.max(this.radius * 2, reach - this.radius * 0.35);
    const angle = bearing(a.y - target.y, a.x - target.x);
    const slots = Math.max(6, Math.floor((Math.PI * radius) / this.radius));
    const side = a.id % 2 ? 1 : -1;
    for (let i = 0; i < slots; i++) {
      const theta =
        angle +
        (side * (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2 * Math.PI) / slots;
      const p = {
        x: target.x + radius * cosine(theta),
        y: target.y + radius * sine(theta),
      };
      if (!this.valid(p) || !this.visible(p, target)) continue;
      if (
        neighbors.some(
          (b) => b !== a && b !== target && distance(b, p) < this.radius * 2,
        )
      )
        continue;
      const route = this.route(a, p);
      if (route.length) return route;
    }
    return this.route(a, { x: target.x, y: target.y });
  }
  // Opposing routes can share intermediate samples in a narrow passage.
  // Skip occupied samples only when the next one is directly reachable.
  private pass(u: Agent, start: Point, other: Agent) {
    const towards = other.path[0];
    if (towards.destination && distance(towards, other) >= this.radius) return;
    const goal = u.path.find((p) => p.destination);
    const incoming = other.path.find((p) => p.destination);
    if (!goal || !incoming) return;
    const opposite =
      (goal.x - start.x) * (incoming.x - other.x) +
        (goal.y - start.y) * (incoming.y - other.y) <
      0;
    if (!opposite) {
      // Two neighbors can crowd the same turn and steer into one another.
      const [corner, next] = u.path;
      if (
        distance(start, corner) >= this.radius ||
        distance(towards, u) >= 2 * this.radius ||
        (corner.x - start.x) * (towards.x - other.x) +
          (corner.y - start.y) * (towards.y - other.y) >=
          0
      )
        return;

      // Normally the unit must cross the outgoing tangent before advancing.
      // A tight bend can fit underfoot even after this step's displacement.
      // A neighbor settling into its slot can also cover both samples.
      const ahead =
        (corner.x - start.x) * (next.x - corner.x) +
          (corner.y - start.y) * (next.y - corner.y) >
        0;
      if (
        ahead &&
        distance(start, next) + distance(start, u) >= this.radius &&
        (!towards.destination || distance(next, other) >= 2 * this.radius)
      )
        return;
    }
    while (
      u.path.length > 1 &&
      !u.path[0].destination &&
      !u.path[0].routed &&
      distance(u.path[0], other) < 2 * this.radius &&
      this.visible(u, u.path[1], -grazing)
    )
      u.path.shift();
  }
  // Keep the final approach open when two neighbors are already in place.
  // A teammate arriving at a common formation can occupy the second slot
  // if we are both touching it and the slot itself is still clear.
  private slotBlockers(
    start: Point,
    goal: Agent["path"][number],
    agents: Agent[],
    direct: boolean,
  ) {
    const d = this.radius * 2;
    const remaining = distance(start, goal);
    const parked: Point[] = agents.filter(
      (a) => !a.path.length && distance(start, a) < remaining + 3 * d,
    );
    if (!direct) return parked;
    // Two bodies in contact can wedge the mover even when one is
    // slightly behind it relative to the goal.
    let blocking = 0,
      touching = 0;
    for (const p of parked) {
      const gap = distance(start, p);
      if (gap < 1.5 * d && distance(goal, p) < remaining) blocking++;
      if (gap < d + 1e-6) touching++;
      if (blocking >= 2 || touching >= 2) return parked;
    }
    const center = goal.destination;
    if (!blocking || !center) return null;
    for (const a of agents) {
      const slot = a.path[0];
      if (
        slot?.destination &&
        slot.destination.x === center.x &&
        slot.destination.y === center.y &&
        distance(start, a) < d &&
        distance(a, slot) < d &&
        distance(start, slot) < d &&
        distance(goal, slot) < Math.min(2 * d, remaining) &&
        parked.every((p) => distance(p, slot) >= d)
      )
        return [...parked, slot];
    }
    return null;
  }

  private leaveContact(start: Point, obstacles: Point[], field: Field) {
    // A diagonal contact can start inside a square clearance box.
    const d = this.radius * 2;
    let via = start;
    for (const p of obstacles) {
      const x = via.x - p.x,
        y = via.y - p.y;
      if (Math.max(Math.abs(x), Math.abs(y)) >= d) continue;
      via =
        Math.abs(x) > Math.abs(y)
          ? { x: outside(p.x, x, d), y: via.y }
          : { x: via.x, y: outside(p.y, y, d) };
    }
    if (field.valid(via) && this.visible(start, via)) return via;
    // One face may land inside another box. Try nearby exposed faces
    // and their intersections, keeping the shortest clear exit.
    const xs = [start.x],
      ys = [start.y];
    for (const p of obstacles) {
      const x = start.x - p.x,
        y = start.y - p.y;
      if (Math.max(Math.abs(x), Math.abs(y)) >= 2 * d) continue;
      xs.push(outside(p.x, x, d));
      ys.push(outside(p.y, y, d));
    }
    let best: Point | null = null,
      nearest = d;
    for (const x of xs)
      for (const y of ys) {
        const point = { x, y };
        const dist = distance(start, point);
        if (
          dist < nearest &&
          field.valid(point) &&
          this.visible(start, point)
        ) {
          nearest = dist;
          best = point;
        }
      }
    return best;
  }

  // Replan one leg. A direct steering path may be just an unmarked point.
  // Never infer which points are disposable on a longer, unmarked path.
  private detour(
    u: Agent,
    start: Point,
    blocker: Agent,
    agents: Agent[],
    contact: "parked" | "arriving" | "blocked",
  ) {
    const next = u.path[0];
    // Two approaching neighbors can balance on the same bend. If one has
    // almost finished, route the other around its landing spot.
    const seat = contact === "arriving" ? blocker.path[0] : undefined;
    if (
      contact === "arriving" &&
      (!seat?.routed ||
        blocker.path.length !== 1 ||
        u.path.length < 2 ||
        next.routed ||
        next.destination ||
        distance(blocker, seat) >= this.radius ||
        distance(start, next) >= this.radius ||
        distance(next, seat) >= 2 * this.radius ||
        (next.x - start.x) * (seat.x - blocker.x) +
          (next.y - start.y) * (seat.y - blocker.y) >=
          0)
    )
      return false;
    const end =
      u.path.length === 1
        ? 0
        : u.path.findIndex((p) => p.destination || p.routed);
    if (end < 0) return false;
    const goal = u.path[end];
    if (contact !== "parked" && goal.destination) return false;
    const d = this.radius * 2;
    const coversGoal = (p: Point) =>
      Math.max(Math.abs(goal.x - p.x), Math.abs(goal.y - p.y)) < d;
    if (coversGoal(blocker)) return false;

    const remaining = distance(start, goal);
    const local = contact !== "blocked" && remaining < 6 * d;
    // A direct, close pursuit can change target each tick. Let the local
    // contact solver handle it instead of planning around the whole crowd.
    if (local && !goal.destination && !goal.routed) return false;
    let obstacles: Point[];
    if (!local) {
      // On long approaches and blocked turns, ignore distant occupants.
      // Only route around bodies ahead and crossing this segment's heading.
      const vx = next.x - start.x,
        vy = next.y - start.y;
      const wx = blocker.x - start.x,
        wy = blocker.y - start.y;
      if (
        vx * wx + vy * wy <= 0 ||
        Math.abs(vx * wy - vy * wx) > d * length2D(vx, vy)
      )
        return false;
      obstacles = agents.filter(
        (a) =>
          a !== u &&
          !a.path.length &&
          distance(start, a) < 3 * d &&
          !coversGoal(a),
      );
      if (seat && !coversGoal(seat)) obstacles.push(seat);
      if (!obstacles.length) return false;
    } else {
      // A forming rank only needs a detour at an occupied bend or on
      // approach to its own slot. Leave clear intermediate samples alone.
      if (end > 0 && distance(next, blocker) >= d) return false;
      if (end === 0 && remaining <= d) return false;
      if (remaining > d && (end === 0 || distance(start, next) < 2 * d)) {
        const cluster = this.slotBlockers(start, goal, agents, end === 0);
        if (!cluster) return false;
        obstacles = cluster;
      } else {
        const x = start.x - blocker.x,
          y = start.y - blocker.y;
        const dist = length2D(x, y);
        if (!dist) return false;
        for (const side of [-d / dist, d / dist]) {
          const flank = { x: blocker.x - y * side, y: blocker.y + x * side };
          if (this.valid(flank) && this.visible(start, flank)) return false;
        }
        obstacles = [blocker];
      }
    }
    // Existing obstacles already include walking clearance.
    const field = new Field(
      this.halfWidth - this.radius,
      this.halfHeight - this.radius,
      [
        ...this.obstacles,
        ...obstacles.map(({ x, y }) => ({ x, y, w: 2 * d, h: 2 * d })),
      ],
      0,
    );
    const via = this.leaveContact(start, obstacles, field);
    if (!via) return false;
    let leg = field.route(via, goal);
    // A parked unit can leave a valid passage narrower than the usual
    // corner margin. Try the exact clearance faces on a blocked retry.
    if (!leg.length && contact === "blocked") {
      for (const p of obstacles)
        for (const i of [-1, 1])
          for (const j of [-1, 1]) {
            const q = { x: outside(p.x, i, d), y: outside(p.y, j, d) };
            if (field.valid(q)) field.corners.push(q);
          }
      // Cached visibility rows were sized for the original corner count.
      field.edges = [];
      leg = field.route(via, goal);
    }
    if (!leg.length) return false;
    if (via !== start) leg.unshift(via);
    leg.pop(); // Keep the exact endpoint and all queued orders.
    // Replacing a route with the same first step would cancel this tick's
    // progress again on every contact.
    if (leg.length && end > 0 && distance(leg[0], next) < 1e-6) return false;
    if (!leg.length && end === 0 && !goal.destination) return false;
    if (!goal.destination && !goal.routed)
      u.path[end] = { ...goal, routed: true };
    u.path.splice(
      0,
      end,
      ...leg.map((p) =>
        goal.contactPace !== undefined
          ? { ...p, contactPace: goal.contactPace }
          : goal.pace === undefined
            ? p
            : { ...p, pace: goal.pace },
      ),
    );
    return true;
  }
  // A moving pursuit target can change every tick. Wait for a full body
  // length of denied travel before planning a detour on an automatic route.
  private recoverContact(a: Agent, agents: Agent[], step: number) {
    const head = a.path[0],
      d = 2 * this.radius;
    if (!step || (a.path.length === 1 && distance(a, head) <= d)) return;
    if (
      a.path.length > 1 &&
      !a.path.find((p) => p.routed || p.destination)?.routed
    )
      return;
    const parked = agents.filter(
      (b) => !b.path.length && distance(a, b) < d + 1e-6,
    );
    if (!parked.length) {
      if (head.blockedTicks) delete head.blockedTicks;
      return;
    }
    const ticks = (head.blockedTicks ?? 0) + 1;
    if (ticks * step < d) {
      // A straight path may use the caller's target object directly.
      a.path[0] = { ...head, blockedTicks: ticks };
      return;
    }
    if (head.blockedTicks) delete head.blockedTicks;
    for (const blocker of parked)
      if (this.detour(a, a, blocker, agents, "blocked")) break;
  }

  step(agents: Agent[], dt: number, contacts = false) {
    const before = agents.map((a) => ({
      x: a.x,
      y: a.y,
      goal: a.path[0]?.waitTicks ? undefined : a.path[0],
      length: a.path.length,
    }));
    // Bound collision corrections by terrain-adjusted travel too. The ordinary
    // solver keeps its original movement budget when no surface rules apply.
    const rule = this.travel;
    const limits = rule ? new Map<Agent, number>() : undefined;
    for (let index = 0; index < agents.length; index++) {
      const a = agents[index];
      // Scheduled departures are resting contacts until their reserved tick.
      const first = a.path[0];
      if (first?.waitTicks) {
        if (--first.waitTicks === 0) delete first.waitTicks;
        continue;
      }
      let remaining = dt;
      while (remaining > 0 && a.path.length && a.speed > 0) {
        const b = a.path[0],
          speed = Math.min(
            a.speed,
            b.pace ?? (contacts ? b.contactPace : undefined) ?? a.speed,
          ),
          budget = speed * remaining,
          d = distance(a, b);
        let travel = budget,
          cost = d;
        if (rule && limits && d > 0 && budget > 0) {
          const result = rule(a, b, d, budget);
          travel = result.distance;
          cost = result.cost;
          if (
            !(travel > 0 && travel <= d && cost > 0 && cost <= budget) ||
            (travel < d && cost !== budget)
          )
            throw RangeError("Invalid travel budget");
          limits.set(a, (limits.get(a) ?? a.speed * dt) + (travel - cost));
        }
        // Interpolation spans one tick. When the chord would cut a wall,
        // finish at the last visible sample and continue on the next tick.
        if (d > 0.01) a.heading = bearing(b.x - a.x, b.y - a.y);
        if (d <= travel) {
          if (b !== first && contacts && !this.visible(before[index], b)) break;
          a.x = b.x;
          a.y = b.y;
          remaining -= cost / speed;
          a.path.shift();
        } else {
          const x = a.x + ((b.x - a.x) * travel) / d,
            y = a.y + ((b.y - a.y) * travel) / d;
          if (b !== first && contacts && !this.visible(before[index], { x, y }))
            break;
          a.x = x;
          a.y = y;
          break;
        }
      }
    }
    if (contacts) {
      // Project overlapping moves back onto the contact plane. Resting agents
      // hold their ground. Bound every correction by this tick's travel budget.
      const diameter = 2 * this.radius;
      for (let pass = 0; pass < 5; pass++) {
        let touched = false;
        for (let i = 0; i < agents.length; i++)
          for (let j = 0; j < i; j++) {
            const a = agents[i],
              b = agents[j],
              x = a.x - b.x,
              y = a.y - b.y;
            if (x * x + y * y >= diameter * diameter) continue;
            const d = length2D(x, y),
              nx = d ? x / d : 1,
              ny = d ? y / d : 0;
            const both = before[i].goal && before[j].goal;
            const push = (diameter - d) * (both ? 0.5 : 1);
            for (const k of [i, j]) {
              const start = before[k],
                u = agents[k];
              if (!start.goal) continue;
              const sign = k === i ? 1 : -1;
              const other = k === i ? b : a;
              const budget = limits?.get(u) ?? u.speed * dt;
              let dx = u.x - start.x + sign * push * nx,
                dy = u.y - start.y + sign * push * ny;
              // Slide around a stationary blocker instead of running in place.
              if (pass === 0) {
                if (
                  u.path[0] === start.goal &&
                  (start.goal.destination ||
                    start.goal.routed ||
                    !both ||
                    distance(start.goal, other) < diameter)
                ) {
                  if (
                    this.detour(
                      u,
                      start,
                      other,
                      agents,
                      both ? "arriving" : "parked",
                    )
                  ) {
                    start.length = u.path.length;
                    u.x = start.x;
                    u.y = start.y;
                    continue;
                  }
                  if (both && !start.goal.destination && other.path[0]) {
                    this.pass(u, start, other);
                    start.length = u.path.length;
                  }
                }
                const cross =
                  sign *
                  (nx * (start.goal.y - start.y) -
                    ny * (start.goal.x - start.x));
                // A sample inside the other body is unreachable. A fixed
                // sideways kick would oscillate across it every tick.
                const free = Math.max(
                  0,
                  distance(start.goal, other) - diameter,
                );
                const slide =
                  sign *
                  (Math.abs(cross) < 1e-6 ? 1 : Math.sign(cross)) *
                  push *
                  Math.min(0.85, free / this.radius);
                dx -= ny * slide;
                dy += nx * slide;
              }
              const factor = Math.min(1, budget / (length2D(dx, dy) || 1));
              const p = { x: start.x + dx * factor, y: start.y + dy * factor };
              if (
                !this.valid(p) ||
                !this.visible(start, p) ||
                (u.path.length && !this.visible(p, u.path[0], -grazing))
              ) {
                // If the wall prevents a correction, a following unit must
                // brake before overlap grows beyond one tick of travel.
                // Opposing files still need room to slide past one another.
                const next = other.path[0];
                if (
                  u.path[0] === start.goal &&
                  distance(u, other) < diameter - budget &&
                  distance(start, other) > distance(u, other) &&
                  (!next ||
                    (distance(start.goal, next) >= diameter &&
                      (start.goal.x - start.x) * (next.x - other.x) +
                        (start.goal.y - start.y) * (next.y - other.y) >
                        0))
                ) {
                  u.x = start.x;
                  u.y = start.y;
                  touched = true;
                }
                continue;
              }
              // Slide onto the next visible sample only when the occupied
              // point is no longer getting closer. Never consume an endpoint.
              if (
                u.path[0] === start.goal &&
                !start.goal.destination &&
                !start.goal.routed &&
                u.path.length > 1 &&
                distance(start, start.goal) < diameter &&
                distance(start.goal, other) < diameter &&
                distance(p, start.goal) + 1e-6 >= distance(start, start.goal) &&
                u.path.some((t) => t.destination || t.routed) &&
                this.visible(p, u.path[1], -grazing)
              ) {
                u.path.shift();
                start.length = u.path.length;
              }
              u.x = p.x;
              u.y = p.y;
              touched = true;
            }
          }
        if (!touched) break;
      }
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i],
          s = before[i];
        if (
          s.goal &&
          s.length > a.path.length &&
          distance(a, s.goal) > (limits?.get(a) ?? a.speed * dt) + 0.001
        )
          a.path.unshift(s.goal);
        else if (s.goal && s.goal === a.path[0] && !s.goal.destination) {
          if (distance(s, a) < 1e-6)
            this.recoverContact(a, agents, limits?.get(a) ?? a.speed * dt);
          else if (s.goal.blockedTicks) delete s.goal.blockedTicks;
        }
      }
      return;
    }
    // Soft separation never displaces a unit through a wall or hides its next waypoint.
    const min = this.radius * 2;
    const starts = agents.map((a) => ({ x: a.x, y: a.y }));
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      for (let j = 0; j < i; j++) {
        const b = agents[j],
          x = a.x - b.x,
          y = a.y - b.y,
          d2 = x * x + y * y;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2),
          push = (min - d) * 0.4;
        const dx = d ? (x / d) * push : push,
          dy = d ? (y / d) * push : 0;
        for (const unit of [a, b]) {
          const s = unit === a ? 1 : -1,
            p = { x: unit.x + s * dx, y: unit.y + s * dy };
          const index = s === 1 ? i : j;
          const budget = limits?.get(unit) ?? unit.speed * dt;
          if (unit.path.length && distance(starts[index], p) > budget * 0.8)
            continue;
          // Steering and all pair corrections share a tick's travel budget.
          // A resting worker can yield to passing traffic at walking speed.
          const origin = before[index];
          const travel = distance(origin, p);
          if (travel > budget) {
            const scale = budget / travel;
            p.x = origin.x + (p.x - origin.x) * scale;
            p.y = origin.y + (p.y - origin.y) * scale;
          }
          if (
            this.valid(p) &&
            // The endpoint alone can hide a diagonal cut across a corner.
            this.visible(before[index], p) &&
            (!unit.path.length || this.visible(p, unit.path[0]))
          ) {
            unit.x = p.x;
            unit.y = p.y;
          }
        }
      }
    }
  }
}
