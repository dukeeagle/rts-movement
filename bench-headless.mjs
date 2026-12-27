// Run after npm run build. Arguments are counts of concurrent simulation workers.
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { once } from "node:events";
import assert from "node:assert/strict";
import { Field, inside } from "./dist/movement.js";
import { rooms, spawn } from "./demo/rooms.js";
function episode(room) {
  const field = new Field(17, 14, room.walls),
    units = spawn(room.n);
  for (const z of room.goals)
    assert(
      field.order(
        units.filter((u) => !z.type || u.type === z.type),
        z,
        "block",
      ),
    );
  let steps = 0;
  while (units.some((u) => u.path.length) && steps < 1800) {
    field.step(units, 1 / 60);
    steps++;
  }
  assert(
    steps < 1800 &&
      units.every((u) =>
        room.goals.some((z) => (!z.type || z.type === u.type) && inside(u, z)),
      ),
  );
  return steps;
}
if (!isMainThread) {
  const room = rooms[workerData];
  for (let i = 0; i < 5; i++) episode(room);
  parentPort.on("message", (stop) => {
    let steps = 0,
      episodes = 0;
    do {
      steps += episode(room);
      episodes++;
    } while (performance.now() < stop);
    parentPort.postMessage({ steps, episodes, finish: performance.now() });
  });
  parentPort.postMessage("ready");
} else {
  for (const workers of process.argv.length > 2
    ? process.argv.slice(2).map(Number)
    : [1]) {
    assert(Number.isInteger(workers) && workers > 0);
    for (const [index, room] of rooms.entries()) {
      const pool = Array.from(
        { length: workers },
        () => new Worker(new URL(import.meta.url), { workerData: index }),
      );
      await Promise.all(pool.map((w) => once(w, "message")));
      const rates = [];
      for (let r = 0; r < 3; r++) {
        const replies = pool.map((w) => once(w, "message"));
        const start = performance.now();
        pool.forEach((w) => w.postMessage(start + 800));
        const results = (await Promise.all(replies)).flat();
        const duration = Math.max(...results.map((x) => x.finish)) - start;
        rates.push(
          Math.round(
            (results.reduce((n, x) => n + x.steps, 0) * 1000) / duration,
          ),
        );
      }
      await Promise.all(pool.map((w) => w.terminate()));
      console.log({
        workers,
        units: room.n,
        ticksPerSecond: rates,
        median: rates.slice().sort((a, b) => a - b)[1],
      });
    }
  }
}
