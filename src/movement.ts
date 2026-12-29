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
    /** Group reservations own the pace and clearance of their entire leg. */
    march?: "ready" | "queued" | "reserved";
    /** Pace for a tight turn when contacts are enabled. */
    contactPace?: number;
    /** Half the width of an assigned lane at a paired gate entry. */
    laneHalfWidth?: number;
    /** End of a generated route, independent of player waypoint semantics. */
    routed?: boolean;
    /** Consecutive blocked steps on this sample, for save/replay. */
    blockedTicks?: number;
    /** Avoid circling a structure between the same parked neighbors. */
    bypass?: Point;
    /** A wall bend was inserted before this pursuit sample after contact. */
    repairedBend?: Point;
    /** Previous sideways step. Zero opts a routed bend into tracking. */
    slip?: -1 | 0 | 1;
    /** Preserve the current flank when a close approach has to detour. */
    pursuit?: "direct" | "detour";
  })[];
  speed: number;
  heading: number;
};
// The visibility graph allows corner grazing. A contact projection must
// also leave the outgoing leg clear for every intermediate tick.
const grazing = 0.00001;
const cornerMargin = 0.015;
const facingTolerance = 0.01;
type Waypoint = Agent["path"][number];
type Motion = Point & {
  heading: number;
  goal: Waypoint | undefined;
  length: number;
  order?: Waypoint;
  turnCenter?: Point;
  crowded?: boolean;
  budget: number;
};
type Contact = { i: number; j: number; x: number; y: number; span: number };
const slotSpacing = (form: Formation) => (form === "staggered" ? 0.89 : 0.69);
const endpoint = (p: Waypoint) => p.destination || p.routed;
// A mixed file can carry two speeds. In a crowd the outside ranks
// must pass the bend before the rear ranks close their slots.
const column = (p?: Waypoint) =>
  p?.pace !== undefined && p.contactPace !== undefined && p.march !== "reserved"
    ? p.destination
    : undefined;
const distance = (a: Point, b: Point) => length2D(a.x - b.x, a.y - b.y);
// A crowded pursuer can alternate left/right across a blocked curve
// sample. Track only sideways motion within one body width, excluding
// full strides, near-stops and the approach to the final destination.
function lateralStep(s: Motion, a: Agent, diameter: number) {
  const goal = s.goal;
  if (!goal || !s.crowded || endpoint(goal) || distance(s, goal) > diameter)
    return 0;
  const x = a.x - s.x,
    y = a.y - s.y;
  const d = length2D(x, y);
  if (d > s.budget / 2 || d < s.budget * 0.1) return 0;
  const dx = goal.x - s.x,
    dy = goal.y - s.y;
  const side = x * dy - y * dx;
  if (Math.abs(side) <= 4 * Math.abs(x * dx + y * dy)) return 0;
  return side < 0 ? -1 : 1;
}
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

// Each correction changes the next contact. At a contested exit, sweep
// the formation with more files turning across oncoming traffic first.
// Within each file, lead with the front rank. Only the contact solver's
// working arrays change order, never the caller's roster.
function crossingOrder(steps: Motion[], agents: Agent[]) {
  const groups: { at: Point; crossing: number }[] = [];
  const groupAt = (p: Point) =>
    groups.find((g) => g.at.x === p.x && g.at.y === p.y);
  for (const { turnCenter } of steps)
    if (turnCenter && !groupAt(turnCenter))
      groups.push({ at: turnCenter, crossing: 0 });

  const files = [],
    indices = [];
  for (const [i, step] of steps.entries()) {
    const slot = step.order,
      center = slot?.destination;
    if (!slot || !center || slot.march === "reserved") continue;
    const group = groupAt(center);
    if (!group) continue;
    const dx = center.x - step.x,
      dy = center.y - step.y;
    const eastWest = Math.abs(dx) > Math.abs(dy);
    const facing = Math.sign(eastWest ? dx : dy);
    const x = center.x - slot.x,
      y = center.y - slot.y;
    // A negative offset lies on the far side of the passing lane.
    const side = facing * (eastWest ? y : -x);
    if (side < 0) group.crossing++;
    files.push({
      step,
      actor: agents[i],
      facing,
      side,
      group,
      front: facing * (eastWest ? x : y),
    });
    indices.push(i);
  }
  files.sort(
    (a, b) =>
      b.group.crossing - a.group.crossing ||
      a.side - b.side ||
      a.front - b.front ||
      b.facing - a.facing ||
      a.actor.id - b.actor.id,
  );
  const ordered = agents.slice();
  for (const [i, index] of indices.entries()) {
    steps[index] = files[i].step;
    ordered[index] = files[i].actor;
  }
  return ordered;
}

type FileMember = { unit: Agent; end: number; slot: Waypoint };
type FileGroup = { at: Point; units: FileMember[]; bends: boolean };

function turningFiles(agents: Agent[]) {
  const byGoal = new Map<string, FileGroup>();
  for (const unit of agents) {
    const head = unit.path[0];
    if (!head?.contactPace || head.pace || !unit.speed) continue;
    const end = unit.path.findIndex(endpoint),
      slot = unit.path[end];
    if (!slot?.destination || !slot.contactPace) continue;
    // Explicit waits, synchronized speeds and reservations stay intact.
    let fixed = false;
    for (let j = 0; j <= end; j++) {
      const step = unit.path[j];
      if (step.march || step.waitTicks || step.pace) {
        fixed = true;
        break;
      }
    }
    if (fixed) continue;
    const at = slot.destination;
    const key = at.x + "/" + at.y;
    let group = byGoal.get(key);
    if (!group) {
      group = { at, units: [], bends: false };
      byGoal.set(key, group);
    }
    group.units.push({ unit, end, slot });
    if (end > 0) group.bends = true;
  }
  if (byGoal.size < 2) return [];
  const groups = [...byGoal.values()].filter(
    (g) => g.bends && g.units.length >= 2,
  );
  return groups.sort((a, b) => a.at.x - b.at.x || a.at.y - b.at.y);
}

// Return the two sides of a shared passage, oriented along the travel axis.
// The near group heads toward the positive end of that axis.
function passageBetween(
  posts: readonly Rect[],
  f: FileGroup,
  b: FileGroup,
  d: number,
) {
  const across = Math.abs(f.at.x - b.at.x) > Math.abs(f.at.y - b.at.y);
  const x = across ? "x" : "y",
    y = across ? "y" : "x";
  const w = across ? "w" : "h",
    h = across ? "h" : "w";
  if (f.at[x] < b.at[x]) [f, b] = [b, f];

  // Both groups must have an unobstructed run-up to the same gap.
  const near = Math.max(
    ...f.units.map((m) => m.unit[x]),
    ...b.units.map((m) => m.slot[x]),
  );
  const far = Math.min(
    ...b.units.map((m) => m.unit[x]),
    ...f.units.map((m) => m.slot[x]),
  );
  if (near + d >= far - d) return;
  const mid = (f.at[y] + b.at[y]) / 2;
  let lo = -Infinity,
    hi = Infinity,
    low: Rect | undefined,
    high: Rect | undefined;
  for (const p of posts) {
    if (p[x] - p[w] / 2 <= near + d || p[x] + p[w] / 2 >= far - d) continue;
    const left = p[y] - p[h] / 2,
      right = p[y] + p[h] / 2;
    if (right <= mid && right > lo) {
      lo = right;
      low = p;
    }
    if (left >= mid && left < hi) {
      hi = left;
      high = p;
    }
  }
  if (!low || !high || Math.abs(low[x] - high[x]) >= (low[w] + high[w]) / 2)
    return;

  // Each post already includes one radius. Leave turning room for
  // one body. Until the opening carries three files per direction,
  // an odd center lane still leaves a pair of contested turns.
  const room = hi - lo;
  if (room < 2 * d || room >= 5 * d) return;
  // Keep the original approach if a center file can walk straight
  // out. Split wings need the lanes when every file has to turn.
  const turns = ({ slot }: FileMember) => slot[y] < lo || slot[y] > hi;
  if (!f.units.every(turns) || !b.units.every(turns)) return;
  const span = room - 2 * cornerMargin;
  if (span < d) return;
  // The inner and outer files need clearance as they turn onto
  // the approach. Four touching lanes can lock the entrance.
  const two = span >= 3 * (d + 2 * cornerMargin);
  const pitch = two ? span / 3 : span;
  const first =
    Math.min(low[x] - low[w] / 2, high[x] - high[w] / 2) - cornerMargin;
  const last =
    Math.max(low[x] + low[w] / 2, high[x] + high[w] / 2) + cornerMargin;
  const center = (lo + hi) / 2;

  return { f, b, across, x, y, first, last, center, two, pitch } as const;
}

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
            x: r.x + i * (r.w / 2 + cornerMargin),
            y: r.y + j * (r.h / 2 + cornerMargin),
          };
          if (this.valid(p)) this.corners.push(p);
        }
  }
  // Copy the walking surface, adding temporary obstacles for this route.
  // Static obstacles already include the walker's radius.
  withBodies(bodies: readonly Rect[]): Field {
    const d = 2 * this.radius;
    return new Field(
      this.halfWidth,
      this.halfHeight,
      [
        ...this.obstacles.map(({ x, y, w, h }) => ({
          x,
          y,
          w: w - d,
          h: h - d,
        })),
        ...bodies,
      ],
      this.radius,
    );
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
    let best = { x, y },
      cost = Infinity;
    for (const u of xs)
      for (const v of ys) {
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
    if (!this.visible(a, b, this.radius)) return false;
    // An exposed face can be grazed, but a gate flush with the adjoining
    // wall has no opening along their shared edge. Require a nonzero
    // length of overlap, so exterior corners remain legal.
    const horizontal = Math.abs(a.y - b.y) < grazing;
    if (!horizontal && Math.abs(a.x - b.x) >= grazing) return true;
    const x = horizontal ? "x" : "y",
      y = horizontal ? "y" : "x";
    const w = horizontal ? "w" : "h",
      h = horizontal ? "h" : "w";
    const low = Math.min(a[x], b[x]),
      high = Math.max(a[x], b[x]);
    const line = (a[y] + b[y]) / 2;
    const nearby =
      high - low <= 2
        ? this.nearby((a.x + b.x) * 0.5, (a.y + b.y) * 0.5)
        : this.obstacles;
    for (const p of nearby) {
      const edge = p[y] + p[h] / 2 - this.radius;
      if (Math.abs(edge - line) > grazing) continue;
      const start = Math.max(low, p[x] - p[w] / 2 + this.radius);
      const end = Math.min(high, p[x] + p[w] / 2 - this.radius);
      if (end <= start) continue;
      for (const q of nearby) {
        const face = q[y] - q[h] / 2 + this.radius;
        if (
          face <= edge + 1e-9 &&
          Math.abs(face - line) <= grazing &&
          q[x] - q[w] / 2 + this.radius < end &&
          q[x] + q[w] / 2 - this.radius > start
        )
          return false;
      }
    }
    return true;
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
  // Use the same spacing and tie order for clipped ranks and occupied slots.
  *slotRing(at: Point, form: Formation, ring = 1) {
    const gap = slotSpacing(form);
    for (let i = -ring; i <= ring; i++)
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const p = { x: at.x + i * gap, y: at.y + j * gap };
        if (this.valid(p)) yield p;
      }
  }

  // Stable spatial ordering keeps neighboring troops together across orders.
  order(units: Agent[], at: Point, form: Formation, queue = false, synchronize = false) {
    if (!units.length || !this.valid(at)) return false;
    const n = units.length,
      cols = Math.ceil(Math.sqrt(n * (form === "line" ? 0.24 : 1))),
      rows = Math.ceil(n / cols),
      gap = slotSpacing(form);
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
      for (const p of this.slotRing({ x: cx, y: cy }, form, ring)) {
        if (!slots.some((q) => distance(q, p) < gap * 0.87)) slots.push(p);
        if (slots.length === n) break;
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
    // is still rounding a bend. Let leading files land first. An explicit
    // request to synchronize the whole formation takes precedence.
    // Staggered files overlap by half a column on alternating rows.
    const tight =
      !synchronize &&
      Math.min(cols, rows) >= (mixed ? 3 : 2) &&
      gap * (form === "staggered" ? Math.sqrt(1.25) : Math.SQRT2) <
        4 * this.radius &&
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
        // Estimate how many files converge on the busier side of a turn.
        // A mixed column has to leave room for slower units to reach their
        // slots. Let the outer files peel away before closing the center.
        let files = 1;
        if (mixed) {
          let left = 0,
            right = 0;
          const offsets = slots.map(
            (p) => ((p.x - cx) * ay - (p.y - cy) * ax) / mag,
          );
          for (let i = 0; i < n; i++) {
            if (plans[i].length === 1) continue;
            if (offsets[i] < 0) left++;
            else right++;
          }
          const span = Math.max(...depths) - Math.min(...depths);
          const ranks = 1 + Math.round(span / gap);
          files = Math.ceil(Math.max(left, right) / ranks);
          for (let i = 0; i < n; i++)
            depths[i] = depths[i] * files + Math.abs(offsets[i]);
        }
        if (!mixed || files > 1) {
          const front = Math.max(...depths);
          const speed = Math.min(...sorted.map((u) => u.speed));
          // Allow one stride plus a body of clearance per file.
          delays = depths.map(
            (depth) => ((1 + (this.radius * 2) / gap) * (front - depth)) / speed,
          );
        }
      }
      if (duration > 0)
        plans.forEach((path, i) => {
          // Four neighbors can seal off an interior slot while its owner
          // rounds a bend. Let that unit walk at full speed.
          if (!mixed && tight && rows >= 3 && cols >= 3 && path.length > 1) {
            let neighbors = 0;
            for (const p of slots)
              if (Math.abs(distance(slots[i], p) - gap) <= 1e-6) neighbors++;
            if (neighbors === 4) return;
          }
          const pace = Math.min(sorted[i].speed, lengths[i] / duration);
          if (!pace) return;
          const timing: Pick<Waypoint, "pace" | "contactPace"> = {};
          if (mixed || synchronize) timing.pace = pace;
          if (delays)
            timing.contactPace = Math.min(
              sorted[i].speed,
              lengths[i] / (duration + delays[i]),
            );
          plans[i] = path.map((p) => ({ ...p, ...timing }));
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
  // When the direct line reopens, the last point at reach may fit
  // even though a deeper approach would touch the front rank. Check
  // the entire walk, not just the endpoint, against the other bodies.
  straightApproach(
    a: Agent,
    target: Point & { id: number },
    reach: number,
    neighbors: readonly Agent[],
  ): Agent["path"] | undefined {
    const d = distance(a, target);
    if (reach < this.radius * 2 || d <= reach) return;
    const dx = (target.x - a.x) / d,
      dy = (target.y - a.y) / d;
    const walk = d - reach;
    const slot: Waypoint = {
      x: a.x + dx * walk,
      y: a.y + dy * walk,
      pursuit: "direct",
    };
    if (!this.valid(slot) || !this.visible(a, slot) || !this.clearLine(slot, target))
      return;
    for (const n of neighbors) {
      if (n === a || n.id === target.id) continue;
      const x = n.x - a.x,
        y = n.y - a.y;
      const along = Math.min(walk, x * dx + y * dy);
      if (
        along > 0 &&
        length2D(x - dx * along, y - dy * along) < this.radius * 2
      )
        return;
    }
    return [slot];
  }
  // Stay in the current file instead of crossing into a neighbor's.
  // Project the circle of reach onto that file and check the walk to
  // the near intersection, then sight back to the actual target.
  fileApproach(
    a: Agent,
    target: Agent,
    reach: number,
    neighbors: readonly Agent[],
  ): Agent["path"] | undefined {
    const { id, x, y } = target;
    const across = Math.abs(x - a.x) > Math.abs(y - a.y) ? "y" : "x";
    const side = target[across] - a[across];
    if (Math.abs(side) >= reach) return;
    const path = this.straightApproach(
      a,
      { id, x, y, [across]: a[across] },
      Math.sqrt(reach * reach - side * side),
      neighbors,
    );
    if (path && this.clearLine(path[0], target)) return path;
  }
  // A full stride along a stationary neighbor may run into terrain.
  // Intersect that tangent segment with the circle of reach. The near
  // root gives a shorter slide that stops as soon as contact is possible.
  tangentApproach(
    a: Agent,
    blocker: Agent,
    target: Point,
    reach: number,
    stride: number,
    neighbors: readonly Agent[],
  ): Agent["path"] | undefined {
    const diameter = this.radius * 2;
    if (
      stride <= 0 || blocker.path.length || reach < diameter ||
      distance(a, blocker) > diameter || distance(a, target) <= reach ||
      neighbors.some(
        (n) => n !== a && n !== blocker && distance(a, n) < diameter + stride,
      )
    ) return;
    const dx = blocker.y - a.y, dy = a.x - blocker.x;
    const x = target.x - a.x, y = target.y - a.y;
    if ((blocker.x - a.x) * x + (blocker.y - a.y) * y <= 0) return;
    const radius = Math.max(diameter, reach - this.radius * 1e-4);
    const along = dx * x + dy * y;
    const outside = x * x + y * y - radius * radius;
    const squared = dx * dx + dy * dy;
    const disc = along * along - squared * outside;
    if (!along || disc < 0) return;
    const step = outside / (Math.abs(along) + Math.sqrt(disc));
    const full = stride / Math.sqrt(squared);
    if (step > full) return;
    const at = (k: number): Waypoint => ({
      x: a.x + dx * k * Math.sign(along),
      y: a.y + dy * k * Math.sign(along),
      pursuit: "direct",
    });
    if (this.valid(at(full))) return;
    const slot = at(step);
    if (!this.valid(slot) || !this.clearLine(slot, target)) return;
    const path = this.route(a, slot);
    if (path.length === 1) return path;
  }
  // A post prevents a sidestep, and the next stride hits both allies
  // in front even when a replan has just reset the wait counter.
  pinnedAtPost(
    leader: Agent,
    rear: Agent,
    target: Agent,
    neighbors: readonly Agent[],
    friendly: (id: number) => boolean,
  ) {
    const gap = distance(rear, target);
    if (
      !gap ||
      rear.path.length !== 1 ||
      distance(rear.path[0], target) ||
      !this.clearLine(rear, target)
    )
      return false;
    const dx = target.x - rear.x,
      dy = target.y - rear.y;
    const side = (n: Point) => (n.x - rear.x) * dy - (n.y - rear.y) * dx;
    const out = (Math.sign(side(leader)) * leader.speed) / 60 / gap;
    if (this.valid({ x: leader.x + dy * out, y: leader.y - dx * out }))
      return false;
    const k = rear.speed / 60 / gap;
    const next = { x: rear.x + dx * k, y: rear.y + dy * k };
    const diameter = this.radius * 2;
    return (
      distance(next, leader) < diameter &&
      neighbors.some(
        (n) =>
          n !== leader &&
          !n.path.length &&
          friendly(n.id) &&
          distance(n, leader) <= diameter + 1e-10 &&
          distance(next, n) < diameter &&
          side(n) * side(leader) < 0,
      )
    );
  }

  // A rear fighter trapped against terrain cannot sidestep outward.
  // The front fighter must have a clear lane all the way to body contact.
  closeFile(
    a: Agent,
    rear: Agent,
    target: Agent,
    step: number,
    neighbors: readonly Agent[],
  ): Agent["path"] | undefined {
    const next = rear.path[0];
    const diameter = 2 * this.radius;
    const dx = rear.x - a.x,
      dy = rear.y - a.y;
    if (!next || rear.path.at(-1)?.pursuit !== "direct") return;
    // If both files hug the same wall, closing straight ahead still
    // leaves the follower directly behind the front rank.
    const side =
      Math.abs(next.x - rear.x) > Math.abs(next.y - rear.y) ? "y" : "x";
    const outward = Math.sign(rear[side] - a[side]) * step;
    if (
      distance(a, rear) > diameter ||
      dx * (next.x - rear.x) + dy * (next.y - rear.y) >= 0 ||
      dx * (target.x - a.x) + dy * (target.y - a.y) >= 0 ||
      !outward ||
      this.valid({ x: rear.x, y: rear.y, [side]: rear[side] + outward }) ||
      !this.valid({ x: a.x, y: a.y, [side]: a[side] + outward }) ||
      !this.clearLine(rear, target) ||
      neighbors.some(
        (n) => n !== a && n !== rear && distance(n, rear) < diameter + step,
      )
    )
      return;
    return this.straightApproach(a, target, diameter, neighbors);
  }
  // A front fighter can block the last stride of an ally aiming at
  // the same opponent. Step along the tangent to stay clear of the
  // opponent, just far enough to uncover the ally's direct strike.
  yieldStrike(
    a: Agent,
    rear: Agent,
    target: Agent,
    reach: number,
    stride: number,
    neighbors: readonly Agent[],
  ): Waypoint | undefined {
    const diameter = 2 * this.radius;
    // At body contact we have no space left to advance. Keep
    // an ordinary approach while a forward step is still possible.
    if (
      distance(a, target) > diameter * (1 + 1e-4) ||
      rear.path.length !== 1 ||
      rear.path[0].pursuit !== "direct" ||
      neighbors.some(
        (n) =>
          n !== a &&
          n !== rear &&
          n !== target &&
          distance(a, n) < diameter + stride,
      )
    )
      return;
    const strike = this.straightApproach(
      rear,
      target,
      reach,
      neighbors.filter((n) => n !== a),
    )?.[0];
    if (!strike || distance(strike, a) >= diameter) return;
    const dx = a.x - target.x,
      dy = a.y - target.y;
    const radius = distance(a, target);
    const lateral = (dx * (a.y - strike.y) - dy * (a.x - strike.x)) / radius;
    if (!lateral) return;
    // Intersect the tangent with the circle of clearance around the strike.
    const missing = diameter * diameter - distance(a, strike) ** 2;
    const walk =
      missing / (Math.abs(lateral) + Math.sqrt(lateral * lateral + missing));
    if (walk > stride) return;
    const step = (Math.sign(lateral) * walk) / radius;
    const slot: Waypoint = {
      x: a.x - dy * step,
      y: a.y + dx * step,
      pursuit: "direct",
    };
    if (
      this.valid(slot) &&
      this.visible(a, slot) &&
      this.clearLine(slot, target)
    )
      return slot;
  }
  // Two stationary files contest the same opening. If the trailing file
  // cannot step outward, make the smallest sideways adjustment that gives
  // it a full diameter. Stay clear of any third body for the entire step.
  yieldLane(
    a: Agent,
    rear: Agent,
    target: Point,
    stride: number,
    neighbors: readonly Agent[],
  ): Waypoint | undefined {
    const diameter = 2 * this.radius;
    if (
      rear.path.length !== 1 ||
      rear.path[0].pursuit !== "direct" ||
      distance(a, rear) > diameter
    )
      return;
    const axis =
      Math.abs(target.x - a.x) > Math.abs(target.y - a.y) ? "x" : "y";
    if ((a[axis] - rear[axis]) * (target[axis] - a[axis]) <= 0) return;
    const across = axis === "x" ? "y" : "x";
    const span = Math.sign(rear[across] - a[across]) * diameter;
    const slot: Waypoint = {
      x: a.x,
      y: a.y,
      [across]: rear[across] - span,
      pursuit: "direct",
    };
    if (
      !span ||
      distance(a, slot) > stride ||
      this.valid({ x: rear.x, y: rear.y, [across]: a[across] + span }) ||
      !this.valid(slot) ||
      !this.visible(a, slot) ||
      !this.clearLine(slot, target) ||
      !this.clearLine(rear, target) ||
      neighbors.some(
        (n) => n !== a && n !== rear && distance(a, n) < diameter + stride,
      )
    )
      return;
    return slot;
  }
  // Close pursuit targets a reachable spot on the near side of the target.
  // A blocked approach can fan out to either flank without moving the front rank.
  approach(
    a: Agent,
    target: Agent,
    reach: number,
    neighbors: readonly Agent[],
    acrossPost = false,
  ) {
    const angle = bearing(a.y - target.y, a.x - target.x);
    // When the front rank fills every usual contact slot, also try the
    // outside edge of reach before ordering a direct approach.
    const inner = Math.max(2 * this.radius, reach - this.radius * 0.35);
    for (const radius of [inner, reach - this.radius * 1e-4]) {
      if (radius < inner) break;
      const slots = Math.max(6, Math.floor((Math.PI * radius) / this.radius));
      const side = a.id % 2 ? 1 : -1;
      for (let i = 0; i < slots; i++) {
        const theta =
          angle +
          (side * (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2 * Math.PI) / slots;
        const p = {
          pursuit: "direct" as const,
          x: target.x + radius * cosine(theta),
          y: target.y + radius * sine(theta),
        };
        if (!this.valid(p)) continue;
        // A post can block a walk up to the target's center while
        // leaving a legal strike from our side of the opening.
        if (acrossPost) {
          if (
            this.visible(p, target) ||
            !this.clearLine(p, target) ||
            !this.visible(a, p)
          )
            continue;
        } else if (!this.visible(p, target)) continue;
        if (
          neighbors.some(
            (b) => b !== a && b !== target && distance(b, p) < this.radius * 2,
          )
        )
          continue;
        const route = this.route(a, p);
        if (route.length) return route;
      }
    }
    if (acrossPost) return [];
    const goal: Waypoint = { x: target.x, y: target.y, pursuit: "direct" };
    return this.route(a, goal);
  }
  // Opposing routes can share intermediate samples in a narrow passage.
  // Skip occupied samples only when the next one is directly reachable.
  private pass(
    u: Agent,
    start: Motion,
    other: Agent,
    agents: readonly Agent[],
  ) {
    const towards = other.path[0];
    const goal = u.path.find(endpoint);
    const incoming = other.path.find(endpoint);
    if (!goal?.destination || !incoming?.destination) return;
    const opposite =
      (goal.x - start.x) * (incoming.x - other.x) +
        (goal.y - start.y) * (incoming.y - other.y) <
      0;
    if (opposite && this.visible(u, goal, -grazing)) {
      const diameter = 2 * this.radius;
      // A nearby teammate can push a forming file towards a visible
      // slot behind a parked body. Cutting across that body would put
      // the same detour back on the next tick and reverse the turn.
      if (goal === u.path.at(-1)) {
        const same =
          goal.destination.x === incoming.destination.x &&
          goal.destination.y === incoming.destination.y;
        const gap = distance(start, incoming);
        const close =
          same &&
          gap < diameter &&
          distance(goal, incoming) < 2 * diameter &&
          distance(start, u.path[0]) < this.radius;
        const passing =
          same &&
          gap >= diameter &&
          distance(other, incoming) >= diameter &&
          distance(start, goal) < 3 * diameter;
        // Keep a short exit from a parked body when a teammate crosses
        // on a longer leg, as long as we are making progress. Two short
        // turns still need to release one another.
        const bend = u.path[0];
        const dx = goal.x - start.x,
          dy = goal.y - start.y;
        const x = bend.x - start.x,
          y = bend.y - start.y;
        const crossing =
          same &&
          towards !== incoming &&
          distance(other, towards) > diameter &&
          distance(start, towards) < distance(other, towards) &&
          distance(u, bend) < distance(start, bend);
        const backing =
          (towards === incoming || crossing) &&
          !bend.pace &&
          !bend.contactPace &&
          !bend.march &&
          !goal.pace &&
          !goal.contactPace &&
          !goal.march &&
          !goal.waitTicks &&
          distance(start, bend) < this.radius &&
          x * dx + y * dy < -Math.abs(x * dy - y * dx);
        if (close || passing || backing) {
          // Check a crossing shortcut as far as the bend's radius.
          // Against a direct approach only look one step ahead.
          const check = crossing && backing ? this.radius : start.budget;
          const scale = Math.min(1, check / (distance(start, goal) || 1));
          const step = { x: start.x + dx * scale, y: start.y + dy * scale };
          const blocks = (a: Agent) =>
            !a.path.length && distance(a, step) < diameter;
          if (
            backing &&
            agents.some((a) => blocks(a) && distance(a, bend) >= diameter)
          )
            return;
          if ((close || passing) && agents.some(blocks)) {
            if (close) {
              if (distance(step, u.path[0]) < distance(start, u.path[0]))
                return;
            } else {
              // If two moving files pin us against a parked rank, the
              // direct step will recreate the bend on the very next tick.
              const ring = agents.filter(
                (v) => v !== u && distance(v, start) < diameter + this.radius,
              );
              if (
                ring.some(
                  (v) =>
                    v !== other && v.path.length && distance(v, start) < diameter,
                ) &&
                this.enclosedSlot(start, ring)
              )
                return;
            }
          }
        }
      }
      // Release only the approach to this order. No later waypoint is
      // eligible, even if it also happens to be visible from this side.
      u.path.splice(0, u.path.indexOf(goal));
      return;
    }
    if (!opposite) {
      if (towards.destination && distance(towards, other) >= this.radius)
        return;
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
    agents: readonly Agent[],
    direct: boolean,
  ) {
    const d = this.radius * 2;
    const remaining = distance(start, goal);
    const parked: Point[] = agents.filter(
      (a) => !a.path.length && distance(start, a) < remaining + 3 * d,
    );
    if (!direct) return parked;
    // Count both sides of a wedge, even before a settling teammate
    // finishes closing the last half-body gap.
    let nearby = 0;
    for (const p of parked) {
      if (distance(start, p) < 1.5 * d && ++nearby >= 2) return parked;
    }
    const center = goal.destination;
    if (!center) return null;
    for (const a of agents) {
      const slot = a.path[0];
      if (
        slot?.destination &&
        slot.destination.x === center.x &&
        slot.destination.y === center.y &&
        distance(start, a) < d + 1e-6 &&
        distance(a, slot) < d &&
        distance(start, slot) < d &&
        distance(goal, slot) < Math.min(2 * d, remaining) &&
        parked.every((p) => distance(p, slot) >= d)
      )
        return [...parked, slot];
    }
    return null;
  }

  private remainingLength(a: Agent) {
    let length = 0,
      prev: Point = a;
    for (const point of a.path) {
      length += distance(prev, point);
      prev = point;
    }
    return length;
  }

  // Adjacent body clearances can close a ring around an interior slot.
  // A closed ring needs overlapping neighbors all the way around, with
  // no angular gap of half a turn or more.
  private enclosedSlot(slot: Point, ring: Point[]) {
    const reach = 4 * this.radius;
    if (ring.length < 3) return false;
    // A ring entirely on one side cannot enclose a slot.
    let left = false,
      right = false,
      above = false,
      below = false;
    for (const p of ring) {
      if (p.x < slot.x) left = true;
      if (p.x > slot.x) right = true;
      if (p.y < slot.y) above = true;
      if (p.y > slot.y) below = true;
      if (left && right && above && below) break;
    }
    if (!(left && right && above && below)) return false;
    const angle = (p: Point) => bearing(p.y - slot.y, p.x - slot.x);
    ring.sort((a, b) => angle(a) - angle(b));
    return ring.every((a, i) => {
      const b = ring[(i + 1) % ring.length];
      return (
        distance(a, b) < reach &&
        (a.x - slot.x) * (b.y - slot.y) > (a.y - slot.y) * (b.x - slot.x)
      );
    });
  }

  // A final rank can permanently close a ring around an empty slot.
  // Wait before closing the last gap, even if the incoming unit
  // has a straight final leg with no intermediate sample at this seat.
  private leaveOpening(
    u: Agent,
    seat: Waypoint,
    agents: Agent[],
    dt: number,
    resting: Agent[],
  ) {
    const center = seat.destination,
      d = 2 * this.radius;
    if (
      !center ||
      seat.pace ||
      seat.contactPace ||
      seat.march ||
      u.path.some((p) => p.waitTicks) ||
      !u.speed ||
      dt <= 0
    )
      return;
    const remaining = distance(u, seat);
    const near = remaining <= 2 * d;
    if (
      !near &&
      (remaining <= 3 * d || this.remainingLength(u) > remaining + d)
    )
      return;
    // A closing slot must connect to parked bodies on either side.
    // Only bodies within three links of the slot can enter a ring.
    const local: Agent[] = [];
    let sides = 0;
    for (const v of resting) {
      if (
        v.path.length ||
        Math.abs(v.x - seat.x) >= 6 * d ||
        Math.abs(v.y - seat.y) >= 6 * d
      )
        continue;
      local.push(v);
      if (distance(v, seat) < 2 * d) sides++;
    }
    if (local.length < 3) return;
    if (!near || (u.path.length === 1 && remaining > d)) {
      // Two adjacent vacant slots can leave one another's rings open
      // even as the next arrival seals them both. On a nearly straight
      // approach, give the closer pair time to use the last opening
      // before any of the three enters final contact recovery.
      if (!near && sides < 2) return;
      const pending: Agent[] = [];
      if (sides >= 2)
        for (const v of agents) {
          // An eligible closing pair spans two links from this seat,
          // with at most six diameters of remaining approach.
          if (
            !v.path.length ||
            v === u ||
            !v.speed ||
            Math.abs(v.x - seat.x) > 10 * d ||
            Math.abs(v.y - seat.y) > 10 * d
          )
            continue;
          // Don't pin another unit to its bend while waiting.
          if (!near && v.path.length > 1 && distance(v, u) < d + v.speed * dt)
            return;
          const q = v.path[v.path.length - 1];
          if (
            (!near && v.path[0].waitTicks) ||
            q.destination?.x !== center.x ||
            q.destination.y !== center.y ||
            q.pace ||
            q.contactPace ||
            q.march ||
            distance(q, seat) >= 4 * d
          )
            continue;
          const gap = distance(v, q);
          if (
            (near ? gap <= 6 * d : gap > 3 * d && gap < remaining) &&
            v.path.find(endpoint) === q
          )
            pending.push(v);
        }
      for (const a of pending) {
        const p = a.path.at(-1)!;
        if (distance(p, seat) >= 2 * d) continue;
        // On a short final leg the first arrival can occupy our slot
        // while yielding to an incoming detour. Keep the exit clear
        // for both when the detour reaches contact or the first waits.
        if (
          near &&
          (a.path.length > 1 ||
            distance(a, p) > 2 * d ||
            distance(a, seat) >= d)
        )
          continue;
        for (const b of pending) {
          const q = b.path.at(-1)!;
          if (a === b || distance(p, q) >= 2 * d) continue;
          if (
            near &&
            (distance(q, seat) < 2 * d ||
              distance(b, q) < 2 * d ||
              b.path[0].waitTicks ||
              (!p.waitTicks &&
                (b.path.length === 1 || distance(b, u) > d + b.speed * dt)))
          )
            continue;
          const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
          const ring = local.filter(
            (v) => distance(p, v) < 2 * d || distance(q, v) < 2 * d,
          );
          if (
            ring.length < 3 ||
            this.enclosedSlot(mid, ring) ||
            !this.enclosedSlot(mid, [...ring, seat])
          )
            continue;
          // As below, each turn needs a body of clearance on each side.
          const clearance = near ? 2 * d : 0;
          const delay =
            (this.remainingLength(a) + clearance) / a.speed +
            (this.remainingLength(b) + clearance) / b.speed;
          u.path[0].waitTicks = Math.ceil(delay / dt);
          return;
        }
      }
      if (!near) return;
    }
    for (const a of agents) {
      if (a === u || !a.speed || !a.path.length || a.path[0].waitTicks)
        continue;
      const order = a.path.at(-1)!;
      if (
        !order.destination ||
        order.pace ||
        order.contactPace ||
        order.march ||
        order.destination.x !== center.x ||
        order.destination.y !== center.y ||
        distance(seat, order) >= 2 * d ||
        distance(a, order) <= 2 * d ||
        distance(a, order) > 6 * d ||
        a.path.find(endpoint) !== order ||
        // A detour must use this seat. For a straight approach we
        // can yield early on the last leg. Otherwise require the
        // waiting body to lie between the incoming unit and its slot.
        (a.path.length > 1
          ? !a.path.some((p) => distance(p, seat) < d)
          : (u.path.length > 1 || distance(u, seat) < d) &&
            (a.x - u.x) * (order.x - u.x) + (a.y - u.y) * (order.y - u.y) >= 0)
      )
        continue;
      const parked = local.filter((p) => distance(p, order) < 2 * d);
      if (parked.length < 3 || this.enclosedSlot(order, parked)) continue;
      const length = this.remainingLength(a);
      const joint = !this.enclosedSlot(order, [...parked, seat]);
      if (joint) {
        // Two neighbors can seal the last two openings together. Yield
        // before contact if a second file is on its final approach and
        // expected to close the other gap before the detour is complete.
        if (a.path.length === 1) continue;
        const entering = u.path.length === 1 && remaining < d;
        if (!entering && (distance(a, u) > d + a.speed * dt || remaining < d))
          continue;
        const closing = agents.find((p) => {
          if (p === u || p === a || !p.speed || p.path[0]?.waitTicks)
            return false;
          const next = p.path.at(-1);
          return (
            next?.destination?.x === center.x &&
            next.destination.y === center.y &&
            !next.pace &&
            !next.contactPace &&
            !next.march &&
            distance(next, order) < 2 * d &&
            (!entering ||
              (p.path.length > 1 &&
                distance(next, seat) >= d &&
                distance(next, seat) < 2 * d &&
                p.path.some((q) => distance(q, seat) < d))) &&
            p.path.find(endpoint) === next &&
            this.remainingLength(p) / p.speed < length / a.speed &&
            this.enclosedSlot(order, [...parked, seat, next])
          );
        });
        if (!closing) continue;
        if (entering) {
          // Both turns run through this last slot. Waiting here
          // would block the file, so clear both bodies to the outside
          // of the nearer turn. Only pause if the exit is open.
          const other = closing.path.at(-1)!;
          const scale = (2 * d) / distance(seat, other);
          const via = {
            x: u.x + (seat.x - other.x) * scale,
            y: u.y + (seat.y - other.y) * scale,
          };
          if (
            !this.valid(via) ||
            !this.visible(u, via) ||
            !this.visible(via, seat) ||
            agents.some((p) => p !== u && distance(p, via) < d)
          )
            continue;
          seat.waitTicks = Math.ceil((length + 2 * d) / (a.speed * dt));
          u.path.unshift(via);
          return;
        }
      }
      // Allow a body of clearance on either side of the turn.
      u.path[0].waitTicks = Math.ceil((length + 2 * d) / (a.speed * dt));
      // If two other moving neighbors already press against this
      // unit, stepping aside can send both into the same opening.
      // Keep the wait in place until those contacts clear.
      if (!joint) {
        const reach = d + Math.min(u.speed * dt, d / 100);
        let touching = 0;
        for (const b of agents)
          if (
            b !== u &&
            b !== a &&
            b.path.length &&
            distance(b, u) < reach &&
            ++touching === 2
          )
            return;
      }
      // Waiting in the gap can plug it. Try the usual outward step.
      // When space is tight, only accept a shorter one if it actually
      // opens the ring. Walk both legs under normal contact and pace.
      const span = distance(u, order) || 1;
      for (const step of [d, this.radius, this.radius / 2]) {
        const scale = step / span;
        const via = {
          x: u.x + (u.x - order.x) * scale,
          y: u.y + (u.y - order.y) * scale,
        };
        if (
          this.valid(via) &&
          this.visible(u, via) &&
          this.visible(via, u.path[0]) &&
          agents.every((b) => b === u || distance(via, b) >= d) &&
          (step === d || !this.enclosedSlot(order, [...parked, via]))
        ) {
          u.path.unshift(via);
          break;
        }
        if (joint) break;
      }
      return;
    }
  }

  // Leave a final turn open for a neighbor in the same formation.
  // Only ordinary arrivals can yield. Never move a settled actor, advance
  // a waypoint or retime a scheduled route.
  private keepTurnOpen(
    a: Agent,
    order: Waypoint,
    agents: Agent[],
    dt: number,
    start: Motion,
  ) {
    const d = 2 * this.radius;
    const center = order.destination;
    const bend = a.path[0];
    const newDetour = start.goal === order;
    const stalled = distance(start, a) < 1e-7;
    const corner = newDetour && a.path.length > 2 && distance(a, order) < 2 * d;
    if (
      !stalled &&
      !corner &&
      (!newDetour ||
        a.path.length !== 2 ||
        distance(a, order) < distance(start, order))
    )
      return;
    if (
      !center ||
      order.pace ||
      order.contactPace ||
      order.march ||
      !a.speed ||
      dt <= 0 ||
      distance(a, order) >= 3 * d ||
      endpoint(bend) ||
      bend.pace ||
      bend.waitTicks ||
      bend.march
    )
      return;

    for (const b of agents) {
      const seat = b.path[0];
      if (
        b.path.length !== 1 ||
        !seat?.destination ||
        seat.destination.x !== center.x ||
        seat.destination.y !== center.y ||
        seat.pace ||
        seat.contactPace ||
        seat.march ||
        seat.waitTicks ||
        !b.speed ||
        // A detour can swing past a distant slot. For an existing bend,
        // test the actual contact and mutual obstruction below.
        (newDetour && distance(order, seat) >= 2 * d)
      )
        continue;
      const left = distance(b, seat);
      if (!newDetour || left < d) {
        // Two neighbors can each cover the other's next step. Give the
        // one clearing the bend a body length to leave the occupied slot.
        if (left >= d) continue;
        if (corner) {
          // A new turn can start on a teammate's slot. The first sample
          // may be underfoot, so check the outgoing step as well before
          // the arriving teammate seals that turn.
          if (
            distance(a, seat) >= this.radius ||
            distance(a, b) > d + b.speed * dt ||
            (distance(b, bend) >= d &&
              (distance(a, bend) > start.budget || distance(b, a.path[1]) >= d))
          )
            continue;
        } else if (
          distance(a, seat) >= d ||
          distance(a, b) > d + 1e-6 ||
          distance(b, bend) >= d
        )
          continue;
        // Between two square clearances, a teammate covering our exit
        // can force a direct path again on the next tick. Yield on the
        // first blocked bend before this creates a cycle.
        if (newDetour && !corner) {
          if (a.path.length !== 2) continue;
          let parked = 0;
          for (const p of agents)
            if (
              !p.path.length &&
              Math.max(Math.abs(a.x - p.x), Math.abs(a.y - p.y)) < d
            )
              parked++;
          if (parked < 2) continue;
        }
        // Freezing on contact can seal a wedge between two parked
        // neighbors. Where space allows, step away from the occupied
        // bend and touching bodies before yielding. The same collision
        // and walking budget as any other waypoint apply on the next tick.
        // If the first step would hit a nearby parked neighbor,
        // include all parked bodies within reach of this sidestep.
        // Leave other moving files room to clear the turn first.
        for (const reach of [d + 1e-6, d + this.radius]) {
          let x = b.x - a.x,
            y = b.y - a.y;
          for (const p of agents) {
            if (p.path.length || distance(b, p) > reach) continue;
            x += b.x - p.x;
            y += b.y - p.y;
          }
          const span = length2D(x, y);
          if (span > 1e-6) {
            const scale = (newDetour ? d : this.radius) / span;
            const via = { x: b.x + x * scale, y: b.y + y * scale };
            if (
              (!corner ||
                (distance(via, bend) >= d && distance(via, a.path[1]) >= d)) &&
              this.valid(via) &&
              this.visible(b, via) &&
              this.visible(via, seat) &&
              agents.every((p) => p === b || distance(via, p) >= d)
            ) {
              b.path.unshift(via);
              break;
            }
          }
          if (
            agents.some(
              (p) =>
                p !== a &&
                p !== b &&
                p.path.length &&
                distance(b, p) < d + this.radius,
            )
          )
            break;
        }
        // Leave just the turn clear. A longer detour may circle a whole
        // rank, so let the neighbor return as soon as it steps aside.
        if (corner) return;
        // A new detour may immediately revert. Don't freeze a teammate
        // in the opening if there is no safe sidestep.
        if (newDetour && b.path.length === 1) continue;
        // For a new route leave a body of clearance at either end
        // of the turn, as in leaveOpening.
        const delay = newDetour ? this.remainingLength(a) + 2 * d : d;
        seat.waitTicks = Math.ceil(delay / (dt * a.speed));
        return;
      }
      // A newly planned detour can pass through the last opening into
      // a crowded rank. Defer an incoming neighbor whose slot it crosses
      // until the detouring actor is expected to reach its own slot.
      if (!stalled || !a.path.some((p) => distance(p, seat) < d)) continue;
      const parked = agents.filter(
        (u) => !u.path.length && distance(u, order) < 2 * d,
      );
      if (parked.length < 3) continue;
      const delay = this.remainingLength(a) / a.speed - left / b.speed;
      if (delay <= 0) continue;
      seat.waitTicks = Math.ceil(delay / dt);
      // The first sample can be underfoot. If waiting here blocks the
      // outgoing bend, step a body length away before yielding there.
      const turn = a.path[1];
      const gap = distance(b, turn);
      if (distance(a, bend) <= start.budget && gap < d && gap > 1e-7) {
        const scale = d / gap;
        const via = {
          x: b.x + (b.x - turn.x) * scale,
          y: b.y + (b.y - turn.y) * scale,
        };
        if (
          this.valid(via) &&
          this.visible(b, via) &&
          this.visible(via, seat) &&
          agents.every((p) => p === b || distance(p, via) >= d) &&
          a.path.every((p) => distance(p, via) >= d)
        )
          b.path.unshift(via);
      }
    }
  }

  // Return a short, visible exit from square body clearances before a
  // detour on the temporary field. The input point stays on this field.
  leaveContact(start: Point, obstacles: readonly Point[], field: Field) {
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
    agents: readonly Agent[],
    mode: "parked" | "arriving" | "blocked" | "formation",
  ) {
    const contact = mode === "formation" ? "blocked" : mode;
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
    const end = u.path.length === 1 ? 0 : u.path.findIndex(endpoint);
    if (end < 0) return false;
    const goal = u.path[end];
    if (mode !== "parked" && mode !== "formation" && goal.destination)
      return false;
    const d = this.radius * 2;
    const coversGoal = (p: Point) =>
      Math.max(Math.abs(goal.x - p.x), Math.abs(goal.y - p.y)) < d &&
      (contact !== "blocked" || distance(goal, p) < d);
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
          (!a.path.length || (contact === "blocked" && a === blocker)) &&
          (distance(start, a) < 3 * d ||
            (a.x === goal.bypass?.x && a.y === goal.bypass.y)) &&
          !coversGoal(a),
      );
      // A partial rank sends the bypass back through a neighbor just
      // outside the search radius. Finish the row of parked bodies whose
      // clearances overlap before committing a long march to either side.
      if (
        mode === "parked" &&
        goal.destination &&
        !goal.march &&
        !this.valid({
          x: start.x + ((goal.x - start.x) * d) / remaining,
          y: start.y + ((goal.y - start.y) * d) / remaining,
        })
      ) {
        const rank = new Set(obstacles);
        for (const p of rank)
          for (const a of agents)
            if (
              !a.path.length &&
              !rank.has(a) &&
              distance(p, a) < 2 * d &&
              !coversGoal(a)
            )
              rank.add(a);
        obstacles = [...rank];
      }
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
    // On a long approach, backing out of a parked body's square
    // clearance can steer into a teammate taking our current spot.
    // The next contact would clear the bend and rebuild it each
    // alternate tick. Let separation resolve the immediate crossing.
    const center = goal.destination;
    if (
      mode === "parked" &&
      end === 0 &&
      remaining >= 3 * d &&
      (via.x - start.x) * (goal.x - start.x) +
        (via.y - start.y) * (goal.y - start.y) <
        0 &&
      center &&
      agents.some((a) => {
        const seat = a.path[0];
        return (
          a !== u &&
          a.path.length === 1 &&
          seat.destination?.x === center.x &&
          seat.destination.y === center.y &&
          distance(start, seat) < d &&
          distance(a, via) < d &&
          (goal.x - start.x) * (seat.x - a.x) +
            (goal.y - start.y) * (seat.y - a.y) <
            0
        );
      })
    )
      return false;
    // A worker can legally stand diagonally beside another body even
    // inside its square planning margin. Reverse the same visible exit on
    // arrival, leaving the last step to the original, circular contact.
    const approach =
      contact === "blocked" ? this.leaveContact(goal, obstacles, field) : goal;
    if (!approach) return false;
    let leg = field.route(via, approach);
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
      leg = field.route(via, approach);
    }
    if (!leg.length) return false;
    if (via !== start) leg.unshift(via);
    leg.pop(); // Keep the exact endpoint and all queued orders.
    if (approach !== goal) leg.push(approach);
    // Replacing a route with the same first step would cancel this tick's
    // progress again on every contact.
    if (leg.length && end > 0 && distance(leg[0], next) < 1e-6) return false;
    if (!leg.length && end === 0 && !goal.destination) return false;
    if (leg.length && goal.pursuit) {
      u.path[end] = { ...goal, routed: true, pursuit: "detour" };
      delete u.path[end].slip;
    } else if (
      !goal.destination &&
      mode === "parked" &&
      !local &&
      !goal.pursuit
    ) {
      // The opposite side of a wall can be more than three body widths
      // away. Keep the previous blocker in the next search only while it
      // remains parked. A new order gets a fresh endpoint.
      u.path[end] = {
        ...goal,
        routed: true,
        bypass: { x: blocker.x, y: blocker.y },
      };
    } else if (!goal.destination && !goal.routed)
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
  // A long-lived job can detect a jam across multiple bends, even when
  // neighbors keep nudging it enough to reset the per-step contact test.
  // Try a route around a touching body before giving up the current slot.
  retryContact(a: Agent, bodies: readonly Agent[]): boolean {
    if (!a.path.length) return false;
    for (const neighbor of bodies) {
      if (
        neighbor !== a &&
        distance(a, neighbor) < 2 * this.radius + 0.002 &&
        this.detour(a, a, neighbor, bodies, "blocked")
      )
        return true;
    }
    return false;
  }

  // A file can get pushed past its entry against a staggered post,
  // then try to double back into its followers. Allow time to clear
  // both turns and the passage before asking that file to yield.
  private clearEntry(a: Agent, stride: number, agents: Agent[]) {
    const [entry, exit] = a.path;
    if (!exit?.pace || endpoint(exit)) return;
    const d = 2 * this.radius;
    const dx = exit.x - entry.x,
      dy = exit.y - entry.y;
    const along = (a.x - entry.x) * dx + (a.y - entry.y) * dy;
    if (along <= 1e-6 || this.visible(a, exit, -grazing)) {
      if (entry.blockedTicks) delete entry.blockedTicks;
      return;
    }

    const ticks = (entry.blockedTicks ?? 0) + 1;
    if (ticks * stride < distance(entry, exit) + 2 * d) {
      entry.blockedTicks = ticks;
      return;
    }
    delete entry.blockedTicks;
    // Only move the intermediate bend. Retain clearance at the corner
    // and keep both visible legs, the same pace, exit and assigned slot.
    const via = {
      x: dx ? a.x - Math.sign(dx) * cornerMargin : entry.x,
      y: dy ? a.y - Math.sign(dy) * cornerMargin : entry.y,
    };
    // A near entry can already be within one stride, but the next
    // file pins us against the post. Step along the outside face to
    // give it room to pass, keeping our original entry and exit.
    // A previous correction may already have projected the bend onto
    // this same face. If still pinned outside the lane, projecting it
    // again cannot help. Limit the step to the mouth of the passage.
    const gap = distance(a, entry);
    if (
      gap <= stride ||
      (gap >= this.radius &&
        gap <= d &&
        distance(entry, via) < cornerMargin &&
        agents.some(
          (b) =>
            b !== a && b.path[0]?.laneHalfWidth && distance(a, b) < d + 1e-6,
        ))
    ) {
      const side = {
        x: dy ? a.x + Math.sign(a.x - entry.x) * (d + cornerMargin) : via.x,
        y: dx ? a.y + Math.sign(a.y - entry.y) * (d + cornerMargin) : via.y,
        pace: entry.pace,
      };
      if (
        this.valid(side) &&
        this.visible(a, side) &&
        this.visible(side, entry) &&
        agents.every((p) => p === a || distance(p, side) >= d)
      ) {
        a.path.unshift(side);
        entry.waitTicks = Math.ceil(d / stride);
        return;
      }
    }
    if (this.valid(via) && this.visible(a, via) && this.visible(via, exit))
      a.path[0] = { ...entry, ...via };
    // A curved approach can press on the same turn without a lane
    // marker. Yield only touching followers in this formation when
    // the lead is ready to finish the bend.
    const center =
      distance(a, via) <= stride
        ? a.path.find(endpoint)?.destination
        : undefined;
    for (const b of agents) {
      const [turn, next] = b.path;
      if (
        b === a ||
        !turn ||
        turn.waitTicks ||
        (b.x - a.x) * dx + (b.y - a.y) * dy >= 0 ||
        distance(a, b) > d + 1e-6
      )
        continue;
      if (!turn.laneHalfWidth || next?.x !== exit.x || next.y !== exit.y) {
        if (!center || endpoint(turn) || turn.march) continue;
        const other = b.path.find(endpoint)?.destination;
        if (other?.x !== center.x || other.y !== center.y) continue;
      }
      turn.waitTicks = Math.ceil(d / stride);
    }
  }

  private recoverContact(
    a: Agent,
    agents: Agent[],
    step: number,
    before: readonly Motion[],
  ) {
    const head = a.path[0],
      d = 2 * this.radius;
    if (!step || (a.path.length === 1 && distance(a, head) <= d)) return;
    if (head.laneHalfWidth) return this.clearEntry(a, step, agents);
    // Near the end of a move, a teammate may spend the whole approach
    // balancing against us. Route around that body only after two body
    // lengths of denied motion. Never redirect a reserved or paced leg.
    const order = a.path.length === 1 ? head : a.path.find(endpoint);
    const center = order?.destination;
    if (order && center) {
      // Include bends near the final slot, never a queued waypoint.
      const remaining = distance(a, order);
      // A stationary neighbor can wedge a long march against terrain.
      // After a body length of denied motion, retry the current leg
      // with exact clearance faces. Leave reservations and queues intact.
      if (
        head !== order &&
        remaining >= 6 * d &&
        !this.travel &&
        !order.march &&
        !order.contactPace
      ) {
        const ticks = (head.blockedTicks ?? 0) + 1;
        if (ticks * step < d) {
          head.blockedTicks = ticks;
          return;
        }
        delete head.blockedTicks;
        for (const b of agents) {
          if (
            !b.path.length &&
            distance(a, b) <= d &&
            this.detour(a, a, b, agents, "formation")
          )
            return;
        }
        return;
      }
      if (
        this.travel ||
        order !== a.path.at(-1) ||
        order.pace ||
        order.march ||
        order.contactPace ||
        head.pace ||
        head.march ||
        head.contactPace ||
        (head !== order && (remaining <= d || remaining >= 6 * d))
      )
        return;
      const ticks = (head.blockedTicks ?? 0) + 1;
      if (ticks * step < 2 * d) {
        head.blockedTicks = ticks;
        return;
      }
      delete head.blockedTicks;
      // The front of a passing formation presses sideways while the
      // other column clears. Don't detour around our own back rank
      // here. The normal counterflow correction separates the files.
      if (
        head === order &&
        distance(a, order) >= 3 * d &&
        before.some(
          (b) =>
            b.length === 1 &&
            b.order?.destination &&
            (b.order.destination.x !== center.x ||
              b.order.destination.y !== center.y) &&
            distance(a, b) < 2 * d + step &&
            (b.order.x - b.x) * (order.x - a.x) +
              (b.order.y - b.y) * (order.y - a.y) <
              0,
        )
      )
        return;
      const contact = Math.min(step, d / 100);
      for (let i = 0; i < agents.length; i++) {
        const b = agents[i];
        const gap = distance(a, b) - d;
        if (a === b || gap >= contact) continue;
        // A queue can restart on the retry tick. With a gap between two
        // direct approaches, let a neighbor moving freely clear the way.
        if (
          gap > 1e-6 &&
          head.destination &&
          b.path[0]?.destination &&
          distance(before[i], b) > before[i].budget / 2
        )
          continue;
        if (head !== order) {
          // A bend can stay clear as two neighbors settle across the
          // segment leading to it. Replan the last leg out of this
          // wedge before trying to reach the same sample again.
          if (
            !b.path.length &&
            remaining > 2 * d &&
            distance(a, head) > d &&
            distance(b, head) >= d &&
            agents.some(
              (p) =>
                p !== b &&
                !p.path.length &&
                distance(a, p) - d < contact &&
                distance(p, head) >= d,
            ) &&
            this.detour(a, a, b, agents, "formation")
          )
            return;
          if (remaining >= 3 * d) continue;
        }
        const other = b.path.find(endpoint);
        if (
          other?.destination?.x === center.x &&
          other.destination.y === center.y &&
          !other.march &&
          !other.pace &&
          !other.contactPace &&
          !b.path[0].waitTicks &&
          this.detour(a, a, b, agents, "formation")
        )
          return;
      }
      return;
    }
    if (a.path.length > 1 && !order?.routed) return;
    // A stalled rider can rest just outside exact contact between two
    // parked bodies. At opposing bends only the higher ID steps aside.
    const blockers = agents.filter((b) => {
      if (distance(a, b) >= d + Math.min(step, d / 100)) return false;
      if (!b.path.length) return true;
      const other = b.path[0];
      if (a.path.length === 1) return false;
      // Let a neighbor finish its arrival if we're standing on its slot.
      if (b.path.length === 1)
        return (
          !!other.routed && distance(b, other) < d && distance(a, other) < d
        );
      if (a.id <= b.id) return false;
      const opposed = (u: Point, v: Point) =>
        (u.x - a.x) * (v.x - b.x) + (u.y - a.y) * (v.y - b.y) < 0;
      // Small curve samples can face the same direction at the instant
      // two opposing patrols meet. Test the destinations when our next
      // step is inside their body. Leave combat pursuit to the planner.
      if (order?.routed && !order.pursuit && distance(b, head) < d) {
        const incoming = b.path.find(endpoint);
        if (
          incoming?.routed &&
          !incoming.pursuit &&
          (opposed(head, other) || opposed(order, incoming))
        )
          return true;
      }
      return (
        opposed(head, other) &&
        (distance(a, other) < d ||
          (distance(a, head) < d &&
            distance(b, other) < d &&
            distance(head, other) < d))
      );
    });
    if (!blockers.length) {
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
    for (const blocker of blockers)
      if (this.detour(a, a, blocker, agents, "blocked")) break;
  }

  // Return the usable width when the facing files constrain each other.
  // The obstacles already include clearance for one body.
  private constrainedWidth(
    x: number,
    y: number,
    horizontal: boolean,
    goal: Point,
    incoming: Point,
  ) {
    let left = Infinity,
      right = Infinity;
    for (const wall of this.nearby(x, y)) {
      if (
        horizontal
          ? Math.abs(wall.x - x) > wall.w / 2
          : Math.abs(wall.y - y) > wall.h / 2
      )
        continue;
      const side = horizontal ? wall.y - y : wall.x - x;
      const half = (horizontal ? wall.h : wall.w) / 2;
      if (side > 0) right = Math.min(right, side - half);
      else left = Math.min(left, -side - half);
    }
    const width = left + right;
    if (width === Infinity) return;
    if (width > 4 * this.radius) {
      // Straight files have room to pass. A file turning around the
      // exit post still needs space to clear the opposing front rank.
      const a = horizontal ? goal.y - y : goal.x - x;
      const b = horizontal ? incoming.y - y : incoming.x - x;
      if (Math.min(a, b) >= -left && Math.max(a, b) <= right) return;
    }
    return width;
  }

  // Pick a consistent side before opposing files fill the entire gap.
  // A full sidestep asks for three radii per diameter of forward motion.
  // Both components share the same terrain-adjusted speed limit.
  private makeRoom(a: Agent, step: Motion, steps: Motion[]) {
    const goal = step.order;
    if (!step.goal || !goal?.destination || this.obstacles.length < 2) return;
    // A reserved trajectory already clears every other file at this tick.
    // Even a small sidestep can put it in the next file's lane.
    if (goal.march === "reserved") return;
    // A paced bend already aims down its assigned side of a tight passage.
    if (step.goal.pace && goal.contactPace && !goal.pace) return;
    const d = 2 * this.radius;
    const distanceLeft = distance(step, goal);
    if (distanceLeft < d) return;
    const nx = (goal.x - step.x) / distanceLeft;
    const ny = (goal.y - step.y) / distanceLeft;
    const horizontal = Math.abs(nx) > Math.abs(ny);
    let pressure = 0,
      turn = false;
    for (const p of steps) {
      const other = p.order;
      if (
        !p.goal ||
        !other?.destination ||
        (other.destination.x === goal.destination.x &&
          other.destination.y === goal.destination.y)
      )
        continue;
      const dx = p.x - step.x,
        dy = p.y - step.y;
      const ahead = nx * dx + ny * dy;
      const side = nx * dy - ny * dx;
      if (ahead < 0 || ahead > 6 * d || side > d || side < -2 * d) continue;
      if (nx * (other.x - p.x) + ny * (other.y - p.y) >= 0) continue;
      const room = this.constrainedWidth(
        (step.x + p.x) / 2,
        (step.y + p.y) / 2,
        horizontal,
        goal,
        other,
      );
      if (room === undefined || room < d) continue;
      let squeeze = Math.min(1, (d - side) / d);
      // Wider passages can carry separate files. Only bias a pair that
      // can make contact in the next two ticks. Ramp up continuously so
      // a sidestep doesn't snap back as soon as bodies stop touching.
      if (room > 2 * d) {
        step.turnCenter = goal.destination;
        p.turnCenter = other.destination;
        const lookahead = 2 * (step.budget + p.budget);
        if (!lookahead || side < -d) continue;
        const gap = length2D(dx, dy);
        if (gap >= d + lookahead) continue;
        squeeze *=
          Math.min(1, (d + lookahead - gap) / lookahead) * ((2 * d) / room);
      }
      if (squeeze > pressure) {
        pressure = squeeze;
        turn = room > 2 * d;
      }
      if (pressure === 1) break;
    }
    if (!pressure) return;
    const slide = 1.5 * step.budget * pressure;
    // During an exit turn the final rank may be well outside the gap.
    // Keep the sidestep perpendicular to the passage. Sliding relative to
    // the distant slot can push a front unit back into its own column.
    const tx = turn ? (horizontal ? Math.sign(nx) : 0) : nx;
    const ty = turn ? (horizontal ? 0 : Math.sign(ny)) : ny;
    const dx = a.x - step.x + ty * slide,
      dy = a.y - step.y - tx * slide;
    const scale = Math.min(1, step.budget / (length2D(dx, dy) || 1));
    const p = { x: step.x + dx * scale, y: step.y + dy * scale };
    if (
      this.valid(p) &&
      this.visible(step, p) &&
      this.visible(p, a.path[0], -grazing)
    ) {
      a.x = p.x;
      a.y = p.y;
    }
  }

  // A contact can push the next file into a wall or through another file.
  // Check the entire tick in the pair's relative frame. Remove the excess
  // inward travel while preserving tangential motion and resting positions.
  private settle(agents: Agent[], steps: Motion[], pairs: Contact[]) {
    const d = 2 * this.radius;
    const clearance = d - d * 1e-4;
    const slides = 6;
    let brakes = slides + 8;
    // After a few passes, only shorten steps. Otherwise a wall can keep
    // transferring pressure back and forth across the same rank.
    const adjust = (
      i: number,
      j: number,
      nx: number,
      ny: number,
      approach: number,
      total: number,
      excess: number,
      braking: boolean,
    ) => {
      const start = steps[i],
        a = agents[i];
      if (!start.goal) return;
      const center = column(start.order);
      const next = steps[j].order?.destination;
      const file = center && next && center.x === next.x && center.y === next.y;
      if (!braking) {
        const both = !!steps[j].goal;
        // Share a squeeze equally. On a commanded march the unit walking
        // into contact absorbs more of it, so the leader can keep going.
        let share = both ? 0.5 : 1;
        if (file && total > 0) {
          // A following rank yields to the file ahead of it. Sharing this
          // impulse equally can pin the front unit against a gate post.
          const x = center.x - start.x,
            y = center.y - start.y;
          const forward = (x * nx + y * ny) / (length2D(x, y) || 1);
          share = Math.min(1, Math.max(0, 0.5 - 0.5 * forward));
        } else if (both && start.order?.destination && total > 0)
          share = 0.25 + 0.5 * (Math.max(0, approach) / total);
        const dx = a.x - start.x + excess * share * nx;
        const dy = a.y - start.y + excess * share * ny;
        const scale = Math.min(1, start.budget / (length2D(dx, dy) || 1));
        const p = { x: start.x + dx * scale, y: start.y + dy * scale };
        // Once a pursuer has rounded a repaired bend, a small slide
        // behind the wall can force it to repeat the same turn.
        const protect =
          start.goal.repairedBend &&
          start.goal === a.path[0] &&
          distance(start, p) <= start.budget / 2 &&
          distance(p, start.goal.repairedBend) <= start.budget &&
          ((start.goal.pursuit && !start.goal.routed) ||
            (p.x - start.x) * (start.goal.repairedBend.x - start.x) +
              (p.y - start.y) * (start.goal.repairedBend.y - start.y) >
              0);
        if (
          this.valid(p) &&
          this.visible(start, p) &&
          ((both && !protect) ||
            !a.path.length ||
            this.visible(p, a.path[0], -grazing))
        ) {
          a.x = p.x;
          a.y = p.y;
          return;
        }
        if (file) return;
      }
      if (approach <= 0) return;
      // Keep tangential motion at a post, including a stationary unit
      // blocking the head of a commanded formation. Only the inward
      // movement needs braking. Pass that pressure back through the ranks.
      const parked = start.order?.destination && !steps[j].goal;
      if ((file || parked) && excess < start.budget) {
        brakes = 3 * slides;
        const amount = approach * Math.min(1, excess / total);
        const p = { x: a.x + nx * amount, y: a.y + ny * amount };
        if (this.valid(p) && this.visible(start, p)) {
          a.x = p.x;
          a.y = p.y;
          return;
        }
      }
      const fraction = Math.max(0, 1 - excess / total);
      a.x = start.x + (a.x - start.x) * fraction;
      a.y = start.y + (a.y - start.y) * fraction;
      // A grazing shortcut can pass within rounding tolerance of a
      // corner. Braking must not leave a center inside the clearance box.
      if (!this.valid(a)) {
        a.x = start.x;
        a.y = start.y;
      }
    };
    // Neighboring corrections can transfer pressure back into a pair
    // on the final pass. If the ordinary solve still has a conflict,
    // stop only inward motion. A stopped body cannot restart this tick,
    // so after at most one extra pass per actor no pressure can remain.
    for (let pass = 0; pass < slides + brakes + agents.length; pass++) {
      const braking = pass >= slides;
      if (pass <= slides) {
        // Drop backward impulses on automatic approaches. A stationary
        // front rank can otherwise send a pursuer backwards every other tick.
        for (let i = 0; i < agents.length; i++) {
          const a = agents[i],
            s = steps[i];
          if (!s.goal || s.order?.destination) continue;
          // The final slide can add a reverse impulse at an occupied bend.
          // Check it before braking resolves the remaining overlaps.
          const sideways =
            s.order?.slip &&
            (!braking || !s.order.pursuit) &&
            s.order.slip * lateralStep(s, a, d) < 0;
          if (
            sideways ||
            (!braking &&
              (a.x - s.x) * (s.goal.x - s.x) + (a.y - s.y) * (s.goal.y - s.y) <
                -1e-10)
          ) {
            a.x = s.x;
            a.y = s.y;
          }
        }
      }
      let changed = false;
      for (const { i, j, x, y, span } of pairs) {
        if (!span) continue;
        const a = agents[i],
          b = agents[j];
        const vx = a.x - b.x - x,
          vy = a.y - b.y - y;
        const speed2 = vx * vx + vy * vy;
        const t = speed2
          ? Math.min(1, Math.max(0, -(x * vx + y * vy) / speed2))
          : 0;
        if (
          (x + t * vx) ** 2 + (y + t * vy) ** 2 >=
          clearance * clearance - 1e-10
        )
          continue;
        const nx = x / span,
          ny = y / span;
        const first = -((a.x - steps[i].x) * nx + (a.y - steps[i].y) * ny);
        const second = (b.x - steps[j].x) * nx + (b.y - steps[j].y) * ny;
        const free = span - clearance;
        const excess = first + second - (braking ? Math.max(0, free) : free);
        if (excess < 1e-9) continue;
        const total = Math.max(0, first) + Math.max(0, second);
        if (pass >= slides + brakes) {
          if (first > 0) {
            a.x = steps[i].x;
            a.y = steps[i].y;
          }
          if (second > 0) {
            b.x = steps[j].x;
            b.y = steps[j].y;
          }
          changed = true;
          continue;
        }
        adjust(i, j, nx, ny, first, total, excess, braking);
        adjust(j, i, -nx, -ny, second, total, excess, braking);
        changed = true;
      }
      if (!changed) break;
    }
  }

  // Crossing from the side facing oncoming traffic can block the exit
  // for both groups. Keep the bend until the center is inside that edge.
  private outsideLane(start: Point, u: Agent) {
    const [entry, exit] = u.path;
    if (!entry.laneHalfWidth || !exit?.pace) return false;
    const dx = exit.x - entry.x,
      dy = exit.y - entry.y;
    const x = start.x - entry.x,
      y = start.y - entry.y;
    return y * dx - x * dy > entry.laneHalfWidth * length2D(dx, dy);
  }

  // A sideways shove can leave a file past the entry yet over a stride
  // away from it. Walking back to that sample repeats the same collision.
  // Keep the outgoing leg when the miss is chiefly sideways and clear.
  private enteredLane(a: Agent, s: Motion) {
    const entry = s.goal,
      pending = entry === a.path[0],
      exit = a.path[pending ? 1 : 0];
    if (
      !entry?.pace ||
      !exit ||
      endpoint(entry) ||
      // A consumed exit marker leads straight to the assigned slot.
      // Keep that slot and all queued destinations on the path.
      ((pending || !exit.destination) && (!exit.pace || endpoint(exit))) ||
      !s.order?.contactPace ||
      s.order.pace ||
      s.order.march
    )
      return false;
    const dx = exit.x - entry.x,
      dy = exit.y - entry.y;
    const x = a.x - entry.x,
      y = a.y - entry.y;
    const along = x * dx + y * dy;
    const side = Math.abs(x * dy - y * dx);
    if (pending) {
      // Normally require a whole body inside the assigned lane. A
      // sideways shove can also carry a rider across the post face
      // while pushing it farther from a marker already within stride.
      const span = length2D(dx, dy);
      if (
        !s.budget ||
        !entry.laneHalfWidth ||
        !span ||
        side > entry.laneHalfWidth * span
      )
        return false;
      if (along < 2 * this.radius * span) {
        if (along < cornerMargin * span || side <= along) return false;
        const before = distance(s, entry);
        if (before > s.budget || distance(a, entry) <= before) return false;
      }
      return this.visible(a, exit);
    }
    return along >= 0 && side > along && this.visible(a, exit);
  }

  // A push at a wall can leave the next bend hidden. Repair just that
  // segment and preserve the destination, queue and pace on the safe side.
  private repairBend(a: Agent, agents: Agent[]) {
    const head = a.path[0];
    if (!head || this.visible(a, head)) return;
    const leg = this.route(a, head);
    if (leg.length < 2) return;
    leg.pop();
    // A direct steering target in a crowd may move again on the next
    // tick. Only an open endpoint can anchor a persistent body detour.
    if (
      a.path.length === 1 &&
      !head.destination &&
      !agents.some((b) => b !== a && distance(b, head) < 2.5 * this.radius)
    )
      a.path[0] = { ...head, routed: true };
    if (leg.length === 1 && (head.pursuit || a.path.find(endpoint)?.pursuit)) {
      const { x, y } = leg[0];
      a.path[0] = { ...a.path[0], repairedBend: { x, y } };
    }
    a.path.unshift(
      ...leg.map((p) =>
        head.pace !== undefined
          ? { ...p, pace: head.pace }
          : head.contactPace !== undefined
            ? { ...p, contactPace: head.contactPace }
            : p,
      ),
    );
  }

  // A tight formation can fill a narrow gate before either side has room
  // to turn. Pace opposing files through it before the front ranks touch.
  // Only generated bends are replaceable. The slot, later orders, explicit
  // waits and reserved march plans keep their own timing and coordinates.
  private fileThrough(agents: Agent[]) {
    const groups = turningFiles(agents);
    for (let i = 1; i < groups.length; i++) {
      const right = groups[i];
      for (let j = 0; j < i; j++) {
        const left = groups[j];
        if (!left.bends || !this.tryPassage(right, left)) continue;
        left.bends = right.bends = false;
        break;
      }
    }
  }

  private tryPassage(one: FileGroup, other: FileGroup) {
    const d = this.radius * 2;
    const gate = passageBetween(this.obstacles, one, other, d);
    if (!gate) return false;
    const { f, b, across, x, y, first, last, center, two, pitch } = gate;
    const point = (a: number, b: number) =>
      across ? { x: a, y: b } : { x: b, y: a };
    type Entry = FileMember & {
      start: Point;
      exit: Point;
      travel: number;
      depth: number;
    };
    const lanes = new Map<number, Entry[]>();

    for (const group of [f, b]) {
      const side = group === f ? -1 : 1;
      const normal = across ? side : -side;
      for (const m of group.units) {
        const outer = two && normal * (m.unit[y] - center) > 0;
        const offset = center + normal * (outer ? 1.5 : 0.5) * pitch;
        const start = point(side < 0 ? first : last, offset);
        const exit = point(side < 0 ? last : first, offset);
        const travel = distance(m.unit, start);
        if (
          travel < grazing ||
          !this.valid(start) ||
          !this.valid(exit) ||
          !this.visible(m.unit, start, -grazing) ||
          !this.visible(start, exit, -grazing) ||
          !this.visible(exit, m.slot, -grazing)
        )
          return false;
        let lane = lanes.get(offset);
        if (!lane) lanes.set(offset, (lane = []));
        lane.push({
          ...m,
          start,
          exit,
          travel,
          depth: side * m.slot[x],
        });
      }
    }

    for (const lane of lanes.values())
      lane.sort(
        (a, b) =>
          a.depth - b.depth || a.travel - b.travel || a.unit.id - b.unit.id,
      );

    // Project each file's ordinary gate timing before slowing either side.
    // Include the area where the opposing front will turn toward its
    // slots. The two groups can meet there even if the gate has cleared.
    const times = (entry: number, direction: 1 | -1, opposing: FileGroup) => {
      const edge =
        Math.min(...opposing.units.map((m) => direction * m.slot[x])) - d;
      let approach = Infinity,
        enter = Infinity,
        clear = 0,
        speed = Infinity;
      for (const lane of lanes.values()) {
        if (lane[0].start[x] !== entry) continue;
        let arrival = 0;
        for (const { unit, travel } of lane) {
          speed = Math.min(speed, unit.speed);
          approach = Math.min(
            approach,
            (edge - direction * unit[x]) / unit.speed,
          );
          enter = Math.min(enter, (direction * (entry - unit[x])) / unit.speed);
          arrival = Math.max(arrival, travel / unit.speed);
          clear = Math.max(clear, arrival + (last - first) / unit.speed);
          arrival += d / Math.max(travel / arrival, unit.speed / 2);
        }
      }
      return { approach, enter, clear, speed };
    };

    let limit = Infinity;
    let stagger = false;
    if (two && lanes.size === 4) {
      const near = times(first, 1, b),
        far = times(last, -1, f);
      const [early, late] = near.enter < far.enter ? [near, far] : [far, near];
      if (early.clear >= late.approach) {
        // With both groups inside, match speed through the shared turns.
        // If only the approach overlaps, let the early front reach the
        // opposite post as the late group starts entering.
        limit = Math.min(early.speed, late.speed);
        if (early.clear < late.enter)
          limit =
            early.speed > late.speed
              ? Math.max(
                  limit,
                  (early.enter * early.speed + last - first) / late.enter,
                )
              : Infinity;
      }
      // Keep the original equal-file stagger when the groups are independent.
      if (limit === Infinity)
        stagger = [...lanes.values()].every(
          (lane) =>
            4 * lane.length === f.units.length + b.units.length &&
            lane.every(({ unit }) => unit.speed === early.speed),
        );
    }

    // Offset outer leaders by a lane. Keep the same minimum clearance
    // fore and aft as between the lanes. The exit restores slot timing.
    const paired = limit < Infinity;
    const spacing = paired ? d + 2 * cornerMargin : d;
    for (const lane of lanes.values()) {
      const lead = lane[0];
      const outside = Math.abs(lead.start[y] - center) > pitch;
      let arrival = 0;
      if (outside && paired)
        arrival = (lead.travel + pitch) / Math.min(limit, lead.unit.speed);
      else if (outside && stagger)
        arrival = lead.travel / lead.unit.speed + d / lead.unit.speed;
      for (const { unit, end, start, exit, travel } of lane) {
        const speed = Math.min(limit, unit.speed);
        arrival = Math.max(arrival, travel / speed);
        const pace = Math.min(speed, travel / arrival);
        unit.path.splice(
          0,
          end,
          paired
            ? { ...start, pace, laneHalfWidth: pitch / 2 }
            : { ...start, pace },
          { ...exit, pace: speed },
        );
        arrival += spacing / Math.max(pace, speed / 2);
      }
    }

    return true;
  }

  step(agents: Agent[], dt: number, contacts = false) {
    // Variable terrain invalidates constant-speed arrival estimates.
    if (
      contacts &&
      dt > 0 &&
      !this.travel &&
      this.obstacles.length >= 2 &&
      agents.some((u) => {
        const p = u.path[0];
        return p?.contactPace && !p.pace && !endpoint(p);
      })
    )
      this.fileThrough(agents);
    const before: Motion[] = agents.map((a) => ({
      budget: a.speed * dt,
      heading: a.heading,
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
            (contacts && b.march !== "reserved" ? b.contactPace : undefined) ??
              b.pace ??
              a.speed,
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
        if (d > facingTolerance) a.heading = bearing(b.x - a.x, b.y - a.y);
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
      // The same set of pairs bounds every contact pass, including slides.
      const pairs: Contact[] = [];
      // Without three resting bodies no opening can form a closed ring.
      const resting: Agent[] = [];
      for (let i = 0; i < agents.length; i++) {
        const start = before[i],
          a = agents[i];
        start.budget = limits?.get(a) ?? start.budget;
        if (!a.path.length) resting.push(a);
        start.order = a.path.find(endpoint);
      }
      for (let i = 0; i < agents.length; i++)
        if (before[i].order?.destination)
          this.makeRoom(agents[i], before[i], before);
      if (before.some((s) => s.turnCenter))
        agents = crossingOrder(before, agents);
      for (let i = 0; i < agents.length; i++) {
        const start = before[i];
        for (let j = 0; j < i; j++) {
          const other = before[j];
          if (!start.goal && !other.goal) continue;
          const reach = diameter + start.budget + other.budget;
          const x = start.x - other.x,
            y = start.y - other.y;
          if (Math.abs(x) > reach || Math.abs(y) > reach) continue;
          const span = length2D(x, y);
          if (span <= reach) pairs.push({ i, j, x, y, span });
        }
      }
      for (let pass = 0; pass < 5; pass++) {
        let touched = false;
        for (const { i, j } of pairs) {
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
                  this.pass(u, start, other, agents);
                  start.length = u.path.length;
                }
              }
              const cross =
                sign *
                (nx * (start.goal.y - start.y) - ny * (start.goal.x - start.x));
              // A sample inside the other body is unreachable. A fixed
              // sideways kick would oscillate across it every tick.
              const free = Math.max(0, distance(start.goal, other) - diameter);
              if (!free) start.crowded = true;
              let slide =
                sign *
                (Math.abs(cross) < 1e-6 ? 1 : Math.sign(cross)) *
                push *
                Math.min(0.85, free / this.radius);
              // Opposing files need complementary sidesteps. The normal
              // between two overlapping disks can change sign every tick.
              const order = start.order;
              const peer = before[k === i ? j : i];
              const incoming = peer.order;
              if (both && order?.destination && incoming?.destination) {
                const vx = order.x - start.x,
                  vy = order.y - start.y;
                const wx = incoming.x - other.x,
                  wy = incoming.y - other.y;
                const opposition = -(vx * wx + vy * wy);
                if (opposition > 0) {
                  const len = length2D(vx, vy);
                  // A stalled teammate can cover our own slot. The
                  // counterflow kick then flips on and off as the two
                  // approaches cross a right angle. Rely on separation
                  // when the slot is deep inside our footprint, or when
                  // repeated pressure squeezes both bodies over it.
                  const center = order.destination;
                  // A follower can push us past the entry. When an
                  // exiting fighter covers that bend, sidestepping away
                  // from it every contact makes us walk back each time.
                  // Let separation handle the crossing until it clears.
                  const exit = u.path[1];
                  let covered =
                    !free &&
                    !!start.goal.laneHalfWidth &&
                    start.goal === u.path[0] &&
                    !!exit?.pace &&
                    peer.goal === incoming &&
                    !!incoming.contactPace &&
                    (start.x - start.goal.x) * (exit.x - start.goal.x) +
                      (start.y - start.goal.y) * (exit.y - start.goal.y) >
                      0;
                  if (
                    !free &&
                    start.goal === order &&
                    center.x === incoming.destination.x &&
                    center.y === incoming.destination.y &&
                    len < this.radius &&
                    distance(start, incoming) > diameter + this.radius
                  ) {
                    const span = distance(order, incoming);
                    const deep = len + budget + peer.budget < this.radius;
                    const squeezed = len + distance(order, other) < diameter;
                    if (span < 2 * diameter) {
                      covered =
                        !!incoming.blockedTicks &&
                        (deep || (incoming.blockedTicks > 1 && squeezed));
                    } else if (
                      span > 2 * diameter &&
                      deep &&
                      squeezed &&
                      order === u.path.at(-1) &&
                      distance(start, incoming) > span
                    ) {
                      // Farther files can also cover the final slot.
                      // If the passing file is moving, require both a
                      // stalled neighbor over the slot and a body
                      // blocking retreat before giving up the sidestep.
                      covered =
                        !!incoming.blockedTicks ||
                        (before.some(
                          (b) =>
                            b !== start &&
                            b.order?.blockedTicks &&
                            b.order.destination?.x === center.x &&
                            b.order.destination.y === center.y &&
                            distance(b, order) < diameter,
                        ) &&
                          before.some(
                            (b) =>
                              (b.x - start.x) * vx + (b.y - start.y) * vy < 0 &&
                              distance(b, start) < diameter + budget,
                          ));
                    }
                  }
                  if (!covered) {
                    const remaining = length2D(wx, wy);
                    // Three arriving teammates can trap each other near
                    // adjacent slots. At a right angle the two approaches
                    // alternate between a full sidestep and none. Blend
                    // over the angular change possible in a single tick.
                    const squeeze =
                      start.goal === order &&
                      peer.goal === incoming &&
                      center.x === incoming.destination.x &&
                      center.y === incoming.destination.y &&
                      (len < this.radius || remaining < this.radius) &&
                      distance(order, incoming) < 2 * diameter &&
                      agents.some((n) => {
                        if (n === u || n === other) return false;
                        const goal = n.path.at(-1)?.destination;
                        return (
                          goal?.x === center.x &&
                          goal.y === center.y &&
                          distance(n, start) < diameter + budget &&
                          distance(n, peer) < diameter + peer.budget
                        );
                      });
                    const share = squeeze
                      ? Math.min(
                          1,
                          opposition / (len * peer.budget + remaining * budget),
                        )
                      : 1;
                    dx += (vy / len) * budget * share;
                    dy -= (vx / len) * budget * share;
                    slide *= 1 - share;
                  }
                }
              }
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
              !this.outsideLane(start, u) &&
              u.path.some(endpoint) &&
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
      const bendTolerance = 0.001;
      if (pairs.length) {
        // A correction can leave a consumed turn just outside this
        // stride. Shorten that move along its already visible segment,
        // reserving the distance needed to reach the turn.
        for (let i = 0; i < agents.length; i++) {
          const s = before[i],
            u = agents[i];
          if (!s.goal?.destination || s.goal === u.path[0]) continue;
          const excess = distance(u, s.goal) - s.budget;
          if (excess <= 0 || excess > bendTolerance) continue;
          const left = Math.max(0, s.budget - distance(s, s.goal));
          const scale = Math.min(1, left / (distance(s, u) || 1));
          u.x = s.x + (u.x - s.x) * scale;
          u.y = s.y + (u.y - s.y) * scale;
        }
        this.settle(agents, before, pairs);
      }
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i],
          s = before[i];
        // A blocked approach can alternate between a direct leg and a
        // detour without moving. Face the new leg only once the step
        // survives contact. For a formation, keep the old facing only
        // when contact discarded the bend for a direct approach.
        if (
          s.goal &&
          !s.goal.destination &&
          (!s.order?.destination ||
            (!s.goal.routed && a.path[0] === s.order)) &&
          distance(s, a) <= Math.min(facingTolerance, s.budget / 2)
        )
          a.heading = s.heading;
        if (s.order?.pursuit || s.order?.slip !== undefined) {
          const side = lateralStep(s, a, diameter);
          if (side || !s.order.pursuit) s.order.slip = side;
          else if (s.order.slip) delete s.order.slip;
        }
        // A contact can brake us before we actually reach a curve sample.
        // Advancing to the next one then reconstructing this bend on every
        // other tick reverses the walk against the same obstacle.
        if (
          s.goal &&
          // The contact solver can advance past an entry before
          // separation brakes the unit. Keep it if the exit stays hidden.
          (s.length > a.path.length ||
            (s.goal.laneHalfWidth &&
              s.goal !== a.path[0] &&
              distance(a, s.goal) <= s.budget &&
              distance(s, a) < 1e-6)) &&
          ((distance(a, s.goal) >
            s.budget + (endpoint(s.goal) ? 1e-7 : bendTolerance) &&
            !this.enteredLane(a, s)) ||
            (s.order?.pursuit &&
              !endpoint(s.goal) &&
              a.path.length &&
              distance(s, a) <= s.budget / 2 &&
              distance(s, a.path[0]) > distance(a, a.path[0]) &&
              (a.x - s.goal.x) * (a.path[0].x - s.goal.x) +
                (a.y - s.goal.y) * (a.path[0].y - s.goal.y) <
                -1e-10) ||
            (a.path.length &&
              !this.visible(a, a.path[0]) &&
              this.visible(a, s.goal, -grazing)))
        ) {
          a.path.unshift(s.goal);
          // A blocked turn can be consumed and restored every tick,
          // bypassing the normal contact-recovery branch below.
          if (s.goal.laneHalfWidth && s.budget && distance(s, a) < 1e-6)
            this.clearEntry(a, s.budget, agents);
        } else if (s.goal && s.goal === a.path[0] && !s.goal.destination) {
          const moved = distance(s, a);
          if (!rule && s.goal.laneHalfWidth && this.enteredLane(a, s))
            a.path.shift();
          // The last two body widths allow very little room to turn. A
          // crowded approach can creep in place without fully stopping.
          else if (
            moved < 1e-6 ||
            (moved < s.budget * 0.1 &&
              (s.goal.laneHalfWidth ||
                distance(a, s.order ?? a.path.at(-1)!) < 2 * diameter))
          )
            this.recoverContact(a, agents, s.budget, before);
          else if (s.goal.blockedTicks) delete s.goal.blockedTicks;
        } else if (!rule && s.goal?.destination && s.goal === a.path[0]) {
          // A sideways shuffle against a neighbor can keep resetting the
          // timer even though the remaining distance never decreases.
          if (
            distance(s, a) < s.budget / 2 &&
            distance(s, s.goal) - distance(a, s.goal) < s.budget * 0.1
          )
            this.recoverContact(a, agents, s.budget, before);
          else if (s.goal.blockedTicks) delete s.goal.blockedTicks;
        }
        // The file behind can push us past several samples of a curve.
        // Keep walking if we have already crossed the outgoing tangent.
        // A slot or queued order always ends the search.
        if (s.goal && s.goal === a.path[0] && column(s.order)) {
          while (a.path.length > 1) {
            const [bend, next] = a.path;
            if (
              endpoint(bend) ||
              distance(a, bend) <= this.radius ||
              (a.x - bend.x) * (next.x - bend.x) +
                (a.y - bend.y) * (next.y - bend.y) <
                0 ||
              !this.visible(a, next, -grazing)
            )
              break;
            a.path.shift();
          }
        }
        if (
          !rule &&
          s.goal &&
          s.order?.destination &&
          a.path.length > 1 &&
          a.path.at(-1) === s.order
        )
          this.keepTurnOpen(a, s.order, agents, dt, s);
        if (
          !rule &&
          s.goal &&
          s.order?.destination &&
          a.path.at(-1) === s.order &&
          resting.length >= 3 &&
          distance(a, s.order) <= 6 * diameter
        )
          this.leaveOpening(a, s.order, agents, dt, resting);
        if (s.goal) this.repairBend(a, agents);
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
