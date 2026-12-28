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

Open **Controls → View** to adjust arrow and edge speed or widen the edge zone. Use **Keyboard** to remap the keys. The demo includes 106 shortcuts checked against the Definitive Edition defaults.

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

For close combat, use `field.approach(unit, target, reach, neighbors)` to find a route to a free spot around a target. Assign the returned path to the unit and call `field.step(squad, 1 / 60, true)`. The last argument keeps resting units in place and lets moving units slide past one another within their speed budget.

Already have a simulation? Use `Camera`, `RTSController` and `bindControls` to turn mouse and keyboard input into orders. [The training yard](demo/play.js) shows how to connect them to a renderer.

Run `bun run build` to rebuild the demo and `bun run check` to exercise the built library in all three rooms.

## Movement report

Install Chromium with `bunx playwright install chromium`. Run `bun run parity` to exercise the TypeScript sources and the offline [Play.html](Play.html) in a fresh browser profile. Rebuild the page with `bun run build` after changing its sources. The command writes `output/parity.json` or the path in `RTS_REPORT`. A failed check or unavailable browser leaves the report available and exits with a nonzero status.

The browser checks use mouse, keyboard and emulated touch input. They check visible highlight colors, individual minimap markers, selected and idle counts, viewport changes and goal completion. The wheel comparison also sends line and page events to the canvas. [Hardware measurements](research/PIPELINE.md) and [player trials](research/PLAYTEST.md) remain open.

To compare shortcut defaults separately, run `RTS_KEYS_REPORT=output/keys.json bun verify-keys.mjs < /path/to/hotkeys.json`. Only counts go into the shortcut report.

For fixed simulation ticks, saved games and replays, see [rts-base](https://github.com/dukeeagle/rts-base).

Inspired by [cs-movement](https://cs-movement.unsurf.sh/).
