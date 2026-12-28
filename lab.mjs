import { rooms, spawn } from "./demo/rooms.js";
import { Field, inside, bearing, sine, cosine } from "./dist/index.js";
import assert from "node:assert/strict";
for (const room of rooms) {
  const f = new Field(17, 14, room.walls),
    units = spawn(room.n);
  for (const z of room.goals)
    assert(
      f.order(
        units.filter((a) => !z.type || a.type === z.type),
        z,
        "block",
      ),
    );
  let i = 0;
  for (; i < 1800 && units.some((a) => a.path.length); i++) {
    f.step(units, 1 / 60);
    assert(units.every((a) => f.valid(a)));
  }
  let missed = units.filter(
    (a) =>
      !room.goals.some((z) => (!z.type || z.type === a.type) && inside(a, z)),
  );
  console.log(room.name, i, missed.length, missed.slice(0, 1));
  assert(!missed.length && i < 1800);
}
import { Camera, RTSController } from "./dist/index.js";
const actors = [
  { id: 31, role: "worker", x: 0, y: 0 },
  { id: 19, role: "base", x: 0.5, y: 0 },
  { id: 7, role: "unit", x: 1, y: 0 },
  { id: 9, role: "unit", x: 0, y: 1 },
];
const camera = new Camera(800, 600);
const orders = [];
const c = new RTSController(
  camera,
  () => actors,
  (o) => orders.push(o),
);
const start = { x: 400, y: 276 },
  end = { x: 448, y: 300 };
c.box(start, end);
c.right({ x: 496, y: 300 });
c.click({ x: 400, y: 300 }, 31, true);
c.right({ x: 496, y: 252 }, true);
assert.deepEqual(orders, [
  { kind: "move", ids: [31, 7], at: { x: 1, y: 1 }, queue: false },
  { kind: "move", ids: [7], at: { x: 2, y: 0 }, queue: true },
]);
c.box(end, start);
assert.deepEqual([...c.selected], [31, 7]);
c.box(start, { x: 447, y: 300 });
assert.deepEqual([...c.selected], [31]);
const anchor = camera.world(start);
camera.drag(-80, 0);
const shifted = camera.screen(anchor);
const released = { x: 368, y: 300 };
assert.deepEqual(
  c.inBox(shifted, released).map((u) => u.id),
  [31, 7],
);
assert.deepEqual([...c.selected], [31]);
actors[2].selectionBounds = { halfWidth: 8, height: 38 };
const top = { x: 371, y: 244 },
  bottom = { x: 373, y: 255 };
const view = c.selectionView(bottom, top, true);
assert.deepEqual([...view.selected], [31]);
assert.deepEqual([...view.preview], [7]);
c.box(bottom, top, true);
assert.deepEqual([...c.selected], [31, 7]);
c.select([actors[0]]);
c.box(shifted, released, true);
assert.deepEqual([...c.selected], [31, 7]);
console.log(
  "Box edges, reverse drag, actor order and queued destinations passed",
);

// Sample the actual travelled segments, including the seams into the curve.
const maze = new Field(14, 14, [{ x: 0, y: 0, w: 3, h: 4 }]);
assert(!maze.clearLine({ x: -5, y: 0 }, { x: 5, y: 0 }));
assert(maze.clearLine({ x: -5, y: 2.1 }, { x: 5, y: 2.1 }));
assert(!maze.valid({ x: 0, y: 2.1 }));
const scout = { x: -6, y: 0, speed: 4, heading: 0, id: 1, path: [] };
assert(maze.order([scout], { x: 6, y: 0 }, "block"));
assert(scout.path.length > 3);
assert(maze.order([scout], { x: 6, y: 6 }, "block", true));
const queued = JSON.parse(JSON.stringify(scout.path));
assert.deepEqual(
  queued.flatMap((p) => p.destination ?? []),
  [
    { x: 6, y: 0 },
    { x: 6, y: 6 },
  ],
);
assert.equal(maze.order([scout], { x: 0, y: 0 }, "block"), false);
assert.deepEqual(scout.path, queued);
let reached = false;
for (let tick = 0; tick < 600 && scout.path.length; tick++) {
  maze.step([scout], 1 / 60);
  assert(maze.valid(scout));
  if (Math.hypot(scout.x - 6, scout.y) < 0.07) reached = true;
}
assert(reached);
assert.deepEqual([scout.x, scout.y, scout.path], [6, 6, []]);

// Two movers must pass each other without either tunneling or deadlocking.
const lane = new Field(5, 5, []);
const passers = [-1, 1].map((x, id) => ({
  id,
  x,
  y: 0,
  heading: 0,
  speed: 2,
  path: [{ x: -x, y: 0 }],
}));
for (let tick = 0; tick < 160; tick++) {
  const old = structuredClone(passers);
  lane.step(passers, 1 / 60, true);
  const [a, b] = passers;
  assert(Math.hypot(a.x - b.x, a.y - b.y) >= 0.49);
  for (const u of passers)
    assert(
      Math.hypot(u.x - old[u.id].x, u.y - old[u.id].y) <= u.speed / 60 + 1e-8,
    );
}
assert.deepEqual(
  passers.map((u) => u.x),
  [1, -1],
);
console.log("Head-on traffic passed within the per-tick movement budget");

// Exact replay agreement can still hide a shared geometry error.
for (let i = -8192; i <= 8192; i++) {
  const angle = (i * Math.PI) / 1024;
  assert(Math.abs(sine(angle) - Math.sin(angle)) < 1e-14);
  assert(Math.abs(cosine(angle) - Math.cos(angle)) < 1e-14);
  const x = Math.cos(angle),
    y = Math.sin(angle);
  assert(Math.abs(bearing(y, x) - Math.atan2(y, x)) < 1e-14);
}
