import { browserChecks } from "./browser-checks.mjs";
import * as movement from "./src/index.ts";
import { movementChecks } from "./checks.mjs";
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
    "denseRoster",
    "Selection",
    "Check thin boxes and changed ownership in 10,000-unit rosters",
  ],
  [
    "clipped",
    "Formations",
    "Verify clipped ranks and reassignment during a march",
  ],
  [
    "crossings",
    "Formations",
    "Measure overlap and arrival spread as mixed ranks cross",
  ],
  [
    "opposing",
    "Routing",
    "Measure jams and waiting time with opposing gate traffic",
    "research/PLAYTEST.md",
  ],
  [
    "sweeps",
    "Routing",
    "Check swept segments against independently expanded walls",
  ],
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
writeReport(report, { version: 1, repo: "rts-movement", checks });
console.log(
  report,
  ...["passed", "failed", "planned", "unrun"].map(
    (s) => checks.filter((c) => c.status === s).length + " " + s,
  ),
);
