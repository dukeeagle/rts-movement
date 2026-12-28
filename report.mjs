import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function writeReport(path, report) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
}
