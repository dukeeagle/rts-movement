// Diagnostic only. An unfinished route means the unit exceeded the travel
// budget. It may still arrive later. Keep these counts out of passing scope.
// bun research/formation-sweep.mjs --json
// bun research/formation-sweep.mjs --seed=18402 --case=7 --ticks=3600
import { parseArgs } from "node:util";
import { Field } from "../src/movement.ts";

const batches = [
  { seed: 18402, count: 500 },
  { seed: 7859421, count: 1000 },
];

// Preserve the draw order and shape proportions for repeatable case IDs.
function* layouts(seed, count) {
  let state = seed;
  const draw = () =>
    (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < count; i++) {
    yield {
      seed,
      case: i + 1,
      size: 2 + Math.floor(draw() * 6),
      h: 0.4 + draw() * 3.2,
      w: 0.35 + draw() * 2.2,
      approach: 3 + draw() * 5,
      y: -0.65 + draw() * 1.3,
      speed: 1.2 + draw() * 2.4,
      formation: ["line", "line", "block", "staggered"][i % 4],
      offset: -0.75 + draw() * 1.5,
      spacing: 0.55 + draw() * 0.25,
    };
  }
}

const rounded = (n) => Math.round(n * 1000) / 1000;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function simulate(layout, limit) {
  const { size, h, w, approach, y, speed, formation, offset, spacing } = layout;
  const field = new Field(18, 18, [{ x: 0, y: 0, w, h }]);
  const rank = Array.from({ length: size }, (_, id) => ({
    id,
    x: -approach,
    y: y + (id - (size - 1) * 0.5) * spacing,
    speed,
    path: [],
    heading: 0,
  }));
  const goal = { x: 6, y: y + offset };
  if (!field.order(rank, goal, formation))
    throw Error("Rejected layout " + JSON.stringify(layout));

  // Straight crossing plus half the obstacle height and 15 tiles to regroup.
  const budget =
    limit ?? Math.round(((goal.x + approach + h / 2 + 15) / speed) * 60);
  for (let tick = 1; tick <= budget; tick++) {
    field.step(rank, 1 / 60, true);
    for (const u of rank)
      if (!field.valid(u))
        throw Error(
          "Obstacle entry at tick " + tick + " in " + JSON.stringify(layout),
        );
    if (rank.every((u) => !u.path.length))
      return { tick, budget, remaining: [] };
  }
  const remaining = rank
    .filter((u) => u.path.length)
    .map((u) => {
      const target = u.path.at(-1);
      const touching = rank.filter(
        (v) => v !== u && distance(u, v) <= 2 * field.radius + speed / 60,
      );
      return {
        id: u.id,
        x: rounded(u.x),
        y: rounded(u.y),
        toSlot: rounded(distance(u, target)),
        pathPoints: u.path.length,
        parked: touching.filter((v) => !v.path.length).map((v) => v.id),
        moving: touching.filter((v) => v.path.length).map((v) => v.id),
      };
    });
  return { tick: budget, budget, remaining };
}

const counts = () => ({ tested: 0, arrived: 0, stalled: 0 });
export function formationSweep({ seed, count, case: only, ticks } = {}) {
  for (const [key, n] of Object.entries({ seed, count, case: only, ticks }))
    if (
      n !== undefined &&
      (!Number.isSafeInteger(n) ||
        n < (key === "seed" ? 0 : 1) ||
        n > 0xffffffff)
    )
      throw Error("Invalid " + key);
  if (seed === undefined && (only !== undefined || count !== undefined))
    throw Error("Specify --seed for a single case or a custom count");
  if (only !== undefined && count !== undefined)
    throw Error("Choose --case or --count");
  const runs =
    seed === undefined
      ? batches
      : [
          {
            seed,
            count:
              only ??
              count ??
              batches.find((b) => b.seed === seed)?.count ??
              500,
          },
        ];
  const result = {
    version: 1,
    tickLimit: ticks ?? null,
    ...counts(),
    byFormation: {},
    runs: [],
    stalls: [],
  };
  for (const batch of runs) {
    const run = { seed: batch.seed, ...counts() };
    result.runs.push(run);
    for (const layout of layouts(batch.seed, batch.count)) {
      if (only && only !== layout.case) continue;
      const outcome = simulate(layout, ticks);
      const group = (result.byFormation[layout.formation] ??= counts());
      const stalled = outcome.remaining.length > 0;
      for (const tally of [result, run, group]) {
        tally.tested++;
        if (stalled) tally.stalled++;
        else tally.arrived++;
      }
      if (stalled)
        result.stalls.push({
          seed: layout.seed,
          case: layout.case,
          formation: layout.formation,
          size: layout.size,
          tick: outcome.tick,
          remaining: outcome.remaining,
        });
      if (only) result.replay = { layout, ...outcome };
    }
  }
  return result;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      json: { type: "boolean" },
      seed: { type: "string" },
      case: { type: "string" },
      count: { type: "string" },
      ticks: { type: "string" },
    },
  });
  const { json, ...numbers } = values;
  const report = formationSweep(
    Object.fromEntries(Object.entries(numbers).map(([k, v]) => [k, Number(v)])),
  );
  if (json) console.log(JSON.stringify(report));
  else {
    console.log(
      `${report.arrived}/${report.tested} formations arrived · ${report.stalled} over budget`,
    );
    if (report.replay)
      console.log(`Tick ${report.replay.tick} of ${report.replay.budget}`);
    const horizon = report.tickLimit ? ` --ticks=${report.tickLimit}` : "";
    for (const s of report.stalls) {
      const details = s.remaining.map(
        (u) =>
          `#${u.id} @ ${u.x},${u.y} · ${u.toSlot} to slot · ${u.pathPoints} waypoint${u.pathPoints === 1 ? "" : "s"} · near ${u.parked.length} parked, ${u.moving.length} moving`,
      );
      console.log(
        `--seed=${s.seed} --case=${s.case}${horizon} · ${s.formation} ×${s.size} · t${s.tick} · ${details.join(" / ")}`,
      );
    }
  }
}
