import { test } from "node:test";
import assert from "node:assert/strict";
import { Field } from "../src/movement.ts";
import { previewOrders, routeGroups } from "./routes.js";

const field = new Field(8, 8, [{ x: 0, y: 0, w: 1, h: 2 }]);
const actors = [1, 2, 3].map(id => ({ id, x: -4, y: id - 2, speed: 3, path: [] }));
const ids = actors.map(a => a.id);
const order = (x, y, queue = false) => ({ kind: "move", ids, to: {x, y}, queue });
const routes = units => [...routeGroups(units, new Set(ids))];

test("Paused formation preview matches the planner through a detour", () => {
  const orders = [order(4, 0), order(4, -4, true)];
  const plan = previewOrders(field, actors, orders);
  const live = structuredClone(actors);
  for (const o of orders) field.order(live, o.to, "block", o.queue);
  for (const actor of plan) for (const pt of actor.path) delete pt.pending;
  assert.deepEqual(plan, live);
  assert.equal(routes(plan).length, 1);
  assert.deepEqual(routes(plan)[0].stops.map(p => p.destination), orders.map(o => o.to));
  assert(routes(plan)[0].path.length > 2);
  assert(actors.every(a => !a.path.length));
});

test("Invalid destinations, replacement, stop and sheep orders", () => {
  const flock = actors.map(a => ({...a, herd: { claimed: true }}));
  const start = previewOrders(field, flock, [order(3, 1)]);
  assert.deepEqual(previewOrders(field, start, [order(0, 0)]), start);
  const next = previewOrders(field, start, [order(-3, 2)]);
  assert.equal(routes(next)[0].stops.length, 1);
  assert.equal(routes(next)[0].stops[0].destination.x, -3);
  assert.equal(routes(previewOrders(field, next, [{ kind: "stop", ids }])).length, 0);
  assert.equal(routes(next).length, 1);
});

test("Only an immediate target replaces the paused movement preview", () => {
  const move = order(4, 0);
  const attack = { kind: "attack", ids, target: 33 };
  const march = previewOrders(field, actors, [move]);
  assert.deepEqual(previewOrders(field, actors, [move, { ...attack, queue: true }]), march);
  assert.equal(routes(previewOrders(field, actors, [move, attack])).length, 0);
});
