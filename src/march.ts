import { length2D } from "./geometry.js";
import type { Point } from "./index.js";
import { Field, type Agent, type Formation } from "./movement.js";

export type MarchOrder = { units: Agent[]; at: Point; form?: Formation };
type Options = {
  dt?: number;
  stationary?: readonly Point[];
  maxTicks?: number;
};
type Sweep = { a: Point; b: Point };

// Closest approach during one tick, in the other actor's moving frame.
function conflict(a: Point, b: Point, other: Sweep, separation: number) {
  const x = a.x - other.a.x,
    y = a.y - other.a.y;
  const dx = b.x - other.b.x - x,
    dy = b.y - other.b.y - y;
  const t = Math.max(
    0,
    Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)),
  );
  return (x + dx * t) ** 2 + (y + dy * t) ** 2 < separation * separation;
}

// Group consecutive ticks into bounds in each actor's local time. No two
// sweeps can collide when their blocks stay apart on either axis.
const stride = 16;
function bounds(moves: Sweep[]) {
  const blocks = [];
  for (let i = 0; i < moves.length; i += stride) {
    let { x: left, y: top } = moves[i].a;
    let right = left,
      bottom = top;
    for (let j = i; j < i + stride && j < moves.length; j++) {
      const { x, y } = moves[j].b;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    blocks.push({ left, right, top, bottom, end: i + stride });
  }
  return blocks;
}
type Track = {
  moves: Sweep[];
  blocks: ReturnType<typeof bounds>;
  departure: number;
};
function intersects(a: Track, b: Track, separation: number) {
  // Compare only the time when both actors are moving. The two local
  // block boundaries can fall at different ticks on this common clock.
  const lag = b.departure - a.departure;
  const end = Math.min(a.moves.length, b.moves.length + lag);
  for (let i = Math.max(0, lag); i < end;) {
    const j = i - lag;
    const first = a.blocks[Math.floor(i / stride)];
    const second = b.blocks[Math.floor(j / stride)];
    const stop = Math.min(end, first.end, second.end + lag);
    if (
      first.left - second.right > separation ||
      second.left - first.right > separation ||
      first.top - second.bottom > separation ||
      second.top - first.bottom > separation
    ) {
      i = stop;
      continue;
    }
    for (; i < stop; i++) {
      const move = a.moves[i];
      if (conflict(move.a, move.b, b.moves[i - lag], separation)) return true;
    }
  }
  return false;
}

// Fill the farthest slots first so incoming actors can reach the rear
// without cutting through ranks that have already parked.
function ranks(field: Field, { units, at, form = "block" }: MarchOrder) {
  const preview = units.map((u) => ({ ...u, path: [] as Agent["path"] }));
  if (!field.order(preview, at, form)) return;
  const dx = at.x - units.reduce((n, u) => n + u.x, 0) / units.length;
  const dy = at.y - units.reduce((n, u) => n + u.y, 0) / units.length;
  const front = (a: Point, b: Point) =>
    (b.x - a.x) * dx + (b.y - a.y) * dy || (a.y - b.y) * dx - (a.x - b.x) * dy;
  const pairs = preview
    .map((u, i) => {
      // Keep the assigned slot. The reservation supplies its own timing.
      const { x, y, destination } = u.path.at(-1)!;
      return { unit: units[i], slot: { x, y, destination } };
    })
    .sort((a, b) => front(a.slot, b.slot));
  return {
    units: [...units].sort((a, b) => front(a, b) || a.id - b.id),
    front,
    slots: pairs.map((p) => p.slot),
    paired: preview.every((u) => u.path.length === 1)
      ? pairs.map((p) => p.unit)
      : undefined,
  };
}

const distance = (a: Point, b: Point) => length2D(a.x - b.x, a.y - b.y);
type Plan = Required<Options> & { field: Field; movers: Agent[]; pace: number };

/** Replace all participating orders together, or leave them all unchanged.
 * Pass every stationary bystander and step at the planned dt with contacts.
 * Replan as a group after cancellations or a change to the terrain. */
export function scheduleMarch(
  field: Field,
  orders: readonly MarchOrder[],
  { dt = 1 / 60, stationary = [], maxTicks = 3600 }: Options = {},
): boolean {
  const movers = orders.flatMap((o) => o.units);
  if (
    !movers.length ||
    !(dt > 0) ||
    !Number.isSafeInteger(maxTicks) ||
    maxTicks <= 0
  )
    return false;
  if (new Set(movers.map((u) => u.id)).size !== movers.length) return false;
  const pace = Math.min(...movers.map((u) => u.speed));
  if (!(pace > 0)) return false;
  const groups = [];
  for (const order of orders) {
    const group = ranks(field, order);
    if (!group) return false;
    groups.push(group);
  }
  const plan = { field, movers, pace, dt, stationary, maxTicks };
  // Sorting starts and slots independently can mirror a formation on
  // a diagonal turn. Try Field.order's spatial pairing for a single
  // unobstructed order if it reduces travel. Keep the rank plan as a
  // fallback if waiting bodies force a longer detour or block a slot.
  if (groups.length === 1 && !stationary.length && !field.travel) {
    const { units, slots, paired, front } = groups[0];
    if (paired) {
      const total = (actors: Agent[]) =>
        actors.reduce((n, a, i) => n + distance(a, slots[i]), 0);
      const budget = total(units);
      if (total(paired) < budget - 1e-7) {
        if (reserve([{ units: [...paired], slots: [...slots] }], plan, budget))
          return true;
        // A rear unit may be boxed in until a neighbor moves. Try once
        // in order of the route midpoints, keeping exactly the same pairs.
        const middle = paired
          .map((unit, i) => ({
            unit,
            slot: slots[i],
            x: (unit.x + slots[i].x) / 2,
            y: (unit.y + slots[i].y) / 2,
          }))
          .sort(front);
        if (middle.some((p, i) => p.unit !== paired[i])) {
          const retry = {
            units: middle.map((p) => p.unit),
            slots: middle.map((p) => p.slot),
          };
          if (reserve([retry], plan, budget)) return true;
        }
      }
    }
  }
  return reserve(groups, plan);
}

function reserve(
  groups: { units: Agent[]; slots: Point[] }[],
  { field, movers, pace, dt, stationary, maxTicks }: Plan,
  budget = Infinity,
) {
  // Each path avoids the starts of all later actors and the occupied final
  // slots of all earlier actors.
  const occupancy = new Map<Agent, Point>(movers.map((u) => [u, u]));
  const paths = new Map<Agent, Agent["path"]>();
  const tracks: Track[] = [];
  const separation = 2 * field.radius + 0.001;
  const body = ({ x, y }: Point) => ({
    x,
    y,
    w: 2 * separation,
    h: 2 * separation,
  });
  const terrain = [...field.obstacles, ...stationary.map(body)];
  // Clear contested goal areas before the other column needs them.
  if (groups.length > 1) {
    for (const group of groups) {
      const incoming = groups
        .filter((g) => g !== group)
        .flatMap((g) => g.slots);
      const blocking = new Set(
        group.units.filter((u) =>
          incoming.some(
            (p) =>
              Math.max(Math.abs(u.x - p.x), Math.abs(u.y - p.y)) < separation,
          ),
        ),
      );
      group.units.sort(
        (a, b) => Number(blocking.has(b)) - Number(blocking.has(a)),
      );
    }
  }

  while (paths.size < movers.length) {
    for (const group of groups) {
      const unit = group.units.shift();
      if (!unit) continue;
      const goal = group.slots.shift()!;
      occupancy.delete(unit);
      const ground = new Field(
        field.halfWidth - field.radius,
        field.halfHeight - field.radius,
        [...terrain, ...Array.from(occupancy.values(), body)],
        0,
      );
      if (!ground.valid(unit)) return false;
      const path: Agent["path"] = ground
        .route(unit, goal)
        .map((p) => ({ ...p, pace }));
      if (!path.length) return false;
      if (budget !== Infinity) {
        for (const [i, p] of path.entries())
          budget -= distance(i ? path[i - 1] : unit, p);
        if (budget < -1e-7) return false;
      }
      const trial = { ...unit, path: [...path] };
      const moves: Sweep[] = [];
      while (trial.path.length) {
        if (moves.length >= maxTicks) return false;
        const a = { x: trial.x, y: trial.y };
        field.step([trial], dt);
        const b = { x: trial.x, y: trial.y };
        if (!ground.clearLine(a, b) || !ground.valid(b)) return false;
        moves.push({ a, b });
      }
      // Check each prior actor at rest, then check concurrent movement.
      const track = { moves, blocks: bounds(moves), departure: 0 };
      for (const prior of tracks) {
        // This slot must stay clear after we park.
        const earliest = Math.max(
          0,
          track.departure + moves.length - prior.departure,
        );
        for (let i = prior.moves.length - 1; i >= earliest; i--) {
          if (!conflict(goal, goal, prior.moves[i], separation)) continue;
          track.departure = prior.departure + i + 1 - moves.length;
          break;
        }
        // Cross their start only once they are free to leave.
        const at = prior.moves[0].a;
        const spot = { a: at, b: at };
        for (
          let i = 0;
          i + track.departure < prior.departure && i < moves.length;
          i++
        ) {
          if (!conflict(moves[i].a, moves[i].b, spot, separation)) continue;
          track.departure = prior.departure - i;
          break;
        }
      }
      // Recheck the last conflicting actor first on each retry.
      let hint = 0;
      search: for (; ; track.departure++) {
        if (track.departure + moves.length > maxTicks) return false;
        for (let j = 0; j < tracks.length; j++) {
          const i = (hint + j) % tracks.length;
          if (intersects(track, tracks[i], separation)) {
            hint = i;
            continue search;
          }
        }
        break;
      }
      tracks.push(track);
      if (track.departure) path[0].waitTicks = track.departure;
      path.at(-1)!.march = "reserved";
      paths.set(unit, path);
      occupancy.set(unit, goal);
    }
  }
  for (const [u, path] of paths) u.path = path;
  return true;
}
