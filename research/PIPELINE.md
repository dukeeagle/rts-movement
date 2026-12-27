# How to tell whether the controls feel right

Start with a player dragging around two units and sending both to a destination. If only one moves, **which decision first went wrong?** The adapter may have misread the drag, a renderer may have projected a center outside the box, the controller may have dropped an actor, or a host may have rejected a perfectly good order. Capture those decisions in sequence. Then run the same experiment with thousands of units.

This is a validation plan for original games using this library. The examples are proposed contracts and budgets. Only a dated run with inputs, outputs and coverage counts establishes a result.

## First experiment, scored by hand

Use a flat 800 × 600 CSS pixel viewport. Put the camera at world (0, 0), zoom 1. Freeze motion. The ground basis for this test is (+48, −24) and (+48, +24) pixels per tile. Supply owned entities in the order below.

| ID | Role | World | Expected center in canvas |
| ---: | --- | --- | --- |
| 31 | worker | (0, 0) | (400, 300) |
| 19 | base | (0.5, 0) | (424, 288) |
| 7 | unit | (1, 0) | (448, 276) |
| 9 | unit | (0, 1) | (448, 324) |

1. Press at (400, 276), move to (448, 300), release. Both mobile centers on the boundary count. The base inside the box and the unit below it stay out. Expect IDs 31 and 7, zero orders.
2. Right-click (496, 300). Expect exactly one move with actors `[31, 7]`, queue false, destination (1, 1). Check the array at dispatch, before any host processing.
3. Shift-click the center of 31. Expect only 7 selected. Shift-right-click (496, 252). Expect a second move with `[7]`, queue true, destination (2, 0). Check that the first order still contains both actors.
4. Start fresh. Reverse the drag for the same result. Then move just the right edge to 447. Only 31 should remain. A comparator that checks counts alone misses a swap of 31 for 7.

Run this first through `Camera` and `RTSController` with a recording order callback. Then drive real browser events through the mounted `bindControls` adapter and the host's actual picker. Repeat with the canvas offset in its parent, at device pixel ratios 1 and 2. Use the same CSS coordinates in every run. Score the displayed highlights too. A correct callback can coexist with a stale highlight.

**Prove the test works.** In a disposable run, change inclusive boundaries to exclusive. The first failure should be the release in step 1. Separately reverse the outgoing actors. Only step 2 should fail first. Save these short failures with the passing trace.

## One fixture, several independent observations

Extend the package's check runner. Keep the fixture reader, recorder and comparator independent of the renderer. A host adapter supplies its view, picker, order sink and frame observations. The core needs no drawing dependency. Use the following proposed files per case.

| File | Contents |
| --- | --- |
| `scene.json` | Schema version, case ID, units, ownership, stable enumeration order, obstacles if any, initial selection/groups/mode, viewport, camera, projection, control profile, pick policy, clock and seed. Store generated coordinates for cross-engine runs. |
| `inputs.jsonl` | One event per line, with sequence number and monotonic time. Include button, pointer ID, CSS coordinates, modifiers, key/code/repeat, wheel delta and mode, focus, cancel, resize, explicit ticks and scripted host changes as applicable. Record edges and intermediate moves. |
| `expected.jsonl` | Independently specified checkpoints, units, precision, allowed uncertainty and the reason for each expectation. Keep this out of the running host. |
| `observed.jsonl` | Raw and canvas-local coordinates, gesture classification, hit ID, camera, selected IDs, group and mode changes, emitted orders, host response and visible frame ID. Record trajectories separately when a host moves units. |
| `receipt.json` | Command, versions and content hashes of code, fixtures, settings, comparison rules and results, platform, renderer, time source, run order, requested/completed cases, exclusions and first failure. |

A small input excerpt for the first box, in canvas-local CSS pixels and milliseconds:

```jsonl
{"seq":1,"ms":0,"type":"pointerdown","pointerId":1,"button":0,"buttons":1,"x":400,"y":276}
{"seq":2,"ms":16,"type":"pointermove","pointerId":1,"buttons":1,"x":448,"y":300}
{"seq":3,"ms":32,"type":"pointerup","pointerId":1,"button":0,"buttons":0,"x":448,"y":300}
```

Define omitted modifiers as false. For equal times, sequence wins. Record wall time, simulation ticks and presentation separately. Mark any unobservable field unknown. A screen recording can show a selection count without resolving identities. An order can reveal the actors without revealing the gesture.

Run from the declared start state with no corrections. Compare after each event and tick, then after the corresponding displayed frame. Preserve at least the preceding gesture, first differing field, expected and actual values, and following response. Reduce a failure by deleting unrelated events while retaining the same first discrepancy. Verify that a short replay and the same prefix of the long run agree. Restoring a later state helps diagnose a defect. Only the full uninterrupted rerun can close it.

## Paired experiments

Change one named factor per pair. Keep the scene, event schedule, settings, observer and starting state fixed otherwise. Repeat the baseline against itself first. Freeze the decision rule before looking at the held-out scene. A deliberate fault should fail for the predicted reason.

### Camera and zoom

* Place three known, non-collinear landmarks and a fourth check point. Measure their displayed centers before moving. Fit screen scale and orientation from the first three and predict the fourth. A projection followed by its own inverse can hide a shared scale error.
* From rest, hold right for 500 ms, add down for 500 ms, then release both for 500 ms. Compare with an all-horizontal run. At unit zoom and 1,410 projected units per second per axis, the second interval gives 705 pixels of travel on each axis. A constant diagonal speed gives about 499 each. Landmarks move opposite the camera. Measure startup, steady rate, first stationary frame and residual drift. Repeat with edge hover in place of keys, then vary zoom and tick partition separately.
* Wheel once over a landmark one quarter of the viewport from center. Measure anchor drift and scale separately. Pair opposite wheel directions away from clamps, then test clamp saturation. Compare equivalent pixel, line and page deltas under the declared conversion. Repeat after resize. Force a center-anchored zoom as a negative control.
* Put the pointer inside, on and outside the edge band. Pair ordinary hover with drag, pointer leave, loss of focus and teardown. Check the next tick and next input for stuck motion. Keep map limits far away until a separate bounds case.

### Selection at army scale

* Sweep 4, 5 and 6 CSS pixels of movement, a 3–4–5 diagonal, then a drag that crosses the threshold and returns. Arrange a hit target and a second enclosed center so a click and a box have different outcomes. Repeat with reversed corners, Shift held on press versus release, cancel, blur and a release outside the canvas. Require zero accidental orders.
* Make two sprites overlap with different depths. Then tie depth and vary draw order. Write down whether the host picks frontmost geometry, silhouette or ground center and how it resolves ties. Compare click winner and box membership separately. Exercise hostile, hidden, removed and non-mobile entities under the declared ownership and visibility policy.
* Generate a sparse field and a dense clump with the same roster. Run 60, 120 and 200 entities first. Reserve 1,024 and 10,000 for isolated query stress, with movement paused. Select none, one, a thin strip, half and all eligible actors. Include coincident centers and entities on each edge. Move one across a cell boundary, despawn another, change ownership and repeat without reloading.
* Double-click a worker with matching units just inside, exactly on and just outside the viewport. Include a different role with the same type and a different type with the same role. Sweep the interval between releases across 309, 310 and 311 ms. Repeat with Shift, a different second ID, an intervening drag and blur. Score both releases and the next order. Keep this separate from group focus timing.
* Compare any indexed query with a slow, independently written full scan. Use explicit min/max bounds, the agreed eligibility predicate and the host's stable order. Check missing, extra, duplicate and reordered IDs separately. Never sort both actor lists to hide order loss. Deliberately leave one index cell stale and require the crossing case to identify that actor.
* Render one frozen scene with simple 2D marks and an orthographic 3D host. Compare projected anchors against independent screen measurements before comparing identical gestures. Vary render resolution independently of CSS size. For perspective or uneven terrain, share world landmarks and intended actors, then author a separate screen trace per view using the host's geometry. A hidden unit under a different visibility policy is a separate case.

### Groups, modes and orders

* Save A to group 1, select B, press Shift+1. Inspect selection immediately. Clear, recall 1, inspect again. Appending B to the group and adding A to the selection predict different pairs of outcomes. Remove A and repeat. Sweep double taps at 299, 300 and 301 ms under a 300 ms profile, then insert an unrelated key. Measure selection and camera focus separately.
* Use the same key with a base selected, a worker selected, both selected and neither selected. Trace normal → build → placement, Escape, right-click cancel, Shift placement and a rejected site. Check consumed keys, exact order count and mode after every event. The host decides site validity. Record its rejection separately from the build request.
* Issue a move, queue a second destination, change selection, then stop. Compare ordered actors, kind, queue flag, target and dispatch time. Repeat with no eligible actors, a repeated keydown and a focused text field. Flip only the queue bit in a negative run. Matching final positions cannot rescue an incorrect command.

### Formation and arrival

Keep this stage optional for hosts that execute movement. A move request alone establishes nothing about formation quality.

1. Replay one move through `Field.order` using `block` then `line`, then compare `block` with `split`. Freeze radii, speeds, headings, target and timeout. Step at 60 Hz. Repeat one formation on open ground, between two walls and near a boundary with clipped ranks. At a sealed wall or invalid destination check the return value and verify that rejection leaves every existing path intact. Queue another valid order and verify the previous path remains a prefix. Repeat with mixed speeds and a mid-march retarget.
2. Record the planned endpoint per actor before the first step, then world centers by ID at fixed simulation ticks. Check each swept segment against independently expanded walls. Include an exact corner graze and a segment that clearly enters the wall. Score actor coverage, duplicate slots, time to first motion, median and last arrival, maximum overlap depth, time spent overlapping, distance traveled, crossings and heading reversals. Define arrival beforehand, for example within half a unit radius of the assigned slot for ten consecutive ticks. Report unarrived actors and timeouts alongside successful times. Without observable slots, score destination spread and progress instead.
3. Mirror the scene, then permute host enumeration with IDs fixed. Check the declared tie policy and compare distributions where equally good assignments exist. Inject a duplicate slot and a stalled actor separately. Require both defects to surface even when the centroid reaches the target.
4. Finally replay the actual gesture through the complete host. Compare the order before comparing paths. A direct order test bypasses camera, input and selection.

## How fast, and how familiar?

Use the same selectable roster, matching result and drawing workload for both builds. Measure separately on a named desktop and a slower target. Alternate AB and BA in ten blocks of ten gestures per variant after warmup. Keep cold starts separate. Capture pointer release to first correct visible highlight, right-button press to acknowledgement, then to first motion and final arrival. Break down queue delay, controller work, host planning, draw submission and presentation. A callback before paint is only a submission estimate. Verify a sample with synchronized video or presentation tracing.

Report median, p95, missed frames, main-thread work through the next input, memory after repeated setup/disposal and misclicks. For 200 units at 60 Hz, try a p95 of two refresh intervals from release to correct highlight. Treat it as a proposed budget until measured. If a scan takes 2 ms of a 24 ms mean interaction, a predicted 1 ms replacement gives a 23 ms mean before measurement. Check the full interaction before adding an index. Include maintenance while units move. Keep dropped and timed-out gestures in the report.

For familiarity, have experienced players try two unlabeled profiles on matched original maps in counterbalanced order. Give each a practice round. Ask them to isolate workers in a crowd, add a second squad, recall and center it, queue a route through a gap, then interrupt it. Hold art and frame rate fixed. Record first-try success, wrong actors, corrective clicks, time to the intended order and individual preference. Ask where control felt lost before showing the traces. Use a small pilot to find mistakes. Reserve fresh players and layouts to check the chosen profile. Report counts and paired differences per player. Hundreds of clicks by one player are still one player's evidence.

## What can ship together

| Stage | Evidence needed before making the claim |
| --- | --- |
| Core rules | Hand fixture and boundary cases pass from a fresh start. Exact discrete states and ordered commands. For this flat fixture, use at most 0.000001 tile of target error. The intentional faults fail at the expected event. |
| Browser integration | Real gestures reach the intended order through each named renderer. Zero missing, extra or duplicate actors across 60, 120 and 200. For equivalent flat views, at most one CSS pixel of displayed anchor error. Score eligibility exactly, even near boundaries. |
| Movement | Each reachable case finishes within its declared timeout with valid distinct endpoints and no wall penetration. Reject impossible requests without partial updates. Report temporary separation errors independently. |
| Responsiveness | Publish latency and work per hardware, renderer and workload, including overhead and uncertainty. Repeat on a second, previously unused layout. Restrict any budget claim to passing configurations. |
| Familiarity | Provide the player task results, competing profile and exclusions. Keep adjustable preferences where the evidence splits. |

For every stage distinguish passed, failed, missing and stale. Record attempted, scored, dropped, reset and aborted counts. A missing required observation blocks that claim. Keep prior receipts and supersede a pass after a failure or relevant change. Never pool these rows into a single percentage.

## Evidence boundaries and reuse

**Public package and tests.** Publish original scenes, small synthetic event streams, independent expectations, the runner, negative controls and anonymized aggregate results. Make the first four-unit example runnable without an account, installed game, research checkout or private recordings. Keep test tooling out of the runtime. Check the package file list before release.

**Local research.** Retain raw recordings, player identifiers, installation files, replay data, symbol tables and build-specific material outside the public tree. If private observations are available, log the exact build, platform, settings, input source, display scale and clock uncertainty. Use only observable interactions to propose a question. Recreate the question in an original scene and decide the library's behavior explicitly. Never use private captures as public golden files.

The earlier camera analysis in `rts-controls/ORACLE.md` found that independent axes fit sustained diagonal movement in one recording much better than in another. Unknown inputs, zoom and simulation speed limit how far that travels. A key binding identifies a chord. Only an observed response tells us what happened. The Mac and Windows comparison in `rts-controls/proof/symbols/README.md` suggests settings to vary. Shared names and static numbers cannot establish camera feel, dispatch order or a default magnification. Measure each platform independently. For the library itself replay the same stored scene in Chromium, Firefox and WebKit, pinning OS, engine version, device scale and refresh rate. Distinguish exact state agreement from visually close projections.

Useful precedents for the harness, all optional reading:

* The [cs-movement comparison notes](https://github.com/8liam/cs-movement/pull/13) motivate small paired tests before long runs. Its [world tests](https://github.com/8liam/cs-movement/blob/3ad7fec/src/physics/World/World.test.ts) motivate exhaustive scans beside an optimization. Its [replay work](https://github.com/8liam/cs-movement/pull/18) motivates freezing scene construction as well as inputs. A public replay can establish repeatability even when an author's private comparison cannot be rerun.
* In the separate `aoe2-codex` checkout, `docs/behavior-loop.md` distinguishes a helper from a full scenario. `tools/ui_harness/compare.py` validates capture identity and missing observations. `scripts/dual_fixture_acceptance.py` freezes paired controls. `scripts/verify_oracle_blind_prefix_invariance.sh` checks short and long prefixes. `scripts/score_entity_path_turns.py` measures changes in observed direction. Reuse these experimental designs with this library's own data. The existing tools expect different report formats.
