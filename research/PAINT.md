# When does a player see the order?

Run this probe from an rts-movement checkout with Bun, the locked Playwright dependencies and desktop Chrome. It opens an isolated headless browser on the existing Play.html. It never rebuilds the game, launches a server, edits the page source, pauses the browser clock or updates parity status.

```sh
nice -n 17 bun research/paint.mjs --channel chrome --label local --out output/paint-local
```

Add `--alternate` on both machines for the second camera position, zoom, gesture and destination. The unit formations stay the same. The verifier requires matching layouts and reports long observation windows, including trials where the final sample came after the marker expired.

Choose a new output directory for each run. The default smoke run takes two samples per room with capture enabled and two without. Each room also gets a warmup and a paused control. To rerun only the 200-unit room, add `--rooms 200`. Use `--file PATH` for another copy of the same standalone page.

## Read the evidence

* `receipt.json` has the device, renderer, browser, artifact hashes, trial order, paired summaries, and failed or skipped IDs. `observations.jsonl` has all input edges, timing witnesses, individual minimap counts and pixel scores. Key PNGs for the first measured capture and paused control in each room are indexed by trial ID and frame number.
* Input comes from Playwright mouse gestures. Chromium reports these pointer events as trusted. Time starts at the browser event timestamp, including the queue before our first listener. The OS input path, mouse hardware, scanout and display response are outside this measurement.
* A held pointer move should produce gold preview graphics. Left release should produce mint selection. Each requires at least two matching stage pixels per unit in aggregate **and every original unit's expected minimap color at its own starting position** in the same composite. The test separately verifies the minimap backing pixels and the displayed count after selection.
* Right release should add at least twelve blue pixels near the target relative to the selected image. Existing blue zone letters do not count. First detectable motion requires the selected minimap centroid to move right at least 0.08 CSS pixels and at least one newly lit stage pixel per unit in aggregate. These are squad-level witnesses. They do not time the slowest unit or final arrival. The paused control uses F3 and must still show the order marker while remaining stationary.
* The primary observations use Chrome's screencast PNGs sorted by their monotonic frame timestamps. The frame time in document milliseconds is `1000 × (monotonicTimestamp − NavigationStart)`. Each trial checks this alignment against the document load event and verifies that the navigation did not change. Wall timestamps serve as independent checks. Receipt time on the host may be many frames later or out of order. Compare `timing.*.swapMs` to `frameDeliveryMs`. A DOM mutation, an animation callback or a canvas read alone never counts as visible feedback.
* `sampleWindowMs` is the span from the last sampled negative or input edge, whichever is later, to the first sampled positive. A static surface may produce no further negative frame. In that case the window can span the entire observed latency. Unsampled transients are unknown. `skew` checks browser wall time against the document clock at both ends of each gesture. `clockDriftMs` checks variation in the wall-to-monotonic offset of CDP frames when available. RAF gaps indicate callback cadence alone.
* `pressToAcknowledgementMs` includes the deliberate right-button hold. Use release for the response to the committed order. Timings from the uncaptured arm quantify the observer's effect on the HUD callback and main-thread work only. `taskThroughStop` covers setup, the gesture, cleanup and the next stop command. No claim about GPU cost or physical presentation follows from those counters.

## Two-device run

1. Freeze the page and scripts. Check SHA-256, Bun and Playwright versions, Chrome build, power mode, hardware acceleration and viewport on each device. Record one desktop and a genuinely slower, physically separate target. Keep background activity low. Use the same priority for both. Do not substitute a resized desktop or artificial slowdown for the second device.
2. On each device run the command below with a distinct label and fresh output directory. The ten blocks alternate capture-off then capture-on and the reverse. Every arm gets ten gestures per block in each of the original 60, 120 and 200 unit rooms. Compare by room and device. For a build comparison, separately alternate the two candidate builds while retaining the same observers and controls.

```sh
nice -n 17 bun research/paint.mjs --channel chrome --label desktop --blocks 10 --rounds 10 --out output/paint-desktop
```

3. Keep warmups separate. Inspect misses, dropped samples and the paused controls before interpreting medians or nearest-rank p95. A failed run preserves the evidence. An invalidated source hash or missing response blocks a passing result. Compare paired means for the same completed inputs. Never report unobserved physical refreshes as measured dropped frames.
4. Verify both directories against the frozen page with `bun research/paint-report.mjs --file Play.html output/paint-desktop output/paint-second`. A missed end marker fails the run even if the initial response was prompt. Use `--diagnostic` to inspect those observations with a nonzero exit status. Preserve the raw files locally. Keep each trial with its original page and verifier revision.
5. Check a sample independently with synchronized high-speed video of real input and the physical display if using a hardware-response budget. Repeat on a fresh validated layout before generalizing. These observations do not score player familiarity and leave the two-device experiment open.

A clock sample can fail even when a frame shows the expected marker. In one two-device run, one of 600 measured pairs included a 1.1 ms clock bracket. The limit was 0.5 ms. With `--diagnostic`, the verifier retains the reason and excludes both members of the affected pair from the paired estimate. Both verification modes exit unsuccessfully when a sample fails. Keep rejected records and the original build together.

Version 4 takes two adjacent pairs of clock readings at each boundary. The original cutoff stays fixed. A first bracket wider than 0.5 ms needs a neighboring reading within that limit, a combined span no longer than 2 ms and consistent frame times. The report records how often the second reading was used. Run `bun research/paint-clock-checks.mjs` to exercise these limits.

For an older run, supply `--sources /path/to/frozen/rts-movement` to the verifier. It checks the source files and standalone page against the receipt. Supply `--file` as well if the historical page lives outside that directory.
