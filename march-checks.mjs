import assert from "node:assert/strict";
import { rooms, spawn } from "./demo/rooms.js";

export function marchChecks({ Field, scheduleMarch }, check) {
  const gate = rooms.find((room) => room.name === "Clear the gate");
  const field = new Field(17, 14, gate.walls);
  const dt = 1 / 60;

  function follow(
    field,
    units,
    limit,
    { eastbound = units.length, pending = true, ordinary = false } = {},
  ) {
    const slots = units.map((u) => u.path.at(-1));
    assert.equal(new Set(slots.map((p) => p.x + "," + p.y)).size, units.length);
    let minimum = Infinity,
      shared = 0,
      tick = 0;
    let restored;
    while (units.some((u) => u.path.length) && tick < limit) {
      if (tick === 30) {
        assert.equal(
          units.some((u) => u.path[0]?.waitTicks),
          pending,
        );
        restored = JSON.parse(JSON.stringify(units));
      }
      const before = units.map(({ x, y, path }) => ({
        x,
        y,
        waiting: path[0]?.waitTicks,
      }));
      field.step(units, dt, true);
      if (restored) {
        field.step(restored, dt, true);
        if (tick % 300 === 0) assert.deepEqual(restored, units);
      }
      let east = false,
        west = false;
      for (const [i, u] of units.entries()) {
        assert(field.valid(u) && field.clearLine(before[i], u));
        const dx = u.x - before[i].x,
          dy = u.y - before[i].y;
        assert(Math.hypot(dx, dy) <= u.speed * dt + 1e-8);
        if (before[i].waiting) assert(dx === 0 && dy === 0);
        else if (!tick) assert(dx !== 0 || dy !== 0);
        if (Math.abs(u.x) < 1.25) {
          if (i < eastbound && dx > 0) east = true;
          if (i >= eastbound && dx < 0) west = true;
        }
        for (let j = 0; j < i; j++) {
          const x = u.x - units[j].x,
            y = u.y - units[j].y;
          // Check the whole tick. The perpendicular distance to the line
          // applies only if the closest point lies between the two frames.
          const px = before[i].x - before[j].x,
            py = before[i].y - before[j].y;
          const vx = x - px,
            vy = y - py;
          const distance2 =
            px * vx + py * vy >= 0
              ? px * px + py * py
              : x * vx + y * vy <= 0
                ? x * x + y * y
                : (x * py - y * px) ** 2 / (vx * vx + vy * vy);
          minimum = Math.min(minimum, distance2);
        }
      }
      if (east && west) shared++;
      tick++;
    }
    // Scheduled sweeps never cross. An ordinary march allows the same
    // contact tolerance as the smaller two-way gate experiments.
    const tolerance = ordinary ? 0.001 : 0;
    assert(Math.sqrt(minimum) >= 2 * field.radius - tolerance);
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
      const ordinary = follow(field, baseline, 1500, { pending: false, ordinary: true });
      const units = spawn(gate.n);
      assert(scheduleMarch(field, [{ units, at }], { maxTicks: 1500 }));
      return "Scheduled " + follow(field, units, 1500) + ". Ordinary " + ordinary;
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
      return follow(field, [...east, ...west], 6000, {
        eastbound: east.length,
      });
    },
  );
  check(
    "independentMarch",
    "Routing",
    "Wait for occupied starts and goals while a separate lane moves freely",
    () => {
      const open = new Field(12, 10, []);
      const actor = (id, x, y) => ({
        id,
        x,
        y,
        speed: 6,
        heading: 0,
        path: [],
      });
      const units = [
        actor(1, -8, -3),
        actor(2, 0, -7),
        actor(3, -2, -7),
        actor(4, -8, 4),
      ];
      const goals = [
        { x: 8, y: -3 },
        { x: 0, y: -3 },
        { x: 7, y: -7 },
        { x: -4, y: 4 },
      ];
      const orders = units.map((u, i) => ({ units: [u], at: goals[i] }));
      assert(scheduleMarch(open, orders));
      // 1 crosses 2's future slot. 3 must let 2 leave before taking its lane.
      assert(units[1].path[0].waitTicks > 0);
      assert(units[2].path[0].waitTicks > 0);
      assert(!units[3].path[0].waitTicks);
      const result = follow(open, units, 180);
      assert.deepEqual(
        units.map(({ x, y }) => ({ x, y })),
        goals,
      );
      return result;
    },
  );
  check(
    "diagonalMarch",
    "Routing",
    "Keep neighboring slots through a diagonal turn and free a boxed-in rank",
    () => {
      const open = new Field(16, 14, []);
      function settle(units, at, maxWait, limit) {
        const preview = structuredClone(units);
        assert(open.order(preview, at, "block"));
        assert(scheduleMarch(open, [{ units, at }]));
        assert(units.every((u) => (u.path[0].waitTicks ?? 0) <= maxWait));
        const result = follow(open, units, limit, { pending: false });
        assert.deepEqual(
          units.map((u) => [u.x, u.y]),
          preview.map((u) => [u.path.at(-1).x, u.path.at(-1).y]),
        );
        return result;
      }
      // Independently sorting starts and slots held one corner for 334 ticks.
      const square = spawn(25).map((u, i) => ({
        ...u,
        x: ((i % 5) - 2) * 0.75,
        y: (Math.floor(i / 5) - 2) * 0.7,
        speed: 1.5,
      }));
      // The staggered columns box in a middle unit if we always start
      // with the farthest slots. The old fallback waited up to 29 ticks.
      const columns = spawn(11).map((u, i) => ({
        ...u,
        x: ((i % 4) - 1.5) * 0.7,
        y: (Math.floor(i / 4) - 1) * 0.7 + (i % 2) * 0.75,
        speed: 3,
      }));
      return [
        settle(square, { x: 4.8, y: -5 }, 0, 290),
        settle(columns, { x: 3.5, y: 0 }, 15, 90),
      ].join(". ");
    },
  );
  check(
    "marchReplace",
    "Orders",
    "Replace and cancel departures without moving a stationary guard",
    () => {
      const approach = (columns) =>
        spawn(12).map((u, i) => ({
          ...u,
          x: -6 - (i % columns) * 0.8,
          y: (Math.floor(i / columns) - (12 / columns - 1) / 2) * 0.8,
        }));
      const guard = { x: 0, y: 0, speed: 0, id: 100, path: [], heading: 0 };
      // With four columns, departure used to take 32 ticks and arrival 282.
      const four = approach(4);
      assert(
        scheduleMarch(field, [{ units: four, at: { x: 8, y: 0 } }], {
          stationary: [guard],
          maxTicks: 270,
        }),
      );
      assert(four.every((u) => (u.path[0]?.waitTicks ?? 0) <= 20));
      const first = [...four, guard];
      for (let i = 0; i < 270; i++) field.step(first, dt, true);
      assert(four.every((u) => !u.path.length && u.x > 6));
      assert.deepEqual([guard.x, guard.y], [0, 0]);

      // Three columns keep a departure pending through tick 20.
      const units = approach(3);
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
