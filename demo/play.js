import { bindMap, drawMap, drawSignal } from "../ui/minimap.js";
import {
  squadLabels,
  regroup,
  bindSquad,
  types,
  squadButtons,
  cameraSettings,
  groupCounts,
} from "../ui/controls.js";
import { keyEditor } from "../ui/keys.js";
import { RTSController, Camera, Field, inside } from "../src/index.ts";
import { arena, tile, ground } from "./arena.js";
import { rooms, spawn } from "./rooms.js";
const $ = (id) => document.getElementById(id),
  canvas = $("stage"),
  gl = arena(canvas),
  ctx = $("overlay").getContext("2d"),
  map = $("map").getContext("2d"),
  cam = new Camera(1, 1);
const dialog = document.querySelector("dialog");
let index,
  room,
  units,
  field,
  form = "block",
  timer,
  markers = [],
  finished,
  dirty = true,
  ctrl,
  input,
  now = performance.now();
const keys = keyEditor(dialog, refreshLabels);
let pointers = false,
  grid = false,
  paused = false,
  speed = 1;
const nav = [...document.querySelectorAll("nav button")];
function note(s) {
  $("hint").textContent = s;
  $("hint").style.opacity = 1;
  clearTimeout(timer);
  timer = setTimeout(() => ($("hint").style.opacity = 0), 1650);
}
function resetView() {
  input?.reset();
  cam.x = cam.y = 0;
  cam.zoom = Math.min(cam.width / 2030, cam.height / 1190, 1.45);
  dirty = true;
}
function resize() {
  cam.width = canvas.clientWidth;
  cam.height = canvas.clientHeight;
  gl.resize(cam.width, cam.height);
  const d = Math.min(devicePixelRatio, 2);
  $("overlay").width = cam.width * d;
  $("overlay").height = cam.height * d;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  resetView();
}
let signal;
function order(o) {
  if (o.kind === "signal") {
    const p = ground(o.at);
    if (Math.abs(p.x) > 17 || Math.abs(p.y) > 14) return note("Choose a point inside the map");
    signal = { point: o.at, start: performance.now() };
    dirty = true;
    return;
  }
  const ids = new Set(o.ids),
    members = units.filter((a) => ids.has(a.id));

  if (o.kind === "stop") {
    members.forEach((a) => (a.path = []));
    note("Stopped " + members.length + " units");
    dirty = true;
    return;
  }
  if (o.kind !== "move") return;
  const dest = ground(o.at);
  if (!field.order(members, dest, form, o.queue)) {
    note("Choose open ground");
    return;
  }
  markers.push({ dest, t: performance.now() });
  dirty = true;
}
function hit(p) {
  return (
    cam.pick(
      p,
      units,
      (a) => {
        const q = cam.screen(tile(a));
        q.y -= (a.type === "swordsman" ? 20 : 26) * cam.zoom;
        return q;
      },
      Math.max(8, 21 * cam.zoom),
    )?.id ?? null
  );
}
function pickForm(n) {
  form = types[n];
  Array.from($("forms").children).forEach((b, i) =>
    b.classList.toggle("on", i === n),
  );
  const target = ctrl && regroup(ctrl, units);
  if (target && field.valid(target.center))
    order({
      kind: "move",
      ids: target.ids,
      at: tile(target.center),
      queue: false,
    });
  dirty = true;
}
squadButtons(
  canvas,
  () => ctrl,
  pickForm,
  note,
  () => (dirty = true),
);
function refreshLabels() {
  squadLabels(keys);
  $("reset").title = "Restart (" + keys.label("restart") + ")";
  $("instructions").textContent = matchMedia("(pointer:coarse)").matches
    ? [
        "Drag around the squad, then tap the center of A.",
        "Drag around all troops. Tap A to move through the gate.",
        "Double-tap a swordsman and tap A. Double-tap a knight and tap B.",
      ][index]
    : index === 1
      ? "Select all 120 units (" +
        keys.label("all") +
        "). Right-click A to move through the gate."
      : room.tip;
}
const { cameraOptions, panSpeed } = cameraSettings(() => input, note);
function start(n) {
  input?.dispose();
  index = n;
  paused = false;
  speed = 1;
  acc = 0;
  room = rooms[index];
  finished = false;
  markers = [];
  signal = undefined;

  units = spawn(room.n);
  for (const u of units) {
    u.stride = u.walk = 0;
    u.lastX = u.x;
    u.lastY = u.y;
  }
  animationTime = 0;
  settling = false;
  field = new Field(17, 14, room.walls);
  ctrl = new RTSController(
    cam,
    () =>
      units.map((a) => ({
        ...tile(a),
        role: "unit",
        selectionBounds: {
          halfWidth: 13,
          height: a.type === "swordsman" ? 38 : 48,
        },
        idle: !a.path.length,
        id: a.id,
        type: a.type,
      })),
    order,
  );
  input = bindSquad(canvas, ctrl, hit, {
    keys,
    pickForm,
    note,
    run: command,
    resetZoom: () => Math.min(cam.width / 2030, cam.height / 1190, 1.45),
    changed: () => (dirty = true),
  });
  cameraOptions();
  gl.reset(index, room.goals, room.walls, units);
  nav.forEach((b, i) => b.classList.toggle("on", n === i));
  $("room").textContent = "ROOM 0" + (index + 1);
  document.querySelector("h1").textContent = room.name;
  refreshLabels();
  $("next").hidden = true;
  $("hint").style.opacity = 0;
  pickForm(0);
  resetView();
  canvas.focus();
}
nav.forEach((b, i) => (b.onclick = () => start(i)));
$("reset").onclick = () => start(index);
$("next").onclick = () => start((index + 1) % 3);
$("stop").onclick = () => {
  ctrl.key("g", performance.now());
  canvas.focus();
};
function center(p) {
  const q = tile(p);
  cam.x = q.x;
  cam.y = q.y;
  dirty = true;
}
bindMap(map.canvas, canvas, 17, 14, center, (p) => ctrl.signalAt(tile(p)));
function command(action) {
  switch (action) {
    case "signal":
      ctrl.mode = ctrl.mode === "signal" ? "normal" : "signal";
      if (ctrl.mode === "signal") note("Mark the ground or minimap");
      break;
    case "select":
      ctrl.army("all");
      break;
    case "pointers":
      pointers = !pointers;
      break;
    case "grid":
      grid = !grid;
      break;
    case "view":
      resetView();
      break;
    case "restart":
      start(index);
      break;
    case "pause":
      paused = !paused;
      break;
    case "faster":
      speed = Math.min(2, speed + 0.25);
      break;
    case "slower":
      speed = Math.max(0.25, speed - 0.25);
      break;
  }
}
window.addEventListener("keydown", () => {
  dirty = true;
});
let hovered = null;
function hoverId() {
  return input.pointing ? hit(input.pointing) : null;
}
canvas.addEventListener("pointerleave", () => (dirty = true));
canvas.addEventListener("lostpointercapture", () => (dirty = true));
window.addEventListener("pointermove", () => {
  if (!dirty && (input.down || hovered !== hoverId())) dirty = true;
});
for (const ev of [
  "pointerdown",
  "pointerup",
  "pointercancel",
  "wheel",
  "keyup",
  "blur",
])
  window.addEventListener(ev, () => (dirty = true));
function showText(id, value) {
  const element = $(id);
  if (element.textContent !== value) element.textContent = value;
}
function draw() {
  ctx.clearRect(0, 0, cam.width, cam.height);
  if (grid) {
    ctx.strokeStyle = "#43290c55";
    ctx.lineWidth = 1;
    ctx.beginPath();
    function line(a, b) {
      const p = cam.screen(tile(a)),
        q = cam.screen(tile(b));
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    for (let x = -17; x <= 17; x++) line({ x, y: -14 }, { x, y: 14 });
    for (let y = -14; y <= 14; y++) line({ x: -17, y }, { x: 17, y });
    ctx.stroke();
  }
  const status = [];
  if (pointers) {
    let idle = 0;
    ctx.fillStyle = "#fff3a0";
    ctx.strokeStyle = "#512704";
    ctx.lineWidth = 1.5;
    for (const u of units) {
      if (u.path.length) continue;
      idle++;
      const p = cam.screen(tile(u)),
        x = p.x,
        y = p.y - (u.type === "knight" ? 67 : 50) * cam.zoom - 3;
      const w = Math.min(7, Math.max(3, cam.zoom * 7));
      ctx.beginPath();
      ctx.moveTo(x - w, y - w * 1.4);
      ctx.lineTo(x + w, y - w * 1.4);
      ctx.lineTo(x, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    status.push(idle + " idle");
  }
  if (paused) status.push("Paused");
  else if (speed !== 1) status.push(speed + "×");
  $("activity").hidden = !status.length;
  showText("activity", status.join(" · "));
  const p = input.mouse,
    d = input.down;
  const boxing = d?.drag && p && !d.pan && ctrl.mode !== "signal";
  const { selected, preview } = ctrl.selectionView(
    boxing ? d : null,
    p,
    input.shift,
  );
  hovered = hoverId();
  canvas.style.cursor = input.grabbing
    ? "grabbing"
    : input.grab
      ? "grab"
      : ctrl.mode === "signal" ? "crosshair" : hovered !== null
        ? "pointer"
        : "";
  if (hovered !== null && !selected.has(hovered)) preview.add(hovered);
  if (boxing) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#8a5312";
    ctx.fillStyle = "#ffc33e1c";
    ctx.fillRect(d.x, d.y, p.x - d.x, p.y - d.y);
    ctx.strokeRect(d.x, d.y, p.x - d.x, p.y - d.y);
  }
  ctx.strokeStyle = "#183f9b";
  ctx.lineWidth = 2;
  for (const m of markers) {
    const p = cam.screen(tile(m.dest)),
      k = (performance.now() - m.t) / 650;
    ctx.globalAlpha = Math.max(0, 1 - k);
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 10 + 24 * k, 5 + 12 * k, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  shownSelection = selected;
  shownPreview = preview;
  renderUnits();
  drawMap(map, cam, ground, selected, preview, {
    halfWidth: 17,
    halfHeight: 14,
    units,
    walls: room.walls,
    goals: room.goals,
  });
  map.canvas.style.cursor = ctrl.mode === "signal" ? "crosshair" : "";
  if (signal) {
    const p = ground(signal.point);
    const age = (performance.now() - signal.start) / 2400;
    drawSignal(ctx, cam.screen(signal.point), age, "#164aa8", 1.7);
    map.save();
    map.setTransform(1, 0, 0, 1, 0, 0);
    drawSignal(map, {
      x: (p.x / 34 + 0.5) * map.canvas.width,
      y: (p.y / 28 + 0.5) * map.canvas.height,
    }, age, "#164aa8", map.canvas.width / 160);
    map.restore();
  }
  showText("count", String(selected.size + (boxing ? preview.size : 0)));
  showText("countLabel", boxing ? "preview" : "selected");
  groupCounts(ctrl);
  const score = units.filter((a) =>
    room.goals.some((z) => (!z.type || a.type === z.type) && inside(a, z)),
  ).length;
  showText("score", score + " / " + units.length);
  $("progress").style.width = (score / units.length) * 100 + "%";
  if (
    !finished &&
    score === units.length &&
    units.every((a) => !a.path.length)
  ) {
    finished = true;
    $("room").textContent = "COMPLETE";
    document.querySelector("h1").textContent = "All units in position";
    $("instructions").textContent = "Keep experimenting or try another room.";
    $("next").hidden = false;
    $("next").textContent = index === 2 ? "Back to first room" : "Next room →";
  }
}
let acc = 0,
  animationTime = 0,
  settling = false,
  lastRender = 0,
  shownSelection,
  shownPreview;
const idleMotion = $("animateIdle");
idleMotion.checked = !matchMedia("(prefers-reduced-motion: reduce)").matches;
idleMotion.onchange = () => (dirty = true);
function renderUnits() {
  gl.render(
    cam,
    units,
    shownSelection,
    shownPreview,
    idleMotion.checked ? animationTime : 0,
    { units, selected: shownSelection, time: animationTime },
  );
}
// Advance at the simulation cadence, including a short easing tail after a stop.
// Poses never feed back into pathfinding, hit tests, or the command queue.
function advanceGaits() {
  settling = false;
  for (const u of units) {
    const distance = Math.hypot(u.x - u.lastX, u.y - u.lastY);
    u.lastX = u.x;
    u.lastY = u.y;
    u.stride += distance;
    const weight = Math.min(1, (distance * 60) / u.speed);
    u.walk += (weight - u.walk) * (weight > u.walk ? 0.32 : 0.24);
    if (u.walk < 0.005) u.walk = 0;
    else settling = true;
  }
}
function frame(t) {
  const dt = Math.min(0.12, (t - now) / 1000);
  now = t;
  const { x, y, zoom } = cam;
  if (!dialog.open) {
    // One viewport per second at 100%, independent of zoom.
    input.settings.rate =
      (cam.width * panSpeed.valueAsNumber) / (100 * cam.zoom);
    input.tick(dt);
    const q = ground(cam);
    if (Math.abs(q.x) > 17 || Math.abs(q.y) > 14)
      center({
        x: Math.max(-17, Math.min(17, q.x)),
        y: Math.max(-14, Math.min(14, q.y)),
      });
    const moving = units.some((a) => a.path.length);
    if (!paused && !document.hidden) animationTime += dt * speed;
    if (!paused && moving) {
      acc += dt * speed;
      while (acc >= 1 / 60) {
        field.step(units, 1 / 60);
        advanceGaits();
        acc -= 1 / 60;
      }
      dirty = true;
    } else if (!paused && settling) {
      // Ease to rest without consuming the next simulation step.
      const decay = Math.pow(0.76, dt * 60 * speed);
      settling = false;
      for (const u of units) {
        u.walk *= decay;
        if (u.walk < 0.005) u.walk = 0;
        else settling = true;
      }
      dirty = true;
    }
  }
  if (
    dirty ||
    cam.x !== x ||
    cam.y !== y ||
    cam.zoom !== zoom ||
    signal ||
    markers.length
  ) {
    if (signal && t - signal.start >= 2400) signal = undefined;
    markers = markers.filter((m) => t - m.t < 650);

    draw();
    lastRender = t;
    dirty = false;
  } else if (
    !dialog.open &&
    !paused &&
    !document.hidden &&
    idleMotion.checked &&
    t - lastRender >= 1000 / (cam.zoom > 1 ? 20 : 12) - 0.5
  ) {
    renderUnits();
    lastRender = t;
  }
  requestAnimationFrame(frame);
}
resize();
window.onresize = resize;
start(0);
requestAnimationFrame(frame);
