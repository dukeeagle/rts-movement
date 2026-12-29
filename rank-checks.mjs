import assert from "node:assert/strict";

// Reduced from the mixed-layout sweep. Check the motion en route as well as
// arrival. Some units used to spend every other tick reversing on one sample.
export function checkRankTurns(Field) {
  function turn(n, h, w, x, y, speed, shape, targetY, spacing, queue) {
    const walls = [{ x: 0, y: 0, w, h }];
    let field = new Field(18, 18, walls);
    let rank = Array.from({ length: n }, (_, id) => ({
      id, x: -x, y: y + (id - (n - 1) / 2) * spacing,
      speed, heading: 0, path: [],
    }));
    assert(field.order(rank, { x: 6, y: targetY }, shape));
    const slots = rank.map((a) => a.path.at(-1));
    if (queue) assert(field.order(rank, { x: 9, y: targetY }, shape, true));
    const ends = rank.map((a) => a.path.at(-1));
    const passed = new Set();
    const last = new Map();
    const step = speed / 60;
    let flips = 0;
    // Allow a second crossing for the detour and three tiles for the queue.
    const budget = Math.ceil((2 * (6 + x) + 3) / step);
    for (
      let tick = 0;
      tick < budget && rank.some((a) => a.path.length);
      tick++
    ) {
      if (tick === Math.round(x / step)) {
        field = new Field(18, 18, walls);
        rank = JSON.parse(JSON.stringify(rank));
      }
      const before = rank.map(({ x, y }) => ({ x, y }));
      field.step(rank, 1 / 60, true);
      for (const a of rank) {
        const p = before[a.id], dx = a.x - p.x, dy = a.y - p.y;
        const d = Math.hypot(dx, dy);
        assert(d <= step + 1e-8 && field.valid(a) && field.visible(p, a));
        for (const b of rank)
          if (b.id < a.id) assert(Math.hypot(a.x - b.x, a.y - b.y) > 0.499);
        const prev = last.get(a.id);
        if (prev?.d > step / 5 && d > step / 5 && dx * prev.dx + dy * prev.dy < -0.85 * d * prev.d) flips++;
        last.set(a.id, { dx, dy, d });
        const slot = slots[a.id];
        if (Math.hypot(a.x - slot.x, a.y - slot.y) < step + 0.001) passed.add(a.id);
      }
    }
    assert(flips < 4, shape + " repeatedly reversed on a bend");
    assert.equal(passed.size, n, shape + " skipped an assigned slot");
    for (const a of rank) {
      const goal = ends[a.id];
      assert(!a.path.length && Math.hypot(a.x - goal.x, a.y - goal.y) < step + 0.001);
    }
  }
  // Opposing tangent samples, a sealed center slot, and a wedged rear file.
  turn(5, 3.3, 0.75, 7.3, -0.35, 1.9, "block", 0, 0.6, true);
  turn(7, 2.8, 2.4, 5.4, -0.4, 1.4, "block", -0.6, 0.8, true);
  turn(5, 1.2, 1.4, 5, -0.6, 2.8, "staggered", 0, 0.8, false);
  turn(6, 2.6, 0.65, 3.35, 0, 2.7, "line", 0.45, 0.55, true);
  // The center must reach its slot before either diagonal closes.
  turn(7, 2, 2, 3.6, -0.3, 1.9, "block", -0.9, 0.7, false);
  turn(7, 2.61, 0.7, 5.9, 0.4, 1.6, "staggered", 0.9, 0.7, false);
  // Two incoming files used to get caught on the same generated bend.
  turn(7, 3.3, 2.3, 3.7, -0.5, 3.2, "line", -0.3, 0.73, false);

  // A route that grazes a corner within the field's walking tolerance
  // must release the sample once. Reinserting it caused a two-tick loop.
  const field = new Field(9, 9, [{ x: 0, y: 0, w: 1.5, h: 1.5 }]);
  const goal = { x: 2, y: 0.899995 };
  const walker = {
    id: 1, x: 0, y: 1.099995, speed: 3, heading: 0,
    path: [{ x: 0.25, y: 1.074995 }, { ...goal, destination: goal }],
  };
  for (let t = 0; t < 80 && walker.path.length; t++) {
    const { x, y } = walker;
    field.step([walker], 1 / 60, true);
    assert(field.valid(walker) && field.visible({ x, y }, walker));
  }
  assert.deepEqual([walker.x, walker.y, walker.path], [goal.x, goal.y, []]);
}

// The closest clearance face is inside a wall. A mover must step back past
// the first sentry before it can walk around the second one.
export function checkParkedRoute(Field) {
  checkContactRecovery(Field);
  const walls = [{ x: 0, y: 0, w: 1.25, h: 1 }];
  for (const queued of [false, true]) {
    let field = new Field(9, 9, walls);
    const unit = (id, x, y) => ({ id, x, y, speed: 2, heading: 0, path: [] });
    let mover = unit(1, -0.5, 0.76);
    const left = unit(2, -0.2, 1.16);
    const right = unit(3, 0.3, 1);
    const first = { x: 5, y: 0.76 };
    const last = queued ? { x: 6, y: -1 } : first;
    if (queued) {
      assert(field.order([mover], first, "line"));
      assert(field.order([mover], last, "line", true));
    } else mover.path = field.route(mover, first);
    let visited = false;
    for (let tick = 0; tick < 480 && mover.path.length; tick++) {
      if (tick === 15) {
        mover = JSON.parse(JSON.stringify(mover));
        field = new Field(9, 9, walls);
      }
      const { x, y } = mover;
      field.step([mover, left, right], 1 / 60, true);
      assert(field.valid(mover) && field.visible({ x, y }, mover));
      assert(Math.hypot(mover.x - x, mover.y - y) <= mover.speed / 60 + 1e-8);
      for (const sentry of [left, right])
        assert(Math.hypot(mover.x - sentry.x, mover.y - sentry.y) >= 0.5 - 1e-8);
      if (Math.hypot(mover.x - first.x, mover.y - first.y) <= mover.speed / 60)
        visited = true;
    }
    assert(visited);
    assert.deepEqual([mover.x, mover.y, mover.path], [last.x, last.y, []]);
    assert.deepEqual([left.x, left.y, right.x, right.y], [-0.2, 1.16, 0.3, 1]);
  }
}

// Contacts reduced from long-running village traffic. Use actual steering,
// including a save while the very first bend is still blocked.
function checkContactRecovery(Field) {
  const hall = { x: 0, y: 0, w: 1.66, h: 1.36 };
  const unit = (id, x, y, speed = 3) => ({ id, x, y, speed, path: [], heading: 0 });
  const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function run(field, units, ticks) {
    for (let i = 0; i < ticks; ++i) {
      const before = units.map(({ x, y }) => ({ x, y }));
      field.step(units, 1 / 60, true);
      for (const [k, a] of units.entries()) {
        assert(field.valid(a) && field.visible(before[k], a));
        assert(gap(before[k], a) <= a.speed / 60 + 1e-8);
        // A wall can absorb at most one tick of the separation correction.
        for (let j = 0; j < k; j++)
          assert(gap(a, units[j]) >= 2 * field.radius - Math.max(a.speed, units[j].speed) / 60 - 1e-8);
      }
    }
  }

  // Both patrols have a bend inside the other unit's body. Their end
  // points lead in opposite directions around the same corner. Clearing
  // one bend at a time used to leave the lower ID pinned indefinitely.
  for (const sign of [-1, 1]) for (const id of [1, 2]) {
    const field = new Field(9, 9, [{ x: 0, y: -1.225, w: 0.58, h: 1.95 }]);
    const a = unit(id, -sign * 0.144, 0.254, 1.25);
    const b = unit(3 - id, sign * 0.2872, 0.001, 1.25);
    const east = { x: sign * 3.42, y: 0.975, routed: true };
    const west = { x: -sign * 4.155, y: -3.85, routed: true };
    a.path = [{ x: sign * 0.757, y: 0.332 }, east];
    b.path = [
      { x: -sign * 0.259, y: 0.103 },
      { x: -sign * 0.403, y: 0.091 },
      { x: -sign * 0.57, y: 0.045 },
      west,
    ];
    run(field, [a, b], 650);
    assert(!a.path.length && !b.path.length);
    assert(gap(a, east) < field.radius / 2 && gap(b, west) < field.radius / 2);
  }

  // A wall and four parked neighbors leave less than the usual corner
  // padding between their clearances. Retry the paced bend only after
  // contact persists. The exact first slot must precede the queued leg.
  {
    const walls = [{ x: -0.49, y: -0.75, w: 1.25, h: 1 }];
    const field = new Field(15, 15, walls);
    const group = [[0, 0], [-0.38, 0.325], [-0.013, 0.665], [0.612, 0.553], [0.484, -0.455]]
      .map(([x, y], i) => unit(i + 1, x, y, 1.25));
    const mover = group[0], first = { x: -5, y: 4 }, last = { x: -7, y: 4 };
    const pace = 1.12;
    mover.path = [{ x: -4, y: 3, pace }, { ...first, pace, destination: first }];
    assert(field.order([mover], last, "line", true));
    const reserved = structuredClone(group);
    reserved[0].path[1].march = "reserved";
    run(field, reserved, 60);
    assert.equal(reserved[0].path[1]?.march, "reserved");
    run(field, group, 12);
    const saved = JSON.parse(JSON.stringify(group));
    let visited = false;
    for (let tick = 0; tick < 620 && mover.path.length; tick++) {
      const budget = (visited ? mover.speed : pace) / 60;
      const before = { x: mover.x, y: mover.y };
      run(field, group, 1);
      assert(gap(mover, before) <= budget + 1e-8);
      for (const other of group.slice(1)) assert(gap(mover, other) >= 2 * field.radius * (1 - 1e-4) - 1e-8);
      if (gap(mover, first) <= mover.speed / 60) visited = true;
    }
    assert(visited && !mover.path.length && gap(mover, last) < 1e-8);
    run(new Field(15, 15, walls), saved, 620);
    assert.deepEqual(group, saved);
  }

  // At the end of a wall the local view misses the tail of a parked
  // rank. Seeing alternating halves used to send the mover in circles.
  {
    const wall = [{ x: -1, y: 0.25, w: 1.5, h: 1 }];
    const field = new Field(12, 12, wall);
    const mover = unit(1, 0, 0);
    const rank = Array.from({ length: 5 }, (_, i) => unit(i + 2, i * 0.5, 0.8 + i * 0.4));
    const before = structuredClone(rank);
    const first = { x: -5, y: 5 }, last = { x: -6, y: 5 };
    assert(field.order([mover], first, "line"));
    assert(field.order([mover], last, "line", true));
    let visited = false;
    const group = [mover, ...rank];
    run(field, group, 30);
    const saved = JSON.parse(JSON.stringify(group));
    for (let i = 0; i < 300 && mover.path.length; i++) {
      run(field, group, 1);
      if (gap(mover, first) <= mover.speed / 60) visited = true;
    }
    assert(visited && gap(mover, last) < 1e-8 && !mover.path.length);
    assert.deepEqual(rank, before);
    run(new Field(12, 12, wall), saved, 300);
    assert.deepEqual(saved, group);
  }

  // Four bodies from a queued turn. The second walker used to erase
  // its detour and flip by 69 degrees every tick beside the parked pair.
  {
    const open = new Field(16, 16, []);
    const rank = [[7.31, 7.85], [8.2, 7.91], [8, 8.54], [7.74, 8.11]]
      .map(([x, y], i) => unit(i + 1, x, y, 3.36));
    const destination = { x: 8, y: 6.6 };
    rank[1].path.push({ x: 8, y: 7.85, destination });
    rank[3].path.push({ x: 8.69, y: 8.54, destination });
    let flips = 0;
    for (let tick = 0; tick < 90; tick++) {
      const heading = rank[3].heading;
      run(open, rank, 1);
      if (tick && Math.cos(heading - rank[3].heading) < 0.5) flips++;
    }
    assert(flips < 4, "The approach kept snapping back to a blocked turn");
    assert(rank.every((a) => !a.path.length));
    assert(gap(rank[1], { x: 8, y: 7.85 }) < open.radius / 2);
    assert(gap(rank[3], { x: 8.69, y: 8.54 }) < open.radius / 2);
  }

  // When the empty slot is behind the last rank, its returning owner
  // needs a gap. In the second rank the sidestep and wait overlap.
  for (const actors of [
    [
      [-0.7, -0.7],
      [0, -0.7],
      [-0.7, 0],
      [-0.35, 0.7],
      [0.35, 0.7],
      [1.1, -0.7, 0, 0, 60],
      [1.4, -0.3, 0.7, 0],
    ],
    [
      [0.7, 0],
      [0, 0.7],
      [0, -0.7],
      [-0.55, 0.2, 0, 0, 60],
      [-0.6, -0.3, -0.7, 0],
      [1.8, -3.5, -1.4, 0],
      [2.5, -4.2, -0.7, -0.7],
    ],
  ]) {
    const destination = { x: 0, y: 0 };
    const rank = actors.map(([x, y, gx, gy, waitTicks], i) => {
      const a = unit(i + 1, x, y, 1.4);
      if (gx !== undefined)
        a.path.push({ x: gx, y: gy, destination, waitTicks });
      return a;
    });
    const slots = rank.map((a) => a.path[0] ?? { x: a.x, y: a.y });
    const yard = new Field(10, 10, []);
    run(yard, rank, 300);
    assert(
      rank.every(
        (a, i) => !a.path.length && gap(a, slots[i]) < yard.radius / 2,
      ),
    );
  }

  // Passing an occupied bend cannot discard an occupied endpoint.
  const wall = [{ x: 0, y: 0, w: 1.25, h: 1 }];
  const field = new Field(9, 9, wall);
  const mover = unit(1, 0.88, 0.16, 1.25), guard = unit(2, 0.9, 0.67, 1.25);
  const goal = { x: -1.22, y: 2.1 }, occupant = unit(3, goal.x, goal.y, 1.25);
  const group = [mover, guard, occupant];
  mover.path = field.route(mover, goal);
  run(field, group, 16);
  const saved = JSON.parse(JSON.stringify(group));
  run(field, group, 20);
  run(new Field(9, 9, wall), saved, 20);
  assert.deepEqual(group, saved);
  run(field, group, 220);
  assert(gap(mover, goal) >= 0.5 - 1e-8 && gap(mover, goal) <= 0.501 && mover.path.length === 1);
  assert.deepEqual([guard.x, guard.y, occupant.x, occupant.y], [0.9, 0.67, goal.x, goal.y]);
  run(field, [mover, guard], 30);
  assert.deepEqual([mover.x, mover.y, mover.path], [goal.x, goal.y, []]);

  // A through route crosses the last step of an approaching neighbor.
  const yard = new Field(9, 9, [hall]);
  const arriving = unit(1, 0.81, 1.21), passing = unit(2, 1.17, 0.85);
  const seat = { x: 0.91, y: 1.11, routed: true }, turn = { x: 1.07, y: 0.95 };
  const onward = { x: -2, y: 0 };
  arriving.path = [seat];
  passing.path = [turn, ...yard.route(turn, onward)];
  run(yard, [arriving, passing], 150);
  assert(gap(arriving, seat) < 1e-8 && gap(passing, onward) < 1e-8);
  assert(!arriving.path.length && !passing.path.length);

  // Two direct approaches pinned against the same resting unit.
  const a = unit(1, -1.58, -1.2), b = unit(2, -1.08, -1.3), c = unit(3, -1.148, -0.788);
  const first = { x: -0.598, y: -1.11 }, second = { x: -1.11, y: -0.211 };
  a.path = yard.route(a, first);
  b.path = yard.route(b, second);
  run(yard, [a, b, c], 120);
  assert.deepEqual([a.x, a.y, a.path], [first.x, first.y, []]);
  assert.deepEqual([b.x, b.y, b.path], [second.x, second.y, []]);
  assert.deepEqual([c.x, c.y], [-1.148, -0.788]);

  // The goal fits diagonally outside the sentry's circle but lies
  // inside the square used by the temporary routing field.
  const sentry = unit(1, -1.148, -0.7884);
  const courier = unit(2, -1.0802, -0.293);
  const landing = { x: -0.799, y: -1.208 };
  courier.path = yard.route(courier, landing);
  run(yard, [sentry, courier], 180);
  assert.deepEqual([courier.x, courier.y, courier.path], [landing.x, landing.y, []]);
  assert.deepEqual([sentry.x, sentry.y], [-1.148, -0.7884]);

  // A following rank presses the leader into a sentry at the corner.
  // Braking the entire step leaves all four walking in place.
  const post = unit(1, 1.1, 1.304);
  const line = [
    [1.026, 0.809], [0.951, 0.314], [0.949, -0.19], [0.903, -0.691],
  ].map(([x, y], i) => unit(i + 2, x, y, 1.25));
  const lane = new Field(20, 20, wall);
  assert(lane.order(line, { x: -8, y: 9.7 }, "staggered"));
  const slots = line.map((u) => [u.path.at(-1).x, u.path.at(-1).y]);
  run(lane, [post, ...line], 1100);
  assert.deepEqual(
    line.map((u) => [u.x, u.y]),
    slots,
  );
  assert(line.every((u) => !u.path.length));
  assert.deepEqual([post.x, post.y], [1.1, 1.304]);

  // Room at both destinations, but only one traveler can take the
  // occupied bend. Restoring during the wait must preserve who yields.
  for (const [field, pair, goals] of [
    [yard,
      [unit(1, 0.0183, 0.9301), unit(2, 0.3084, 1.3375)],
      [{ x: 0.7405, y: -1.5484 }, { x: 0.165, y: 1.11, routed: true }]],
    [new Field(9, 9, [{ x: 0, y: 0, w: 0.58, h: 1.95 }]),
      [unit(1, 0.1747, 1.2251, 1.25), unit(2, 0.6431, 1.4006, 1.25)],
      [{ x: 4.155, y: -1.935 }, { x: -2.58, y: -1.9 }]],
  ]) {
    for (const [i, u] of pair.entries()) u.path = field.route(u, goals[i]);
    run(field, pair, 6);
    const resumed = JSON.parse(JSON.stringify(pair));
    run(field, pair, 534);
    run(field, resumed, 534);
    assert.deepEqual(pair, resumed);
    for (const [i, u] of pair.entries())
      assert.deepEqual([u.x, u.y, u.path], [goals[i].x, goals[i].y, []]);
  }

  // The ordinary corner margin is wider than this alley's spare clearance.
  // Reducing the gap below one body width really does close the exit.
  for (const width of [0.5002, 0.49]) {
    const alley = new Field(9, 9, [hall, { x: 2.5, y: 0.6, w: 1.25, h: 1 }]);
    const walker = unit(1, 1.081, 0.36), left = unit(2, 1.136, -0.155);
    const right = unit(3, 1.625 - width, 1.002), exit = { x: 0.69, y: -3.37 };
    walker.path = alley.route(walker, exit);
    run(alley, [walker, left, right], 240);
    if (width > 0.5) assert(!walker.path.length && gap(walker, exit) < 1e-8);
    else assert(walker.path.length && walker.y > left.y && walker.y < right.y);
    assert.deepEqual([left.x, left.y, right.x, right.y], [1.136, -0.155, 1.625 - width, 1.002]);
  }
}

// A faster follower will cut across the front slot when one file
// is delayed at the first turn. Only a live, shared route can slow it.
export function checkTurnPacing(Field) {
  const dt = 1 / 60;
  for (const mode of ["mixed", "stop", "replace", "synchronized"]) {
    const field = new Field(12, 12, []);
    const units = [
      { id: 1, x: -0.345, y: -2, speed: 2, heading: 0, path: [] },
      { id: 2, x: 0.345, y: -4, speed: 1.5, heading: 0, path: [] },
    ];
    for (const x of [0, 6])
      assert(
        field.order(units, { x, y: 0 }, "block", true, mode === "synchronized"),
      );
    const [rear, front] = units;
    const goals = units.map((u) => u.path.map((p) => [p.x, p.y]));
    const pace = rear.path[0].pace;
    front.path[0].waitTicks = 30;
    for (let t = 0; t < 30; t++) field.step(units, dt, true);
    assert.equal(front.y, -4);
    assert(Math.abs(rear.y + 2 - pace / 2) < 1e-9);
    if (mode === "stop") front.path = [];
    if (mode === "replace")
      assert(field.order([front], { x: 0, y: -10 }, "block"));
    const y = rear.y;
    field.step(units, dt, true);
    const speed = (rear.y - y) / dt;
    if (mode !== "mixed") {
      assert(
        Math.abs(speed - pace) < 1e-9,
        mode + " inherited a regrouping delay",
      );
      continue;
    }
    assert(speed < pace);
    const restored = JSON.parse(JSON.stringify(units));
    const resume = new Field(12, 12, []);
    const crossed = [];
    for (let t = 1; t <= 600 && units.some((u) => u.path.length); t++) {
      field.step(units, dt, true);
      resume.step(restored, dt, true);
      assert.deepEqual(restored, units);
      for (const [i, u] of units.entries()) {
        if (u.path.length === 1) crossed[i] ??= t;
        assert.deepEqual(
          u.path.map((p) => [p.x, p.y]),
          goals[i].slice(2 - u.path.length),
        );
      }
    }
    assert(
      Math.abs(crossed[0] - crossed[1]) <= 1,
      "The two files missed the turn",
    );
    units.forEach((u, i) => {
      assert.equal(u.path.length, 0);
      assert.deepEqual([u.x, u.y], goals[i][1]);
    });
  }
}

// Two files arrive together at the same opening in a parked rank.
// The unit stepping out of the way must wait for that actual neighbor.
export function checkSlotRelease(Field) {
  const field = new Field(10, 10, []);
  const units = [
    [1.923, 2.58, 0.69, 0.69],
    [1.923, 1.89, 0.69, 0],
    [0.555, 0.851, 0, 0],
    [-0.106, 0.896, -0.69, 0],
    [0.584, 1.586, 0, 0.69],
    [0, -0.69],
    [-0.69, 0.69],
    [-1.38, 0],
    [-0.69, -0.69],
  ].map(([x, y, sx, sy], i) => ({
    id: 9 - i,
    x,
    y,
    speed: 2.8,
    heading: 0,
    path:
      sx === undefined
        ? []
        : [{ x: sx, y: sy, destination: { x: 0, y: -1.94 } }],
  }));
  const ends = units.map((a) => a.path[0] ?? { x: a.x, y: a.y });

  const step = (actors) => field.step(actors, 1 / 60, true);
  const clone = () => JSON.parse(JSON.stringify(units));
  let waiting,
    tick = 0;
  while (!waiting && tick < 100) {
    step(units);
    tick++;
    waiting = units.find((u) => u.path[0]?.waitFor !== undefined);
  }
  assert(waiting, "The congested rank never made room");
  const blocker = waiting.path[0].waitFor;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const change of ["absent", "stopped", "replace"]) {
    const actors = clone().filter(
      (a) => change !== "absent" || a.id !== blocker,
    );
    const actor = actors.find((a) => a.id === waiting.id);
    if (change === "stopped") actors.find((a) => a.id === blocker).path = [];
    if (change === "replace")
      assert(field.order([actor], { x: 6, y: 6 }, "line"));
    step(actors);
    if (change === "stopped") {
      // A stopped unit still occupies the gap.
      assert.equal(distance(actor, waiting), 0);
    } else {
      assert(distance(actor, waiting) > 0, change + " left a stale wait");
      assert.equal(actor.path[0].waitTicks, undefined);
      assert.equal(actor.path[0].waitFor, undefined);
    }
  }
  const restored = clone(),
    resume = new Field(10, 10, []);
  while (tick < 300 && units.some((a) => a.path.length)) {
    step(units);
    resume.step(restored, 1 / 60, true);
    assert.deepEqual(restored, units);
    tick++;
  }
  for (const [i, a] of units.entries()) {
    assert(
      !a.path.length && distance(a, ends[i]) < 1e-6,
      "Stalled in the opening",
    );
  }
}

// The leader touches a post, with room to stand on the entry. The next
// unit obstructs the middle of that step and is itself pressed from behind.
export function checkFileYield(Field) {
  const walls = [{ x: -1.115, y: 2.265, w: 1.7, h: 4 }];
  const field = new Field(9, 9, walls);
  const unit = (id, x, y, row) => ({
    id,
    x,
    y,
    heading: 0,
    speed: 1.4,
    path: [
      { x: 0, y: 0, pace: 0.85 },
      { x: -2.3, y: 0, pace: 1.4 },
      { x: -5, y: row, contactPace: 1, destination: { x: -5, y: 0 } },
    ],
  });
  const behind = (a, offset) => a.x + Math.sqrt(0.5 ** 2 - offset ** 2);
  const lead = unit(3, -0.015, 0.15, 1.5);
  const middle = unit(2, behind(lead, 0.015), 0.135, 0.8);
  const tail = unit(1, behind(middle, 0.05), 0.085, -0.8);
  const units = [tail, middle, lead];
  const goals = units.map((u) => u.path.at(-1));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const destination = units.map((u, i) => ({ x: -7, y: goals[i].y }));
  units.forEach((u, i) =>
    assert(field.order([u], destination[i], "line", true)),
  );
  let saved, restored;
  const arrived = new Set();
  for (let i = 1; i < 800; i++) {
    field.step(units, 1 / 60, true);
    if (!saved && units.some((u) => u.path[0]?.waitTicks)) {
      saved = JSON.parse(JSON.stringify(units));
      restored = new Field(9, 9, walls);
    } else if (saved) {
      restored.step(saved, 1 / 60, true);
      assert.deepEqual(saved, units);
    }
    for (const [j, u] of units.entries())
      if (distance(u, goals[j]) <= u.speed / 60) arrived.add(j);
    if (units.every((u) => !u.path.length)) {
      assert(saved && arrived.size === 3);
      units.forEach((u, j) =>
        assert(distance(u, destination[j]) <= u.speed / 60),
      );
      return;
    }
  }
  throw Error(
    "The lead file never cleared the turn and reached its queued destination",
  );
}

// An arriving unit briefly covers a teammate's detour. The assigned
// slot leaves that bend clear but still blocks the direct approach.
export function checkDetour(Field) {
  const field = new Field(6, 6, []);
  const slot = (x, contactPace) => ({
    x,
    y: 0,
    contactPace,
    destination: { x: 0, y: -1.94 },
  });
  const units = [
    {
      id: 1,
      x: 0.9453,
      y: -0.2537,
      heading: -1.29,
      speed: 1.4,
      path: [slot(0, 1.4)],
    },
    {
      id: 2,
      x: 0.4964,
      y: -0.0323,
      heading: 1.44,
      speed: 1.4,
      path: [slot(0.69, 0.938)],
    },
    { id: 3, x: 1.3785, y: -0.0041, heading: -0.91, speed: 1.4, path: [] },
  ];
  let plans = 0,
    ticks = 0;
  while (ticks < 150 && units.some((a) => a.path.length)) {
    const old = units[0].path.length;
    field.step(units, 1 / 60, true);
    if (units[0].path.length > old) plans++;
    ticks++;
  }
  for (const [i, u] of units.entries()) {
    const [x, y] = [
      [0, 0],
      [0.69, 0],
      [1.3785, -0.0041],
    ][i];
    assert(
      !u.path.length &&
        Math.hypot(u.x - x, u.y - y) <= (i === 2 ? 0 : u.speed / 60),
    );
  }
  assert(plans <= 1, `rebuilt the route ${plans - 1} times`);
}
