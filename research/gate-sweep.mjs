// Independent stress diagnostic. See GATES.md for the cohort and thresholds.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { spawn } from "../demo/rooms.js";
import { Field } from "../src/movement.ts";

const cohortSize = 1256;
const sha256 =
  "73fd7eac21f9790f42741c17b420b1b6258b1b22f85f251509a8785b81ed9267";

function layouts() {
  const csv = readFileSync(
    new URL("./gate-layouts.csv", import.meta.url),
    "utf8",
  ).replaceAll("\r\n", "\n");
  const [header, ...rows] = csv.trimEnd().split("\n");
  if (
    rows.length !== cohortSize ||
    createHash("sha256").update(csv).digest("hex") !== sha256
  )
    throw Error("Gate layout cohort changed");
  const keys = header.split(",");
  return rows.map((row, index) => {
    const values = row.split(",").map(Number);
    if (values[0] !== index + 1) throw Error("Gate case out of sequence");
    return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  });
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function simulate(layout, budget) {
  const { n, rank, gap, width, shift, spacing, jitter, speed, returnSpeed } =
    layout;
  const walls = [-1, 1].map((side) => ({
    x: shift,
    y: side * (6 + gap / 4),
    w: width,
    h: 12 - gap / 2,
  }));
  const field = new Field(14, 14, walls);
  const units = spawn(2 * n);
  let rng = layout.seed;
  for (const [i, u] of units.entries()) {
    const side = i < n ? -1 : 1;
    rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
    const offset = (rng / 2 ** 32 - 0.5) * jitter;
    u.x = side * (5 + Math.floor((i % n) / rank) * 0.75);
    u.y = side * ((((i % n) % rank) - (rank - 1) / 2) * spacing + offset);
    u.heading = 0;
    u.speed = i < n ? speed : returnSpeed;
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
  for (const queued of layout.queue ? [false, true] : [false]) {
    for (const [i, group] of groups.entries()) {
      const sign = i ? -1 : 1;
      const at = queued ? { x: sign * 7, y: sign * 2 } : { x: sign * 5, y: 0 };
      if (!field.order(group, at, "split", queued)) {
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
  let min2 = Infinity;
  for (let tick = 1; tick <= budget; tick++) {
    const before = units.map(({ x, y }) => ({ x, y }));
    field.step(units, 1 / 60, true);
    result.tick = tick;
    for (let i = 0; i < units.length; i++) {
      const u = units[i],
        start = before[i],
        rec = traces[i];
      const dx = u.x - start.x,
        dy = u.y - start.y;
      const travel = Math.hypot(dx, dy);
      const stride = u.speed / 60;
      if (!field.valid(u) || !field.clearLine(start, u))
        result.invalid ??= { tick, id: u.id, reason: "wall or boundary" };
      if (travel > stride + 1e-7)
        result.invalid ??= { tick, id: u.id, reason: "speed" };
      while (rec.orders.length && !u.path.includes(rec.orders[0])) {
        if (distance(u, rec.orders.shift()) > stride + 1e-5)
          result.invalid ??= { tick, id: u.id, reason: "missed waypoint" };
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
          result.firstReversal ??= { tick, id: u.id };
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
    const progress = (u.x - shift) * (u.id <= n ? 1 : -1);
    const edge = width / 2 + field.radius;
    const region =
      progress < -edge ? "approach" : progress > edge ? "exit" : "gate";
    remaining.push({
      id: u.id,
      x: u.x,
      y: u.y,
      toSlot,
      region,
      points: u.path.length,
    });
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

export function gateSweep({ case: only, ticks } = {}) {
  if (
    only !== undefined &&
    (!Number.isInteger(only) || only < 1 || only > cohortSize)
  )
    throw Error("Case must be between 1 and " + cohortSize);
  if (ticks !== undefined && (!Number.isSafeInteger(ticks) || ticks < 1))
    throw Error("Ticks must be a positive integer");
  const report = {
    version: 1,
    cohortSize,
    sha256,
    tickLimit: ticks ?? null,
    ...counts(),
    bySize: {},
    issues: [],
  };
  const arrivals = [];
  for (const layout of layouts()) {
    if (only && only !== layout.case) continue;
    const outcome = simulate(layout, ticks ?? layout.budget);
    const { remaining, ...entry } = outcome;
    const clean =
      !entry.missing && !entry.reversals && !entry.overlap && !entry.invalid;
    const group = (report.bySize[layout.n] ??= counts());
    for (const row of [report, group]) {
      row.tested++;
      if (clean) row.clean++;
      if (entry.missing) row.stalled++;
      else row.arrived++;
      if (entry.reversals) row.reversals++;
      if (entry.overlap) row.overlaps++;
      if (entry.invalid) row.invalid++;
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
      case: { type: "string" },
      ticks: { type: "string" },
    },
  });
  const report = gateSweep({
    case: values.case === undefined ? undefined : Number(values.case),
    ticks: values.ticks === undefined ? undefined : Number(values.ticks),
  });
  if (values.json) console.log(JSON.stringify(report));
  else {
    console.log(
      `${report.clean}/${report.tested} clean · ${report.stalled} unfinished · ` +
        `${report.reversals} reversing · ${report.overlaps} overlapping · ${report.invalid} invalid`,
    );
    if (report.replay) console.log(JSON.stringify(report.replay, null, 2));
    else
      for (const r of report.issues)
        console.log(
          `--case=${r.case} · seed ${r.seed} · ${r.n} per side · ${r.missing} missing · ` +
            `${r.reversals} reversals · min separation ${r.minSeparation?.toFixed(5) ?? "n/a"}` +
            (r.invalid ? " · " + r.invalid.reason : ""),
        );
  }
  if (report.issues.length) process.exitCode = 1;
}
