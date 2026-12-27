import { keyEditor } from "./keys.js";
import {
  RTSController,
  Camera,
  bindControls,
  Field,
  inside,
} from "../src/index.ts";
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
  speed = 1,
  previousView = null;
const types = ["block", "line", "staggered", "split"],
  nav = [...document.querySelectorAll("nav button")];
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
const destinations = new WeakMap();
function order(o) {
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
  for (const unit of members) destinations.set(unit.path.at(-1), dest);
  markers.push({ dest, t: performance.now() });
  dirty = true;
}
function hit(p) {
  let id = null,
    best = Infinity;
  for (const a of units) {
    const q = cam.screen(tile(a)),
      s = cam.zoom;
    const d = Math.hypot(
      q.x - p.x,
      (q.y - (a.type === "swordsman" ? 20 : 26) * s - p.y) * 0.75,
    );
    if (d < best && d < Math.max(8, 21 * s)) {
      id = a.id;
      best = d;
    }
  }
  return id;
}
function pickForm(n) {
  form = types[n];
  Array.from($("forms").children).forEach((b, i) =>
    b.classList.toggle("on", i === n),
  );
  if (ctrl?.selected.size) {
    const group = units.filter((a) => ctrl.selected.has(a.id));
    const dst = group.map((a) => a.path.at(-1) ?? a);
    const center = {
      x: dst.reduce((s, a) => s + a.x, 0) / dst.length,
      y: dst.reduce((s, a) => s + a.y, 0) / dst.length,
    };
    if (field.valid(center))
      order({
        kind: "move",
        ids: group.map((a) => a.id),
        at: tile(center),
        queue: false,
      });
  }
  dirty = true;
}
types.forEach((t, i) => {
  const b = document.createElement("button");

  const xy = [
    [
      [6, 6],
      [12, 6],
      [18, 6],
      [6, 12],
      [12, 12],
      [18, 12],
      [6, 18],
      [12, 18],
      [18, 18],
    ],
    [
      [4, 9],
      [9, 9],
      [14, 9],
      [19, 9],
      [4, 15],
      [9, 15],
      [14, 15],
      [19, 15],
    ],
    [
      [5, 5],
      [13, 5],
      [9, 12],
      [17, 12],
      [5, 19],
      [13, 19],
    ],
    [
      [4, 6],
      [9, 6],
      [4, 12],
      [9, 12],
      [15, 12],
      [20, 12],
      [15, 18],
      [20, 18],
    ],
  ][i];
  b.innerHTML =
    '<svg viewBox="0 0 24 24">' +
    xy
      .map(
        ([x, y]) =>
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="1.85" fill="currentColor" stroke="none"/>',
      )
      .join("") +
    "</svg>";
  b.onclick = () => {
    pickForm(i);
    note(b.title.split(" ")[0] + " formation");
    canvas.focus();
  };
  $("forms").append(b);
});
for (let i = 1; i <= 5; i++) {
  const b = document.createElement("button");
  b.title = "Group " + i + " · Click to save or recall · Ctrl-click to replace";
  b.onclick = (e) => {
    const save = e.ctrlKey || !ctrl.groups.get(i)?.length;
    if (save && !ctrl.selected.size) note("Select units first");
    else {
      ctrl.key(String(i), e.timeStamp, {
        ctrl: save,
        shift: e.shiftKey && !save,
      });
      if (save) note("Group " + i + " saved");
    }
    canvas.focus();
    dirty = true;
  };
  $("groups").append(b);
}
function refreshLabels() {
  Array.from($("forms").children).forEach((b, i) => {
    b.title =
      ["Box", "Line", "Staggered", "Flank"][i] +
      " (" +
      keys.label(types[i]) +
      ")";
    b.setAttribute("aria-label", b.title);
  });
  $("stop").title = "Stop (" + keys.label("stop") + ")";
  $("help").title = "Controls (" + keys.label("help") + ")";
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
const cameraStore = "rts-movement.camera.v1";
const panSpeed = $("panSpeed"),
  edgeWidth = $("edgeWidth");
try {
  const saved = JSON.parse(localStorage.getItem(cameraStore) || "{}");
  for (const slider of [panSpeed, edgeWidth])
    if (Number.isFinite(saved[slider.id])) slider.value = saved[slider.id];
  for (const id of ["edges", "trackpad"])
    if (typeof saved[id] === "boolean") $(id).checked = saved[id];
} catch {
  note("Camera settings unavailable. Using defaults.");
}
function cameraOptions() {
  edgeWidth.disabled = !$("edges").checked;
  input.settings.edge = edgeWidth.disabled ? 0 : edgeWidth.valueAsNumber;
  input.settings.trackpad = $("trackpad").checked;
  input.settings.windowTop = true;
  $("panValue").value = panSpeed.value + "%";
  $("edgeValue").value = edgeWidth.disabled ? "Off" : edgeWidth.value + " px";
}
for (const control of [panSpeed, edgeWidth, $("edges"), $("trackpad")]) {
  control.oninput = cameraOptions;
  control.onchange = () => {
    try {
      localStorage.setItem(
        cameraStore,
        JSON.stringify({
          panSpeed: panSpeed.valueAsNumber,
          edgeWidth: edgeWidth.valueAsNumber,
          edges: $("edges").checked,
          trackpad: $("trackpad").checked,
        }),
      );
    } catch {
      note("Camera changes apply only to this session.");
    }
  };
}
function start(n) {
  input?.dispose();
  index = n;
  paused = false;
  speed = 1;
  previousView = null;
  acc = 0;
  room = rooms[index];
  finished = false;
  markers = [];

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
        idle: !a.path.length,
        id: a.id,
        type: a.type,
      })),
    order,
  );
  input = bindControls(canvas, ctrl, hit, undefined, undefined, {
    resolve: keys.resolve,
    run: command,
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
$("help").onclick = () => {
  input.reset();
  dialog.showModal();
};
$("close").onclick = () => {
  dialog.close();
  canvas.focus();
};
dialog.onclose = () => canvas.focus();
function center(p) {
  const q = tile(p);
  cam.x = q.x;
  cam.y = q.y;
  dirty = true;
}
function minimap(e) {
  const r = $("map").getBoundingClientRect();
  center({
    x: ((e.clientX - r.left - 7) / (r.width - 14) - 0.5) * 34,
    y: ((e.clientY - r.top - 7) / (r.height - 14) - 0.5) * 28,
  });
}
$("map").onpointerdown = (e) => {
  $("map").setPointerCapture(e.pointerId);
  canvas.focus();
  minimap(e);
};
$("map").onpointermove = (e) => {
  if (e.buttons === 1) minimap(e);
};
function command(action, e) {
  dirty = true;
  const view = { x: cam.x, y: cam.y, zoom: cam.zoom };
  const group = /^(save|recall|append|focus)([0-9]+)$/.exec(action);
  if (group) {
    const [, op, n] = group;
    ctrl.key(n, e.timeStamp, {
      ctrl: op === "save" || op === "focus",
      shift: op === "append" || op === "focus",
    });
    note("Group " + n + " · " + (ctrl.groups.get(+n)?.length || 0) + " units");
  } else if (types.includes(action)) pickForm(types.indexOf(action));
  else
    switch (action) {
      case "clear":
        if (input.down) input.reset();
        else ctrl.select([]);
        break;
      case "select":
        ctrl.army("all");
        break;
      case "idle":
      case "idleAll":
      case "visible":
      case "all":
      case "center":
      case "ungroup":
        if (action.startsWith("idle") && !units.some((u) => !u.path.length)) {
          note("No idle soldiers");
          break;
        }
        ctrl.army(action);
        if (action === "ungroup") note("Removed selection from control groups");
        break;
      case "pointers":
        pointers = !pointers;
        break;
      case "grid":
        grid = !grid;
        break;
      case "stop":
        $("stop").click();
        break;
      case "view":
        resetView();
        break;
      case "restart":
        start(index);
        return;
      case "options":
      case "help":
        $("help").click();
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
      case "previous":
        if (previousView) Object.assign(cam, previousView);
        break;
      case "zoomReset":
        cam.zoom = Math.min(cam.width / 2030, cam.height / 1190, 1.45);
        break;
      case "zoomIn":
      case "zoomOut":
        cam.wheel(
          { x: cam.width / 2, y: cam.height / 2 },
          action === "zoomIn" ? -190 : 190,
          Math.min(0.32, cam.width / 2030, cam.height / 1190),
          2.8,
        );
        break;
    }
  if (cam.x !== view.x || cam.y !== view.y || cam.zoom !== view.zoom)
    previousView = view;
}
window.addEventListener("keydown", () => {
  dirty = true;
});
let hovered = null;
function hoverId() {
  return input.mouse && !input.down && !input.grab ? hit(input.mouse) : null;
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
function drawMap(selected, preview) {
  map.setTransform(10, 0, 0, 10, 170, 140);
  map.fillStyle = "#e5d9c0";
  map.fillRect(-17, -14, 34, 28);
  map.fillStyle = "#a0917a";
  for (const w of room.walls)
    map.fillRect(w.x - w.w / 2, w.y - w.h / 2, w.w, w.h);
  map.lineWidth = 0.22;
  map.strokeStyle = "#264f90";
  for (const a of room.goals)
    map.strokeRect(a.x - a.w / 2, a.y - a.h / 2, a.w, a.h);
  for (const a of units) {
    map.fillStyle = preview.has(a.id)
      ? "#bc6700"
      : selected.has(a.id)
        ? "#007c61"
        : "#243b66";
    map.fillRect(a.x - 0.31, a.y - 0.31, 0.62, 0.62);
  }
  map.beginPath();
  for (const [x, y] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]) {
    let p = ground(cam.world({ x: x * cam.width, y: y * cam.height }));
    map.lineTo(p.x, p.y);
  }
  map.closePath();
  map.strokeStyle = "#fff";
  map.lineWidth = 0.44;
  map.stroke();
  map.strokeStyle = "#192338";
  map.lineWidth = 0.15;
  map.stroke();
}
function showText(id, value) {
  const element = $(id);
  if (element.textContent !== value) element.textContent = value;
}
// Route each selected order through the central formation member's real
// remaining path. Endpoint identity survives queue appends and path shifts.
function drawRoutes() {
  const groups = new Map();
  for (const u of units) {
    if (!ctrl.selected.has(u.id) || !u.path.length) continue;
    const last = u.path.at(-1),
      dest = destinations.get(last);
    if (!dest) continue;
    const stops = u.path.filter((p) => destinations.has(p));
    const offset = stops.reduce((total, pt) => {
      const at = destinations.get(pt);
      return total + Math.hypot(pt.x - at.x, pt.y - at.y);
    }, 0);
    const old = groups.get(dest);
    if (
      !old ||
      stops.length > old.stops.length ||
      (stops.length === old.stops.length && offset < old.offset)
    )
      groups.set(dest, { u, stops, offset });
  }
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  for (const { u, stops } of groups.values()) {
    const path = new Path2D();
    for (const pt of [u, ...u.path]) {
      const p = cam.screen(tile(pt));
      path.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = "#fff6dceb";
    ctx.lineWidth = 5.5;
    ctx.stroke(path);
    ctx.strokeStyle = "#173981";
    ctx.lineWidth = 3;
    ctx.stroke(path);
    ctx.setLineDash([2, 13]);
    ctx.lineDashOffset = -(animationTime * 26) % 15;
    ctx.strokeStyle = "#ffda7b";
    ctx.lineWidth = 2;
    ctx.stroke(path);
    ctx.setLineDash([]);
    stops.forEach((stop, i) => {
      const p = cam.screen(tile(destinations.get(stop)));
      const slot = cam.screen(tile(stop));
      ctx.save();
      if (Math.hypot(slot.x - p.x, slot.y - p.y) > 10) {
        ctx.beginPath();
        ctx.moveTo(slot.x, slot.y);
        ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = "#183979aa";
        ctx.setLineDash([2, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.translate(p.x, p.y);
      const color = i === 0 ? "#173f9d" : "#834812";
      ctx.fillStyle = "#fff9e7";
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, 10, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      const flag = new Path2D("M0 0V-43 L34 -43 L28 -33 L34 -23 H0 Z");
      ctx.strokeStyle = "#fff9e7";
      ctx.lineWidth = 4;
      ctx.stroke(flag);
      ctx.fill(flag);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke(flag);
      ctx.fillStyle = "#fff9e7";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 14px Georgia";
      ctx.fillText(String(i + 1), 14, -32);
      ctx.restore();
    });
  }
  ctx.restore();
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
  const boxing = d?.drag && p && !d.pan;
  const selected = boxing && !input.shift ? new Set() : ctrl.selected;
  const preview = new Set();
  hovered = hoverId();
  canvas.style.cursor = input.grabbing
    ? "grabbing"
    : input.grab
      ? "grab"
      : hovered !== null
        ? "pointer"
        : "";
  if (hovered !== null && !selected.has(hovered)) preview.add(hovered);
  if (boxing) {
    for (const u of ctrl.inBox(d, p))
      if (!selected.has(u.id)) preview.add(u.id);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#8a5312";
    ctx.fillStyle = "#ffc33e1c";
    ctx.fillRect(d.x, d.y, p.x - d.x, p.y - d.y);
    ctx.strokeRect(d.x, d.y, p.x - d.x, p.y - d.y);
  }
  drawRoutes();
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
  drawMap(selected, preview);
  showText("count", String(selected.size + (boxing ? preview.size : 0)));
  showText("countLabel", boxing ? "preview" : "selected");
  Array.from($("groups").children).forEach((b, i) => {
    const count = ctrl.groups.get(i + 1)?.length ?? 0;
    if (b.dataset.count !== String(count)) {
      b.dataset.count = count;
      b.innerHTML = i + 1 + "<small>" + (count || "–") + "</small>";
      b.classList.toggle("saved", !!count);
    }
  });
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
    markers.length
  ) {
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
