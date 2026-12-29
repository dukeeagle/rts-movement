// Decode the actual composited frames after the input window. The pinned
// Playwright distribution already includes a lossless PNG reader.
import { PNG } from "playwright-core/lib/utilsBundle";
import { rooms, spawn } from "../demo/rooms.js";

export const size = { width: 1280, height: 740 };
// The held-out view uses the same game and ground coordinates. Apply a
// wheel step at the stage center, then a middle-button drag in CSS pixels.
export const center = [640,403];
export function layout(alternate) {
  return alternate
    ? {alternate,from:[737,604],to:[148,218],wheel:-110,pan:[128,83]}
    : {alternate,from:[86,204],to:[611,510],wheel:0,pan:[0,0]};
}
const c=Math.cos(.285), s=Math.sin(.285);
const zoom=view=>(674/1190)*Math.exp(-.001*view.wheel);
const pixels=view=>48*Math.SQRT2*zoom(view);
function screen({x,y},view) {
  const {pan}=view,scale=pixels(view);
  return [center[0]+pan[0]+scale*(c*x-s*y), center[1]+pan[1]+scale*(s*x+c*y)/2];
}
// Project the right and bottom camera borders onto the minimap backing
// image. A delayed, missing or misdirected pan must fail even without film.
export function border(view) {
  return [.6,.7,.8,.9].flatMap(f=>[[1280,66+674*f],[1280*f,740]]).map(([x,y])=>{
    const u=(x-center[0]-view.pan[0])/pixels(view);
    const v=2*(y-center[1]-view.pan[1])/pixels(view);
    return [Math.floor(170+10*(c*u+s*v)),Math.floor(140+10*(c*v-s*u))];
  });
}
function bounds({from,to}) {
  return [Math.min(from[0],to[0]),Math.min(from[1],to[1]),Math.max(from[0],to[0]),Math.max(from[1],to[1])];
}
export function fixtures(view) {
  const [left,top,right,bottom]=bounds(view);
  return rooms.map(({n,goals:[a]})=>{
    const target=view.alternate?{x:a.x-1,y:a.y+1}:a;
    const goal=screen(target,view).map(Math.round);
    for(const unit of spawn(n)){
      const [x,y]=screen(unit,view);
      const height=unit.type==="swordsman"?38:48;
      if(x-13*zoom(view)<left||x+13*zoom(view)>right||y-height*zoom(view)<top||y>bottom)
        throw Error("Selection misses projected unit "+unit.id);
    }
    return {n,goal,alternate:view.alternate};
  });
}
const close = (d, i, r, g, b) =>
  Math.abs(d[i] - r) < 12 && Math.abs(d[i+1] - g) < 12 && Math.abs(d[i+2] - b) < 12;
const changed = (a, b, i, t) => Math.abs(a[i] - b[i]) > t ||
  Math.abs(a[i+1] - b[i+1]) > t || Math.abs(a[i+2] - b[i+2]) > t;

// Match the individual minimap centers and the stage colors from browser-checks.
// A count or changed HUD label alone cannot pass. Every coordinate here is a
// pixel of the composite, never a readback from a game canvas.
export function reader({ n, goal, alternate }, map) {
  const centers = spawn(n).map(a => ({
    id: a.id,
    x: Math.floor(map.x + (17 + a.x) * map.w / 34),
    y: Math.floor(map.y + (14 + a.y) * map.h / 28),
  }));
  if(new Set(centers.map(p=>p.y*size.width+p.x)).size!==n)
    throw Error("Expected a distinct composite minimap center for each unit");
  const [gx, gy] = goal;
  const [left,top,right,bottom]=bounds(layout(alternate));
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
    for (let y=top+1; y<bottom+5; y++) {
      for (let i=4*(w*y+left-8), end=4*(w*y+right+19); i<end; i+=4) {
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
