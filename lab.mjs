import * as movement from "./dist/index.js";
import { movementChecks } from "./checks.mjs";

movementChecks(movement, (id, system, name, run) => {
  const detail = run();
  console.log(system, "·", name, detail ?? "passed");
});
