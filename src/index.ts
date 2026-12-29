export * from "./passages.js";
export * from "./geometry.js";
export * from "./movement.js";
export * from "./march.js";
export type Point = { x: number; y: number };
export class Camera {
  constructor(
    public width: number,
    public height: number,
    public x = 0,
    public y = 0,
    public zoom = Math.min(1, width / 650),
  ) {}
  screen(p: Point, h = 0) {
    const a = p.x - this.x,
      b = p.y - this.y;
    return {
      x: this.width / 2 + (a + b) * 48 * this.zoom,
      y: this.height / 2 + (b - a - h) * 24 * this.zoom,
    };
  }
  world(p: Point, h = 0) {
    const sum = (p.x - this.width / 2) / (48 * this.zoom),
      diff = (p.y - this.height / 2) / (24 * this.zoom) + h;
    return { x: this.x + (sum - diff) / 2, y: this.y + (sum + diff) / 2 };
  }
  // Use one projected silhouette for hover and click. Prefer the nearest
  // center when several units overlap in screen space.
  pick<T>(
    at: Point,
    units: readonly T[],
    project: (unit: T) => Point,
    radius: number,
    aspect = 0.75,
  ) {
    let result: T | null = null,
      best = radius;
    for (const unit of units) {
      const p = project(unit),
        d = Math.hypot(p.x - at.x, (p.y - at.y) * aspect);
      if (d < best) {
        best = d;
        result = unit;
      }
    }
    return result;
  }
  drag(dx: number, dy: number) {
    const c = this.world({ x: this.width / 2 - dx, y: this.height / 2 - dy });
    this.x = c.x;
    this.y = c.y;
  }
  wheel(at: Point, deltaPixels: number, min = 0.025, max = 8) {
    const before = this.world(at);
    this.zoom = Math.max(
      min,
      Math.min(max, this.zoom * Math.exp(-deltaPixels * 0.001)),
    );
    const after = this.world(at);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
  }
  // Per-axis travel in projected world units, per simulation second.
  scroll(right: number, down: number, seconds: number, rate = 1410) {
    this.drag(
      -right * seconds * rate * this.zoom,
      -down * seconds * rate * this.zoom,
    );
  }
}
export const presets = {
  definitive: {
    base: "H",
    train: "Q",
    idle: ".",
    build: "Q",
    house: "Q",
    stop: "G",
  },
  classic: {
    base: "H",
    train: "C",
    idle: ".",
    build: "B",
    house: "E",
    stop: "S",
  },
  hd: { base: "H", train: "A", idle: ".", build: "A", house: "Q", stop: "F" },
  left: { base: "G", train: "Y", idle: "V", build: "Y", house: "Y", stop: "J" },
};
export type Entity = Point & {
  id: number;
  role: "worker" | "base" | "unit" | "building" | "herd";
  // Visible body, measured from the feet in screen pixels at zoom 1.
  selectionBounds?: { halfWidth: number; height: number };
  idle?: boolean;
  type?: string;
};
export type Order = {
  kind: "move" | "build" | "stop" | "train" | "signal";
  ids: number[];
  queue: boolean;
  at?: Point;
};
type Modifiers = { shift?: boolean; ctrl?: boolean };
export class RTSController {
  selected = new Set<number>();
  groups = new Map<number, number[]>();
  mode: "normal" | "build" | "place" | "target" | "signal" = "normal";
  private lastGroup = -1;
  private lastTime = -Infinity;
  constructor(
    public camera: Camera,
    public owned: () => Entity[],
    public order: (o: Order) => void,
    public keys = presets.definitive,
  ) {}
  selection() {
    return this.owned().filter((e) => this.selected.has(e.id));
  }
  select(units: Entity[], add = false) {
    this.mode = "normal";
    if (!add) this.selected.clear();
    for (const e of units) this.selected.add(e.id);
  }
  focus(units: Entity[]) {
    if (!units.length) return;
    this.select(units);
    this.camera.x = units.reduce((s, e) => s + e.x, 0) / units.length;
    this.camera.y = units.reduce((s, e) => s + e.y, 0) / units.length;
  }
  inBox(a: Point, b: Point) {
    const left = Math.min(a.x, b.x),
      right = Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y),
      bottom = Math.max(a.y, b.y);
    const units: Entity[] = [],
      herd: Entity[] = [];
    for (const e of this.owned()) {
      if (e.role !== "worker" && e.role !== "unit" && e.role !== "herd")
        continue;
      const p = this.camera.screen(e);
      const w = (e.selectionBounds?.halfWidth ?? 0) * this.camera.zoom;
      const h = (e.selectionBounds?.height ?? 0) * this.camera.zoom;
      if (p.x + w < left || p.x - w > right || p.y < top || p.y - h > bottom)
        continue;
      (e.role === "herd" ? herd : units).push(e);
    }
    return units.length ? units : herd;
  }
  selectionView(anchor: Point | null, pointer: Point | null, additive = false) {
    const boxing = !!(anchor && pointer);
    const selected = boxing && !additive ? new Set<number>() : this.selected;
    const preview = new Set<number>();
    if (anchor && pointer)
      for (const unit of this.inBox(anchor, pointer))
        if (!selected.has(unit.id)) preview.add(unit.id);
    return { selected, preview };
  }
  box(a: Point, b: Point, add = false) {
    this.select(this.inBox(a, b), add);
  }
  selectType(id: number, add = false) {
    const all = this.owned(),
      unit = all.find((u) => u.id === id);
    if (!unit) return;
    this.select(
      all.filter((u) => {
        const p = this.camera.screen(u);
        return (
          unit.role === u.role &&
          unit.type === u.type &&
          p.x >= 0 &&
          p.x <= this.camera.width &&
          p.y >= 0 &&
          p.y <= this.camera.height
        );
      }),
      add,
    );
  }
  /** A point signal has no actors and leaves selection and orders intact.
   * The minimap can supply its own projected position to the same handler. */
  signalAt(point: Point) {
    if (this.mode !== "signal") return false;
    this.mode = "normal";
    this.order({ kind: "signal", ids: [], queue: false, at: point });
    return true;
  }
  click(at: Point, hit: number | null, shift = false) {
    if (this.mode === "signal") {
      this.signalAt(this.camera.world(at));
      return;
    }
    if (this.mode === "place") {
      const ids = this.selection()
        .filter((e) => e.role === "worker")
        .map((e) => e.id);
      if (ids.length)
        this.order({
          kind: "build",
          ids,
          queue: shift,
          at: this.camera.world(at),
        });
      if (!shift) this.mode = "normal";
      return;
    }
    if (shift && hit !== null && this.selected.delete(hit)) {
      this.mode = "normal";
      return;
    }
    this.select(
      this.owned().filter((e) => e.id === hit),
      shift,
    );
  }
  right(at: Point, queue = false) {
    if (this.mode !== "normal") {
      this.mode = "normal";
      return;
    }
    const ids = this.selection()
      .filter((e) => e.role === "worker" || e.role === "unit")
      .map((e) => e.id);
    if (ids.length)
      this.order({ kind: "move", ids, queue, at: this.camera.world(at) });
  }
  army(action: "idle" | "idleAll" | "all" | "visible" | "center" | "ungroup") {
    if (action === "ungroup") {
      for (const [n, ids] of this.groups)
        this.groups.set(
          n,
          ids.filter((id) => !this.selected.has(id)),
        );
      return;
    }
    if (action === "center") {
      if (this.selected.size) this.focus(this.selection());
      return;
    }
    const units = this.owned().filter((u) => {
      if (u.role !== "unit") return false;
      if (action === "visible") {
        const p = this.camera.screen(u);
        return (
          p.x >= 0 &&
          p.y >= 0 &&
          p.x < this.camera.width &&
          p.y < this.camera.height
        );
      }
      return action === "all" || u.idle;
    });
    if (action === "idle") {
      if (units.length)
        this.focus([
          units[
            (units.findIndex((u) => this.selected.has(u.id)) + 1) % units.length
          ],
        ]);
    } else this.select(units);
  }
  groupAction(action: string, ms: number) {
    const group = /^(save|recall|append|focus)([0-9]+)$/.exec(action);
    if (!group) return false;
    const [, op, n] = group;
    return this.key(n, ms, {
      ctrl: op === "save" || op === "focus",
      shift: op === "append" || op === "focus",
    });
  }
  key(
    raw: string,
    ms: number,
    { shift = false, ctrl = false }: Modifiers = {},
  ): boolean {
    const k = raw.toUpperCase(),
      n = Number(k),
      s = this.selection(),
      all = this.owned();
    if (k === "ESCAPE") {
      this.mode = this.mode === "place" ? "build" : "normal";
      return true;
    }
    if (/^(?:[1-9]|1[0-9]|20)$/.test(k)) {
      const prev = this.groups.get(n) ?? [];
      const live = new Map(all.map((e) => [e.id, e]));
      const group = prev.flatMap((id) => live.get(id) ?? []);
      if (ctrl && shift) this.focus(group);
      else if (ctrl || shift)
        this.groups.set(n, [
          ...new Set([...(shift ? group : []), ...s].map((e) => e.id)),
        ]);
      else if (group.length) {
        if (this.lastGroup === n && ms - this.lastTime < 300) this.focus(group);
        else this.select(group);
      }
      this.lastGroup = ctrl || shift ? -1 : n;
      this.lastTime = ms;
      return true;
    }
    this.lastGroup = -1;
    if (ctrl && shift && k === "H") {
      this.select(all.filter((e) => e.role === "base"));
      return true;
    }
    if (k === ",") {
      this.army(ctrl ? "all" : shift ? "idleAll" : "idle");
      return true;
    }
    if (k === " ") {
      this.army("center");
      return true;
    }
    if (ctrl) return false;
    const idle = all.filter((e) => e.role === "worker" && e.idle);
    if (shift && k === ".") {
      this.select(idle);
      return true;
    }
    if (k === this.keys.idle || k === this.keys.base) {
      const list =
        k === this.keys.idle ? idle : all.filter((e) => e.role === "base");
      if (list.length)
        this.focus([
          list[
            (list.findIndex((e) => this.selected.has(e.id)) + 1) % list.length
          ],
        ]);
      return true;
    }
    if (this.mode === "build" && k === this.keys.house) {
      this.mode = "place";
      return true;
    }
    if (this.mode !== "normal") return false;
    if (k === this.keys.build && s.some((e) => e.role === "worker")) {
      this.mode = "build";
      return true;
    }
    const kind =
      k === this.keys.train && s.some((e) => e.role === "base")
        ? "train"
        : k === this.keys.stop
          ? "stop"
          : null;
    if (!kind) return false;
    const ids = s
      .filter((e) =>
        kind === "train"
          ? e.role === "base"
          : e.role === "worker" || e.role === "unit",
      )
      .map((e) => e.id);
    if (ids.length) this.order({ kind, ids, queue: shift });
    return !!ids.length;
  }
}
export { bindControls } from "./browser.js";

export * from "./hotkeys.js";
