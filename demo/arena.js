import { worldRoutes } from "../ui/world-routes.js";
import * as T from "three";
const theta = 0.285,
  co = Math.cos(theta),
  si = Math.sin(theta),
  r = Math.SQRT1_2;
export function tile({ x, y }) {
  const u = x * co - y * si,
    v = x * si + y * co;
  return { x: (u - v) * r, y: (u + v) * r };
}
export function ground({ x, y }) {
  const u = (x + y) * r,
    v = (y - x) * r;
  return { x: co * u + si * v, y: co * v - si * u };
}
const SERIF =
  '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
// Unit palette. Every body part is a white material tinted per instance, so
// the same mesh can be shown plain, previewed, or selected.
const BLUE = 0x1b4dc4,
  NAVY = 0x14307c,
  IVORY = 0xf3e8cd,
  BRASS = 0xc2933c,
  STEEL = 0xaeb3b6,
  MAIL = 0x6f757b,
  LEATHER = 0x5b3b25,
  SKIN = 0xd3a077,
  HORSE = 0x80502f,
  MANE = 0x2c1e17,
  WOOD = 0x84603b,
  OUTLINE = 0x17110b;
const PLAIN = 0,
  SELECTED = 1,
  PREVIEW = 2;
const GLOW = { [SELECTED]: 0x4dffab, [PREVIEW]: 0xffc928 };
const NONE = new Set();
// Joints. Parts are modelled in the rest pose, and each one follows a joint.
const ROOT = 0,
  BODY = 1,
  HEAD = 2,
  ARM_L = 3,
  ARM_R = 4,
  LEG_L = 5,
  LEG_R = 6,
  FOOT_L = 7,
  FOOT_R = 8,
  // Swordsman only.
  CHEST = 9,
  CAPE = 10,
  SHIN_L = 11,
  SHIN_R = 12,
  // Knight only. LEG and FOOT are the horse's front legs and hooves.
  RIDER = 9,
  NECK = 10,
  MUZZLE = 11,
  EARS = 12,
  TAIL = 13,
  HIND_L = 14,
  HIND_R = 15,
  HOOF_L = 16,
  HOOF_R = 17,
  PENNON = 18,
  TIPS = 19,
  JOINTS = 20,
  // Each joint is a 3x4 affine matrix, stored by column.
  UNIT = JOINTS * 12;
const TAU = Math.PI * 2,
  // Lead between the left and right legs of a cantering pair.
  LEAD_C = Math.cos(0.45),
  LEAD_S = Math.sin(0.45);
function hash(a, b) {
  const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return v - Math.floor(v);
}
function ease(v) {
  const u = v < 0 ? 0 : v > 1 ? 1 : v;
  return u * u * (3 - 2 * u);
}
// Eases from 0 to 1 after `from`, and back to 0 by `to`.
function hold(t, from, to, ramp) {
  return ease((t - from) / ramp) * ease((to - t) / ramp);
}
// An occasional look to one side, then a shorter one to the other.
function glance(t, id, seed) {
  const period = 4.2 + 3.4 * seed,
    q = t / period + seed * 7,
    n = Math.floor(q),
    s = (q - n) * period;
  if (s > 3 || hash(id, n) > 0.68) return 0;
  return (
    (hash(id, n + 0.5) < 0.5 ? -1 : 1) *
    (0.4 + 0.35 * hash(id, n + 0.25)) *
    (hold(s, 0.1, 1.6, 0.32) - 0.65 * hold(s, 1.4, 2.8, 0.36))
  );
}
export function arena(canvas, present, { articulated = false } = {}) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene(),
    view = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 300);
  scene.background = new T.Color(0xd9caa9);
  const sun = new T.DirectionalLight(0xffecca, 2.6);
  sun.position.set(-13, 19, 11);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -25,
    right: 25,
    top: 25,
    bottom: -25,
    near: 0.1,
    far: 70,
  });
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 3;
  scene.add(sun, new T.HemisphereLight(0xf4f1ea, 0xd8c4a0, 1.6));
  const board = new T.Group();
  board.rotation.y = -theta;
  scene.add(board);
  const routes=worldRoutes(T,scene,board.rotation.y);
  const matte = (color) =>
    new T.MeshStandardMaterial({ color, roughness: 0.95 });
  const limestone = matte(0xd9c8a4),
    coping = matte(0xeee2c6),
    plinth = matte(0xb7a27c),
    blue = matte(BLUE),
    ivory = matte(IVORY),
    brass = matte(BRASS),
    oak = matte(0x49321f);
  const unitMat = new T.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      flatShading: true,
    }),
    hullMat = new T.MeshBasicMaterial({ color: OUTLINE, side: T.BackSide });
  const cube = new T.BoxGeometry(),
    plane = new T.PlaneGeometry();
  // Unit parts all span one unit on each axis, so part scales are real sizes.
  const rod = new T.CylinderGeometry(0.5, 0.5, 1, 8),
    skirt = new T.CylinderGeometry(0.36, 0.5, 1, 8),
    chest = new T.CylinderGeometry(0.5, 0.38, 1, 8),
    cone = new T.CylinderGeometry(0, 0.5, 1, 8),
    ball = new T.SphereGeometry(0.5, 10, 7),
    wedge = new T.CylinderGeometry(0.53, Math.SQRT1_2, 1, 4).rotateY(
      Math.PI / 4,
    );
  const heater = new T.Shape();
  heater.moveTo(-0.5, 0.5);
  heater.lineTo(0.5, 0.5);
  heater.lineTo(0.5, 0.05);
  heater.quadraticCurveTo(0.46, -0.3, 0, -0.5);
  heater.quadraticCurveTo(-0.46, -0.3, -0.5, 0.05);
  const shield = new T.ExtrudeGeometry(heater, {
    depth: 1,
    bevelEnabled: false,
    curveSegments: 5,
  }).translate(0, 0, -0.5);
  function mesh(geometry, material, x, h, y, w, height, d) {
    const obj = new T.Mesh(geometry, material);
    obj.position.set(x, h, y);
    obj.scale.set(w, height, d);
    obj.castShadow = obj.receiveShadow = true;
    board.add(obj);
    return obj;
  }
  function texture(w, h) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = 8;
    return [tex, canvas.getContext("2d")];
  }
  const [map, g] = texture(3072, 2520);
  const floor = mesh(
    plane,
    new T.MeshStandardMaterial({ map }),
    0,
    0,
    0,
    34,
    28,
    1,
  );
  floor.rotation.x = -Math.PI / 2;
  floor.castShadow = false;
  mesh(cube, limestone, 0, -0.15, 0, 140, 0.2, 120);
  function paint(index, goals, walls) {
    g.setTransform(3072 / 34, 0, 0, 2520 / 28, 1536, 1260);
    let seed = 81;
    const rand = () =>
      (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    g.fillStyle = "#bfac86";
    g.fillRect(-17, -14, 34, 28);
    // Limestone flags laid in staggered courses.
    for (let y = -14; y < 14; y++)
      for (let x = -17 - rand() * 1.2; x < 17;) {
        const w = 1.15 + rand() * 1.05,
          k = rand() * 13 - 6,
          warm = rand() * 7;
        g.fillStyle =
          "rgb(" +
          Math.round(222 + k) +
          "," +
          Math.round(207 + k - warm * 0.3) +
          "," +
          Math.round(175 + k - warm) +
          ")";
        g.fillRect(x + 0.014, y + 0.014, w - 0.028, 0.972);
        g.fillStyle = "#fff7e04a";
        g.fillRect(x + 0.014, y + 0.014, w - 0.028, 0.022);
        g.fillStyle = "#5b432018";
        g.fillRect(x + 0.014, y + 0.95, w - 0.028, 0.036);
        x += w;
      }
    for (let i = 0; i < 60000; i++) {
      g.fillStyle = rand() < 0.5 ? "#5a422012" : "#fffaea30";
      g.fillRect(
        rand() * 34 - 17,
        rand() * 28 - 14,
        0.01 + rand() * 0.035,
        0.014,
      );
    }
    function text(s, x, y, size, color) {
      g.fillStyle = color;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = "700 " + size * 100 + "px " + SERIF;
      g.save();
      g.translate(x, y);
      g.scale(0.01, 0.01);
      g.fillText(s, 0, 0);
      g.restore();
    }
    // A double inlaid border with a lozenge at each corner.
    g.strokeStyle = "#9c8053";
    g.lineWidth = 0.07;
    g.strokeRect(-15.9, -12.9, 31.8, 25.8);
    g.lineWidth = 0.025;
    g.strokeRect(-15.7, -12.7, 31.4, 25.4);
    function lozenge(x, y, size, color) {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(x, y - size);
      g.lineTo(x + size, y);
      g.lineTo(x, y + size);
      g.lineTo(x - size, y);
      g.fill();
    }
    for (const a of [-1, 1])
      for (const b of [-1, 1]) {
        lozenge(a * 15.8, b * 12.8, 0.42, "#9c8053");
        lozenge(a * 15.8, b * 12.8, 0.29, "#f3e8cd");
        lozenge(a * 15.8, b * 12.8, 0.17, "#1b4dc4");
      }
    for (const w of [
      ...walls,
      { x: 0, y: -14.5, w: 36, h: 1 },
      { x: 17.5, y: 0, w: 1, h: 29 },
      { x: -17.5, y: 0, w: 1, h: 29 },
    ])
      for (let k = 1; k <= 24; k++) {
        g.fillStyle = "#3d280c06";
        g.fillRect(
          w.x - w.w / 2 - k * 0.026,
          w.y - w.h / 2 - k * 0.028,
          w.w + k * 0.052,
          w.h + k * 0.056,
        );
      }
    map.needsUpdate = true;
    if (index < 0) return;
    const col = "#1b46ae";
    for (const z of goals) {
      const x = z.x - z.w / 2,
        y = z.y - z.h / 2;
      g.fillStyle = "#2a5bd422";
      g.fillRect(x, y, z.w, z.h);
      g.strokeStyle = col;
      g.lineWidth = 0.075;
      g.strokeRect(x, y, z.w, z.h);
      g.lineWidth = 0.025;
      g.strokeRect(x + 0.16, y + 0.16, z.w - 0.32, z.h - 0.32);
      g.lineWidth = 0.17;
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          const u = z.x + (a * z.w) / 2,
            v = z.y + (b * z.h) / 2;
          g.beginPath();
          g.moveTo(u - a * 0.65, v);
          g.lineTo(u, v);
          g.lineTo(u, v - b * 0.65);
          g.stroke();
        }
      text(z.name, z.x, z.y - 0.1, Math.min(4, z.h * 0.72), col);
    }
    for (let i = 0; i < 3; i++) {
      const x = -1.4 + i * 0.75;
      g.beginPath();
      g.moveTo(x, -0.77);
      g.lineTo(x + 0.65, 0);
      g.lineTo(x, 0.77);
      g.lineWidth = 0.17;
      g.strokeStyle = "#a88c5e";
      g.stroke();
    }
    const start = index === 2 ? 6.4 : 4.4;
    text("START", -8, start, 0.73, "#80643a");
    for (const a of [-1, 1]) {
      g.fillStyle = "#a88c5e";
      g.fillRect(-8 + a * 3.1 - 1, start - 0.05, 2, 0.05);
      lozenge(-8 + a * 1.9, start - 0.025, 0.13, "#a88c5e");
    }
  }
  function sign(txt, x, y, width) {
    const [tex, ctx] = texture(1024, 160);
    ctx.fillStyle = "#f0dcae";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 98px " + SERIF;
    ctx.letterSpacing = "7px";
    ctx.fillText(txt, 512, 84, 960);
    const obj = mesh(
      plane,
      new T.MeshBasicMaterial({ map: tex, transparent: true }),
      x,
      1.48,
      y,
      width,
      (width * 160) / 1024,
      1,
    );
    obj.castShadow = false;
  }
  const dummy = new T.Object3D();
  function instance(geo, material, n) {
    const obj = new T.InstancedMesh(geo, material, n);
    obj.frustumCulled = false;
    obj.castShadow = true;
    obj.receiveShadow = true;
    board.add(obj);
    return obj;
  }
  const [shadowTex, sh] = texture(64, 64),
    grad = sh.createRadialGradient(32, 32, 1, 32, 32, 31);
  grad.addColorStop(0, "#2e1c0899");
  grad.addColorStop(1, "#2e1c0800");
  sh.fillStyle = grad;
  sh.fillRect(0, 0, 64, 64);
  const sharedGeometries = new Set([
      cube,
      plane,
      rod,
      skirt,
      chest,
      cone,
      ball,
      wedge,
      shield,
    ]),
    sharedMaterials = new Set([
      limestone,
      coping,
      plinth,
      blue,
      ivory,
      brass,
      oak,
      unitMat,
      hullMat,
    ]);
  function local(x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  }
  const parts = [];
  let rig = new Float64Array(0),
    states = new Uint8Array(0),
    repaint = true;
  function reset(index, goals, walls, agents) {
    const geometries = new Set(),
      materials = new Set();
    for (const obj of [...board.children].slice(2)) {
      board.remove(obj);
      if (obj.isInstancedMesh) obj.dispose();
      if (!sharedGeometries.has(obj.geometry)) geometries.add(obj.geometry);
      if (!sharedMaterials.has(obj.material)) materials.add(obj.material);
    }
    geometries.forEach((o) => o.dispose());
    materials.forEach((o) => {
      if (o.map && o.map !== shadowTex) o.map.dispose();
      o.dispose();
    });
    parts.length = 0;
    rig = new Float64Array(agents.length * UNIT);
    states = new Uint8Array(agents.length);
    repaint = true;
    paint(index, goals, walls);
    masonry(index, goals, walls);
    troops(agents.length);
  }
  function masonry(index, goals, walls) {
    // Blocks are gathered per material and drawn as one instanced mesh each.
    const blocks = new Map();
    function box(x, y, w, d, h, mat, base = 0, roll = 0) {
      if (!blocks.has(mat)) blocks.set(mat, []);
      blocks.get(mat).push(local(x, base + h / 2, y, w, h, d, 0, 0, roll));
    }
    // North curtain wall: battered base, pilasters, coping, merlons, banners.
    for (let x = -16; x <= 16; x += 2) {
      box(x, -14.4, 1.985, 0.8, 3, limestone);
      box(x, -14.4, 2, 0.86, 0.1, coping, 3);
      box(x, -13.985, 2, 0.05, 0.24, plinth);
      for (const s of [-0.5, 0.5]) {
        box(x + s, -14.4, 0.56, 0.6, 0.4, limestone, 3.1);
        box(x + s, -14.4, 0.62, 0.66, 0.06, coping, 3.5);
      }
    }
    for (const x of [-16, -12, -8, -4, 0, 10.4, 13.2, 16]) {
      box(x, -13.96, 0.46, 0.12, 2.72, limestone);
      box(x, -13.95, 0.56, 0.14, 0.26, plinth);
      box(x, -13.95, 0.58, 0.14, 0.12, coping, 2.72);
    }
    for (const x of [-14, -10, -6, -2, 11.8, 14.6]) {
      box(x, -13.93, 1.26, 0.06, 0.055, brass, 2.5);
      box(x, -13.965, 1.06, 0.035, 1.35, blue, 1.15);
      for (const s of [-1, 1]) {
        box(x + s * 0.355, -13.965, 0.35, 0.035, 0.32, blue, 0.83);
        box(x + s * 0.47, -13.955, 0.045, 0.035, 1.67, ivory, 0.83);
      }
      box(x, -13.955, 0.42, 0.035, 0.42, ivory, 1.62, Math.PI / 4);
      box(x, -13.945, 0.24, 0.035, 0.24, brass, 1.71, Math.PI / 4);
    }
    box(5.2, -13.99, 8.72, 0.04, 1.36, brass, 0.8);
    box(5.2, -13.975, 8.6, 0.04, 1.24, oak, 0.86);
    sign(
      index < 0
        ? "CROSSING"
        : ["I", "II", "III"][index] +
            "   ·   " +
            ["SELECTION", "CHOKEPOINT", "SPLIT FORCES"][index],
      5.2,
      -13.945,
      7.4,
    );
    for (const side of [-1, 1]) {
      const h = side === 1 ? 2 : 1.3;
      for (let y = -13; y <= 13; y += 2) {
        box(side * 17.4, y, 0.8, 1.985, h, limestone);
        box(side * 17.4, y, 0.86, 2, 0.09, coping, h);
        box(side * 16.985, y, 0.05, 2, 0.2, plinth);
        box(side * 17.4, y, 0.6, 0.8, 0.3, limestone, h + 0.09);
        box(side * 17.4, y, 0.66, 0.86, 0.05, coping, h + 0.39);
      }
    }
    box(0, 14.4, 34, 0.8, 0.3, limestone);
    box(0, 14.4, 34, 0.86, 0.07, coping, 0.3);
    for (const w of walls) {
      const h = w.z ?? 1.45;
      box(w.x, w.y, w.w, w.h, h, limestone);
      box(w.x, w.y, w.w + 0.05, w.h + 0.05, 0.16, plinth);
      box(w.x, w.y, w.w + 0.05, w.h + 0.05, 0.08, coping, h);
      // Recessed mortar courses keep the scale readable without a texture.
      for (let y = 0.5; y < h - 0.15; y += 0.36)
        box(w.x, w.y, w.w + 0.008, w.h + 0.008, 0.018, plinth, y);
      const wide = w.w >= w.h,
        long = wide ? w.w : w.h,
        deep = (wide ? w.h : w.w) * 0.8,
        count = Math.max(1, Math.round(long / 0.72)),
        step = long / count;
      for (let i = 0; i < count; i++) {
        const o = (i + 0.5) * step - long / 2,
          x = w.x + (wide ? o : 0),
          y = w.y + (wide ? 0 : o);
        box(
          x,
          y,
          wide ? step * 0.56 : deep,
          wide ? deep : step * 0.56,
          0.17,
          coping,
          h + 0.08,
        );
      }
    }
    for (const a of goals) {
      const x = a.x + a.w / 2 - 0.08,
        y = a.y - a.h / 2 + 0.06;
      box(x, y, 0.46, 0.46, 0.12, plinth);
      box(x, y, 0.32, 0.32, 0.14, coping, 0.12);
      box(x, y, 0.075, 0.075, 2.36, oak, 0.2);
      box(x, y, 0.13, 0.13, 0.13, brass, 2.56, Math.PI / 4);
      box(x - 0.55, y, 1.04, 0.05, 0.74, blue, 1.74);
      for (const s of [0, 1])
        box(x - 1.2, y, 0.28, 0.05, 0.25, blue, 1.74 + s * 0.49);
      box(x - 0.17, y, 0.07, 0.065, 0.74, ivory, 1.74);
      box(x - 0.62, y, 0.34, 0.07, 0.34, ivory, 1.94, Math.PI / 4);
      box(x - 0.62, y, 0.18, 0.085, 0.18, brass, 2.02, Math.PI / 4);
    }
    for (const [mat, list] of blocks) {
      const obj = instance(cube, mat, list.length);
      list.forEach((m, i) => obj.setMatrixAt(i, m));
    }
  }
  // Unit space: +x is the unit's left, +y up, +z the direction it faces.
  function troops(n) {
    function flat(geo, mat, size, y, type, state, order = 0) {
      const obj = instance(geo, mat, n);
      obj.castShadow = obj.receiveShadow = false;
      obj.renderOrder = order;
      parts.push({
        obj,
        type,
        state,
        bone: ROOT,
        local: local(0, y, 0, size[0], size[1], 1, -Math.PI / 2),
      });
    }
    const shade = new T.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      }),
      rim = new T.MeshBasicMaterial({ color: OUTLINE }),
      disc = new T.CircleGeometry(0.31, 36),
      border = new T.RingGeometry(0.268, 0.374, 40),
      ring = new T.RingGeometry(0.292, 0.35, 40);
    flat(plane, shade, [0.95, 0.9], 0.016, "swordsman");
    flat(plane, shade, [0.95, 1.3], 0.016, "knight");
    for (const state of [SELECTED, PREVIEW]) {
      const bright = new T.MeshBasicMaterial({ color: GLOW[state] }),
        pool = new T.MeshBasicMaterial({
          color: GLOW[state],
          transparent: true,
          opacity: state === PREVIEW ? 0.5 : 0.36,
          depthWrite: false,
        });
      for (const [type, k] of [
        ["swordsman", 1],
        ["knight", 1.14],
      ]) {
        flat(disc, pool, [k, k], 0.02, type, state, 1);
        flat(border, rim, [k, k], 0.026, type, state);
        flat(ring, bright, [k, k], 0.032, type, state);
      }
    }
    let type = "swordsman",
      bone = ROOT,
      origin = null;
    // Lit parts keep some of their own tint, so detail survives the glow.
    function tints(color) {
      const plain = new T.Color(color),
        lit = (state, mix, gain) =>
          plain
            .clone()
            .lerp(new T.Color(GLOW[state]), mix)
            .multiplyScalar(gain);
      const red = color === BLUE ? new T.Color(0xb42e22)
        : color === NAVY ? new T.Color(0x721715) : plain;
      return [plain, lit(SELECTED, 0.62, 1.12), lit(PREVIEW, 0.72, 1.2), red];
    }
    function part(geo, color, [x, y, z], [w, h, d], turn = [], edge = true) {
      const place = (grow) => {
        const m = local(x, y, z, w + grow, h + grow, d + grow, ...turn);
        return origin ? m.premultiply(origin) : m;
      };
      parts.push({
        obj: instance(geo, unitMat, n),
        type,
        bone,
        local: place(0),
        tints: tints(color),
      });
      if (!edge) return;
      const hull = instance(geo, hullMat, n);
      hull.castShadow = hull.receiveShadow = false;
      parts.push({ obj: hull, type, bone, lit: true, local: place(0.044) });
    }
    const small = (geo, color, at, size, turn) =>
      part(geo, color, at, size, turn, false);
    function group(at, turn, build) {
      origin = local(...at, 1, 1, 1, ...turn);
      build();
      origin = null;
    }
    function heraldry(w, h) {
      part(shield, IVORY, [0, 0, 0], [w, h, 0.032]);
      small(shield, BLUE, [0, 0.002, 0.012], [w - 0.045, h - 0.05, 0.032]);
      small(cube, IVORY, [0, 0.005, 0.03], [0.034, h - 0.08, 0.01]);
      small(cube, IVORY, [0, h * 0.14, 0.03], [w - 0.05, 0.034, 0.01]);
      small(ball, BRASS, [0, h * 0.14, 0.036], [0.075, 0.075, 0.045]);
    }

    // Man-at-arms: nasal helm, mail, split tabard, heater shield, arming sword.
    for (const s of [-1, 1]) {
      bone = s > 0 ? FOOT_L : FOOT_R;
      part(cube, LEATHER, [s * 0.075, 0.035, 0.022], [0.085, 0.07, 0.155]);
      bone = s > 0 ? LEG_L : LEG_R;
      if (articulated) {
        part(rod, MAIL, [s * 0.075, 0.1775, 0], [0.085, 0.115, 0.09]);
        bone = s > 0 ? SHIN_L : SHIN_R;
        part(rod, MAIL, [s * 0.075, 0.0825, 0], [0.081, 0.105, 0.085]);
      } else part(rod, MAIL, [s * 0.075, 0.125, 0], [0.085, 0.15, 0.09]);
    }
    bone = BODY;
    part(skirt, BLUE, [0, 0.25, 0], [0.32, 0.18, 0.26]);
    small(cube, IVORY, [0, 0.245, 0.112], [0.06, 0.17, 0.02], [-0.16]);
    small(rod, MAIL, [0, 0.163, 0], [0.3, 0.02, 0.24]);
    bone = CHEST;
    part(chest, BLUE, [0, 0.44, 0], [0.3, 0.22, 0.22]);
    small(cube, IVORY, [0, 0.445, 0.096], [0.06, 0.2, 0.02], [0.11]);
    small(rod, LEATHER, [0, 0.337, 0], [0.25, 0.038, 0.205]);
    small(cube, BRASS, [0, 0.337, 0.105], [0.055, 0.045, 0.02]);
    bone = CAPE;
    part(cube, NAVY, [0, 0.4, -0.13], [0.25, 0.29, 0.03], [0.14]);
    bone = CHEST;
    small(rod, MAIL, [0, 0.555, 0], [0.21, 0.05, 0.19]);
    for (const s of [-1, 1])
      part(ball, STEEL, [s * 0.165, 0.515, 0], [0.13, 0.11, 0.15]);
    bone = ARM_R;
    part(rod, MAIL, [-0.19, 0.42, 0.05], [0.08, 0.2, 0.08], [-0.6]);
    small(ball, LEATHER, [-0.195, 0.335, 0.11], [0.085, 0.085, 0.085]);
    part(cube, STEEL, [-0.2, 0.55, 0.172], [0.05, 0.36, 0.022], [0.35]);
    small(cube, BRASS, [-0.2, 0.385, 0.114], [0.15, 0.032, 0.042], [0.35]);
    small(ball, BRASS, [-0.2, 0.285, 0.08], [0.045, 0.045, 0.045]);
    bone = ARM_L;
    part(rod, MAIL, [0.185, 0.43, 0.04], [0.08, 0.18, 0.08], [-0.5]);
    group([0.18, 0.4, 0.145], [0, 0.45, 0], () => heraldry(0.26, 0.34));
    bone = HEAD;
    part(ball, MAIL, [0, 0.63, -0.014], [0.2, 0.2, 0.195]);
    small(ball, SKIN, [0, 0.63, 0.03], [0.145, 0.155, 0.14]);
    part(cone, STEEL, [0, 0.755, 0], [0.205, 0.16, 0.215]);
    small(rod, BRASS, [0, 0.678, 0], [0.214, 0.03, 0.224]);
    small(cube, STEEL, [0, 0.64, 0.106], [0.03, 0.09, 0.022]);
    small(ball, BRASS, [0, 0.832, 0], [0.04, 0.04, 0.04]);

    // Mounted knight: caparisoned horse, great helm with crest, pennoned lance.
    type = "knight";
    for (const s of [-1, 1])
      for (const z of [-0.2, 0.15]) {
        if (z > 0) bone = s > 0 ? LEG_L : LEG_R;
        else bone = s > 0 ? HIND_L : HIND_R;
        part(rod, HORSE, [s * 0.088, 0.13, z], [0.06, 0.22, 0.07]);
        if (z > 0) bone = s > 0 ? FOOT_L : FOOT_R;
        else bone = s > 0 ? HOOF_L : HOOF_R;
        small(cube, MANE, [s * 0.088, 0.026, z + 0.01], [0.074, 0.052, 0.09]);
      }
    bone = BODY;
    part(ball, HORSE, [0, 0.35, -0.03], [0.25, 0.25, 0.56]);
    part(wedge, BLUE, [0, 0.31, -0.18], [0.3, 0.26, 0.25]);
    small(cube, IVORY, [0, 0.188, -0.18], [0.308, 0.034, 0.258]);
    part(wedge, BLUE, [0, 0.31, 0.13], [0.29, 0.26, 0.2]);
    small(cube, IVORY, [0, 0.188, 0.13], [0.298, 0.034, 0.208]);
    small(cube, BRASS, [0, 0.35, 0.226], [0.09, 0.09, 0.02], [-0.1, 0, 0.785]);
    for (const s of [-1, 1])
      small(
        cube,
        IVORY,
        [s * 0.137, 0.32, -0.18],
        [0.02, 0.085, 0.085],
        [0.785, 0, s * 0.14],
      );
    bone = NECK;
    part(wedge, HORSE, [0, 0.49, 0.2], [0.125, 0.27, 0.17], [0.5]);
    small(wedge, BLUE, [0, 0.445, 0.175], [0.145, 0.15, 0.185], [0.5]);
    small(cube, MANE, [0, 0.53, 0.135], [0.035, 0.25, 0.06], [0.5]);
    bone = MUZZLE;
    part(cube, HORSE, [0, 0.585, 0.295], [0.1, 0.105, 0.2], [0.5]);
    small(cube, MANE, [0, 0.535, 0.385], [0.08, 0.075, 0.05], [0.5]);
    small(cube, STEEL, [0, 0.64, 0.31], [0.07, 0.022, 0.17], [0.5]);
    bone = EARS;
    for (const s of [-1, 1])
      small(cone, HORSE, [s * 0.036, 0.675, 0.22], [0.04, 0.075, 0.04]);
    bone = TAIL;
    part(wedge, MANE, [0, 0.31, -0.325], [0.07, 0.25, 0.07], [0.22]);
    bone = BODY;
    part(cube, LEATHER, [0, 0.475, -0.04], [0.21, 0.05, 0.22]);
    small(cube, BRASS, [0, 0.525, -0.155], [0.19, 0.09, 0.03], [-0.15]);
    for (const s of [-1, 1]) {
      part(rod, STEEL, [s * 0.16, 0.4, 0.005], [0.075, 0.2, 0.09], [-0.25]);
      small(cube, MAIL, [s * 0.165, 0.29, 0.05], [0.07, 0.05, 0.13]);
    }
    bone = RIDER;
    part(chest, BLUE, [0, 0.6, -0.05], [0.25, 0.22, 0.19]);
    small(cube, IVORY, [0, 0.61, 0.036], [0.055, 0.19, 0.02], [0.1]);
    small(rod, LEATHER, [0, 0.51, -0.05], [0.21, 0.035, 0.175]);
    for (const s of [-1, 1])
      part(ball, STEEL, [s * 0.14, 0.675, -0.05], [0.12, 0.1, 0.14]);
    bone = ARM_R;
    part(rod, STEEL, [-0.17, 0.595, 0], [0.07, 0.18, 0.07], [-0.6]);
    small(ball, LEATHER, [-0.185, 0.52, 0.05], [0.08, 0.08, 0.08]);
    bone = ARM_L;
    part(rod, STEEL, [0.155, 0.6, -0.01], [0.07, 0.17, 0.07], [-0.5]);
    group([0.2, 0.56, 0.055], [0, 0.85, 0], () => heraldry(0.21, 0.28));
    bone = HEAD;
    part(rod, STEEL, [0, 0.785, -0.04], [0.17, 0.17, 0.18]);
    small(cube, OUTLINE, [0, 0.805, 0.045], [0.125, 0.022, 0.02]);
    small(cube, BRASS, [0, 0.775, 0.05], [0.024, 0.14, 0.02]);
    small(rod, BRASS, [0, 0.868, -0.04], [0.178, 0.022, 0.188]);
    part(wedge, BLUE, [0, 0.915, -0.05], [0.04, 0.09, 0.16]);
    group([-0.19, 0.64, 0.07], [0.14, 0, 0], () => {
      bone = ARM_R;
      part(rod, WOOD, [0, 0, 0], [0.032, 0.78, 0.032]);
      small(cone, STEEL, [0, 0.435, 0], [0.055, 0.1, 0.055]);
      bone = PENNON;
      part(cube, BLUE, [0, 0.3, -0.1], [0.016, 0.13, 0.17]);
      small(cube, IVORY, [0, 0.3, -0.05], [0.022, 0.13, 0.03]);
      bone = TIPS;
      small(cube, BLUE, [0, 0.335, -0.22], [0.016, 0.055, 0.09]);
      small(cube, BLUE, [0, 0.265, -0.22], [0.016, 0.055, 0.09]);
    });
  }
  // Joint = parent * translate(pivot + offset) * rotate(XYZ) * translate(-pivot).
  // +rx leans forward (or swings a hanging limb back), +ry turns left, and +rz
  // tips to the unit's right.
  function joint(base, id, parent, px, py, pz, dx, dy, dz, rx, ry, rz) {
    const o = base + id * 12,
      q = base + parent * 12,
      a = Math.cos(rx),
      b = Math.sin(rx),
      c = Math.cos(ry),
      d = Math.sin(ry),
      e = Math.cos(rz),
      f = Math.sin(rz);
    const m0 = c * e,
      m1 = a * f + b * e * d,
      m2 = b * f - a * e * d,
      m3 = -c * f,
      m4 = a * e - b * f * d,
      m5 = b * e + a * f * d,
      m6 = d,
      m7 = -b * c,
      m8 = a * c,
      x = px + dx - (m0 * px + m3 * py + m6 * pz),
      y = py + dy - (m1 * px + m4 * py + m7 * pz),
      z = pz + dz - (m2 * px + m5 * py + m8 * pz);
    for (let i = 0; i < 3; i++) {
      const u = rig[q + i],
        v = rig[q + 3 + i],
        w = rig[q + 6 + i];
      rig[o + i] = u * m0 + v * m1 + w * m2;
      rig[o + 3 + i] = u * m3 + v * m4 + w * m5;
      rig[o + 6 + i] = u * m6 + v * m7 + w * m8;
      rig[o + 9 + i] = u * x + v * y + w * z + rig[q + 9 + i];
    }
  }
  // Stretches a joint upwards from the ground, roughly keeping its volume.
  function squash(base, id, height) {
    const o = base + id * 12,
      width = 1.5 - 0.5 * height;
    for (let i = 0; i < 3; i++) {
      rig[o + i] *= width;
      rig[o + 3 + i] *= height;
      rig[o + 6 + i] *= width;
    }
  }
  // Legs hang from the root rather than the body, so planted feet stay put while
  // the weight above them moves. `swing` is the forward angle; `lift` is 0 to 1.
  function leg(base, id, foot, x, hip, z, swing, lift, height, rise, toe) {
    const drop = (1 - lift) * hip * 0.5 * swing * swing;
    joint(base, id, ROOT, x, hip, z, 0, rise + lift * height - drop, 0, -swing, 0, 0);
    // A planted sole is flat; a lifted one trails its toe.
    const pitch = swing * (1 - lift) + 0.75 * lift + toe;
    joint(base, foot, id, x, 0.05, z, 0, 0, 0, pitch, 0, 0);
  }
  function poseSwordsman(k, a, t) {
    const id = a.id,
      s1 = hash(id, 1),
      s2 = hash(id, 2),
      w = a.walk ?? 0,
      idle = 1 - w,
      // One full left-right cycle every 1.26 tiles. The left foot is planted
      // while s > 0 and furthest forward at c = 1.
      phase = articulated && a.feet ? TAU * a.cycle : (a.stride ?? 0) * 5 + s1 * 2.2,
      c = Math.cos(phase) * w,
      s = Math.sin(phase) * w,
      // Highest with the legs apart, lowest over the planted foot.
      hop = articulated && a.feet ? -w * Math.cos(2 * phase - 0.4 * Math.PI) : w > 0 ? (c * c) / w : 0;
    const breath = Math.sin(t * (1.7 + 0.5 * s2) + s1 * TAU) * idle,
      drift = Math.sin(t * (0.6 + 0.25 * s1) + s2 * TAU),
      sway = drift * (1.5 - 0.5 * drift * drift) * idle;
    let heft = 0,
      tap = 0,
      look = 0;
    if (idle > 0) {
      look = glance(t, id, s2) * idle;
      // Now and then, resettle the sword or tap a toe.
      const period = 6 + 4 * s1,
        q = t / period + s2 * 5,
        n = Math.floor(q),
        sec = (q - n) * period,
        pick = hash(id, n + 0.75);
      if (pick < 0.35) heft = hold(sec, 0.2, 1.5, 0.45) * idle;
      else if (pick < 0.6)
        tap = hold(sec, 0.2, 2.2, 0.2) * Math.abs(Math.sin(sec * 6.5)) * idle;
    }
    joint(
      k, BODY, ROOT, 0, 0.2, 0,
      0.012 * s + 0.015 * sway, 0.032 * hop, 0,
      0.13 * w, -0.1 * c, -0.055 * s - 0.03 * sway,
    );
    squash(k, BODY, 1 + 0.05 * (hop - 0.5 * w) + 0.016 * breath);
    joint(
      k, CHEST, BODY, 0, 0.34, 0, 0, 0, 0,
      0.03 * w - 0.015 * breath + (a.bend ?? 0), 0.24 * c + (a.twist ?? 0), 0.03 * s + 0.045 * sway,
    );
    joint(
      k, HEAD, CHEST, 0, 0.57, 0, 0, 0.004 * breath, 0,
      -0.12 * w + 0.05 * w * Math.cos(2 * phase - 0.8) + 0.02 * breath,
      look - 0.14 * c,
      0.025 * s - 0.16 * look - 0.02 * sway,
    );
    joint(
      k, ARM_R, CHEST, -0.18, 0.515, 0, 0, 0.012 * heft, 0,
      -0.1 * w - 0.38 * c - 0.42 * heft + 0.03 * breath + (a.swing ?? 0), 0, 0,
    );
    joint(
      k, ARM_L, CHEST, 0.18, 0.515, 0, 0, 0, 0,
      -0.08 * w + 0.24 * c + 0.025 * breath, 0, 0,
    );
    joint(
      k, CAPE, CHEST, 0, 0.54, -0.115, 0, 0, 0,
      w * (0.36 + 0.11 * Math.sin(2 * phase + 0.6)) + 0.03 * (idle + breath),
      0,
      -0.08 * s + 0.03 * sway,
    );
    if (articulated && a.feet) {
      for (let i = 0; i < 2; i++) {
        const x = i ? -0.075 : 0.075;
        const target = a.feet[i], z = w * target.reach;
        const lift = w * target.lift * 0.115;
        const height = 0.18 - 0.023 * w + 0.022 * hop - lift;
        const bend = Math.acos(Math.min(1, Math.hypot(height, z) / 0.2));
        const thigh = i ? LEG_R : LEG_L, shin = i ? SHIN_R : SHIN_L;
        joint(k, thigh, ROOT, x, 0.23, 0, 0, height + lift - 0.18, 0, Math.atan2(-z, height) - bend, 0, 0);
        joint(k, shin, thigh, x, 0.13, 0, 0, 0, 0, 2 * bend, 0, 0);
        joint(k, i ? FOOT_R : FOOT_L, ROOT, x, 0.05, 0, 0, lift, z, -w * target.roll, 0, 0);
      }
      return;
    }
    const rise = 0.012 * hop;
    leg(k, LEG_L, FOOT_L, 0.075, 0.22, 0, 0.62 * c, Math.max(0, -s), 0.06, rise, 0);
    leg(
      k, LEG_R, FOOT_R, -0.075, 0.22, 0,
      -0.62 * c, Math.max(0, s), 0.06, rise, -0.38 * tap,
    );
    if (!articulated) return;
    joint(k, SHIN_L, LEG_L, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    joint(k, SHIN_R, LEG_R, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  }
  function poseKnight(k, a, t) {
    const id = a.id,
      s1 = hash(id, 1),
      s2 = hash(id, 2),
      w = a.walk ?? 0,
      idle = 1 - w,
      // A rocking canter, one cycle every 1.8 tiles. The hind legs carry the
      // weight while s > 0, and the front legs half a cycle later.
      phase = (a.stride ?? 0) * 3.5 + s1 * TAU,
      c = Math.cos(phase) * w,
      s = Math.sin(phase) * w,
      hop = w > 0 ? (c * c) / w : 0;
    const breath = Math.sin(t * (1.3 + 0.4 * s2) + s1 * TAU) * idle,
      drift = Math.sin(t * (0.5 + 0.2 * s1) + s2 * TAU),
      sway = drift * (1.5 - 0.5 * drift * drift) * idle;
    let look = 0,
      nod = 0,
      dip = 0,
      paw = 0,
      dig = 0,
      swish = 0,
      flick = 0,
      helm = 0;
    if (idle > 0) {
      helm = glance(t, id, s1) * idle;
      // The horse nods, dips its head, looks around, or paws the ground.
      const period = 4.6 + 3 * s2,
        q = t / period + s1 * 9,
        n = Math.floor(q),
        sec = (q - n) * period,
        pick = hash(id, n + 0.75);
      if (pick < 0.32) nod = hold(sec, 0.1, 1.7, 0.3) * Math.sin(sec * 7.5) * idle;
      else if (pick < 0.52) dip = hold(sec, 0.1, 2.9, 0.7) * idle;
      else if (pick < 0.74)
        look = (pick < 0.63 ? -1 : 1) * hold(sec, 0.1, 2.3, 0.45) * idle;
      else if (pick < 0.9) {
        paw = hold(sec, 0.1, 2, 0.25) * idle;
        dig = Math.sin(sec * 7);
      }
      swish = hold(sec, 1.4, 3.4, 0.4) * Math.sin(sec * 6) * idle;
      flick = hold((t * 0.9 + s2 * 11) % 3.7, 0, 0.4, 0.13) * idle;
    }
    const pitch = -0.11 * s;
    joint(
      k, BODY, ROOT, 0, 0.3, 0,
      0.011 * sway, 0.036 * hop, 0,
      pitch, 0, -0.025 * sway,
    );
    squash(k, BODY, 1 + 0.035 * (hop - 0.5 * w) + 0.012 * breath);
    joint(
      k, NECK, BODY, 0, 0.41, 0.12, 0, 0, 0,
      w * (0.06 + 0.16 * Math.sin(phase - 0.5)) +
        0.03 * breath + 0.13 * nod + 0.42 * dip,
      0.32 * look,
      0,
    );
    joint(
      k, MUZZLE, NECK, 0, 0.6, 0.25, 0, 0, 0,
      -0.06 * w + 0.05 * s + 0.16 * nod - 0.12 * dip,
      0.28 * look,
      -0.1 * look,
    );
    joint(
      k, EARS, MUZZLE, 0, 0.64, 0.22, 0, 0, 0,
      -0.3 * w - 0.45 * flick + 0.12 * dip, 0, 0.12 * flick,
    );
    joint(
      k, TAIL, BODY, 0, 0.43, -0.31, 0, 0, 0,
      w * (0.6 + 0.16 * Math.sin(phase - 1)) + 0.05 * idle + 0.12 * Math.abs(swish),
      0,
      0.14 * w * Math.sin(phase + 1) +
        0.08 * idle * Math.sin(t * 1.5 + s1 * TAU) + 0.42 * swish,
    );
    // The rider sits up against the horse's pitch and posts a beat behind it.
    joint(
      k, RIDER, BODY, 0, 0.5, -0.05,
      0, w * (0.01 + 0.01 * Math.sin(2 * phase + 0.7)) + 0.003 * breath, 0,
      0.1 * w - 0.75 * pitch - 0.012 * breath, 0, 0.035 * sway,
    );
    joint(
      k, HEAD, RIDER, 0, 0.7, -0.04, 0, 0.003 * breath, 0,
      -0.07 * w + 0.04 * s + 0.02 * breath, helm, -0.1 * helm,
    );
    joint(
      k, ARM_L, RIDER, 0.15, 0.67, -0.03, 0, 0, 0,
      0.07 * s + 0.02 * breath, 0, 0,
    );
    joint(
      k, ARM_R, RIDER, -0.15, 0.67, -0.02, 0, 0, 0,
      0.12 * w - 0.05 * s + 0.018 * breath, 0, 0.018 * sway,
    );
    // The pennon droops at rest and streams back, rippling, on the move.
    const wind = t * 11 + s1 * TAU,
      air = t * (2 + 0.5 * s2) + s1 * TAU;
    joint(
      k, PENNON, ARM_R, -0.19, 0.937, 0.112, 0, 0, 0,
      -0.3 * idle + 0.05 * idle * Math.sin(air * 0.7),
      0.2 * idle * Math.sin(air) + 0.24 * w * Math.sin(wind),
      0,
    );
    joint(
      k, TIPS, PENNON, -0.19, 0.963, -0.071, 0, 0, 0,
      -0.16 * idle,
      0.26 * idle * Math.sin(air - 1) + 0.42 * w * Math.sin(wind - 1.2),
      0,
    );
    const lc = c * LEAD_C - s * LEAD_S,
      ls = s * LEAD_C + c * LEAD_S,
      rc = c * LEAD_C + s * LEAD_S,
      rs = s * LEAD_C - c * LEAD_S,
      rise = 0.016 * hop,
      reach = paw * (0.24 + 0.24 * dig),
      raise = paw * (0.45 + 0.3 * dig),
      left = s1 < 0.5 ? 1 : 0,
      right = 1 - left;
    leg(
      k, LEG_L, FOOT_L, 0.088, 0.25, 0.15,
      -0.58 * lc + left * reach, Math.max(0, ls, left * raise), 0.07, rise, 0,
    );
    leg(
      k, LEG_R, FOOT_R, -0.088, 0.25, 0.15,
      -0.58 * rc + right * reach, Math.max(0, rs, right * raise), 0.07, rise, 0,
    );
    leg(
      k, HIND_L, HOOF_L, 0.088, 0.25, -0.2,
      0.52 * lc, Math.max(0, -ls), 0.055, rise, 0,
    );
    leg(
      k, HIND_R, HOOF_R, -0.088, 0.25, -0.2,
      0.52 * rc, Math.max(0, -rs), 0.055, rise, 0,
    );
  }
  function pose(k, a, t) {
    const c = Math.cos(a.heading),
      s = Math.sin(a.heading);
    rig[k] = rig[k + 8] = c;
    rig[k + 2] = -s;
    rig[k + 6] = s;
    rig[k + 4] = 1;
    rig[k + 1] = rig[k + 3] = rig[k + 5] = rig[k + 7] = rig[k + 10] = 0;
    rig[k + 9] = a.x;
    rig[k + 11] = a.y;
    if (a.type === "knight") poseKnight(k, a, t);
    else poseSwordsman(k, a, t);
  }
  // Writes joint * local straight into an instance buffer.
  function place(out, o, q, m) {
    for (let i = 0; i < 3; i++) {
      const u = rig[q + i],
        v = rig[q + 3 + i],
        w = rig[q + 6 + i];
      out[o + i] = u * m[0] + v * m[1] + w * m[2];
      out[o + 4 + i] = u * m[4] + v * m[5] + w * m[6];
      out[o + 8 + i] = u * m[8] + v * m[9] + w * m[10];
      out[o + 12 + i] = u * m[12] + v * m[13] + w * m[14] + rig[q + 9 + i];
    }
    out[o + 3] = out[o + 7] = out[o + 11] = 0;
    out[o + 15] = 1;
  }
  function render(cam, agents, selected = NONE, preview = NONE, time = 0, orders) {
    if (orders) routes(orders.units, orders.selected, orders.time ?? time);
    const x = (cam.x + cam.y) * r,
      y = (cam.y - cam.x) * r;
    const scale = 48 * Math.SQRT2 * cam.zoom;
    view.right = cam.width / 2 / scale;
    view.left = -view.right;
    view.top = cam.height / 2 / scale;
    view.bottom = -view.top;
    view.position.set(x, 50, y + Math.sqrt(3) * 50);
    view.lookAt(x, 0, y);
    view.updateProjectionMatrix();
    for (let k = 0; k < agents.length; k++) {
      const a = agents[k],
        state = preview.has(a.id)
          ? PREVIEW
          : selected.has(a.id)
            ? SELECTED
            : PLAIN;
      if (states[k] !== state) {
        states[k] = state;
        repaint = true;
      }
      pose(k * UNIT, a, time);
    }
    for (const p of parts) {
      const out = p.obj.instanceMatrix.array,
        m = p.local.elements,
        bone = p.bone * 12;
      let i = 0;
      for (let k = 0; k < agents.length; k++) {
        const state = states[k];
        if (
          agents[k].type !== p.type ||
          (p.state && p.state !== state) ||
          (p.lit && state === PLAIN)
        )
          continue;
        place(out, i * 16, k * UNIT + bone, m);
        if (repaint && p.tints) {
          const tint = state === PLAIN && agents[k].red ? 3 : state;
          p.obj.setColorAt(i, p.tints[tint]);
        }
        i++;
      }
      p.obj.count = i;
      p.obj.visible = i > 0;
      p.obj.instanceMatrix.needsUpdate = true;
      if (repaint && p.obj.instanceColor) p.obj.instanceColor.needsUpdate = true;
    }
    repaint = false;
    if (present) present(renderer, scene, view, T);
    else renderer.render(scene, view);
  }
  return {
    render,
    reset,
    resize(w, h) {
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setSize(w, h, false);
    },
  };
}
