<img src="docs/banner.png" width="100%" alt="rts-movement · Controls, selection, and scale for your RTS.">

**[Play the training rooms](https://rts-movement.pages.dev/)**

Age of Empires II: DE–style controls and movement for your own RTS. Written in TypeScript with zero runtime dependencies.

![Swordsmen and knights stir, march and come to a stop](docs/march.gif)

**[Download Play.html](Play.html?raw=1)** · [Controls](docs/guide.md#keyboard) · [Demo source](demo/play.js)

Open the downloaded file in a desktop browser. Everything runs offline.

## Try it

Drag a box around the squad. Units turn gold as the box reaches them and green when you release. Right-click to move. Hold Shift to queue another destination.

![Shift-drag, save cavalry and infantry groups, queue waypoints and change formations](docs/controls.gif)

- **Double-click** a knight to select the cavalry in view.
- **Ctrl + 1** saves a group. Tap **1** twice to find it.
- **Comma** jumps to the next idle unit. **Alt + P** marks them all.
- **Middle-drag** or **right-drag** to pan. Scroll to zoom. **Space** centers your selection.

Open **Controls → View** to adjust arrow and edge speed or widen the edge zone. Use **Keyboard** to remap the keys. The demo includes 107 shortcuts checked against the Definitive Edition defaults.

## Watch a crowded crossing

[Follow unit 37 through a queued turn](https://rts-movement.pages.dev/?gate=40051&unit=37&tick=944) or [watch 45 units cross in opposite directions](https://rts-movement.pages.dev/?gate=50005). Click a unit to follow it. Press **Space** to play or pause and **←** or **→** to step one simulation tick. Hold **Shift** to step a second.

The same replays work offline. Append `?gate=50005` to the open file’s address. The [replay guide](docs/guide.md#replay-a-crossing) explains how to inspect a specific unit and reproduce a crossing from the command line.

## Move a squad

From this checkout, run `bun install`. Save this as `march.ts` and run `bun march.ts`.

```ts
import { Field } from "rts-movement"

const field = new Field(17, 14, [])
const squad = [1, 2, 3].map(id => ({
  id, x: -5, y: id, speed: 4, heading: 0, path: []
}))

field.order(squad, { x: 6, y: 0 }, "line")
for (let i = 0; i < 180; i++) field.step(squad, 1 / 60)
console.log(squad)
```

To queue another destination, call `field.order(squad, { x: 6, y: 5 }, "line", true)` before stepping. Keep the full path when saving a game. Its endpoints identify player orders, and intermediate steps carry movement state.

For close combat, use `field.approach(unit, target, reach, neighbors)` to find a route to a free spot around a target. Assign the returned path to the unit and call `field.step(squad, 1 / 60, true)`. The last argument keeps resting units in place and lets moving units slide past one another within their speed budget.

Already have a simulation? Use `Camera`, `RTSController` and `bindControls` to turn mouse and keyboard input into orders. [The training yard](demo/play.js) shows how to connect them to a renderer.

Run `bun run build` to rebuild the demo and `bun run check` to exercise the built library in all three rooms.

## Schedule a crowded gate

For dense groups with hard contacts, use `scheduleMarch` from `rts-movement`. Pass both directions together. The planner fills the far side of each formation first and reserves each moving segment at a fixed tick rate. The regular `field.order` and soft separation remain the default for the training yard.

```ts
import { scheduleMarch } from "rts-movement"

const dt = 1 / 60
const accepted = scheduleMarch(field, [
  { units: eastbound, at: { x: 13, y: 0 }, form: "block" },
  { units: westbound, at: { x: -13, y: 0 }, form: "block" },
], { dt, stationary: guards, maxTicks: 6000 })

// In the simulation loop, run once per fixed tick.
field.step([...eastbound, ...westbound, ...guards], dt, true)
```

On success, each unit carries its route, pace and optional `waitTicks` in its ordinary path. Save the units as JSON and resume with the same terrain, speeds, tick duration and stationary bodies. Planning is synchronous and can be expensive for large groups. Run it once per order, outside the render loop.

On failure, `accepted` is false and all previous orders stay in place. There is no automatic fallback. The planner conservatively reserves square clearance around stationary bodies, waits and final slots. Blocked exits, overlapping starts or destinations, duplicate IDs, immobile actors and routes outside the time budget can prevent a schedule. A different departure order may be feasible. The defaults are a 60 Hz step and a 3,600-tick limit.

To replace a march, submit its groups again from their current positions. A stopped unit needs an empty `path`. To cancel the entire march, clear every participating path, including pending departures. When a unit stops early, a new actor enters the corridor or terrain changes, replan the remaining groups with the new stationary positions. New movement and appended orders have no reservations in the previous schedule.

## Movement report

Install Chromium with `bunx playwright install chromium`. Run `bun run parity` to exercise the TypeScript sources and the offline [Play.html](Play.html) in a fresh browser profile. Rebuild the page with `bun run build` after changing its sources. The command writes `output/parity.json` or the path in `RTS_REPORT`. A failed check or unavailable browser leaves the report available and exits with a nonzero status.

The report covers 1,988 fixed crossing layouts across four suites, plus selected generated cases and a formation sweep. To inspect one crowded crossing without running the full report, use `bun research/gate-sweep.mjs --columns --case=50005 --facing`. See [crossing measurements](research/GATES.md) for the arrival, overlap and turning criteria.

The browser checks use mouse, keyboard and emulated touch input. They check visible highlight colors, individual minimap markers, selected and idle counts, viewport changes and goal completion. The wheel comparison also sends line and page events to the canvas. Use the [paint timing probe](research/PAINT.md) to measure when selection and orders become visible. The [measurement plan](research/PIPELINE.md) and [player trials](research/PLAYTEST.md) cover broader comparisons.

To compare shortcut defaults separately, run `RTS_KEYS_REPORT=output/keys.json bun verify-keys.mjs < /path/to/hotkeys.json`. Only counts go into the shortcut report.

For fixed simulation ticks, saved games and replays, see [rts-base](https://github.com/dukeeagle/rts-base).

Inspired by [cs-movement](https://cs-movement.unsurf.sh/).
