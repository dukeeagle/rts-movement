// Route each selected order through the central formation member's real
// remaining path. Group by coordinates because game snapshots do not retain object identity.
export function drawRoutes(ctx, units, selected, project, animationTime) {
  const groups = new Map();
  for (const u of units) {
    if (!selected.has(u.id) || !u.path.length) continue;
    const last = u.path.at(-1),
      dest = last.destination;
    if (!dest) continue;
    const stops = u.path.filter((p) => p.destination);
    const offset = stops.reduce((total, pt) => {
      const at = pt.destination;
      return total + Math.hypot(pt.x - at.x, pt.y - at.y);
    }, 0);
    const key = dest.x + "," + dest.y;
    const old = groups.get(key);
    if (
      !old ||
      stops.length > old.stops.length ||
      (stops.length === old.stops.length && offset < old.offset)
    )
      groups.set(key, { u, stops, offset });
  }
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  for (const { u, stops } of groups.values()) {
    const path = new Path2D();
    for (const pt of [u, ...u.path]) {
      const p = project(pt);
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
      const p = project(stop.destination);
      const slot = project(stop);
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
