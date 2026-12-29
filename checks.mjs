import assert from "node:assert/strict";
import { rooms, spawn } from "./demo/rooms.js";
import {
  checkParkedRoute,
  checkRankTurns,
  checkTurnPacing,
  checkSlotRelease,
  checkFileYield,
  checkDetour,
} from "./rank-checks.mjs";
import { marchChecks } from "./march-checks.mjs";

// CI runs the built package. The dashboard runs these same assertions directly
// against the current sources, including in a checkout without a dist folder.
export function movementChecks(api, check) {
  const {
    Field,
    inside,
    bearing,
    sine,
    cosine,
    Camera,
    RTSController,
    chord,
    definitiveBindings,
  } = api;
  marchChecks(api, check);
  const training = {
    "Move the squad": ["squad", "Move a mixed squad to a single goal"],
    "Clear the gate": ["gate", "Route a squad through the narrow gate"],
    "Separate the forces": [
      "splitForces",
      "Route two unit types to separate goals",
    ],
  };
  function trainingOrder(room) {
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
    return { f, units };
  }
  for (const room of rooms) {
    const [id, name] = training[room.name];
    check(id, "Routing", name, () => {
      const { f, units } = trainingOrder(room);
      let i = 0;
      for (; i < 1800 && units.some((a) => a.path.length); i++) {
        f.step(units, 1 / 60);
        assert(units.every((a) => f.valid(a)));
      }
      const missed = units.filter(
        (a) =>
          !room.goals.some(
            (z) => (!z.type || z.type === a.type) && inside(a, z),
          ),
      );

      assert.equal(
        missed.length,
        0,
        "Missed goal IDs: " + missed.map((a) => a.id).join(", "),
      );
      assert(i < 1800, "Training room timed out");
      return room.n + " units reached their goals in " + i + " ticks";
    });
  }
  check(
    "denseRoster",
    "Selection",
    "Check thin boxes and changed ownership in 10,000-unit rosters",
    () => {
      // At this scale successive diagonals land three CSS pixels apart.
      const camera = new Camera(800, 600, 0, 0, 1 / 32);
      const actors = Array.from({ length: 10000 }, (_, i) => {
        const col = i % 100,
          row = Math.floor(i / 100);
        return {
          id: i + 1,
          role: "unit",
          x: col - row,
          y: col + row,
          owner: 1,
        };
      });
      const c = new RTSController(
        camera,
        () => actors.filter((a) => a.owner === 1),
        () => {},
      );
      const checkStrip = (expected) => {
        const a = { x: 550, y: 300 },
          b = { x: 550, y: 448.5 };
        assert.deepEqual([...c.selectionView(a, b).preview], expected);
        c.box(b, a);
        assert.deepEqual([...c.selected], expected);
      };
      const strip = Array.from({ length: 100 }, (_, row) => row * 100 + 51);
      checkStrip(strip);
      actors[50].owner = 2;
      actors[150].x++;
      actors[150].y++;
      actors[249].x++;
      actors[249].y++;
      actors.splice(350, 1);
      checkStrip([250, 251, ...strip.slice(4)]);
      c.box({ x: 400, y: 300 }, { x: 697, y: 448.5 });
      assert.equal(c.selected.size, 9998);
      return "100 on the strip, then 98 after ownership, motion, despawn and coincident centers";
    },
  );
  check(
    "clipped",
    "Formations",
    "Verify clipped ranks and reassignment during a march",
    () => {
      const field = new Field(17, 14, [{ x: 15, y: 10, w: 1.8, h: 3 }]);
      for (const form of ["line", "block", "split", "staggered"]) {
        const squad = spawn(16);
        function assign(at) {
          assert(field.order(squad, at, form));
          const slots = squad.map((u) => u.path.at(-1));
          assert(slots.every((p) => field.valid(p)));
          assert.equal(
            new Set(slots.map((p) => p.x + "," + p.y)).size,
            squad.length,
          );
          for (const p of slots) assert.deepEqual(p.destination, at);
          return slots;
        }
        assign({ x: 16.7, y: 13.7 });
        for (let t = 0; t < 80; t++) field.step(squad, 1 / 60);
        assert(squad.every((u) => u.path.length));
        const final = assign({ x: 16.7, y: -13.7 });
        const before = structuredClone(squad);
        assert(!field.order(squad, { x: 15, y: 10 }, form));
        assert.deepEqual(squad, before);
        for (let t = 0; t < 900 && squad.some((u) => u.path.length); t++)
          field.step(squad, 1 / 60);
        for (const [i, u] of squad.entries()) {
          assert.equal(u.path.length, 0);
          assert(
            Math.hypot(u.x - final[i].x, u.y - final[i].y) < field.radius / 2,
          );
        }
      }
      return "Four formations, 16 units each, retargeted between two map boundaries";
    },
  );
  check(
    "sweeps",
    "Routing",
    "Check swept segments against independently expanded walls",
    () => {
      // Shots may graze a wall's outside face. Two adjoining walls
      // remove that face, even when the shot runs exactly along the seam.
      for (const vertical of [false, true]) {
        const pt = (x, y) => (vertical ? { x: y, y: x } : { x, y });
        const left = pt(-2, 0),
          right = pt(2, 0);
        const block = (x, y) => ({ ...pt(x, y), w: 1, h: 1 });
        const base = block(0, -0.5);
        const field = (...other) => new Field(5, 5, [base, ...other]);
        assert(field().clearLine(left, right));
        assert(field(block(1, 0.5)).clearLine(left, right));
        assert(field(block(0, 0.501)).clearLine(left, right));
        const shut = field(block(0, 0.5));
        assert(!shut.clearLine(left, right));
        assert(!shut.clearLine(right, left));
        assert(!shut.clearLine(pt(-0.75, 0), pt(0.75, 0)));
        assert(shut.clearLine(left, pt(-0.5, 0)));
      }
      // Separating-axis test against horizontal, vertical and segment-normal
      // axes, independent of the route solver's slab intersection.
      function enters(a, b, r, radius) {
        const x = (a.x + b.x) / 2 - r.x,
          y = (a.y + b.y) / 2 - r.y;
        const dx = (b.x - a.x) / 2,
          dy = (b.y - a.y) / 2;
        const w = r.w / 2 + radius,
          h = r.h / 2 + radius;
        return (
          Math.abs(x) < w + Math.abs(dx) &&
          Math.abs(y) < h + Math.abs(dy) &&
          ((!dx && !dy) ||
            Math.abs(x * dy - y * dx) < w * Math.abs(dy) + h * Math.abs(dx))
        );
      }
      const wall = { x: 0, y: 0, w: 1.5, h: 1.5 };
      assert(!enters({ x: 0, y: 2 }, { x: 2, y: 0 }, wall, 0.25));
      assert(enters({ x: 0, y: 1.99 }, { x: 2, y: 0 }, wall, 0.25));
      // Two stationary bodies can also push one another through a corner.
      const corner = new Field(4, 4, [wall]);
      const pair = [
        { x: 0.98, y: 1.02 },
        { x: 0.8, y: 1.29 },
      ].map((p, id) => ({ ...p, id, path: [], speed: 3, heading: 0 }));
      const start = { ...pair[0] };
      corner.step(pair, 1 / 60);
      assert(!enters(start, pair[0], wall, corner.radius));
      let count = 0;
      for (const room of rooms) {
        const { f, units } = trainingOrder(room);
        for (let t = 0; t < 1800 && units.some((u) => u.path.length); t++) {
          const prev = units.map(({ x, y }) => ({ x, y }));
          f.step(units, 1 / 60);
          for (const [i, u] of units.entries())
            for (const r of room.walls) {
              count++;
              if (enters(prev[i], u, r, f.radius))
                assert.fail(
                  room.name +
                    " unit " +
                    u.id +
                    " crossed a wall at tick " +
                    (t + 1),
                );
            }
        }
        assert(units.every((u) => !u.path.length));
      }
      return (
        count.toLocaleString("en-US") +
        " segment and wall pairs across all three rooms"
      );
    },
  );
  // Both squads use contact resolution. Time starts when orders issue,
  // and arrival requires ten ticks within half a radius of the exact slot.
  function traffic(n, gap, reverse = false, splitSeed, options = {}) {
    const { spacing = 0.72, jitter = 0.08, width = 1, returnSpeed = 3, shift = 0 } = options;
    const pace = Math.min(3, returnSpeed) / 3;
    const split = splitSeed !== undefined;
    let rng = splitSeed;
    const walls = gap
      ? [-1, 1].map((i) => ({
          x: shift,
          y: i * (4 + gap / 4),
          w: split ? width : 2.5,
          h: 8 - gap / 2,
        }))
      : [];
    const field = new Field(8, 8, walls);
    const squad = spawn(n * 2);
    for (const [i, u] of squad.entries()) {
      if (split) {
        // Two six-wide files, each slightly off the grid. One approach
        // used to bounce at the corner, the other wedged 17 units.
        const side = i < n ? -1 : 1;
        rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
        const offset = (rng / 2 ** 32 - 0.5) * jitter;
        u.x = side * (5 + Math.floor((i % n) / 6) * 0.75);
        u.y = side * (((i % 6) - 2.5) * spacing + offset);
        u.speed = i < n ? 3 : returnSpeed;
        continue;
      }
      const rank = ((i % n) - (n - 1) / 2) * 0.69;
      u.speed = (i % n) % 2 ? 3.7 : 4.4;
      u.x = i < n ? -5 : gap ? 5 : rank;
      u.y = i < n || gap ? rank : 5;
    }
    const shape = split ? "split" : "line";
    assert(field.order(squad.slice(0, n), { x: 5, y: 0 }, shape));
    assert(
      field.order(
        squad.slice(n),
        gap ? { x: -5, y: 0 } : { x: 0, y: -5 },
        shape,
      ),
    );
    if (reverse && split) squad.reverse();
    else if (reverse) {
      const first = squad.splice(0, n).reverse();
      squad.reverse().unshift(...first);
    }
    const traces = squad.map((u) => ({
      goal: u.path.at(-1),
      still: 0,
      wait: 0,
      arrived: null,
      reversals: [],
    }));
    let overlap = 0,
      maxWait = 0,
      collisions = 0;
    for (let t = 1; t <= 600 / pace; t++) {
      const prev = squad.map(({ x, y }) => ({ x, y }));
      field.step(squad, 1 / 60, true);
      let depth = 0;
      for (const [i, u] of squad.entries()) {
        const rec = traces[i];
        assert(field.valid(u));
        const travel = Math.hypot(u.x - prev[i].x, u.y - prev[i].y);
        assert(travel <= u.speed / 60 + 1e-8);
        if (split) {
          const dx = u.x - prev[i].x, dy = u.y - prev[i].y;
          const moving = u.speed / 60 / 5;
          if (travel > moving && rec.travel > moving &&
              dx * rec.dx + dy * rec.dy < -0.85 * travel * rec.travel) {
            rec.reversals.push(t);
            assert(rec.reversals.length < 4 || t - rec.reversals.at(-4) >= 30,
              "Split file repeatedly reversed near a gate");
          }
          Object.assign(rec, { dx, dy, travel });
          if (t === Math.ceil(300 / pace)) assert(u.x * rec.goal.x > 0, "Split file never crossed the gate");
        }
        rec.wait =
          u.path.length && travel < field.radius / 120 ? rec.wait + 1 : 0;
        maxWait = Math.max(maxWait, rec.wait);
        const reached =
          !u.path.length &&
          Math.hypot(u.x - rec.goal.x, u.y - rec.goal.y) < field.radius / 2;
        rec.still = reached ? rec.still + 1 : 0;
        if (rec.still === 10) rec.arrived = t - 9;
        for (let j = 0; j < i; j++) {
          // Endpoints alone miss units passing through one another.
          const x = prev[i].x - prev[j].x, y = prev[i].y - prev[j].y;
          const dx = u.x - squad[j].x - x, dy = u.y - squad[j].y - y;
          const t = Math.min(1, Math.max(0, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
          depth = Math.max(depth, 2 * field.radius - Math.hypot(x + t * dx, y + t * dy));
        }
      }
      if (depth > 1e-5) collisions++;
      overlap = Math.max(overlap, depth);
      if (traces.every((r) => r.still >= 10)) break;
    }
    const missed = squad.filter((_, i) => traces[i].still < 10);
    const ticks = traces.map((r) => r.arrived);
    const detail =
      squad.length +
      (reverse ? " actors in reverse order" : " actors") +
      (split ? " in split files (seed " + splitSeed + ")" : "") +
      (gap ? " through " + gap + " tiles" : "") +
      ", " +
      missed.length +
      " missed, " +
      maxWait +
      (maxWait === 1 ? " tick waiting, " : " ticks waiting, ") +
      collisions +
      " ticks overlapping by up to " +
      overlap.toFixed(5) +
      " tiles";
    assert.equal(missed.length, 0, detail);
    assert(overlap < 0.001 && maxWait < 30, detail);
    return (
      detail +
      ", arrivals " +
      Math.min(...ticks) +
      "–" +
      Math.max(...ticks) +
      " ticks"
    );
  }
  check(
    "crossings",
    "Formations",
    "Measure overlap and arrival spread as mixed ranks cross",
    () => traffic(6, 0),
  );
  check(
    "queuedTurn",
    "Formations",
    "Regroup at a queued turn and release the file if its neighbor stops",
    () => checkTurnPacing(Field),
  );
  check(
    "slotRelease",
    "Formations",
    "Resume a yielding unit when the opening clears and keep a stopped neighbor solid",
    () => checkSlotRelease(Field),
  );
  check(
    "fileYield",
    "Routing",
    "Save during a single-file turn and reach both orders without trapping the leader",
    () => checkFileYield(Field),
  );
  check(
    "landingDetour",
    "Routing",
    "Keep a detour when an arriving teammate briefly covers the next bend",
    () => checkDetour(Field),
  );
  check(
    "singleFile",
    "Routing",
    "Distinguish a mandatory one-body passage from a bypass, a closed wall and a wider lane",
    () => {
      for (const swap of [false, true]) {
        function gap(width, span = 6) {
          const walls = [-1, 1].map((sign) => {
            const offset = (sign * (span + width / 2)) / 2;
            const length = span - width / 2;
            return swap
              ? { x: offset, y: 0, w: length, h: 1 }
              : { x: 0, y: offset, w: 1, h: length };
          });
          return api.singleFilePassages(new Field(6,6,walls));
        }
        const lane = gap(0.7);
        assert.equal(lane.length, 1);
        assert.equal(lane[0].x, swap ? "y" : "x");
        assert(Math.abs(lane[0].room - 0.2) < 1e-8);
        assert.equal(gap(0.4).length, 0);
        assert.equal(gap(0.7, 4).length, 0);
        assert.equal(gap(1).length, 0);
      }
      return "Eight geometries at the same unit radius";
    },
  );
  // A shove past a lane marker can turn the whole file back (40035).
  // A paused rider or a rider in the adjacent file must keep the marker.
  function passedEntry() {
    const field = new Field(12, 12, []);
    for (const [step, side, ahead, passed] of [
      [1 / 60, 0.15, 0.75, true],
      [0, 0.15, 0.75, false],
      [1 / 60, 0.55, 0.75, false],
      [1 / 60, 0.15, 0.4, false],
    ]) {
      const entry = { x: 2, y: 1, pace: 2, laneHalfWidth: 0.32 };
      const exit = { x: -1, y: 1, pace: 3 };
      const order = { x: -5, y: 1, contactPace: 2, destination: { x: -5, y: 1 } };
      const rider = {
        id: 1, x: 2 - ahead, y: 1 - side, speed: 3, heading: 0,
        type: "knight", path: [entry, exit, order],
      };
      field.step([rider], step, true);
      assert.equal(rider.path[0], passed ? exit : entry);
      assert.equal(rider.path.at(-1), order);
    }
    return "Four pushed or paused riders kept their destinations";
  }
  check(
    "opposing",
    "Routing",
    "Measure opposing traffic through gates from 1.5 to 2.5 tiles",
    () =>
      [
        passedEntry(),
        traffic(4, 1.5),
        traffic(5, 1.5),
        traffic(6, 1.5),
        traffic(6, 1.5, true),
        traffic(6, 2.5),
        // One or two files per direction. Without paced entries the
        // approaching rear ranks seal the exit of the opposing column.
        traffic(12, 1.5, true, 34),
        traffic(12, 2.25, false, 7),
        // Four deep files can seal both exits during the turn.
        traffic(18, 2.25, false, 34),
        traffic(18, 2.49, true, 34),
        // A push beyond the entry used to send a file back to the post.
        traffic(18, 2.2, false, 956, { spacing: 0.61, width: 0.5, shift: -0.5 }),
        // Four lanes fit at the posts but do not leave room for the slower
        // file to turn. Measuring swept distance catches the overlap.
        ...[[2.04, 28], [2.08, 70]].map(([gap, seed]) =>
          traffic(12, gap, false, seed, {
            spacing: 0.6, jitter: 0.09, width: 0.25, returnSpeed: 2,
          }),
        ),
        traffic(12, 2.5, false, 12),
        traffic(12, 2.5, false, 21),
        // A diagonal exit wedged both files. A neighboring approach put a
        // braking unit inside the post's clearance by a few millionths.
        traffic(12, 2.5, false, 162),
        traffic(12, 2.5, false, 152),
        // A different roster order must not let both columns jam the post.
        traffic(12, 2.5, true, 7),
        traffic(12, 2.5, true, 1528844509),
      ].join(". "),
  );
  function controller() {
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

    return { actors, camera, orders, c };
  }
  const start = { x: 400, y: 276 },
    end = { x: 448, y: 300 };

  check(
    "box",
    "Selection",
    "Include box edges in either drag direction",
    () => {
      const { c, orders } = controller();
      c.box(start, end);
      assert.deepEqual([...c.selected], [31, 7]);
      assert.deepEqual(orders, []);
      c.box(end, start);
      assert.deepEqual([...c.selected], [31, 7]);
      c.box(start, { x: 447, y: 300 });
      assert.deepEqual([...c.selected], [31]);
    },
  );
  check(
    "dispatch",
    "Orders",
    "Queue a second move after toggling one actor",
    () => {
      const { c, orders } = controller();
      c.box(start, end);
      c.right({ x: 496, y: 300 });
      c.click({ x: 400, y: 300 }, 31, true);
      c.right({ x: 496, y: 252 }, true);
      assert.deepEqual(orders, [
        { kind: "move", ids: [31, 7], at: { x: 1, y: 1 }, queue: false },
        { kind: "move", ids: [7], at: { x: 2, y: 0 }, queue: true },
      ]);
    },
  );
  check(
    "preview",
    "Selection",
    "Keep drag previews and additive selection aligned after panning",
    () => {
      const { actors, camera, c } = controller();
      c.select([actors[0]]);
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
    },
  );
  check(
    "type",
    "Selection",
    "Limit type selection to matching roles in view",
    () => {
      const { actors, c } = controller();
      actors[2].type = actors[3].type = actors[0].type = "rider";
      actors.push(
        { ...actors[2], id: 12, x: 20 },
        { ...actors[2], id: 8, type: "runner" },
      );
      c.selectType(7);
      assert.deepEqual([...c.selected], [7, 9]);
    },
  );
  check(
    "landmarks",
    "Camera",
    "Project four known screen landmarks and recover their world coordinates",
    () => {
      const { actors, camera } = controller();
      const points = [
        [400, 300],
        [424, 288],
        [448, 276],
        [448, 324],
      ];
      for (const [i, { x, y }] of actors.entries()) {
        const pixel = { x: points[i][0], y: points[i][1] };
        assert.deepEqual(camera.screen({ x, y }), pixel);
        assert.deepEqual(camera.world(pixel), { x, y });
      }
    },
  );
  check(
    "scroll",
    "Camera",
    "Keep horizontal speed while scrolling diagonally",
    () => {
      for (const steps of [1, 30]) {
        const cam = new Camera(800, 600);
        const mark = { x: 0, y: 0 };
        for (const [x, y] of [
          [1, 0],
          [1, 1],
          [0, 0],
        ]) {
          const before = cam.screen(mark);
          for (let i = 0; i < steps; i++) cam.scroll(x, y, 0.5 / steps);
          const after = cam.screen(mark);
          assert(Math.abs(before.x - after.x - x * 705) < 1e-8);
          assert(Math.abs(before.y - after.y - y * 705) < 1e-8);
        }
      }
    },
  );
  check(
    "wheel",
    "Camera",
    "Hold the pointer anchor through zoom reversals and clamps",
    () => {
      const cam = new Camera(800, 600, 3, -2, 1);
      const anchor = { x: 200, y: 150 };
      const mark = cam.world(anchor);
      let drift = 0;
      for (const [delta, zoom] of [
        [-120, Math.exp(0.12)],
        [120, 1],
        [-5000, 2],
        [5000, 0.5],
      ]) {
        cam.wheel(anchor, delta, 0.5, 2);
        assert(Math.abs(cam.zoom - zoom) < 1e-8);
        const p = cam.screen(mark);
        drift = Math.max(drift, Math.hypot(p.x - anchor.x, p.y - anchor.y));
      }
      assert(drift < 1e-6);
      return "Maximum anchor drift " + drift.toPrecision(3) + " CSS pixels";
    },
  );
  check(
    "bindings",
    "Hotkeys",
    "Resolve each local shortcut to a unique action",
    () => {
      const byCode = new Map(definitiveBindings.map((b) => [b.code, b.id]));
      assert.equal(new Set(byCode.values()).size, definitiveBindings.length);
      assert.equal(byCode.size, definitiveBindings.length);
      assert.equal(byCode.get(chord({ code: "KeyF", altKey: true })), "signal");
      assert.equal(
        byCode.get(chord({ code: "Digit1", ctrlKey: true, altKey: true })),
        "save11",
      );
      assert.equal(
        byCode.get(
          chord({ code: "F10", ctrlKey: true, altKey: true, shiftKey: true }),
        ),
        "focus20",
      );
      assert.equal(
        byCode.get(chord({ code: "Comma", shiftKey: true })),
        "idleAll",
      );
      assert.equal(chord({ code: "KeyG", metaKey: true }), "");
      return byCode.size + " distinct local action and chord pairs";
    },
  );
  check(
    "groups",
    "Hotkeys",
    "Append, recall and center a group across the double-tap boundary",
    () => {
      for (const interval of [299, 300, 301]) {
        const { c, actors, camera } = controller();
        c.select([actors[0]]);
        c.groupAction("save1", 0);
        c.select([actors[2]]);
        c.groupAction("append1", 10);
        assert.deepEqual([...c.selected], [7]);
        c.select([]);
        c.groupAction("recall1", 20);
        assert.deepEqual([...c.selected], [31, 7]);
        c.groupAction("recall1", 20 + interval);
        assert.equal(camera.x, interval < 300 ? 0.5 : 0);
        actors.shift();
        c.groupAction("recall1", 1000);
        assert.deepEqual([...c.selected], [7]);
      }
    },
  );
  check(
    "context",
    "Orders",
    "Dispatch training or placement according to selection and mode",
    () => {
      const { c, actors, orders } = controller();
      c.select([actors[1]]);
      c.key("Q", 0);
      c.select([actors[0]]);
      c.key("Q", 1);
      c.key("Q", 2);
      c.click({ x: 400, y: 300 }, null, true);
      assert.equal(c.mode, "place");
      c.key("Escape", 3);
      assert.equal(c.mode, "build");
      c.right(end);
      assert.equal(c.mode, "normal");
      assert.deepEqual(orders, [
        { kind: "train", ids: [19], queue: false },
        { kind: "build", ids: [31], queue: true, at: { x: 0, y: 0 } },
      ]);
    },
  );
  check(
    "ranks",
    "Formations",
    "Assign distinct block, line, staggered and split ranks",
    () => {
      const field = new Field(17, 14, []);
      const layouts = [];
      for (const form of ["block", "line", "staggered", "split"]) {
        const squad = spawn(16);
        assert(field.order(squad, { x: 5, y: 0 }, form));
        const points = squad.map((a) => a.path.at(-1));
        assert.equal(
          new Set(points.map((p) => p.x + "," + p.y)).size,
          squad.length,
        );
        const rows = new Set(points.map((p) => p.y));
        assert.equal(rows.size, form === "line" ? 8 : 4);
        layouts.push(points.map(({ x, y }) => [x, y]));
      }
      assert.equal(
        new Set(layouts.map((points) => JSON.stringify(points))).size,
        4,
      );
    },
  );
  check(
    "pace",
    "Formations",
    "Synchronize two speeds on unobstructed lanes",
    () => {
      const field = new Field(17, 14, []);
      const squad = spawn(2);
      // Isolate route pacing from soft separation when ranks cross.
      squad[0].x = squad[1].x = -6;
      squad[0].y = -1;
      squad[1].y = 1;
      assert.equal(new Set(squad.map((a) => a.speed)).size, 2);
      assert(field.order(squad, { x: 5, y: 0 }, "block"));
      const arrived = [];
      for (
        let tick = 1;
        tick <= 600 && squad.some((a) => a.path.length);
        tick++
      ) {
        field.step(squad, 1 / 60);
        for (const a of squad)
          if (!a.path.length && arrived[a.id - 1] === undefined)
            arrived[a.id - 1] = tick;
      }
      const spread = Math.max(...arrived) - Math.min(...arrived);
      assert.equal(arrived.filter(Boolean).length, squad.length);
      assert(spread <= 1);
      return "Arrival ticks " + arrived.join(" and ");
    },
  );
  check(
    "travelBudget",
    "Routing",
    "Carry terrain costs across paced waypoints in one step",
    () => {
      const field = new Field(6, 6, []);
      const unit = {
        id: 1, x: 0, y: 0, heading: 0, speed: 4,
        path: [{ x: 0.5, y: 0, pace: 2 }, { x: 0.5, y: 4 }],
      };
      field.travel = (a, b, length, budget) => {
        const factor = a.x === b.x ? 1 : 2;
        const cost = Math.min(length * factor, budget);
        return { distance: cost / factor, cost };
      };
      field.step([unit], 1);
      assert.deepEqual([unit.x, unit.y, unit.path.length], [0.5, 2, 1]);
      for (const bad of [
        { distance: 2, cost: 0 },
        { distance: 1, cost: 1 },
        { distance: 3, cost: 4 },
        { distance: NaN, cost: 4 },
        { distance: 2, cost: Infinity },
      ]) {
        field.travel = () => bad;
        assert.throws(() => field.step([unit], 1), /Invalid travel budget/);
      }
    },
  );
  check(
    "sight",
    "Routing",
    "Separate line of sight from walking clearance",
    () => {
      const maze = new Field(14, 14, [{ x: 0, y: 0, w: 3, h: 4 }]);
      assert(!maze.clearLine({ x: -5, y: 0 }, { x: 5, y: 0 }));
      assert(maze.clearLine({ x: -5, y: 2.1 }, { x: 5, y: 2.1 }));
      assert(!maze.valid({ x: 0, y: 2.1 }));
    },
  );
  check(
    "waypoints",
    "Routing",
    "Keep queued stops through a curved detour and a rejected order",
    () => {
      const maze = new Field(14, 14, [{ x: 0, y: 0, w: 3, h: 4 }]);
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
    },
  );
  check(
    "soft-passing",
    "Routing",
    "Keep resting and moving units within one tick of travel during soft separation",
    () => {
      const field = new Field(5, 5, []);
      const actor = (id, x, y, speed) => ({
        id, x, y, speed, heading: 0, path: [{ x: 2, y }],
      });
      // A faster unit catches up just as the leader uses its full stride.
      // Even a small forward correction would exceed the leader's budget.
      const lead = actor(1, 0, 0, 3);
      const follow = actor(2, -0.5, 0, 4.2);
      field.step([lead, follow], 1 / 60);
      assert(Math.abs(lead.x - lead.speed / 60) < 1e-9);

      // A worker holds a work position while another unit walks past.
      const worker = actor(3, 0, 0, 3);
      const mover = actor(4, -0.7, 0.04, 3);
      for (let i = 0; i < 100; i++) {
        worker.path = Math.hypot(worker.x, worker.y) > 0.12
          ? [{ x: 0, y: 0 }]
          : [];
        const { x, y } = worker;
        field.step([worker, mover], 1 / 60);
        assert(Math.hypot(x - worker.x, y - worker.y) <= worker.speed / 60 + 1e-9);
      }
      assert.equal(mover.x, 2);
      assert(Math.hypot(worker.x, worker.y) <= 0.12);
    },
  );
  check(
    "passing",
    "Routing",
    "Maintain separation and speed limits in head-on traffic",
    () => {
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
            Math.hypot(u.x - old[u.id].x, u.y - old[u.id].y) <=
              u.speed / 60 + 1e-8,
          );
      }
      assert.deepEqual(
        passers.map((u) => u.x),
        [1, -1],
      );

      // Reduced from two opposing firing lines. The middle unit used to
      // alternate sides of the same blocked sample six times in 12 ticks.
      const three = [
        [-0.5, -0.03, 0.11, -0.01],
        [0, 0, -0.28, -0.03],
        [0.5, 0.05, 0.44, 0.03],
      ].map(([x, y, bx, by], id) => ({
        id, x, y, heading: 0, speed: 3,
        path: [{ x: bx, y: by }, { x: id ? -4 : 4, y: 0, routed: true, slip: 0 }],
      }));
      for (let tick = 0; tick < 12; tick++) {
        lane.step(three, 1 / 60, true);
        for (const a of three)
          for (const b of three)
            if (a.id < b.id) assert(Math.hypot(a.x - b.x, a.y - b.y) >= 0.499);
      }
      assert(Math.hypot(three[1].x, three[1].y) > lane.radius);
    },
  );
  check(
    "shared-bend",
    "Routing",
    "Keep four abreast moving around a closed gate and preserve the next order",
    () => {
      const field = new Field(12, 12, [{ x: 0, y: 0, w: 0.58, h: 1.95 }]);
      const rank = [-1.035, -0.345, 0.345, 1.035].map((y, id) => ({
        id, x: -4.54, y, heading: 0, speed: 1.25, path: [],
      }));
      assert(field.order(rank, { x: 6, y: 0 }, "line"));
      assert(field.order(rank, { x: 4, y: 0 }, "line", true));
      const passed = new Set();
      for (let tick = 0; tick < 780 && rank.some((u) => u.path.length); tick++) {
        const before = rank.map(({ x, y }) => ({ x, y }));
        field.step(rank, 1 / 60, true);
        for (const u of rank) {
          const prev = before[u.id];
          assert(field.valid(u) && field.visible(prev, u));
          assert(Math.hypot(u.x - prev.x, u.y - prev.y) <= u.speed / 60 + 1e-8);
          for (const v of rank)
            if (v.id < u.id) assert(Math.hypot(u.x - v.x, u.y - v.y) > 0.499);
          if (Math.abs(u.x - 6) <= u.speed / 60) passed.add(u.id);
        }
      }
      assert.equal(passed.size, rank.length);
      assert(rank.every((u) => u.x === 4 && !u.path.length));
    },
  );
  check(
    "crowded-ranks",
    "Routing",
    "Regroup around both gate posts without blocking a neighbor's final slot",
    () => {
      let layouts = 0;
      function cross(n, h, w, x, y, speed, form = "line", goalY = y, gap = 0.69) {
        const field = new Field(12, 12, [{ x: 0, y: 0, w, h }]);
        const rank = Array.from({ length: n }, (_, id) => ({
          id, x: -x, y: y + (id - (n - 1) / 2) * gap,
          speed, heading: 0, path: [],
        }));
        assert(field.order(rank, { x: 6, y: goalY }, form));
        const slots = rank.map((u) => u.path.at(-1));
        // Allow three straight crossings for the turn and regrouping.
        const limit = Math.ceil((3 * (6 + x) * 60) / speed);
        for (let tick = 0; tick < limit && rank.some((u) => u.path.length); tick++) {
          field.step(rank, 1 / 60, true);
          for (const u of rank) assert(field.valid(u));
        }
        for (const u of rank) {
          const slot = slots[u.id];
          if (u.path.length || Math.hypot(u.x - slot.x, u.y - slot.y) > speed / 60 + 0.001)
            assert.fail("Missed slot " + u.id + " in " +
              JSON.stringify({ n, h, w, x, y, speed, form, goalY, gap }));
        }
        layouts++;
      }
      // Four neighbors used to close the center slot while its owner
      // was still behind the returning file at a shared bend.
      cross(7, 3.5, 1.9, 4.4, -0.63, 2.4, "block", -0.88, 0.67);
      for (const n of [2, 3, 4, 5, 6])
        for (const h of [1.3, 1.95, 2.4])
          for (const w of [0.58, 1.25])
            for (const x of [3.4, 4.54, 6])
              for (const y of [0, 0.1, -0.3])
                for (const speed of [1.25, 3]) cross(n, h, w, x, y, speed);
      // Two offset approaches. The returning file either meets a neighbor
      // still sliding into position or starts between two clearance boxes.
      cross(6, 2, 0.4, 3.5, -0.3, 1.5, "block", -0.7, 0.8);
      cross(5, 1, 0.8, 3.5, 0, 2, "staggered", -0.7);
      checkRankTurns(Field);
      return (
        layouts +
        " layouts and 8 collision regressions · every unit finished within a step of its assigned slot"
      );
    },
  );
  check(
    "straight-approach",
    "Routing",
    "Step into reach only when the whole path clears the wall and front rank",
    () => {
      const f = new Field(6, 6, [{ x: 2, y: 0, w: 0.5, h: 2 }]);
      const a = { id: 1, x: -2, y: 0 }, target = { id: 2, x: 1, y: 0 };
      const blocker = { id: 3, x: -1, y: 0.499 };
      const ranks = [a, target, blocker];
      assert.equal(f.straightApproach(a, target, 1, ranks), undefined);
      blocker.y = 0.5;
      assert.deepEqual(f.straightApproach(a, target, 1, ranks), [
        { x: 0, y: 0, pursuit: "direct" },
      ]);
      assert.equal(f.straightApproach(a, target, 0.49, ranks), undefined);
      target.x = 4;
      // The wall can block either the approach or the line to the target.
      assert.equal(f.straightApproach(a, target, 1, ranks), undefined);
      assert.equal(f.straightApproach(a, target, 3, ranks), undefined);

      // A full tangent stride clips the wall, a shorter one reaches the target.
      const corner = new Field(4, 4, [{ x: -0.1, y: 0.393, w: 0.3, h: 0.2 }]);
      const unit = { id: 1, x: 0, y: 0, path: [] };
      const ally = { id: 2, x: 0.5, y: 0, path: [] };
      const goal = { x: 0.8, y: 0.45 };
      const slide = (stride, others = []) =>
        corner.tangentApproach(unit, ally, goal, 0.9, stride, [unit, ally, ...others]);
      assert(!corner.valid({ x: 0, y: 0.05 }));
      const [step] = slide(0.05);
      assert(step.y > 0 && step.y < 0.05 && corner.valid(step));
      assert(Math.hypot(step.x - goal.x, step.y - goal.y) <= 0.9);
      assert(Math.hypot(step.x - ally.x, step.y - ally.y) >= 0.5);
      assert.equal(slide(0.03), undefined);
      assert.equal(slide(0.05, [{ x: -0.51, y: 0, path: [] }]), undefined);
      ally.path.push({ x: 1, y: 1 });
      assert.equal(slide(0.05), undefined);
    },
  );
  check(
    "occupied-corner",
    "Routing",
    "Detour around a stationary unit in a narrow gap and keep both orders",
    () => {
      const field = new Field(6, 6, [
        { x: 0, y: 0, w: 1.66, h: 1.36 },
        { x: -1.7, y: -1.37, w: 0.54, h: 0.54 },
      ]);
      checkParkedRoute(Field);
      for (const generated of [false, true]) {
        const mover = {
          id: 1, x: -1.145, y: -0.688, heading: 0, speed: 3, path: [],
        };
        const idle = { ...mover, id: 2, x: -0.854, y: -1.197, path: [] };
        const first = { x: 3, y: 1 };
        if (generated) mover.path = field.route(mover, first);
        else assert(field.order([mover], first, "block"));
        assert(field.order([mover], { x: 3, y: -2 }, "block", true));
        // The queued order must not swallow the raw steering endpoint.
        mover.path = JSON.parse(JSON.stringify(mover.path));
        let reachedFirst = false;
        for (let tick = 0; tick < 240 && mover.path.length; tick++) {
          const { x, y } = mover;
          field.step([mover, idle], 1 / 60, true);
          assert(field.valid(mover));
          assert(Math.hypot(mover.x - x, mover.y - y) <= mover.speed / 60 + 1e-8);
          assert(Math.hypot(mover.x - idle.x, mover.y - idle.y) >= 0.5 - 1e-8);
          if (Math.hypot(mover.x - 3, mover.y - 1) <= mover.speed / 60)
            reachedFirst = true;
        }
        assert(reachedFirst);
        assert.deepEqual([mover.x, mover.y, mover.path], [3, -2, []]);
        assert.deepEqual([idle.x, idle.y], [-0.854, -1.197]);
      }
    },
  );
  check(
    "angles",
    "Geometry",
    "Check simulation bearings and trigonometry against reference angles",
    () => {
      let count = 0;
      // Exact replay agreement can still hide a shared geometry error.
      for (let i = -8192; i <= 8192; i++) {
        count++;
        const angle = (i * Math.PI) / 1024;
        assert(Math.abs(sine(angle) - Math.sin(angle)) < 1e-14);
        assert(Math.abs(cosine(angle) - Math.cos(angle)) < 1e-14);
        const x = Math.cos(angle),
          y = Math.sin(angle);
        assert(Math.abs(bearing(y, x) - Math.atan2(y, x)) < 1e-14);
      }

      return count.toLocaleString("en-US") + " angles within 1e-14";
    },
  );
}
