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
    const slots = rank.map(a => a.path.at(-1));
    if (queue) assert(field.order(rank, { x: 9, y: targetY }, shape, true));
    const ends = rank.map(a => a.path.at(-1));
    const passed = new Set();
    const last = new Map();
    const step = speed / 60;
    let flips = 0;
    // Allow a second crossing for the detour and three tiles for the queue.
    const budget = Math.ceil((2 * (6 + x) + 3) / step);
    for (let tick = 0; tick < budget && rank.some(a => a.path.length); tick++) {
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
}
