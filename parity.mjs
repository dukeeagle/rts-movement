import * as movement from "./src/index.ts";
import { movementChecks } from "./checks.mjs";
import { writeReport } from "./report.mjs";

const checks = [];
movementChecks(movement, (id, system, name, run) => {
  const row = { id, system, name, source: "checks.mjs" };
  try {
    const detail = run();
    checks.push({ ...row, status: "passed", detail });
  } catch (error) {
    const detail = error.message.replace(/\s+/g, " ").slice(0, 320);
    checks.push({ ...row, status: "failed", detail });
    console.error(id, error);
    process.exitCode = 1;
  }
});

// Each open question needs a separate observation beyond the local lab.
// Keep the proposed experiments linked to their protocols.
for (const [id, system, name, source = "research/PIPELINE.md"] of [
  [
    "displayedBox",
    "Selection",
    "Match rendered highlights to selected IDs at pixel ratios 1 and 2",
  ],
  [
    "denseRoster",
    "Selection",
    "Check thin boxes and changed ownership in 10,000-unit rosters",
  ],
  [
    "doubleClick",
    "Selection",
    "Test same-type double clicks around 310 ms through the browser",
  ],
  [
    "edgeScroll",
    "Camera",
    "Check edge scrolling after pointer exit, blur and teardown",
  ],
  [
    "wheelModes",
    "Camera",
    "Compare wheel pixel, line and page deltas after a resize",
  ],
  [
    "focus",
    "Hotkeys",
    "Suppress repeated shortcuts and typing in focused text fields",
  ],
  ["drag", "Orders", "Distinguish right clicks and pans at 4, 5 and 6 pixels"],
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
  ...["passed", "failed", "planned"].map(
    (s) => checks.filter((c) => c.status === s).length + " " + s,
  ),
);
