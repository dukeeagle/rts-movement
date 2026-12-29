const wall = (x, y, w, h, z) => ({ x, y, w, h, z });
const zone = (x, y, w, h, name = "A", type = null) => ({
  x,
  y,
  w,
  h,
  name,
  type,
});
export const rooms = [
  {
    name: "Move the squad",
    tip: "Drag around the units, then right-click the center of A. Double-click a unit to select its type.",
    n: 60,
    goals: [zone(8, 0, 8, 8)],
    walls: [
      wall(-8, -7.2, 6, 1.3),
      wall(-1, -8.8, 3.8, 4.5, 2.5),
      wall(7, -8.7, 5, 1.3),
      wall(-4, 9.2, 4, 1.8),
      wall(3, 9.4, 3, 3.2, 2),
      wall(13, 8, 3, 1),
    ],
  },
  {
    name: "Clear the gate",
    tip: "Select all 120 units. Right-click A to send them through the gap.",
    n: 120,
    goals: [zone(9, 0, 9.4, 10)],
    walls: [
      wall(0, -7.85, 2.5, 12.3, 1.45),
      wall(0, 7.85, 2.5, 12.3, 1.45),
      wall(-12, -9, 5, 1),
      wall(10, 9.6, 6, 1),
    ],
  },
  {
    name: "Separate the forces",
    tip: "Double-click swordsmen and send them to A. Send the knights to B.",
    n: 200,
    goals: [
      zone(8, -5.7, 9, 9, "A", "swordsman"),
      zone(8, 5.7, 9, 9, "B", "knight"),
    ],
    walls: [
      wall(0, 0, 2.2, 5, 1.3),
      wall(10, 0, 9.5, 1.1, 0.85),
      wall(-11, -10, 5, 1),
    ],
  },
];
export function spawn(n) {
  const cols = n === 60 ? 10 : n === 120 ? 12 : 14;
  return Array.from({ length: n }, (_, i) => {
    const type = i < n / 2 ? "swordsman" : "knight";
    return {
      id: i + 1,
      type,
      x: -8 + ((i % cols) - (cols - 1) / 2) * 0.73,
      y: (Math.floor(i / cols) - (Math.ceil(n / cols) - 1) / 2) * 0.74,
      heading: 1.57,
      speed: type === "swordsman" ? 3.7 : 4.4,
      path: [],
    };
  });
}

export function resetGaits(units) {
  for (const u of units) {
    u.stride = u.walk = 0;
    u.lastX = u.x;
    u.lastY = u.y;
  }
}

// Advance at the simulation cadence, including a short easing tail after a stop.
// Poses never feed back into pathfinding, hit tests, or the command queue.
export function advanceGaits(units) {
  let settling = false;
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
  return settling;
}
