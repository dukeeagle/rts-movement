import { spawn } from "../demo/rooms.js";
import { Field } from "../src/movement.ts";

// Keep the CLI and the interactive viewer on the same initial positions,
// orders, timing, and finish line. Only the CLI reads files or grades runs.
export function parseCrossings(csv, first) {
  const [header, ...rows] = csv.trimEnd().split(/\r?\n/);
  const keys = header.split(",");
  return rows.map((row, index) => {
    const values = row
      .split(",")
      .map((v, i) => (keys[i] === "kind" ? v : Number(v)));
    if (values[0] !== index + first) throw Error("Gate case out of sequence");
    const item = Object.fromEntries(keys.map((key, i) => [key, values[i]]));
    if (item.kind) {
      item.seed = item.case;
      item.jitter = 0.06;
      const run =
        Math.max(item.start, item.otherStart) +
        item.target +
        12 +
        7 * item.queue;
      item.budget = Math.max(
        850,
        Math.ceil((run * 90) / Math.min(item.speed, item.returnSpeed)),
      );
    }
    return item;
  });
}

export function prepareCrossing(layout) {
  const {
    n,
    otherN = n,
    rank,
    otherRank = rank,
    gap,
    width,
    shift,
    stagger = 0,
    spacing,
    otherSpacing = spacing,
    jitter,
    speed,
    returnSpeed,
    start = 5,
    otherStart = 5,
    y = 0,
    target = 5,
    mixed,
  } = layout;
  const depth = layout.kind ? 10 : 6;
  const walls = [-1, 1].map((side) => ({
    x: shift + side * stagger,
    y: side * (depth + gap / 4),
    w: width,
    h: 2 * depth - gap / 2,
  }));
  const size = layout.kind ? 20 : 14;
  const makeField = () => new Field(size, size, walls);
  const field = makeField();
  const units = spawn(n + otherN);
  let rng = layout.seed;
  for (const [i, u] of units.entries()) {
    const side = i < n ? -1 : 1;
    const index = i < n ? i : i - n;
    const across = i < n ? rank : otherRank;
    const pitch = i < n ? spacing : otherSpacing;
    rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
    const offset = (rng / 2 ** 32 - 0.5) * jitter;
    u.x =
      side * ((i < n ? start : otherStart) + Math.floor(index / across) * 0.75);
    u.y = side * (((index % across) - (across - 1) / 2) * pitch + offset);
    if (layout.kind) u.y += i < n ? y : -y;
    u.heading = 0;
    u.speed = (i < n ? speed : returnSpeed) * (mixed && index % 2 ? 0.75 : 1);
  }
  const groups = [units.slice(0, n), units.slice(n)];
  const goals = layout.kind
    ? [
        [target, 0],
        [9, -2.4],
        [12, 2.2],
        [8, 6.6],
      ]
    : [
        [target, 0],
        [7, 2],
      ];
  for (let leg = 0; leg <= layout.queue; leg++) {
    const [x, y] = goals[leg];
    for (const [i, group] of groups.entries()) {
      const sign = i ? -1 : 1;
      const at = { x: x * sign, y: leg || layout.kind ? y * sign : 0 };
      if (!field.order(group, at, "split", leg > 0)) {
        return { units, walls, rejected: true };
      }
    }
  }
  if (layout.reverse) units.reverse();
  return { units, walls, makeField, field, rejected: false };
}

export function atSlot(unit, distance, radius) {
  return !unit.path.length && distance <= radius / 2;
}
