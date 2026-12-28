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

// Visit the front of a formation first and fill its farthest slots first.
// The incoming actors can then leave the start and reach the rear of the
// destination without cutting through ranks that have already parked.
function ranks(field: Field, { units, at, form = "block" }: MarchOrder) {
  const preview = units.map((u) => ({ ...u, path: [] as Agent["path"] }));
  if (!field.order(preview, at, form)) return;
  const dx = at.x - units.reduce((n, u) => n + u.x, 0) / units.length;
  const dy = at.y - units.reduce((n, u) => n + u.y, 0) / units.length;
  const front = (a: Point, b: Point) =>
    (b.x - a.x) * dx + (b.y - a.y) * dy || (a.y - b.y) * dx - (a.x - b.x) * dy;
  return {
    units: [...units].sort((a, b) => front(a, b) || a.id - b.id),
    slots: preview.map((u) => u.path.at(-1)!).sort(front),
  };
}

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
  // Each path avoids the starts of all later actors and the occupied final
  // slots of all earlier actors. Their moving and waiting times vary.
  const occupancy = new Map<Agent, Point>(movers.map((u) => [u, u]));
  const paths = new Map<Agent, Agent["path"]>();
  const timeline: Sweep[][] = [];
  const waiting: { at: Point; until: number }[] = [];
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
      // A later route can start earlier or arrive first. Don't park until
      // the last moving reservation across this slot has cleared.
      let departure = 0;
      for (let t = timeline.length - 1; t >= moves.length; t--) {
        if (
          timeline[t].some((other) => conflict(goal, goal, other, separation))
        ) {
          departure = t + 1 - moves.length;
          break;
        }
      }
      // A prior actor may still be waiting at its start. Store that interval
      // just once and delay our first crossing until the actor can leave.
      for (const { at, until } of waiting) {
        const spot = { a: at, b: at };
        for (let i = 0; i + departure < until && i < moves.length; i++) {
          if (!conflict(moves[i].a, moves[i].b, spot, separation)) continue;
          departure = until - i;
          break;
        }
      }
      // Try the last bottleneck first on each retry. One tick later, the
      // same reservation meets the preceding step of this path. Still check
      // every sweep before accepting a departure.
      let hint = 0;
      search: for (; ; departure++) {
        if (departure + moves.length > maxTicks) return false;
        for (let j = 0; j < moves.length; j++) {
          const i = (hint + j) % moves.length;
          const reserved = timeline[departure + i];
          if (!reserved) continue;
          const { a, b } = moves[i];
          for (const other of reserved)
            if (conflict(a, b, other, separation)) {
              hint = Math.max(i - 1, 0);
              continue search;
            }
        }
        break;
      }
      if (departure) {
        path[0].waitTicks = departure;
        waiting.push({ at: unit, until: departure });
      }
      for (let i = 0; i < moves.length; i++)
        (timeline[departure + i] ??= []).push(moves[i]);
      paths.set(unit, path);
      occupancy.set(unit, goal);
    }
  }
  for (const [u, path] of paths) u.path = path;
  return true;
}
