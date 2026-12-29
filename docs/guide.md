# Training yard guide

Open [Play.html](../Play.html) in a desktop browser with WebGL 2. Everything runs locally. The three rooms use original geometry, instanced swordsmen and knights, and an orthographic camera.

| Room | Try this |
| --- | --- |
| Selection | Drag around the 60 units. Save with Ctrl+1, clear with Escape, recall with 1. Right-click the center of A. |
| Chokepoint | Ctrl+comma selects all 120. Send them through the gate. Try switching between block, line and split en route, then return to block to fit the pad. |
| Split forces | Double-click a swordsman, send the 100 swordsmen to A, then double-click a knight and send the remaining 100 to B. |

## Replay a crossing

Open [case 50005](https://rts-movement.pages.dev/?gate=50005) to watch 22 units meet 23 coming the other way. For an offline replay, open the downloaded file and append `?gate=50005` in the address bar. Remove the query to return to the training rooms.

1. Click a blue or red unit to follow it in gold. Choose **Show all** to see which ranks are waiting for space.
2. Press Space to play or pause. Drag the timeline or step with ← and →. Shift steps one second, or 60 ticks. Changing playback speed leaves the simulation step fixed.
3. Share a precise moment by adding the unit ID and tick to the address. For example, [case 40051 at tick 944](https://rts-movement.pages.dev/?gate=40051&unit=37&tick=944) starts on unit 37. The marked tick button returns to that moment.

| Crossing | Case IDs | Command option |
| --- | --- | --- |
| Standard gate | 1–1256 | Omit the suite option |
| Varied approaches | 30001–30180 | `--stress` |
| Queued turns | 40001–40072 | `--turns` |
| Crowded ranks | 50001–50480 | `--columns` |

Run `bun research/gate-sweep.mjs --turns --case=40051 --facing --json` to inspect the same layout from source. The viewer simulates each case with its bundled movement code. Rebuild with `bun run build` before comparing an edited solver to the browser. See [crossing measurements](../research/GATES.md) for generated samples and how to interpret a missed deadline.

## Keyboard

![Keyboard settings in the training yard](keyboard.png)

Open Controls or press F9. Search by command or chord, then click a primary or alternate slot and press a key. Backspace clears an occupied slot. Esc cancels capture. Conflicts require explicit reassignment. Settings save to browser local storage for this page. Some shortcuts may be intercepted by the OS or browser. On Mac, Alt means Option and Ctrl means Control.

- Comma cycles idle soldiers. Shift+comma selects all idle soldiers. Alt+P toggles pointers and a live count. Idle means no active or queued movement in this sandbox.
- Ctrl+comma selects the army. Alt+comma selects troops in view. Space centers the selection. Backspace swaps with the previous keyboard view.
- Ctrl+1 through Ctrl+0 save groups 1–10. Add Alt for 11–20. Shift appends. Ctrl+Shift centers, using F10 in place of 0 for groups 10 and 20. U removes selected troops from groups.
- F3 pauses. Numpad plus and minus change simulation speed. Alt+Shift+G toggles the grid.
- Press Alt+F and click the ground or minimap to mark a location. Escape or a right-click cancels. The training room shows the signal locally.
- Training shortcuts include A, F, Shift+R, Escape and ?. These are sandbox additions. Run `bun verify-keys.mjs < /path/to/hotkeys.json` after building to compare all 107 shared bindings with the installed definitive profile. This verifies the chords only.

Shift-click toggles one unit. Shift-drag adds a rectangle. Shift-right-click queues another destination. Double-tap a saved number to center. Shift plus a number appends to a group. The desktop dock exposes the first five of 20 groups. Z, X, C and V select line, box, staggered and flank formations and replace previous routes. G stops, Shift+R resets, F restores the view. Gold highlights show hovered units and the live box preview. Mint highlights show confirmed selections. Shift-drag keeps the current group lit and previews additions. The count includes each unit once.

Pan by dragging with the right or middle mouse button, holding / while dragging, dragging the minimap, or using arrow keys. A right drag beyond five CSS pixels cancels the move order. Hover near an edge for progressive scrolling, including during box selection. The wheel zooms around the pointer. In **Controls → View**, adjust arrow and edge speed (100% moves one screen width per second), change the edge zone (64 px by default), disable edge scrolling or turn on two-finger panning with pinch zoom. The browser saves these settings. Middle-drag always moves the map one pixel per pointer pixel. Use the Controls button for the full reference. On touch screens, drag to select and tap empty ground to move. Desktop is the primary target.

## Animation

Zoom in on the first squad, wait for a few seconds, then send it across the courtyard. The demo animates the existing instanced meshes. Leg cycles advance by distance travelled, and units ease back to rest when they stop. Only the renderer sees these poses. Orders, selection and collisions still use the simulation positions.

At rest, the scene refreshes at up to 12 Hz, or 20 Hz when zoomed in. Camera, pointer and movement updates still use the browser frame loop. Under Controls → View, clear Idle animations to stop those background redraws. The default follows the system reduced-motion preference. F3 and the Controls dialog freeze the animation clock.

## Structure

The TypeScript package has no runtime dependencies. The demo bundles Three.js, whose license is included. The core uses only gameplay geometry and ordered input.

- `Camera` projects tile coordinates into canvas-local CSS pixels and inverts them. Update width and height on resize.
- `RTSController` consumes the owned roster and emits orders. Provide stable numeric IDs and a type string for same-type selection. Keep the owned roster in a stable order.
- `bindControls` adapts pointer, wheel and key events. Supply a screen-space picker, call tick with seconds, then dispose when unmounting.
- `Field` is an optional movement model. It assigns slots, plans routes via visible obstacle corners, and applies soft separation. Call step at 60 Hz. Its axes can be rotated independently from the camera. See demo/arena.js for the inverse pair tile and ground.
- Give each selectable unit a `selectionBounds` with `halfWidth` and `height` in CSS pixels at zoom 1. Draw the sets returned by `selectionView` while dragging. It uses the same bounds as release.
- For the demo controls, use [bindSquad](../ui/controls.js) with the [key editor](../ui/keys.js). The host supplies scenario actions and translates orders into simulation commands. Both the [minimap](../ui/minimap.js) and [route overlay](../ui/routes.js) accept the host’s camera projection. Save each complete path, including the `destination` on order endpoints, wait counters and pacing. Reconstructing paths from coordinates alone loses the distinction between orders and bends and can change how a crowd resumes.
- `demo/play.js` owns the room, order handling, picker and frame loop. `demo/rooms.js` defines the obstacles, spawns and objectives.

Run `bun install`, `bun run build` and `bun run check`. The build emits ESM and declarations in dist, and refreshes Play.html. The checks exercise the three room solutions, movement boundaries, reverse selection and queued orders.

## Pacing and terrain

By default, `field.order(units, at, form)` replaces each unit’s route. Pass `true` as the fourth argument to append an order. The fifth argument requests a common arrival time, even when the units have equal speeds and different distances to cover. For example, `field.order(units, at, "block", false, true)` replaces the route and paces the group. Traffic can still delay individual units.

To change how far a unit moves during a tick, assign a `Travel` callback to `field.travel`. The budget measures the distance available at the current leg’s pace. Return the distance covered and its cost. Spend the full budget unless the unit reaches the end of the leg. This example halves movement speed across the field.

```ts
field.travel = (_from, _to, length, budget) => {
  const cost = Math.min(length * 2, budget)
  return { distance: cost / 2, cost }
}
```

The field can spend leftover time on the next leg. Restore the callback when loading a saved game because JSON only retains data.

## Calibration

This is an original practice sandbox. The inherited 96×48 projection and common group bindings are starting points. The room zoom, movement speeds, axis-aligned formations, hit radii, input timing and camera speed are design choices. The three training rooms use soft separation, so units can overlap in a crowd. Crossing replays use contact checks. For a fixed departure plan across multiple groups, see [scheduleMarch](../README.md#schedule-a-crowded-gate). The solver targets a few hundred units and rectangular obstacles. There is no combat or economy in the demo. Retail parity is unverified.

The [pipeline](../research/PIPELINE.md) describes how to score a change. The [playtest sheet](../research/PLAYTEST.md) separates subjective impressions from observable selection and movement errors. Proposed studies have not been run.

## Reading an order

Right-click to move and Shift-right-click to queue stops. The blue pennant marks the next order, and the numbered brown pennants follow in sequence. The blue line shows one central selected unit’s remaining route. A short dotted connector shows where its formation slot differs from the clicked point. Other units take their own routes and adjust as neighbors move.

![Three queued orders around the training yard walls](waypoints.jpg)
