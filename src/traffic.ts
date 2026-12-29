import type { Point } from "./index.js";
import type { Agent, Field, Rect } from "./movement.js";
import {
  type Waypoint,
  cornerMargin,
  distance,
  endpoint,
  grazing,
  obstructs,
} from "./waypoints.js";

type ClearSegment = (start: Point, end: Point) => boolean;

type FileMember = { unit: Agent; end: number; slot: Waypoint };
type FileGroup = { at: Point; units: FileMember[]; bends: boolean };

function turningFiles(agents: Agent[]) {
  const byGoal = new Map<string, FileGroup>();
  for (const unit of agents) {
    const head = unit.path[0];
    if (!head?.contactPace || !unit.speed) continue;
    const end = unit.path.findIndex(endpoint),
      slot = unit.path[end];
    if (!slot?.destination || !slot.contactPace) continue;
    // Mixed files include a contact pace. Explicit synchronization
    // sets only pace, as do the lane markers installed below.
    let fixed = false;
    for (let j = 0; j <= end; j++) {
      const step = unit.path[j];
      if (step.march || step.waitTicks || (step.pace && !step.contactPace)) {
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

// A tight formation can fill a narrow gate before either side has room
// to turn. Pace opposing files through it before the front ranks touch.
// Only generated bends are replaceable. The slot, later orders, explicit
// waits and reserved march plans keep their own timing and coordinates.
export function fileThrough(
  field: Field,
  agents: Agent[],
  clear: ClearSegment,
) {
  const groups = turningFiles(agents);
  for (let i = 1; i < groups.length; i++) {
    const right = groups[i];
    for (let j = 0; j < i; j++) {
      const left = groups[j];
      if (!left.bends || !tryPassage(field, right, left, clear)) continue;
      left.bends = right.bends = false;
      break;
    }
  }
}

function tryPassage(
  field: Field,
  one: FileGroup,
  other: FileGroup,
  clear: ClearSegment,
) {
  const d = field.radius * 2;
  const gate = passageBetween(field.obstacles, one, other, d);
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
        !field.valid(start) ||
        !field.valid(exit) ||
        !clear(m.unit, start) ||
        !clear(start, exit) ||
        !clear(exit, m.slot)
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
      tail = 0,
      park = Infinity,
      speed = Infinity;
    for (const lane of lanes.values()) {
      if (lane[0].start[x] !== entry) continue;
      let arrival = 0;
      for (const { unit, travel, exit, slot } of lane) {
        speed = Math.min(speed, unit.speed);
        approach = Math.min(
          approach,
          (edge - direction * unit[x]) / unit.speed,
        );
        enter = Math.min(enter, (direction * (entry - unit[x])) / unit.speed);
        arrival = Math.max(arrival, travel / unit.speed);
        const crossing = arrival + (last - first) / unit.speed;
        clear = Math.max(clear, crossing);
        tail = Math.max(tail, arrival);
        if (unit.path.at(-1) === slot)
          park = Math.min(
            park,
            crossing +
              distance(exit, slot) /
                (slot.pace ?? slot.contactPace ?? unit.speed),
          );
        arrival += d / Math.max(travel / arrival, unit.speed / 2);
      }
    }
    return { approach, enter, clear, speed, tail, park };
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
  const opening = (lead: Entry) => {
    if (Math.abs(lead.start[y] - center) <= pitch) return 0;
    if (paired) return (lead.travel + pitch) / Math.min(limit, lead.unit.speed);
    if (stagger) return lead.travel / lead.unit.speed + d / lead.unit.speed;
    return 0;
  };
  // When the speed floor is reached, slowing every approach further
  // compounds the delay. Keep track of overloaded files on each side.
  const compressed = new Set<Entry[]>();
  const sides = new Set<number>();
  for (const lane of lanes.values()) {
    if (two && !lane[0].slot.pace) continue;
    let projected = opening(lane[0]);
    for (const { unit, travel } of lane) {
      const speed = Math.min(limit, unit.speed);
      projected = Math.max(projected, travel / speed);
      const pace = travel / projected;
      if (pace < speed / 2) {
        compressed.add(lane);
        sides.add(lane[0].start[x]);
        break;
      }
      projected += spacing / pace;
    }
  }
  for (const lane of lanes.values()) {
    const lead = lane[0];
    // When both directions are saturated keep the stagger across
    // paired mixed lanes. Otherwise adjust only the overloaded file.
    const recover =
      lead.slot.pace && (compressed.has(lane) || (paired && sides.size === 2));
    const oncoming = lead.start[x] === first ? b : f;
    const parking =
      sides.size === 2 &&
      oncoming.units.some(({ unit, slot }) => unit.path.at(-1) === slot);
    const opposite =
      two || !compressed.has(lane)
        ? null
        : lead.start[x] === first
          ? times(last, -1, f)
          : times(first, 1, b);
    // When both tails will already be inside, waiting for the last
    // opponent to clear never closes a gap. Start recovering as soon
    // as the first opposing rank parks across the approach.
    const overlap =
      opposite &&
      parking &&
      (lead.start[x] === first ? times(first, 1, b) : times(last, -1, f)).tail <
        opposite.clear;
    let arrival = opening(lead);
    for (const { unit, end, start, exit, travel, slot } of lane) {
      // The gate has already staggered the files. Restore the mixed
      // formation's ordinary pace rather than adding a second delay.
      if (slot.pace) slot.contactPace = slot.pace;
      const speed = Math.min(limit, unit.speed);
      arrival = Math.max(arrival, travel / speed);
      const pace = Math.min(speed, travel / arrival);
      unit.path.splice(
        0,
        end,
        paired || slot.pace
          ? { ...start, pace, laneHalfWidth: pitch / 2 }
          : { ...start, pace },
        { ...exit, pace: speed },
      );
      // Once a faster file starts parking among the slower tail,
      // close up at crossing speed so parked troops cannot cut it off.
      // Otherwise a compressed approach can recover part of the delay
      // over the transition from approach to passage speed.
      const ordinary = Math.max(pace, speed / 2);
      const through =
        opposite &&
        parking &&
        opposite.speed > speed &&
        arrival >= opposite.clear
          ? speed
          : recover ||
              (overlap &&
                opposite.speed > speed &&
                arrival + spacing / ordinary >= opposite.park) ||
              (opposite &&
                sides.size === 1 &&
                arrival - travel / speed >= opposite.clear)
            ? (pace + speed) / 2
            : ordinary;
      arrival += spacing / through;
    }
  }

  return true;
}

// Files can leave a narrow passage many strides apart. At a queued
// turn the rear slot must not cut across the front rank's approach.
// Match the time to that turn only where their swept lanes overlap.
// Recompute from remaining routes so Stop, replacement and save/rejoin
// need no reservations. Never retime bends or scheduled moves.
export function turnPaces(agents: Agent[], dt: number, d: number) {
  type Approach = { index: number; unit: Agent; end: Point; eta: number };
  const groups = new Map<string, Approach[]>();

  const resting = agents.filter(
    (u) => !u.speed || !u.path.length || u.path[0].waitTicks,
  );
  actor: for (let index = 0; index < agents.length; index++) {
    const unit = agents[index],
      path = unit.path;
    if (path.length < 2 || !unit.speed) continue;
    let eta = 0,
      prev: Point = unit;
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      if (
        !p.destination ||
        p.waitTicks ||
        p.march ||
        // An assigned file may be just clearing its first gate.
        // Preserve every explicit speed and any later gate schedule.
        (p.contactPace ? path.length !== 2 || i !== 0 : p.pace && !p.autoPace)
      )
        continue actor;
      if (i + 1 === path.length) break;
      eta +=
        distance(prev, p) /
        Math.min(p.contactPace ?? p.pace ?? unit.speed, unit.speed);
      prev = p;
    }
    // Never defer the last sliver of travel to a turn indefinitely.
    if (eta * unit.speed <= grazing) continue;
    const end = path.at(-1)!,
      turn = path.at(-2)!.destination!,
      at = end.destination!;
    // A clipped or reassigned slot need not travel parallel to its rank.
    if (
      Math.abs(end.x - prev.x - (at.x - turn.x)) > grazing ||
      Math.abs(end.y - prev.y - (at.y - turn.y)) > grazing
    )
      continue;
    // A pinned neighbor has no reliable arrival time. It must not
    // slow an otherwise free file until the blockage clears.
    if (resting.length) {
      const goal = path[0];
      const stride = dt * Math.min(unit.speed, goal.pace ?? unit.speed);
      if (
        resting.some(
          (p) =>
            distance(unit, p) <= d + stride &&
            (p.x - unit.x) * (goal.x - unit.x) +
              (p.y - unit.y) * (goal.y - unit.y) >
              0,
        )
      )
        continue;
    }
    const key = turn.x + "/" + turn.y + "/" + at.x + "/" + at.y;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = []));
    group.push({ index, unit, end, eta });
  }

  const caps: number[] = [];
  for (const group of groups.values()) {
    if (group.length < 2 || group.every((p) => p.eta === group[0].eta))
      continue;
    const path = group[0].unit.path;
    const turn = path.at(-2)!.destination!,
      at = path.at(-1)!.destination!;
    const span = distance(at, turn);
    if (span <= d) continue;
    const dx = (at.x - turn.x) / span,
      dy = (at.y - turn.y) / span;
    for (const a of group) {
      let target = a.eta;
      for (const b of group) {
        // A file still more than one full leg behind is not on this turn.
        if (b.eta <= target || b.eta > a.eta + span / a.unit.speed) continue;
        const x = b.end.x - a.end.x,
          y = b.end.y - a.end.y;
        if (x * dx + y * dy <= 0) continue;
        // A parallel file outside this strip can still be approaching
        // from across it. Leave that crossing clear until it passes.
        const to = x * dy - y * dx;
        const from = (b.unit.x - a.end.x) * dy - (b.unit.y - a.end.y) * dx;
        if ((to >= d && from >= d) || (to <= -d && from <= -d)) continue;
        // Do not brake an exiting file for a follower already in
        // contact. The follower needs this body to vacate its approach.
        if (
          !a.unit.path[0].pace &&
          a.unit.path[0].contactPace &&
          distance(a.unit, b.unit) < d + dt * (a.unit.speed + b.unit.speed) &&
          obstructs(a.unit, b.unit, b.unit.path[0], d)
        )
          continue;
        target = b.eta;
      }
      if (target > a.eta) {
        const pace = Math.min(
          a.unit.path[0].contactPace ?? a.unit.path[0].pace ?? a.unit.speed,
          a.unit.speed,
        );
        caps[a.index] = (pace * a.eta) / target;
      }
    }
  }
  return caps;
}
