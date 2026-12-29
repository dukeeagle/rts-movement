import { length2D } from "./geometry.js";
import type { Point } from "./index.js";

export type Waypoint = Point & {
  destination?: Point;
  pace?: number;
  /** An ordinary mixed-speed leg may regroup before a queued turn. */
  autoPace?: true;
  waitTicks?: number;
  /** Teammate using this opening. Release a staged wait when it clears. */
  waitFor?: number;
  /** One sidestep per final slot, even if the incoming actor stalls. */
  yielded?: true;
  /** Held in place for a passing file, without stepping off its bend. */
  heldEntry?: true;
  /** Group reservations own the pace and clearance of their entire leg. */
  march?: "ready" | "queued" | "reserved";
  /** Pace for a tight turn when contacts are enabled. */
  contactPace?: number;
  /** Half the width of an assigned lane at a paired gate entry. */
  laneHalfWidth?: number;
  /** End of a generated route, independent of player waypoint semantics. */
  routed?: boolean;
  /** Consecutive blocked steps on this sample, for save/replay. */
  blockedTicks?: number;
  /** Avoid circling a structure between the same parked neighbors. */
  bypass?: Point;
  /** A wall bend was inserted before this pursuit sample after contact. */
  repairedBend?: Point;
  /** Previous sideways step. Zero opts a routed bend into tracking. */
  slip?: -1 | 0 | 1;
  /** Preserve the current flank when a close approach has to detour. */
  pursuit?: "direct" | "detour";
};

// The visibility graph allows corner grazing. A contact projection must
// also leave the outgoing leg clear for every intermediate tick.
export const grazing = 0.00001;
export const cornerMargin = 0.015;

export const sameCenter = (slot: Waypoint | undefined, at: Point) =>
  slot?.destination?.x === at.x && slot.destination.y === at.y;

export const endpoint = (p: Waypoint) => p.destination || p.routed;
export const distance = (a: Point, b: Point) => length2D(a.x - b.x, a.y - b.y);
// Test clearance along the whole approach, including its endpoint.
// Ignore an existing contact when the next step separates the bodies.
export function obstructs(p: Point, from: Point, to: Point, d: number) {
  const x = to.x - from.x,
    y = to.y - from.y;
  const dot = (p.x - from.x) * x + (p.y - from.y) * y;
  if (dot <= 0) return false;
  const t = Math.min(1, dot / (x * x + y * y));
  return length2D(from.x + x * t - p.x, from.y + y * t - p.y) < d;
}
