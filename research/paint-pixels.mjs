// Decode the actual composited frames after the input window. The pinned
// Playwright distribution already includes a lossless PNG reader.
import { PNG } from "playwright-core/lib/utilsBundle";
import { spawn } from "../demo/rooms.js";

export const size = { width: 1280, height: 740 };
export const fixtures = [
  { n: 60, goal: [935, 446] },
  { n: 120, goal: [972, 452] },
  { n: 200, goal: [997, 341] },
];
export const from = [86, 204], to = [611, 510];
const close = (d, i, r, g, b) =>
  Math.abs(d[i] - r) < 12 && Math.abs(d[i+1] - g) < 12 && Math.abs(d[i+2] - b) < 12;
const changed = (a, b, i, t) => Math.abs(a[i] - b[i]) > t ||
  Math.abs(a[i+1] - b[i+1]) > t || Math.abs(a[i+2] - b[i+2]) > t;

// Match the individual minimap centers and the stage colors from browser-checks.
// A count or changed HUD label alone cannot pass. Every coordinate here is a
// pixel of the composite, never a readback from a game canvas.
export function reader({ n, goal }, map) {
  const centers = spawn(n).map(a => ({
    id: a.id,
    x: Math.floor(map.x + (17 + a.x) * map.w / 34),
    y: Math.floor(map.y + (14 + a.y) * map.h / 28),
  }));
  const [gx, gy] = goal;
  let selected;
  return function score(bytes, beforeOrder) {
    const { data: d, width: w, height: h } = PNG.sync.read(bytes);
    if (w !== size.width || h !== size.height)
      throw Error("Expected a 1280 × 740 full compositor image, got " + w + " × " + h);
    const misses = { idle: [], preview: [], confirmed: [] };
    for (const p of centers) {
      const i = 4 * (p.y*w + p.x);
      if (!close(d,i,36,59,102)) misses.idle.push(p.id);
      if (!close(d,i,188,103,0)) misses.preview.push(p.id);
      if (!close(d,i,0,124,97)) misses.confirmed.push(p.id);
    }
    let gold = 0, mint = 0, moved = 0, blue = 0;
    const base = selected?.pixels;
    for (let y=205; y<515; y++) {
      for (let i=4*(w*y+78), end=4*(w*y+630); i<end; i+=4) {
        const r=d[i], g=d[i+1], b=d[i+2];
        if (r>245 && g>185 && g<215 && b<65) gold++;
        if (r<115 && g>242 && b>145 && b<190) {
          mint++;
          if (base && changed(base,d,i,45)) moved++;
        }
      }
    }
    // Zone letters are blue before an order. Only count a new blue mark
    // within the target area relative to the last confirmed frame.
    if (base) for (let y=gy-23; y<=gy+23; y++) {
      for(let i=4*(y*w+gx-40), end=4*(y*w+gx+41); i<end; i+=4) {
        const r=d[i], g=d[i+1], b=d[i+2];
        if (r<95 && g<126 && b>108 && b-r>50 && changed(base,d,i,30)) blue++;
      }
    }
    // Estimate coverage from the composited selection green over unoccupied
    // minimap paper. Ignore wall, camera outline and UI colors. The entire
    // starting roster lies within the left half throughout the short sample.
    let area = 0, sum = 0;
    for(let y=map.y+25; y<map.y+map.h-25; y++) {
      for(let x=map.x; x<map.x+map.w/2; x++) {
        const i=4*(y*w+x), t=d[i]/229;
        if (t>=0.96 || Math.abs(d[i+1]-124-93*t)>8 || Math.abs(d[i+2]-97-95*t)>8) continue;
        area += 1-t;
        sum += x*(1-t);
      }
    }
    const x = area ? sum/area : null;
    const dx = base && area ? x - selected.x : null;
    const preview = gold>=n*2 && !misses.preview.length;
    const confirmed = mint>=n*2 && !misses.confirmed.length && area>n*3;
    if (beforeOrder && confirmed) selected={pixels:d,x};
    return {
      gold,mint,blue,moved,area,x,dx,
      preview, confirmed,
      acknowledged: !!base && blue>=12,
      motion: !!base && area>n*3 && dx>=0.08 && moved>=n,
      ids: Object.fromEntries(Object.entries(misses).map(([k,m])=>[k,n-m.length])),
      missing: beforeOrder && !confirmed && !preview && (mint>n*2 || gold>n*2)
        ? (mint>gold ? misses.confirmed : misses.preview) : undefined,
    };
  };
}
