import assert from "node:assert/strict";
import { rooms, spawn } from "./demo/rooms.js";

export function marchChecks({ Field, scheduleMarch }, check) {
  const gate = rooms.find((room) => room.name === "Clear the gate");
  const field = new Field(17, 14, gate.walls);
  const dt = 1 / 60;

  function follow(units, limit, eastbound = units.length) {
    const slots = units.map((u) => u.path.at(-1));
    assert.equal(new Set(slots.map((p) => p.x + "," + p.y)).size, units.length);
    let minimum = Infinity,
      shared = 0,
      tick = 0;
    let restored;
    while (units.some((u) => u.path.length) && tick < limit) {
      if (tick === 30) {
        assert(units.some((u) => u.path[0]?.waitTicks));
        restored = JSON.parse(JSON.stringify(units));
      }
      const before = units.map(({ x, y }) => ({ x, y }));
      field.step(units, dt, true);
      if (restored) {
        field.step(restored, dt, true);
        if (tick % 300 === 0) assert.deepEqual(restored, units);
      }
      let east = false,
        west = false;
      for (const [i, u] of units.entries()) {
        assert(field.valid(u));
        const dx = u.x - before[i].x,
          dy = u.y - before[i].y;
        assert(Math.hypot(dx, dy) <= u.speed * dt + 1e-8);
        if (Math.abs(u.x) < 1.25) {
          if (i < eastbound && dx > 0) east = true;
          if (i >= eastbound && dx < 0) west = true;
        }
        for (let j = 0; j < i; j++) {
          const x = u.x - units[j].x,
            y = u.y - units[j].y;
          minimum = Math.min(minimum, x * x + y * y);
        }
      }
      if (east && west) shared++;
      tick++;
    }
    assert(Math.sqrt(minimum) >= 2 * field.radius);
    assert.deepEqual(restored, units);
    for (const [i, u] of units.entries()) {
      assert.equal(u.path.length, 0, "Unfinished slot for " + u.id);
      assert.equal(u.x, slots[i].x);
      assert.equal(u.y, slots[i].y);
    }
    if (eastbound < units.length) assert(shared > 0);
    return (
      units.length +
      " exact slots in " +
      tick +
      " ticks, minimum spacing " +
      Math.sqrt(minimum).toFixed(3) +
      (shared
        ? ", both directions shared the gate for " + shared + " ticks"
        : "")
    );
  }

  check(
    "denseMarch",
    "Routing",
    "Settle 120 hard-contact ranks through the training gate",
    () => {
      const at = gate.goals[0];
      const baseline = spawn(gate.n);
      assert(field.order(baseline, at, "block"));
      for (let t = 0; t < 1500; t++) field.step(baseline, dt, true);
      const unfinished = baseline.filter((u) => u.path.length).length;
      const units = spawn(gate.n);
      assert(scheduleMarch(field, [{ units, at }], { maxTicks: 1500 }));
      return (
        follow(units, 1500) +
        ". Ordinary hard-contact move had " +
        unfinished +
        " unfinished at tick 1,500."
      );
    },
  );
  check(
    "scheduledCounterflow",
    "Routing",
    "Reserve both directions and restore a moving column from JSON",
    () => {
      const east = spawn(60);
      const west = east.map((u) => ({
        ...u,
        id: u.id + 60,
        x: -u.x,
        y: -u.y,
        path: [],
      }));
      assert(
        scheduleMarch(
          field,
          [
            { units: east, at: { x: 13, y: 0 } },
            { units: west, at: { x: -13, y: 0 } },
          ],
          { maxTicks: 6000 },
        ),
      );
      return follow([...east, ...west], 6000, east.length);
    },
  );
  check(
    "marchReplace",
    "Orders",
    "Replace and cancel departures without moving a stationary guard",
    () => {
      const units = spawn(12).map((u, i) => ({
        ...u,
        x: -6 - (i % 4) * 0.8,
        y: (Math.floor(i / 4) - 1) * 0.8,
      }));
      const guard = { x: 0, y: 0, speed: 0, id: 100, path: [], heading: 0 };
      const all = [...units, guard];
      const issue = (at, maxTicks) =>
        scheduleMarch(field, [{ units, at }], {
          stationary: [guard],
          maxTicks,
        });
      assert(issue({ x: 8, y: 0 }));
      for (let i = 0; i < 20; i++) field.step(all, dt, true);
      assert(units.some((u) => u.path[0]?.waitTicks));
      const before = structuredClone(units);
      assert(!issue({ x: 7, y: 4 }, 10));
      assert.deepEqual(units, before);
      assert(issue({ x: 7, y: 4 }));
      for (let i = 0; i < 1500 && units.some((u) => u.path.length); i++) {
        field.step(all, dt, true);
        for (const u of units) assert(Math.hypot(u.x, u.y) >= 2 * field.radius);
      }
      assert(units.every((u) => !u.path.length && u.y > 2));
      assert.deepEqual([guard.x, guard.y], [0, 0]);
      assert(issue({ x: -8, y: 0 }));
      assert(units.some((u) => u.path[0]?.waitTicks));
      for (const u of units) u.path = [];
      const stopped = structuredClone(units);
      for (let i = 0; i < 120; i++) field.step(all, dt, true);
      assert.deepEqual(units, stopped);
    },
  );
}
