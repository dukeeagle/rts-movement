import columns from "../research/gate-columns.csv";
import { columnSample, sampleFor } from "../research/column-samples.mjs";
import ordinary from "../research/gate-layouts.csv";
import varied from "../research/gate-stress.csv";
import queued from "../research/gate-turns.csv";
import {
  atSlot,
  parseCrossings,
  prepareCrossing,
} from "../research/gate-course.mjs";
import { tile } from "./arena.js";
import { resetGaits, advanceGaits } from "./rooms.js";

const $ = (id) => document.getElementById(id);
const rate = 60;
const cohorts = [
  [50001, columns],
  [40001, queued],
  [30001, varied],
  [1, ordinary],
];

// Record only poses. Seeking or changing the camera never reruns collisions
// or writes interpolated positions back into the simulation.
function capture(field, units, budget) {
  const stride = 5 * units.length;
  const poses = new Float64Array((budget + 1) * stride);
  const arrivals = new Uint16Array(budget + 1);
  const slots = units.map((u) => u.path.at(-1));
  let tick = 0;
  resetGaits(units);
  function store() {
    let p = stride * tick;
    for (const [i, u] of units.entries()) {
      poses[p++] = u.x;
      poses[p++] = u.y;
      poses[p++] = u.heading;
      poses[p++] = u.stride;
      poses[p++] = u.walk;
      const end = slots[i];
      if (atSlot(u, Math.hypot(u.x - end.x, u.y - end.y), field.radius))
        arrivals[tick]++;
    }
  }
  store();
  return {
    get end() {
      return tick;
    },
    get done() {
      return tick >= budget || units.every((u) => !u.path.length);
    },
    step() {
      field.step(units, 1 / rate, true);
      advanceGaits(units);
      tick++;
      store();
    },
    show(at, bodies) {
      let p = at * stride;
      for (const u of bodies) {
        u.x = poses[p++];
        u.y = poses[p++];
        u.heading = poses[p++];
        u.stride = poses[p++];
        u.walk = poses[p++];
      }
      return arrivals[at];
    },
  };
}

export function watchCrossing(gl, canvas, cam) {
  const params = new URLSearchParams(location.search);
  const number = Number(params.get("gate"));
  if (!Number.isSafeInteger(number) || number < 1) return false;
  const sample = sampleFor(number);
  if (sample > sampleFor(0xffffffff - 959)) return false;
  const [base, source] = cohorts.find(([start]) => start <= number);
  const { first, csv } =
    sample > 0 ? columnSample(sample) : { first: base, csv: source };
  const layout = parseCrossings(csv, first)[number - first];
  if (!layout) return false;
  const { field, units, walls, rejected } = prepareCrossing(layout);
  if (rejected) throw Error("Crossing order rejected");
  const bodies = units.map(({ id, type }) => ({
    id,
    type,
    red: id > layout.n,
  }));
  const film = capture(field, units, layout.budget);
  const slider = $("scrub"),
    play = $("runFilm"),
    close = $("focusUnit"),
    speed = $("filmSpeed"),
    bar = $("film");
  const mark = Math.max(0, Math.floor(Number(params.get("tick"))) || 0);
  const initial = bodies.find((u) => u.id === Number(params.get("unit")));
  if (mark && initial) speed.value = ".25";
  let unit = initial,
    focused = !!initial,
    at = 0,
    playing = false,
    frame,
    previous,
    elapsed = 0;
  document.body.classList.add("watching");
  document.title = $("crossing").textContent = "Crossing " + number;
  $("practice").href = location.pathname.split("/").at(-1) || "./";
  $("eastCount").textContent = layout.n;
  $("westCount").textContent = layout.otherN ?? layout.n;
  $("orderCount").textContent =
    " · " + (layout.queue + 1) + " " + (layout.queue ? "orders" : "order");
  canvas.setAttribute(
    "aria-label",
    "Click a unit to follow it through the gate",
  );
  gl.reset(-1, [], walls, bodies);
  const highlighted = new Set(),
    other = new Set();
  function show(tick) {
    at = Math.min(film.end, Math.max(0, tick));
    const arrived = film.show(at, bodies);
    const anchor = tile(focused ? unit : { x: 0, y: 0 });
    const room = Math.max(62, cam.height - bar.offsetHeight - 42);
    // In overview fit both starting ranks, every destination and the return leg.
    cam.zoom = focused
      ? Math.min(2.65, cam.width / 425, room / 235)
      : Math.min(
          cam.width / (layout.kind ? 2200 : 1880),
          room / (layout.kind ? 1030 : 840),
        );
    cam.x = anchor.x;
    cam.y = anchor.y;
    const center = cam.world({
      x: cam.width / 2,
      y: cam.height / 2 + (bar.offsetHeight / 2 - 22 * cam.zoom),
    });
    cam.x = center.x;
    cam.y = center.y;
    highlighted.clear();
    if (unit) highlighted.add(unit.id);
    gl.render(cam, bodies, other, highlighted, at / rate);
    slider.value = at;
    $("arrivals").textContent = arrived + " / " + units.length + " arrived";
    $("timecode").textContent = "Tick " + at + " / " + film.end;
    $("watched").textContent = unit
      ? (unit.type === "knight" ? "Knight " : "Swordsman ") + unit.id
      : "Pick a unit";
    close.disabled = !unit;
    close.textContent = focused ? "Show all" : "Follow";
    close.setAttribute("aria-pressed", String(focused));
    play.textContent = playing ? "Pause" : at === film.end ? "Replay" : "Play";
  }
  function resize() {
    cam.width = canvas.clientWidth;
    cam.height = canvas.clientHeight;
    gl.resize(cam.width, cam.height);
    show(at);
  }
  function turn(now) {
    elapsed +=
      Math.min(0.15, (now - previous) / 1000) * rate * Number(speed.value);
    previous = now;
    const ticks = Math.floor(elapsed);
    elapsed -= ticks;
    if (at + ticks >= film.end) playing = false;
    if (ticks) show(at + ticks);
    if (playing) frame = requestAnimationFrame(turn);
  }
  function seek(to) {
    playing = false;
    cancelAnimationFrame(frame);
    show(to);
  }
  play.onclick = () => {
    if (playing) return seek(at);
    playing = true;
    elapsed = 0;
    previous = performance.now();
    show(at === film.end ? 0 : at);
    frame = requestAnimationFrame(turn);
  };
  $("previousTick").onclick = () => seek(at - 1);
  $("nextTick").onclick = () => seek(at + 1);
  slider.oninput = () => seek(slider.valueAsNumber);
  $("jump").onclick = () => {
    unit = initial;
    focused = !!unit;
    seek(mark);
  };
  close.onclick = () => {
    focused = !focused;
    show(at);
  };
  canvas.onclick = (e) => {
    const p = { x: e.offsetX, y: e.offsetY };
    const picked = cam.pick(
      p,
      bodies,
      (u) => cam.screen(tile(u), u.type === "knight" ? 1.08 : 0.83),
      Math.max(10, 21 * cam.zoom),
    );
    if (bar.disabled || !picked) return;
    unit = picked;
    focused = true;
    show(at);
  };
  addEventListener("resize", resize);
  addEventListener("keydown", (e) => {
    if (
      bar.disabled ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.target === speed
    )
      return;
    if (e.code === "Space" && e.target.tagName !== "BUTTON") play.click();
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft")
      seek(at + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? rate : 1));
    else return;
    e.preventDefault();
  });
  resize();
  function prepare() {
    const until = performance.now() + 9;
    while (!film.done && performance.now() < until) film.step();
    if (!film.done) {
      $("timecode").textContent =
        "Preparing " + Math.floor((film.end / layout.budget) * 100) + "%";
      requestAnimationFrame(prepare);
      return;
    }
    slider.max = film.end;
    $("jump").textContent = mark ? "Tick " + Math.min(film.end, mark) : "Start";
    if (mark)
      bar.style.setProperty(
        "--event",
        (100 * Math.min(mark, film.end)) / film.end + "%",
      );
    bar.disabled = false;
    show(mark);
  }
  requestAnimationFrame(prepare);
  return true;
}
