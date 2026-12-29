import { length2D } from "./geometry.js";
import type { Point } from "./index.js";
import type { Agent } from "./movement.js";
import { type Waypoint, distance, obstructs, sameCenter } from "./waypoints.js";

// The solver visits contacts several times per tick. These snapshots
// refer to the start of the tick. Agents hold the latest projected move.
export type Motion = Point & {
  heading: number;
  goal: Waypoint | undefined;
  length: number;
  order?: Waypoint;
  turnCenter?: Point;
  crowded?: boolean;
  keepBend?: boolean;
  rankSlide?: boolean;
  squeezed?: boolean;
  laneContact?: Point & { goal?: Waypoint };
  atPost?: boolean;
  budget: number;
};

type Pair = {
  start: Motion;
  peer: Motion;
  u: Agent;
  other: Agent;
  leg: Waypoint;
  order: Waypoint;
  incoming: Waypoint;
  center: Point;
  diameter: number;
  radius: number;
  budget: number;
  free: number;
  vx: number;
  vy: number;
  len: number;
  dx: number;
  dy: number;
};

// The separation pass has already accounted for penetration. Crossing
// ranks can also step to the side. Both take the same local side of
// their own approach, so they go around one another.
export function sidestep(
  agents: Agent[],
  before: Motion[],
  i: number,
  j: number,
  radius: number,
  dt: number,
  push: number,
  free: number,
  step: { dx: number; dy: number; slide: number },
) {
  const start = before[i],
    peer = before[j];
  const leg = start.goal,
    order = start.order,
    incoming = peer.order;
  if (!leg || !peer.goal || !order?.destination || !incoming?.destination)
    return;
  const u = agents[i],
    other = agents[j];
  const budget = start.budget,
    diameter = 2 * radius;
  const vx = order.x - start.x,
    vy = order.y - start.y;
  const wx = incoming.x - other.x,
    wy = incoming.y - other.y;
  const center = order.destination;
  // A teammate can cover our sidestep at a lane entry or
  // on exit. On exit require contact and a slot across
  // our line of travel, so parallel ranks can still pass.
  if (
    ((leg.laneHalfWidth &&
      !free &&
      peer.goal?.pace &&
      !peer.goal.destination &&
      !peer.goal.laneHalfWidth) ||
      (leg === order &&
        peer.goal === incoming &&
        !order.pace &&
        !incoming.pace &&
        distance(order, incoming) < 2 * diameter &&
        distance(start, peer) <= diameter + 1e-6 &&
        (incoming.x - order.x) * vy < (incoming.y - order.y) * vx)) &&
    sameCenter(incoming, order.destination) &&
    (peer.x - start.x) * vy > (peer.y - start.y) * vx
  )
    start.laneContact = peer;

  const opposition = -(vx * wx + vy * wy);
  if (opposition <= 0) return;
  const len = length2D(vx, vy);
  const pair: Pair = {
    start,
    peer,
    u,
    other,
    leg,
    order,
    incoming,
    center,
    diameter,
    radius,
    budget,
    free,
    vx,
    vy,
    len,
    dx: step.dx,
    dy: step.dy,
  };
  if (coveredTurn(pair, before)) return;
  const remaining = length2D(wx, wy);
  const unpaced =
    !order.pace &&
    !order.contactPace &&
    !incoming.pace &&
    !incoming.contactPace;

  const share = crossingShare(pair, agents, unpaced, opposition, remaining);
  step.slide *= 1 - share;
  // A lateral shove across a queued turn can put a unit on alternating
  // sides of its waypoint. Let separation finish the turn inside one radius.
  if (leg === order && len < radius && u.path.length > 1) return;
  const atSlot = leg === order;
  const crossing =
    order.contactPace && incoming.contactPace && peer.goal === incoming;

  const pressure = entryPressure(pair, before, dt, atSlot, !!crossing);
  const pinned = heldByRank(pair, before, atSlot, unpaced, remaining, dt);
  if (pressure === "flanked") return;
  const { dx, dy } = step;
  // Do not reverse a paced exit at full speed. Keep
  // the escape step when the bend itself is crowded.
  const stride =
    crossing &&
    !atSlot &&
    leg.pace &&
    !leg.laneHalfWidth &&
    free > radius &&
    (u.path[1] === order
      ? vy * dx < vx * dy
      : vy * dx - vx * dy < -leg.pace * dt * len)
      ? Math.min(leg.pace * dt, budget)
      : budget;

  const limited =
    pressure === "pinned" ||
    pinned ||
    (start.rankSlide && free > 0 && vy * dx < vx * dy);
  const shove = limited ? Math.min(push, budget) : stride;
  step.dx += (vy / len) * shove * share;
  step.dy -= (vx / len) * shove * share;
}

function coveredTurn(pair: Pair, before: Motion[]) {
  const {
    start,
    peer,
    u,
    other,
    leg,
    order,
    incoming,
    center,
    diameter,
    radius,
    budget,
    free,
    vx,
    vy,
    len,
    dx,
    dy,
  } = pair;
  // A file already pushed past the lane marker must
  // step back to reach it. A full sidestep can undo that
  // correction even if the exit clears by a single step.
  const exit = u.path[1];
  let covered =
    !!leg.laneHalfWidth &&
    // pass() may already have cut straight to the slot.
    // This stride still began at the covered lane entry.
    ((leg === u.path[0] && !!exit?.pace) ||
      (!free && u.path[0] === order && !!order.pace)) &&
    peer.goal === incoming &&
    !!incoming.contactPace &&
    (!free ||
      // Near a crowded entry, do not reverse with a
      // full sidestep. A passing body can cover a marker
      // within one stride, then move clear mid-tick.
      ((start.crowded
        ? distance(start, leg) < radius
        : distance(start, leg) <= budget && distance(peer, leg) < diameter) &&
        (vy * dx < vx * dy ||
          (free <= budget && leg.laneHalfWidth < radius + budget))) ||
      (free <= budget &&
        (start.x - leg.x) * (exit.x - leg.x) +
          (start.y - leg.y) * (exit.y - leg.y) >
          0));
  if (
    !free &&
    leg === order &&
    sameCenter(incoming, center) &&
    len < radius &&
    distance(start, incoming) > diameter + radius
  ) {
    const span = distance(order, incoming);
    const deep = len + budget + peer.budget < radius;
    const squeezed = len + distance(order, other) < diameter;
    if (span < 2 * diameter) {
      covered =
        !!incoming.blockedTicks &&
        (deep || (incoming.blockedTicks > 1 && squeezed));
    } else if (
      span > 2 * diameter &&
      deep &&
      squeezed &&
      order === u.path.at(-1) &&
      distance(start, incoming) > span
    ) {
      // Farther files can also cover the final slot.
      // If the passing file is moving, require both a
      // stalled neighbor over the slot and a body
      // blocking retreat before giving up the sidestep.
      covered =
        !!incoming.blockedTicks ||
        (before.some(
          (b) =>
            b !== start &&
            b.order?.blockedTicks &&
            sameCenter(b.order, center) &&
            distance(b, order) < diameter,
        ) &&
          before.some(
            (b) =>
              (b.x - start.x) * vx + (b.y - start.y) * vy < 0 &&
              distance(b, start) < diameter + budget,
          ));
    }
  }

  return covered;
}

function crossingShare(
  pair: Pair,
  agents: Agent[],
  unpaced: boolean,
  opposition: number,
  remaining: number,
) {
  const {
    start,
    peer,
    u,
    other,
    leg,
    order,
    incoming,
    center,
    diameter,
    radius,
    budget,
    free,
    vx,
    vy,
    len,
  } = pair;
  // Three arriving teammates can trap each other near
  // adjacent slots. At a right angle the two approaches
  // alternate between a full sidestep and none. Blend
  // over the angular change possible in a single tick.
  const squeeze =
    leg === order &&
    peer.goal === incoming &&
    sameCenter(incoming, center) &&
    (len < radius || remaining < radius) &&
    distance(order, incoming) < 2 * diameter &&
    agents.some((n) => {
      if (n === u || n === other) return false;
      const goal = n.path.at(-1)?.destination;
      return (
        goal?.x === center.x &&
        goal.y === center.y &&
        distance(n, start) < diameter + budget &&
        distance(n, peer) < diameter + peer.budget
      );
    });
  const last = u.path.at(-1)?.destination;
  // Blend ordinary teammates crossing on successive
  // legs. A paced gate file needs a full sidestep.
  const regroup =
    ((order.autoPace && incoming.autoPace) ||
      (unpaced &&
        u.path.length > 1 &&
        other.path.length > 1 &&
        !sameCenter(incoming, center))) &&
    leg === order &&
    peer.goal === incoming &&
    last &&
    sameCenter(other.path.at(-1), last);
  // A teammate settling across a bend can turn from
  // parallel to opposing within a single contact pass.
  // Blend that shove just as for adjacent landing slots.
  const landing =
    !free &&
    leg !== order &&
    peer.goal === incoming &&
    remaining <= peer.budget &&
    sameCenter(incoming, center) &&
    vx * (incoming.x - peer.x) + vy * (incoming.y - peer.y) >= 0;
  // A teammate rounding a bend may also cover an
  // adjacent unpaced slot from across a right angle.
  const adjacent =
    unpaced &&
    !free &&
    leg === order &&
    u.path.length === 1 &&
    len < diameter &&
    sameCenter(incoming, center) &&
    distance(order, incoming) < 2 * diameter;
  return squeeze || regroup || landing || adjacent
    ? Math.min(1, opposition / (len * peer.budget + remaining * budget))
    : 1;
}

function entryPressure(
  pair: Pair,
  before: Motion[],
  dt: number,
  atSlot: boolean,
  crossing: boolean,
) {
  const {
    start,
    peer,
    u,
    order,
    incoming,
    leg,
    center,
    diameter,
    radius,
    budget,
    free,
    vx,
    vy,
    len,
  } = pair;
  // A full sidestep into a blocked slot or a file
  // pinned at the gate bounces back on the next tick.

  // A synchronized rank still needs the sidestep if
  // its entry is outside its line of march.
  const approach =
    crossing &&
    leg.laneHalfWidth &&
    free &&
    (!order.pace ||
      Math.abs((leg.x - start.x) * vy - (leg.y - start.y) * vx) <= radius * len)
      ? distance(start, leg)
      : 0;
  // On a shared approach the next bend is still
  // in our line of march. Keep the full escape step
  // if an incoming rider can cover both strides.
  const approachPace =
    crossing &&
    !atSlot &&
    leg.pace &&
    !leg.laneHalfWidth &&
    u.path[1] !== order &&
    peer.budget <= budget + leg.pace * dt &&
    obstructs(leg, start, order, radius)
      ? leg.pace
      : undefined;
  let pinned = false,
    flanked = false;
  if (
    crossing &&
    (atSlot
      ? u.path.length === 1 &&
        len < diameter &&
        sameCenter(incoming, center) &&
        distance(order, incoming) < 2 * diameter
      : approach > diameter ||
        approachPace ||
        (u.path[1] === order &&
          leg.pace &&
          !leg.laneHalfWidth &&
          leg.pace < u.speed))
  ) {
    const step =
      approach && leg.pace ? Math.min(budget, leg.pace * dt) : budget;
    let ahead = false,
      behind = false;
    for (const b of before) {
      const entry = b.goal;
      if (
        b === start ||
        !entry?.pace ||
        entry.destination ||
        distance(b, start) >= diameter + step
      )
        continue;
      const side = (b.x - start.x) * vy > (b.y - start.y) * vx;
      if (atSlot) pinned = side && distance(b, order) < diameter;
      else if (approachPace) {
        // Yield when closing on a leader on our flank.
        pinned =
          side &&
          entry.pace < approachPace &&
          entry.x === leg.x &&
          entry.y === leg.y &&
          sameCenter(b.order, center) &&
          distance(b, entry) + radius < distance(start, leg);
      } else if (entry.laneHalfWidth && sameCenter(b.order, center)) {
        if (approach && order.pace) {
          // Keep a synchronized file moving unless its
          // leader is entering the post from the side.
          // A sidestep into that flank bounces straight back.
          flanked =
            side &&
            entry.x === leg.x &&
            entry.y === leg.y &&
            distance(b, entry) <= diameter + b.budget &&
            distance(b, entry) + radius < approach &&
            (b.x - start.x) * (leg.y - start.y) -
              (b.y - start.y) * (leg.x - start.x) >
              radius * approach;
          if (flanked) break;
        } else if (approach) {
          // Independent arrivals yield to a teammate
          // covering a different entry and a radius ahead.
          const remaining = distance(b, entry);
          pinned =
            side &&
            distance(entry, leg) >= diameter &&
            remaining < diameter &&
            remaining + radius < approach &&
            distance(b, leg) < approach;
        } else {
          if (!obstructs(b, start, leg, diameter)) behind = true;
          else if (side) ahead = true;
          pinned = ahead && behind;
        }
      }
      if (pinned) break;
    }
  }

  return flanked ? "flanked" : pinned ? "pinned" : "free";
}

function heldByRank(
  pair: Pair,
  before: Motion[],
  atSlot: boolean,
  unpaced: boolean,
  remaining: number,
  dt: number,
) {
  const {
    start,
    peer,
    u,
    other,
    leg,
    order,
    incoming,
    center,
    diameter,
    radius,
    budget,
    free,
    vx,
    vy,
    len,
    dx,
    dy,
  } = pair;
  let pinned = false;
  // Avoid a second full sidestep back into a body
  // already pushing from that side. At the exit, the
  // contacts must straddle our route with no room to
  // pass, either in the same lane or across ranks.
  const prior = start.laneContact;
  if (
    free &&
    prior &&
    u.path.length > 1 &&
    other.path.length > 1 &&
    order.contactPace &&
    incoming.contactPace
  ) {
    if (
      atSlot &&
      peer.goal?.laneHalfWidth &&
      ((prior.goal?.x === peer.goal.x && prior.goal.y === peer.goal.y) ||
        sameCenter(prior.goal, center))
    ) {
      const px = prior.x - start.x,
        py = prior.y - start.y;
      const qx = peer.x - start.x,
        qy = peer.y - start.y;
      if (px * qx + py * qy > 0 && px * vy > py * vx && qx * vy < qy * vx)
        pinned = true;
    } else if (
      leg.laneHalfWidth &&
      peer.goal === incoming &&
      distance(start, leg) > diameter &&
      distance(prior, leg) < diameter
    ) {
      pinned = true;
    }
  }
  if (
    atSlot &&
    peer.goal?.laneHalfWidth &&
    distance(start, peer) <= diameter + 1e-6
  )
    start.laneContact = peer;
  // A correction can carry us across the turn radius.
  // Don't shove into a third body, then shove again
  // when that body pushes back in the same pass.
  if (
    unpaced &&
    atSlot &&
    u.path.length > 1 &&
    peer.goal === incoming &&
    sameCenter(incoming, center)
  ) {
    if (start.crowded && free && len >= diameter) start.squeezed = true;
    // Keep the escape step if we cover the other turn.
    // Limit a second push along an existing slide.
    if (
      len < diameter &&
      ((start.crowded && len < radius + budget * 2) ||
        (distance(start, incoming) > diameter && vy * dx > vx * dy))
    ) {
      const side = {
        x: start.x + dx + (vy / len) * budget,
        y: start.y + dy - (vx / len) * budget,
      };
      if (
        before.some(
          (n) => n !== start && n !== peer && distance(n, side) < diameter,
        )
      )
        start.squeezed = true;
    }
    if (start.squeezed) pinned = true;
  }
  // A passing body covers the slot and a teammate
  // blocks the sidestep across our line of approach.
  if (
    atSlot &&
    !free &&
    len >= diameter &&
    !sameCenter(incoming, center) &&
    (peer.x - start.x) * vy < (peer.y - start.y) * vx &&
    before.some(
      (b) =>
        b !== start &&
        sameCenter(b.order, center) &&
        (b.x - start.x) * vy > (b.y - start.y) * vx &&
        distance(start, b) < diameter + budget &&
        (distance(start, b) <= diameter + 1e-6 ||
          distance(b, order) < diameter),
    )
  )
    pinned = true;
  // Keep following a detour around an occupied slot
  // when a full sidestep would undo the bend.
  if (
    unpaced &&
    !atSlot &&
    peer.goal === incoming &&
    remaining < radius &&
    sameCenter(incoming, center) &&
    distance(start, incoming) < diameter &&
    (leg.x - start.x) * vy < (leg.y - start.y) * vx
  )
    pinned = true;
  // The oncoming file can cover both actors' strides.
  if (
    atSlot &&
    order.contactPace &&
    incoming.contactPace &&
    peer.goal?.pace &&
    !peer.goal.contactPace &&
    !peer.goal.laneHalfWidth &&
    peer.budget > budget + peer.goal.pace * dt
  )
    pinned = true;

  return pinned;
}
