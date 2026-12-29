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
// All existing arrival contracts stay mandatory. Score the independent
// column trials separately while tracking their unfinished orders.
if (
  gates.clean !== gates.tested ||
  columns.invalid ||
  columns.overlaps ||
  columns.checkpoints.matched !== columns.checkpoints.tested ||
  [stress, turns].some(
    (row) =>
      row.stalled ||
      row.invalid ||
      row.overlaps ||
      row.checkpoints.matched !== row.checkpoints.tested,
  )
)
  process.exitCode = 1;
console.log(
  report,
  ...["passed", "failed", "planned", "unrun"].map(
    (s) => checks.filter((c) => c.status === s).length + " " + s,
  ),
);
