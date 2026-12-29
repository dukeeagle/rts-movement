// bun research/paint-clock-checks.mjs
import assert from "node:assert/strict";
import { pairedClock, matchesClock } from "./paint-clock.mjs";

const origin = 1_700_000_000_000;
function edge(now, a = 0, b = 0) {
  const until = now + a;
  return {
    now,
    until,
    origin,
    wall: origin + Math.floor(now),
    second: { now: until, until: until + b, wall: origin + Math.floor(until) },
  };
}
function check(start = edge(100), end = edge(200), first = 110, after = 203) {
  return pairedClock({ start, end, events: [{ time: first }] }, origin, after);
}
const zero = check();
assert.deepEqual(zero.used, [0, 0]);
// Date.now truncates. A half millisecond of tolerance applies to either side.
assert(matchesClock(zero, -0.5) && matchesClock(zero, 1.5));
assert(!matchesClock(zero, -0.5001) && !matchesClock(zero, 1.5001));
assert.deepEqual(check(edge(100, 0.5, 0.5)).used, [0, 0]);
assert.deepEqual(check(edge(100, 1.5, 0.5), edge(200, 0.1, 1.1)).used, [1, 0]);
assert(check(edge(100, 1.5001, 0.5)).issue);
assert(check(edge(100, 0.501, 0.501)).issue);
assert(check(edge(100, 0.2, 0.3), edge(200), 100.1).issue);
assert(check(edge(100), edge(200, 0.2, 0.3), 110, 200.1).issue);

// A long first reading like v3's 1.1 ms sample can be rescued only
// by a narrow adjacent second witness. Keep the original cutoff.
const interrupted = edge(100, 1.1, 0.1);
interrupted.wall += 1;
const saved = structuredClone(interrupted);
assert.deepEqual(check(interrupted).used, [1, 0]);
assert.deepEqual(interrupted, saved);
for (const delta of [-0.001, 0.001]) {
  const gap = structuredClone(interrupted);
  gap.second.now += delta;
  assert.match(check(gap).issue, /Nonadjacent/);
}
const jumped = edge(100);
jumped.second.wall += 3;
assert(check(jumped).issue);
const reversed = edge(100);
reversed.second.wall--;
assert(check(reversed).issue);
const missing = edge(100);
delete missing.second;
assert(check(missing).issue);
const narrowed = edge(100, 0.1);
narrowed.second.wall++;
const pair = check(narrowed);
assert(
  matchesClock(zero, 0) && !matchesClock(pair, 0) && matchesClock(pair, 0.5),
);
console.log(
  "Verified adjacent clock limits, quantization, interrupted reads and conflicting witnesses.",
);
