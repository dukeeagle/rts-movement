// Predict unsimulated orders with the same formation and obstacle planner as
// gameplay. Never write to a snapshot or advance the clock while paused.
export function previewOrders(field, units, orders) {
  const actors = units.map(u => ({ ...u, path: u.path.slice() }));
  for (const order of orders) {
    if (!order.ids?.length) continue;
    // An appended target waits for the current terrain path to finish.
    if (order.kind === "attack" && order.queue) continue;
    const group = actors.filter(u => order.ids.includes(u.id));
    if (order.kind === "move") {
      for (const herd of [true, false]) {
        const members = group.filter(u => !!u.herd === herd);
        if (members.length && field.order(members, order.to, order.formation ?? "block", order.queue))
          for (const u of members) u.path.at(-1).pending = true;
      }
    } else if (["stop", "gather", "attack", "build", "assist", "deposit"].includes(order.kind)) {
      for (const u of group) u.path = [];
    }
  }
  return actors;
}

// One representative path per formation. Keep the longest remaining queue
// until the last member clears a stop, then prefer the most central member.
export function routeGroups(units, selected) {
  const groups = new Map();
  for (const unit of units) {
    if (!selected.has(unit.id)) continue;
    const path = unit.path;
    const dest = path.at(-1)?.destination;
    if (!dest) continue;
    const stops = path.filter(p => p.destination);
    const offset = stops.reduce((total, p) =>
      total + Math.hypot(p.x - p.destination.x, p.y - p.destination.y), 0);
    const key = dest.x + "," + dest.y;
    const old = groups.get(key);
    if (!old || stops.length > old.stops.length ||
        (stops.length === old.stops.length && offset < old.offset))
      groups.set(key, { unit, path, stops, offset });
  }
  return groups.values();
}

const tau = Math.PI * 2;
const ink = "#221809";
const paper = "#fff5cd";
const gold = "#ffcd62";
function stroke(ctx, path, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
}

// Place chevrons by arc length, anchored at the destination. Shortening the
// route at its start must not race the arrows backwards under a moving unit.
export function trail(ctx, points, time, queued = false, pending = false, size = 0.85) {
  const path = new Path2D();
  const arrows = new Path2D();
  const gap = 45 * size;
  let next = (1 - ((time * 0.78) % 1)) * gap;
  const end = points.at(-1);
  path.moveTo(end.x, end.y);
  let length = 0;
  for (let i = points.length - 2; i >= 0; i--) {
    const a = points[i + 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (!d) continue;
    path.lineTo(b.x, b.y);
    while (next <= length + d) {
      const t = (next - length) / d;
      const x = a.x + t * dx, y = a.y + t * dy;
      const fade = Math.min(1, (next - 9 * size) / (8 * size),
        i ? 1 : ((1 - t) * d - 6 * size) / (10 * size));
      if (fade > 0 && !pending) {
        const u = dx / d * size * fade, v = dy / d * size * fade;
        arrows.moveTo(x + 3*u - 3.4*v, y + 3*v + 3.4*u);
        arrows.lineTo(x - 1.5*u, y - 1.5*v);
        arrows.lineTo(x + 3*u + 3.4*v, y + 3*v - 3.4*u);
      }
      next += gap;
    }
    length += d;
  }
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.globalAlpha *= pending ? 0.88 : queued ? 0.82 : 1;
  if (pending) ctx.setLineDash([5 * size, 5 * size]);
  stroke(ctx, path, "#22180994", 4 * size);
  stroke(ctx, path, queued ? "#f9dc94" : "#fff2c2", 1.65 * size);
  ctx.setLineDash([]);
  stroke(ctx, arrows, "#39240de0", 4.5 * size);
  stroke(ctx, arrows, queued ? gold : paper, 2.4 * size);
  ctx.restore();
}

function ring(ctx, r, color, width) {
  const oval = new Path2D();
  oval.ellipse(0, 0, r, r * 0.5, 0, 0, tau);
  stroke(ctx, oval, color, width);
}

function flag(ctx, marker, time, age, size, occupied, width, height) {
  const { x, y, index, count } = marker;
  const active = index === 0;
  const s = size * (active ? 1 : 0.87);
  const wave = Math.sin(5 * time + index * 1.7);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  if (!marker.pending && age < 0.46) {
    ctx.save();
    const t = age / 0.46;
    ctx.globalAlpha *= (1 - t) ** 2;
    ring(ctx, 9 + 29 * (1 - (1 - t) ** 2), paper, 3.5);
    ctx.restore();
  }
  ring(ctx, 10, "#38210fc9", 4);
  ring(ctx, 10, active ? paper : gold, 2);
  ring(ctx, 4, gold, 2);

  // Keep the stake on the ordered point. Stack close flags and turn the
  // cloth inwards at a screen edge, without mirroring the digits.
  const dir = x > width / 2 ? -1 : 1;
  const cx = x + dir * 14 * s;
  let h = 38;
  const rise = y < 45 * s ? -1 : 1;
  while (occupied.some(p => Math.abs(p.x - cx) < (p.span ?? 33 * size) / 2 + 17 * size &&
      Math.abs(p.y - (y - rise * (h - 10) * s)) < 23 * size) &&
      (rise > 0 ? y : height - y) > (h + 26) * s) h += 24;
  occupied.push({ x: cx, y: y - rise * (h - 10) * s });
  const pop = marker.pending ? 0 : Math.max(0, 1 - age / 0.28);
  const top = -rise * (h - 11 * pop * pop * Math.cos(age * 24));
  const pole = new Path2D();
  pole.moveTo(0, 0);
  pole.lineTo(0, top - 2 * rise);
  stroke(ctx, pole, ink, 4.2);
  stroke(ctx, pole, "#ffdb84", 1.9);
  ctx.translate(0, top);
  ctx.scale(dir, rise);
  const cloth = new Path2D();
  cloth.moveTo(0, 0);
  cloth.bezierCurveTo(11, -4, 17, 3 + wave, 32, wave * 2);
  cloth.lineTo(26, 10 + wave);
  cloth.lineTo(32, 20 + 2 * wave);
  cloth.bezierCurveTo(18, 23 + wave, 11, 16, 0, 20);
  cloth.closePath();
  const fabric = ctx.createLinearGradient(0, 0, 31, 5);
  const tones = active ? ["#123570","#2764bc","#163777","#2b59a2"]
    : ["#60371c","#a76127","#693611","#8c5020"];
  [0, 0.31, 0.74, 1].forEach((stop, i) => fabric.addColorStop(stop, tones[i]));
  stroke(ctx, cloth, "#241807cf", 4);
  ctx.fillStyle = fabric;
  ctx.fill(cloth);
  stroke(ctx, cloth, active ? paper : gold, 1.45);
  ctx.beginPath();
  ctx.arc(0, -2, 2.6, 0, tau);
  ctx.fillStyle = gold;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.scale(dir, rise);
  ctx.fillStyle = paper;
  if (count === 1) {
    ctx.translate(dir * 13, rise * 10);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-4, -4, 8, 8);
  } else {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "bold 15px Georgia";
    ctx.fillText(String(index + 1), dir * 13, rise * 10.5, 21);
  }
  ctx.restore();
}

const history = new WeakMap();
export function drawRoutes(ctx, units, selected, project, time, labels = []) {
  const { a, d } = ctx.getTransform();
  const width = ctx.canvas.width / a, height = ctx.canvas.height / d;
  const size = Math.max(0.8, Math.min(1, width / 820));
  const previous = history.get(ctx);
  const starts = new Map(), markers = [], occupied = labels.slice();
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  for (const { unit, path, stops } of routeGroups(units, selected)) {
    let points = [project(unit)], index = 0;
    for (const step of path) {
      const slot = project(step);
      points.push(slot);
      if (!step.destination) continue;
      trail(ctx, points, time, index > 0, step.pending, size);
      const p = project(step.destination);
      if (Math.hypot(slot.x - p.x, slot.y - p.y) > 10 * size) {
        const tether = new Path2D();
        tether.moveTo(slot.x, slot.y);
        tether.lineTo(p.x, p.y);
        ctx.setLineDash([1, 4]);
        stroke(ctx, tether, "#422a14bb", 3);
        stroke(ctx, tether, paper, 1.5);
        ctx.setLineDash([]);
      }
      const key = step.destination.x + "," + step.destination.y;
      const start = previous?.get(key) ?? time;
      starts.set(key, Math.min(start, time));
      markers.push({ ...p, index: index++, count: stops.length, key, pending: step.pending });
      points = [slot];
    }
  }
  history.set(ctx, starts);
  for (const marker of markers)
    flag(ctx, marker, time, time - starts.get(marker.key), size, occupied, width, height);
  ctx.restore();
}
