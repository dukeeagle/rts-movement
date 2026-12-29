import type { RTSController, Point } from "./index.js";
export function bindControls(
  canvas: HTMLCanvasElement,
  c: RTSController,
  hit: (p: Point) => number | null,
  edge = 64,
  rate = 1410,
  keyboard?: {
    resolve: (event: KeyboardEvent) => string | undefined;
    run: (action: string, event: KeyboardEvent) => void;
  },
) {
  const controller = new AbortController();
  const { signal } = controller;
  const cam = c.camera;
  const held = new Map<string, string>();
  type Gesture = Point & {
    pan: boolean;
    drag: boolean;
    right: boolean;
    id: number;
    anchor: Point;
  };
  let down: Gesture | null = null,
    mouse: Point | null = null,
    grabHeld = false,
    shift = false;
  let edgePoint: Point | null = null,
    vx = 0,
    vy = 0;
  const settings = { edge, rate, trackpad: false, windowTop: false, zoomRange: (): [number,number]=>[Math.min(.32,cam.width/2030,cam.height/1190),2.8] };
  function zoom(p:Point,delta:number){cam.wheel(p,delta,...settings.zoomRange())}
  function stopEdge() {
    edgePoint = null;
    vx = vy = 0;
  }
  function updatePointer(e: PointerEvent) {
    const p = pos(e);
    if (!e.isPrimary) return p;
    shift = e.shiftKey;
    if (down) {
      if (down.id !== e.pointerId) return p;
      const moved = Math.hypot(p.x - down.x, p.y - down.y) > 5;
      if (down.right && !down.drag && moved) {
        cam.drag(p.x - down.x, p.y - down.y);
      } else if (down.pan && (!down.right || down.drag) && mouse) {
        cam.drag(p.x - mouse.x, p.y - mouse.y);
      }
      down.drag ||= moved;
    }
    mouse = p;
    if (
      e.pointerType === "mouse" &&
      !down?.pan &&
      !grabHeld &&
      (!e.buttons || down?.drag)
    )
      edgePoint = p;
    else stopEdge();
    return p;
  }

  let previous: { id: number; time: number } | null = null;
  const tab = canvas.getAttribute("tabindex");
  canvas.tabIndex = 0;
  const pos = (e: MouseEvent) => {
    const bounds = canvas.getBoundingClientRect();
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
  };
  // Reserve the wheel button for grabbing, including on browsers with autoscroll.
  for (const type of ["mousedown", "auxclick"] as const)
    canvas.addEventListener(type, (e) => {
      if (e.button === 1) e.preventDefault();
    }, { signal });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary) return;
      shift = e.shiftKey;
      mouse = pos(e);
      e.preventDefault();
      canvas.focus({ preventScroll: true });
      stopEdge();
      const pan = grabHeld || e.button === 1 || e.button === 2;
      if (pan) previous = null;
      canvas.setPointerCapture(e.pointerId);
      down = {
        ...mouse,
        pan,
        right: e.button === 2 && !grabHeld,
        drag: false,
        id: e.pointerId,
        anchor: cam.world(mouse),
      };
    },
    { signal },
  );
  canvas.addEventListener("pointermove", updatePointer, { signal });
  // A toolbar can separate the canvas from the physical top edge.
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.target === canvas || down) return;
      if (
        settings.windowTop &&
        e.pointerType === "mouse" &&
        !e.buttons &&
        e.clientY < settings.edge &&
        !(
          e.target instanceof Element &&
          e.target.closest("button,dialog,input,select")
        )
      ) {
        edgePoint = {
          x: e.clientX - canvas.getBoundingClientRect().left,
          y: e.clientY,
        };
      } else stopEdge();
    },
    { signal },
  );
  document.documentElement.addEventListener("pointerleave", stopEdge, {
    signal,
  });
  canvas.addEventListener(
    "pointerup",
    (e) => {
      if (!down || !e.isPrimary || down.id !== e.pointerId) return;
      const p = updatePointer(e);
      stopEdge();
      if (down.right && !down.drag) c.right(down, e.shiftKey);
      if (!down.pan) {
        if (down.drag && c.mode !== "place" && c.mode !== "signal") {
          previous = null;
          c.box(cam.screen(down.anchor), p, e.shiftKey);
        } else {
          const id = hit(p);
          if (
            e.pointerType === "touch" &&
            id === null &&
            c.mode === "normal" &&
            c.selected.size
          ) {
            c.right(p);
            previous = null;
            down = null;
            mouse = null;
            return;
          }
          if (
            id !== null &&
            c.mode === "normal" &&
            previous?.id === id &&
            e.timeStamp - previous.time < 310
          ) {
            c.selectType(id, e.shiftKey);
            previous = null;
          } else {
            previous = id === null || c.mode !== "normal" ? null : { id, time: e.timeStamp };
            c.click(p, id, e.shiftKey);
          }
        }
      }
      down = null;
      if (e.pointerType === "touch") mouse = null;
    },
    { signal },
  );
  canvas.addEventListener("pointercancel", reset, { signal });
  canvas.addEventListener(
    "lostpointercapture",
    (e) => {
      if (down?.id === e.pointerId) reset();
    },
    { signal },
  );
  canvas.addEventListener(
    "pointerleave",
    () => {
      if (!down) mouse = null;
      stopEdge();
    },
    { signal },
  );
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      stopEdge();
      if (down) return;
      const factor =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? cam.height : 1;
      if (settings.trackpad && !e.ctrlKey) {
        cam.drag(-e.deltaX * factor, -e.deltaY * factor);
        return;
      }
      zoom(pos(e),e.deltaY * factor * (e.ctrlKey ? 10 : 1));
    },
    { signal },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if ((e.target !== document.body && e.target !== canvas) || e.metaKey)
        return;
      shift = e.shiftKey;
      const action = keyboard
        ? keyboard.resolve(e)
        : e.code === "Space"
          ? "grab"
          : e.key.startsWith("Arrow")
            ? e.key
            : undefined;
      if (action) {
        e.preventDefault();
        if (e.repeat) return;
        if (action === "grab" || action.startsWith("Arrow")) {
          stopEdge();
          held.set(e.code, action);
          if (action === "grab") grabHeld = true;
        } else keyboard?.run(action, e);
        return;
      }
      if (keyboard || e.altKey) return;
      if (
        !e.repeat &&
        c.key(
          e.code === "Period"
            ? "."
            : e.code.startsWith("Digit")
              ? e.code.slice(-1)
              : e.key,
          e.timeStamp,
          { shift: e.shiftKey, ctrl: e.ctrlKey },
        )
      )
        e.preventDefault();
    },
    { signal },
  );
  window.addEventListener(
    "keyup",
    (e) => {
      shift = e.shiftKey;
      held.delete(e.code);
      grabHeld = Array.from(held.values()).includes("grab");
    },
    { signal },
  );

  function reset() {
    shift = false;
    grabHeld = false;
    stopEdge();
    down = null;
    mouse = null;
    held.clear();
    previous = null;
  }
  window.addEventListener("blur", reset, { signal });
  canvas.addEventListener("blur", reset, { signal });
  return {
    settings,
    reset,
    zoom,
    get down() {
      return down && !down.pan && down.drag
        ? { ...down, ...cam.screen(down.anchor) }
        : down;
    },
    get shift() {
      return shift;
    },
    get grabbing() {
      return !!down?.pan && (!down.right || down.drag);
    },
    get grab() {
      return grabHeld;
    },
    // A press is still pointing at the same object until it becomes a
    // drag. Dropping hover on pointerdown flashes the underlying terrain.
    get pointing() {
      return !grabHeld && !down?.drag ? mouse : null;
    },
    get mouse() {
      return mouse;
    },
    tick(dt: number) {
      if (grabHeld || down?.pan) return;
      const width = settings.edge;
      const axis = (v: number | undefined, max: number) => {
        if (width <= 0 || v === undefined) return 0;
        const d = Math.min(v, max - v);
        if (d >= width) return 0;
        const t = Math.min(1, (1 - d / width) / 0.8);
        return (v < max / 2 ? -1 : 1) * t * t * (3 - 2 * t);
      };
      const ramp = (v: number, target: number) => {
        if (!target) return 0;
        if (target * v < 0) v = 0;
        return v + (target - v) * (1 - Math.exp(-dt / 0.045));
      };
      vx = ramp(vx, axis(edgePoint?.x, cam.width));
      vy = ramp(vy, axis(edgePoint?.y, cam.height));
      if (!held.size && !vx && !vy) return;
      const active = new Set(held.values());
      const x =
        Number(active.has("ArrowRight")) - Number(active.has("ArrowLeft"));
      const y = Number(active.has("ArrowDown")) - Number(active.has("ArrowUp"));
      // A held direction takes precedence over a pointer parked near an edge.
      const dx = held.size ? x : vx;
      const dy = held.size ? y : vy;
      const length = Math.max(1, Math.hypot(dx, dy));
      if (dx || dy)
        cam.scroll(dx / length, dy / length, Math.min(dt, 1 / 20), settings.rate);
    },
    dispose() {
      controller.abort();
      reset();
      if (tab === null) canvas.removeAttribute("tabindex");
      else canvas.setAttribute("tabindex", tab);
    },
  };
}
