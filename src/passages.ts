import { Field } from "./movement.js";
/** A mandatory crossing between parallel, axis-aligned obstacles. */
export type Passage = Readonly<{
  x: "x" | "y";
  y: "x" | "y";
  lo: number;
  hi: number;
  center: number;
  room: number;
  key: string;
}>;
// The static cut test is a property of a Field. A terrain rebuild gives
// the new Field its own geometry. The query never modifies a route.
const cached = new WeakMap<Field, readonly Passage[]>();
export const passagePoint = (gate: Passage, x: number, y: number) => (gate.x === "x" ? { x, y } : { x: y, y: x });
// Inflated obstacles leave room for centers, so less than one diameter
// between the two sides means only one body can pass at a time.
export function singleFilePassages(field: Field): readonly Passage[] {
  const old = cached.get(field);
  if (old) return old;
  const gates: Passage[] = [];
  const d = 2 * field.radius;
  for (const x of ["x", "y"] as const) {
    const y = x === "x" ? "y" : "x",
      w = x === "x" ? "w" : "h",
      h = x === "x" ? "h" : "w";
    // Sweep the facing edges by position. Distant obstacles never form
    // a shared mouth, even when a terrain map has thousands of tiles.
    const starts = field.obstacles.map(r=>({r,edge:r[y]-r[h]/2})).sort((a,b)=>a.edge-b.edge);
    const ends = field.obstacles.map(r=>({r,edge:r[y]+r[h]/2})).sort((a,b)=>a.edge-b.edge);
    let first = 0;
    for (const { r:p, edge:left } of ends) {
      while (first < starts.length && starts[first].edge < left) first++;
      for (let i = first; i < starts.length; i++) {
        const { r:q, edge:right } = starts[i];
        const room = right - left;
        if (room >= d) break;
        const lo = Math.max(p[x] - p[w] / 2, q[x] - q[w] / 2);
        const hi = Math.min(p[x] + p[w] / 2, q[x] + q[w] / 2);
        if (lo >= hi) continue;
        const center = (left + right) / 2,
          gate: Passage = { x, y, lo, hi, center, room, key: [x, lo, hi, center].join(",") };
        const from = passagePoint(gate, lo, center),
          to = passagePoint(gate, hi, center);
        if (!field.valid(from) || field.route(from, to).length !== 1) continue;
        // Keep ordinary steering when another path around the posts exists.
        // Close the middle only. The two test points stay legal.
        const mid = (lo + hi) / 2;
        const plug = {
          ...passagePoint(gate, mid, center),
          w: x === "x" ? (hi - lo) * 0.5 : room + d,
          h: x === "x" ? room + d : (hi - lo) * 0.5,
        };
        const closed = new Field(
          field.halfWidth - field.radius,
          field.halfHeight - field.radius,
          [...field.obstacles, plug],
          0,
        );
        if (!closed.route(from, to).length) gates.push(Object.freeze(gate));
      }
    }
  }
  cached.set(field, Object.freeze(gates));
  return gates;
}
