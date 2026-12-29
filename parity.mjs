import { browserChecks } from "./browser-checks.mjs";
import * as movement from "./src/index.ts";
import { movementChecks } from "./checks.mjs";
import { gateSweep, gateStress, gateTurns, gateColumns } from "./research/gate-sweep.mjs";
import { formationSweep } from "./research/formation-sweep.mjs";
import { writeReport } from "./report.mjs";

const checks = [];
async function check(source, id, system, name, run) {
  const row = { id, system, name, source };
  if (!run) {
    checks.push({
      ...row,
      status: "unrun",
      detail:
        "Chromium failed to launch. Run bunx playwright install chromium.",
    });
    process.exitCode = 1;
    return;
  }
  try {
    const detail = await run();
    checks.push({ ...row, status: "passed", detail });
  } catch (error) {
    const detail = error.message.replace(/\s+/g, " ").slice(0, 320);
    checks.push({ ...row, status: "failed", detail });
    console.error(id, error);
    process.exitCode = 1;
  }
}
const local = [];
movementChecks(movement, (...args) => local.push(args));
for (const args of local) await check("checks.mjs", ...args);
await browserChecks((...args) => check("browser-checks.mjs", ...args));

// The numbered samples reproduce the coordinate, spacing and order streams
// from the larger search. Reuse the normal time limits and motion checks.
await check(
  "parity.mjs",
  "blockedCrossings",
  "Routing",
  "Finish the crossings that previously stalled, reversed or turned in place",
  () => {
    const cases = [
      51185, 51258, 51267,
      52052, 52073, 52229, 52429,
      53196, 53222, 53456, 53474,
      54072, 54084, 54365, 54622, 54856,
      55360, 55400, 55502, 55692, 55744, 55957,
      56048, 56182, 56233, 56311, 56353, 56358, 56361, 56387,
      56509, 56538, 56601, 56752, 56850, 56909,
      57024, 57031, 57087, 57116, 57340, 57365, 57524, 57542,
      57544, 57673, 57709, 57749, 57750, 57762, 57799, 57933,
      57937,
      58085, 58102, 58193, 58308, 58477, 58579, 58612, 58625,
      58737, 58777, 58816, 58885, 58899, 58921, 58946,
    ];
    let actors = 0;
    const misses = [];
    for (const id of cases) {
      const run = gateColumns({ case: id, facing: true });
      if (run.clean !== 1 || run.facing.cases ||
          run.checkpoints.matched !== run.checkpoints.tested)
        misses.push(id);
      actors += run.actors;
    }
    if (misses.length) throw Error("Recheck crossings " + misses.join(", "));
    return cases.length + " layouts, " + actors + " units, all at their slots without repeated turns.";
  },
);

// Each open question needs a separate observation beyond the local lab.
// Keep the proposed experiments linked to their protocols.
for (const [id, system, name, source = "research/PIPELINE.md"] of [
  [
    "paint",
    "Responsiveness",
    "Measure input to visible feedback and first motion on two devices",
  ],
  [
    "playtest",
    "Playtests",
    "Compare player mistakes and corrections across two control profiles",
    "research/PLAYTEST.md",
  ],
])
  checks.push({ id, system, name, status: "planned", source });

const report = process.env.RTS_REPORT || "output/parity.json";
const formations = formationSweep();
console.log(
  formations.arrived +
    "/" +
    formations.tested +
    " seeded formations arrived on time",
);
const gates = gateSweep({ facing: true });
console.log(
  `${gates.clean - gates.facing.otherwiseClean}/${gates.tested} gate layouts clean, ${gates.stalled} unfinished, ` +
    `${gates.reversals} reversing, ${gates.facing.cases} with repeated turns, ${gates.overlaps} overlapping, ${gates.invalid} invalid`,
);
const stress = gateStress({ facing: true });
const turns = gateTurns({ facing: true });
const columns = gateColumns({ facing: true });
for (const [name, batch] of [
  ["varied gates", stress],
  ["queued crossings", turns],
  ["crowded crossings", columns],
]) {
  console.log(
    `${batch.clean - batch.facing.otherwiseClean}/${batch.tested} ${name} clean, ${batch.stalled} unfinished, ` +
      `${batch.reversals} reversing, ${batch.overlaps} overlapping, ${batch.invalid} invalid, ` +
      `${batch.facing.cases} with repeated turns (${batch.facing.otherwiseClean} additional), ` +
      `${batch.checkpoints.matched}/${batch.checkpoints.tested} saves resumed exactly`,
  );
}
await check(
  "research/gate-sweep.mjs",
  "stableCrossings",
  "Routing",
  "Cross every standard gate without repeatedly reversing or spinning in place",
  () => {
    const batches = [gates, stress, turns, columns];
    const count = (key) => batches.reduce((sum, batch) => sum + batch[key], 0);
    const facing = batches.reduce((sum, batch) => sum + batch.facing.cases, 0);
    if (count("clean") !== count("tested") || facing)
      throw Error(count("stalled") + " unfinished, " + count("reversals") +
        " reversing, " + facing + " repeated turns, " + count("overlaps") +
        " overlapping, " + count("invalid") + " invalid");
    return count("tested") + " layouts with no arrival, contact or turning warnings.";
  },
);
writeReport(report, {
  version: 1,
  repo: "rts-movement",
  checks,
  formations,
  gates,
  stress,
  turns,
  columns,
});
if ([stress, turns, columns].some(
  (row) => row.checkpoints.matched !== row.checkpoints.tested,
)) process.exitCode = 1;
console.log(
  report,
  ...["passed", "failed", "planned", "unrun"].map(
    (s) => checks.filter((c) => c.status === s).length + " " + s,
  ),
);
