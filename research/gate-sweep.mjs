// Independent stress diagnostic. See GATES.md for the cohort and thresholds.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { spawn } from "../demo/rooms.js";
import { Field } from "../src/movement.ts";

const cohortSize = 1256;
const sha256 =
  "73fd7eac21f9790f42741c17b420b1b6258b1b22f85f251509a8785b81ed9267";

const standard = { file: "gate-layouts.csv", cohortSize, sha256, first: 1 };
const stress = {
  file: "gate-stress.csv",
  cohortSize: 180,
  sha256: "a3b883757decf26465e5e43bfc139e50ad4f753e9bec8fb18d027a01c2b3e80d",
  first: 30001,
};
const turns = {
  file: "gate-turns.csv",
  cohortSize: 72,
  sha256: "eb1e1329938861e9f4e4f2d98669eec89ff541f08a5b59ca9587399413fff3da",
  first: 40001,
};

function layouts({ file, first, cohortSize, sha256 }) {
  const csv = readFileSync(new URL(file, import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );
  const [header, ...rows] = csv.trimEnd().split("\n");
  if (
    rows.length !== cohortSize ||
    createHash("sha256").update(csv).digest("hex") !== sha256
  )
    throw Error("Gate layout cohort changed");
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

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// A collision can cancel the step but leave a visible turn. Count the end
// tick of each four-jump window. Overlapping windows are not separate stalls.
export function facingBurst(state, tick, u, start, order, radius) {
  const from = state.heading;
  state.heading = u.heading;
  if (!order || order !== state.order) {
    state.order = order;
    state.turns = [];
    return;
  }
  // At least 60 degrees, then back within 45 degrees of the preceding
  // facing. A smooth curve or one deliberate turn should not qualify.
  if (Math.cos(u.heading - from) > 0.5) return;
  const turns = state.turns;
  if (turns.length && Math.cos(u.heading - turns.at(-1).from) < Math.SQRT1_2)
    turns.length = 0;
  turns.push({ tick, from, x: start.x, y: start.y });
  if (turns.length < 4) return;
  if (turns.length > 4) turns.shift();
  const first = turns[0];
  if (tick - first.tick < 30 && distance(first, u) < radius) return first.tick;
}

function simulate(layout, budget, checks, first, facing) {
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
  const result = {
    ...layout,
    budget,
    tick: 0,
    missing: units.length,
    reversals: 0,
    minSeparation: null,
    overlap: false,
    invalid: null,
  };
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
        result.invalid = { tick: 0, reason: "order rejected" };
        const remaining = units.map(({ id, x, y, path }) => ({
          id,
          x,
          y,
          region: "approach",
          points: path.length,
          toSlot: null,
        }));
        return { ...result, remaining };
      }
    }
  }
  if (layout.reverse) units.reverse();
  const traces = units.map((u) => ({
    slot: u.path.at(-1),
    orders: u.path.filter((p) => p.destination),
    turns: [],
    travel: 0,
    dx: 0,
    dy: 0,
  }));
  const edge = width / 2 + Math.abs(stagger) + field.radius;
  const progress = (u) => (u.x - shift) * (u.id <= n ? 1 : -1);
  const region = (u) =>
    progress(u) < -edge ? "approach" : progress(u) > edge ? "exit" : "gate";
  const leg = (rec) => layout.queue + 2 - Math.max(1, rec.orders.length);
  let copy, restoredField;
  let min2 = Infinity;
  for (let tick = 1; tick <= budget; tick++) {
    const before = units.map(({ x, y }) => ({ x, y }));
    field.step(units, 1 / 60, true);
    result.tick = tick;
    // Compare each frame, including pending turns, waits and assigned slots.
    if (checks && (layout.case - first) % 60 < 6 && tick >= 120) {
      const state = JSON.stringify(units);
      if (tick === 120) {
        copy = JSON.parse(state);
        restoredField = makeField();
      } else if (copy) {
        if (tick === 121) {
          checks.tested++;
          checks.matched++;
        }
        restoredField.step(copy, 1 / 60, true);
        checks.frames++;
        if (JSON.stringify(copy) !== state) {
          checks.matched--;
          checks.firstMismatch ??= { case: layout.case, tick };
          result.invalid ??= { tick, reason: "checkpoint divergence" };
          copy = undefined;
        }
      }
    }
    for (let i = 0; i < units.length; i++) {
      const u = units[i],
        start = before[i],
        rec = traces[i];
      const dx = u.x - start.x,
        dy = u.y - start.y;
      const travel = Math.hypot(dx, dy);
      const stride = u.speed / 60;
      if (checks) {
        rec.leg = leg(rec);
        if (travel > 1e-7) rec.lastMove = tick;
        if (progress(u) > edge) rec.crossed ??= tick;
        if (!u.path.length) rec.finished ??= tick;
      }
      if (!field.valid(u) || !field.clearLine(start, u))
        result.invalid ??= { tick, id: u.id, reason: "wall or boundary" };
      if (travel > stride + 1e-7)
        result.invalid ??= { tick, id: u.id, reason: "speed" };
      while (rec.orders.length && !u.path.includes(rec.orders[0])) {
        if (distance(u, rec.orders.shift()) > stride + 1e-5)
          result.invalid ??= { tick, id: u.id, reason: "missed waypoint" };
      }
      if (facing) {
        const f = (rec.facing ??= {});
        const since = facingBurst(
          f,
          tick,
          u,
          start,
          rec.orders[0],
          field.radius,
        );
        if (since !== undefined) {
          if (!f.hit) {
            f.hit = {
              case: layout.case,
              id: u.id,
              leg: leg(rec),
              region: region(u),
              since,
              first: tick,
              last: tick,
              windows: 0,
              underThreshold: 0,
            };
            facing.actors.push(f.hit);
          }
          f.hit.last = tick;
          f.hit.windows++;
          if (travel <= stride / 5) f.hit.underThreshold++;
          facing.windows++;
        }
      }
      // Same four-reversal window as the split-file traffic checks.
      if (
        travel > stride / 5 &&
        rec.travel > stride / 5 &&
        dx * rec.dx + dy * rec.dy < -0.85 * travel * rec.travel
      ) {
        rec.turns.push(tick);
        if (rec.turns.length >= 4 && tick - rec.turns.at(-4) < 30) {
          result.reversals++;
          result.firstReversal ??= checks
            ? { tick, id: u.id, leg: rec.leg, region: region(u) }
            : { tick, id: u.id };
        }
      }
      rec.dx = dx;
      rec.dy = dy;
      rec.travel = travel;
      // Closest separation along both bodies' swept segments this tick.
      for (let j = 0; j < i; j++) {
        const x = start.x - before[j].x,
          y = start.y - before[j].y;
        const vx = u.x - units[j].x - x,
          vy = u.y - units[j].y - y;
        const t = Math.max(
          0,
          Math.min(1, -(x * vx + y * vy) / (vx * vx + vy * vy || 1)),
        );
        const d2 = (x + t * vx) ** 2 + (y + t * vy) ** 2;
        if (d2 < min2) {
          min2 = d2;
          result.closest = { tick, ids: [u.id, units[j].id] };
        }
      }
    }
    if (units.every((u) => !u.path.length)) break;
  }
  result.minSeparation = Math.sqrt(min2);
  result.overlap = result.minSeparation < 2 * field.radius - 0.001;
  const remaining = [];
  for (const [i, u] of units.entries()) {
    const toSlot = distance(u, traces[i].slot);
    if (!u.path.length && toSlot <= field.radius / 2) continue;
    const rec = traces[i];
    remaining.push({
      id: u.id,
      x: u.x,
      y: u.y,
      toSlot,
      region: region(u),
      points: u.path.length,
      ...(checks && { leg: leg(rec), lastMove: rec.lastMove ?? 0 }),
    });
  }
  if (checks) {
    const completion = (key) =>
      [true, false].map((east) => {
        const times = traces
          .filter((_, i) => units[i].id <= n === east)
          .map((r) => r[key]);
        return times.every(Number.isInteger) ? Math.max(...times) : null;
      });
    result.crossed = completion("crossed");
    result.finished = completion("finished");
    if (remaining.length) result.firstMissing = remaining[0];
  }
  result.missing = remaining.length;
  return { ...result, remaining };
}

const counts = () => ({
  tested: 0,
  clean: 0,
  arrived: 0,
  stalled: 0,
  reversals: 0,
  overlaps: 0,
  invalid: 0,
});

export const gateSweep = (options) => sweep(standard, options);
export const gateStress = (options) => sweep(stress, options);
export const gateTurns = (options) => sweep(turns, options);

function sweep(cohort, { case: only, ticks, facing = false } = {}) {
  const { first, cohortSize, sha256 } = cohort;
  const last = first + cohortSize - 1;
  if (
    only !== undefined &&
    (!Number.isInteger(only) || only < first || only > last)
  )
    throw Error("Case must be between " + first + " and " + last);
  if (ticks !== undefined && (!Number.isSafeInteger(ticks) || ticks < 1))
    throw Error("Ticks must be a positive integer");
  const report = {
    version: 1,
    cohortSize,
    sha256,
    tickLimit: ticks ?? null,
    ...counts(),
    ...(cohort !== standard
      ? {
          byKind: {},
          checkpoints: {
            tested: 0,
            matched: 0,
            frames: 0,
            firstMismatch: null,
          },
        }
      : { bySize: {} }),
    issues: [],
  };
  if (facing)
    report.facing = {
      cases: 0,
      noReversals: 0,
      otherwiseClean: 0,
      windows: 0,
      actors: [],
    };
  const arrivals = [];
  for (const layout of layouts(cohort)) {
    if (only && only !== layout.case) continue;
    const outcome = simulate(
      layout,
      ticks ?? layout.budget,
      // The first six layouts in each block cover all families.
      report.checkpoints,
      first,
      report.facing,
    );
    const { remaining, ...entry } = outcome;
    const clean =
      !entry.missing && !entry.reversals && !entry.overlap && !entry.invalid;
    const group =
      cohort !== standard
        ? (report.byKind[layout.kind] ??= counts())
        : (report.bySize[layout.n] ??= counts());
    for (const row of [report, group]) {
      row.tested++;
      if (clean) row.clean++;
      if (entry.missing) row.stalled++;
      else row.arrived++;
      if (entry.reversals) row.reversals++;
      if (entry.overlap) row.overlaps++;
      if (entry.invalid) row.invalid++;
    }
    if (report.facing?.actors.at(-1)?.case === entry.case) {
      report.facing.cases++;
      if (!entry.reversals) report.facing.noReversals++;
      if (clean) report.facing.otherwiseClean++;
    }
    if (!entry.missing) arrivals.push(entry.tick);
    if (!clean) {
      const regions = { approach: 0, gate: 0, exit: 0 };
      for (const u of remaining ?? []) regions[u.region]++;
      report.issues.push({ ...entry, regions });
    }
    if (only) report.replay = outcome;
  }
  arrivals.sort((a, b) => a - b);
  report.meanTicks = arrivals.length
    ? arrivals.reduce((a, b) => a + b) / arrivals.length
    : null;
  report.p95Ticks = arrivals[Math.ceil(arrivals.length * 0.95) - 1] ?? null;
  return report;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      json: { type: "boolean" },
      stress: { type: "boolean" },
      turns: { type: "boolean" },
      facing: { type: "boolean" },
      case: { type: "string" },
      ticks: { type: "string" },
    },
  });
  if (values.stress && values.turns) throw Error("Choose --stress or --turns");
  const run = values.turns ? gateTurns : values.stress ? gateStress : gateSweep;
  const report = run({
    facing: values.facing,
    case: values.case === undefined ? undefined : Number(values.case),
    ticks: values.ticks === undefined ? undefined : Number(values.ticks),
  });
  if (values.json) console.log(JSON.stringify(report));
  else {
    console.log(
      `${report.clean}/${report.tested} clean · ${report.stalled} unfinished · ` +
        `${report.reversals} reversing · ${report.overlaps} overlapping · ${report.invalid} invalid`,
    );
    if (report.facing) console.log(JSON.stringify(report.facing, null, 2));
    if (report.replay) console.log(JSON.stringify(report.replay, null, 2));
    else
      for (const r of report.issues)
        console.log(
          `${values.turns ? "--turns " : values.stress ? "--stress " : ""}--case=${r.case} · seed ${r.seed} · ` +
            (r.kind ? `${r.kind} ${r.n} vs ${r.otherN}` : `${r.n} per side`) +
            ` · ${r.missing} missing · ` +
            `${r.reversals} reversals · min separation ${r.minSeparation?.toFixed(5) ?? "n/a"}` +
            (r.invalid ? " · " + r.invalid.reason : ""),
        );
  }
  if (report.issues.length) process.exitCode = 1;
}
