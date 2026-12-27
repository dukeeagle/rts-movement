# rts-base

Original proposal, December 2026. The implementation now uses two sibling packages. `rts-base` runs fixed steps, snapshots and replay. It depends on `rts-movement` for movement. The imports below describe the earlier proposal.

A pure TypeScript toolkit for original RTS games. The default experience should be a small, playable game a friend can change in an evening. Someone with a working game should be able to take just selection and camera controls.

## One repository, optional imports

Start with one package and separate entry points. Keep the existing rts-movement import working. Split releases only when two consumers actually need different release schedules.

| Proposed import | Owns | Deliberately leaves to the caller |
| --- | --- | --- |
| rts-base/controls | Camera transforms, selection, groups, hotkey resolution | Rendering, unit roster, order handling |
| rts-base/browser | DOM events, drag capture, edge scrolling | Clock, canvas, key profile |
| rts-base/movement | Formation slots, routes, separation | Map and movement rules |
| rts-base/sim | Fixed steps, ordered commands, seeded randomness, snapshots and replay | Transport, input latency, game rules |
| rts-base | A working composition with replaceable defaults | Art direction and game content |

Only the first three areas have working counterparts today. The current demo uses a local 60 Hz step, mutable paths and immediate orders. It has no network protocol or deterministic replay guarantee. Three.js is a demo dependency. Keep meshes, skeletons, sprite sheets, particles, audio and the HUD outside the simulation package.

## The boundary worth keeping

Inputs create orders with stable entity IDs. A game decides how and when to execute the orders. The renderer reads world positions and derives motion from distance travelled. Its frame rate, camera, selection highlights and animation randomness must never affect authoritative state.

Keep game-specific rules together in a game folder. A medieval economy and a space logistics game can share order handling without sharing a definition of a worker, attack or resource. Add production and combat to the toolkit when two playable examples show which rules are actually shared.

## First acceptance test

1. Keep the current training yard playable using its existing controls and models.
2. Run the same movement orders in Node without a DOM or GPU. Record the initial roster, map, step size, orders and sequence. Compare per-step positions and queues against a browser run at several display rates.
3. Build a tiny second example with a different camera and order handler. Verify it can use the controls alone, without importing the movement solver or Three.js.
4. Only then try two peers replaying the same scheduled orders and report the first divergent step. Measure latency separately.

For performance, keep the 200-unit selected march as a repeatable workload. Check frame intervals, time in callbacks, draw calls and idle redraws. A 60 Hz display can conceal changes in CPU cost.

## First headless measurement

Run `npm run build && node bench-headless.mjs 1 6` from the project root. Each Node worker runs independent episodes. After five warmups it repeatedly spawns a squad, plans the room orders, steps movement until all paths finish and checks the goals. Three windows of at least 800 ms each include reset and goal checks. Worker startup is excluded. A tick advances one entire world by 1/60 second.

On this M5 Max with Node 24.23.0, the medians in ticks per wall second were

| Room | One worker | Six workers combined |
| --- | ---: | ---: |
| 60 units | 197,389 | 1,094,070 |
| 120 units, gate | 32,811 | 172,507 |
| 200 units, split | 19,806 | 105,520 |

The rooms have different geometry and orders. These timings cover movement only. A learning environment should measure observations, legal action masks, rewards, resets, batched inference and data transfer, and report decisions per second as well as world ticks. A decision every six ticks would put the 200-unit run at about 17,587 decisions/s before those costs.

For a native experiment, first profile the cost of pairwise separation and route planning. Replace one measured bottleneck at a time. Feed the same initial state and orders to both implementations and compare each step. Keep the browser and training simulator on the same rules.
