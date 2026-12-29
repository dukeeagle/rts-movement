export function bindMap(map, canvas, w, h, center, takePoint) {
  function point(e) {
    const r = map.getBoundingClientRect();
    const padding =
      map.clientLeft + parseFloat(getComputedStyle(map).paddingLeft);
    return {
      x:
        ((e.clientX - r.left - padding) / (r.width - 2 * padding) - 0.5) *
        2 *
        w,
      y:
        ((e.clientY - r.top - padding) / (r.height - 2 * padding) - 0.5) *
        2 *
        h,
    };
  }
  map.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    canvas.focus({ preventScroll: true });
    const at = point(e);
    if (takePoint?.(at)) {
      // Touch pointers can arrive with implicit capture. Consuming a
      // signal must never turn the rest of the gesture into a camera pan.
      if (map.hasPointerCapture(e.pointerId)) map.releasePointerCapture(e.pointerId);
      return;
    }
    map.setPointerCapture(e.pointerId);
    center(at);
  };
  map.onpointermove = (e) => {
    if (map.hasPointerCapture(e.pointerId) && e.buttons === 1) center(point(e));
  };
}
// A short pulse stays legible over dark fog and pale ground. The host
// supplies progress in [0,1), so paused playback keeps the signal still.
export function drawSignal(c, p, age, tint, scale = 1) {
  if (age >= 1 || age < 0) return;
  c.save();
  c.translate(p.x, p.y);
  c.scale(scale, scale);
  c.lineJoin = "round";
  c.lineCap = "round";
  const opacity = Math.min(1, (1 - age) * 5);
  function outline(width) {
    c.strokeStyle = "#28180c";
    c.lineWidth = width + 1.7;
    c.stroke();
    c.strokeStyle = "#ffea95";
    c.lineWidth = width;
    c.stroke();
  }
  const pulse = (age * 3) % 1;
  c.globalAlpha = opacity * (1 - pulse);
  c.beginPath();
  c.arc(0, 0, 4 + 13 * pulse, 0, Math.PI * 2);
  outline(1.4);
  c.globalAlpha = opacity;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(-5, -7);
  c.lineTo(0, -12);
  c.lineTo(5, -7);
  c.closePath();
  c.fillStyle = tint;
  c.fill();
  outline(1.35);
  c.fillStyle = "#fff8cd";
  c.fillRect(-1, -9, 2, 4);
  c.restore();
}

export function drawMap(
  map,
  cam,
  ground,
  selected,
  preview,
  {
    halfWidth: w,
    halfHeight: h,
    units,
    walls,
    goals = [],
    nodes = [],
    fighters = [],
  },
) {
  const sx = map.canvas.width / (w * 2),
    sy = map.canvas.height / (h * 2);
  const size = (0.62 * w) / 17;

  map.setTransform(sx, 0, 0, sy, w * sx, h * sy);
  map.fillStyle = "#e5d9c0";
  map.fillRect(-w, -h, w * 2, h * 2);
  map.fillStyle = "#a0917a";
  for (const w of walls) map.fillRect(w.x - w.w / 2, w.y - w.h / 2, w.w, w.h);
  map.lineWidth = 0.22;
  map.strokeStyle = "#264f90";
  for (const a of goals) map.strokeRect(a.x - a.w / 2, a.y - a.h / 2, a.w, a.h);
  for (const n of nodes) {
    if (!n.remaining) continue;
    map.fillStyle = n.herd
      ? "#fffdf3"
      : n.job === "fell"
        ? "#53834a"
        : "#ad8646";
    map.fillRect(n.x - size / 2, n.y - size / 2, size, size);
  }
  const teams = new Map(fighters.map((f) => [f.id, f]));
  for (const a of units) {
    const f = teams.get(a.id);
    if (f && !f.hp) continue;

    map.fillStyle = preview.has(a.id)
      ? "#bc6700"
      : selected.has(a.id)
        ? "#007c61"
        : f && f.owner !== 1
          ? "#af3722"
          : "#243b66";
    map.fillRect(a.x - size / 2, a.y - size / 2, size, size);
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
  map.lineWidth = (0.44 * w) / 17;
  map.stroke();
  map.strokeStyle = "#192338";
  map.lineWidth = (0.15 * w) / 17;
  map.stroke();
}
