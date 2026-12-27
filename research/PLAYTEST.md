# RTS Movement Playtest: "Does the army listen?"

**2-4 players, about 35 min each, plus one observer.** This finds repeatable problems; the sample is too small for statistics or population claims. These are proposed trials. The three training rooms provide baseline selection, routing and split tasks. Decoys, opposing traffic, variant switching and observer logging still need dedicated fixtures.

## Setup

- Use the same machine, mouse, browser, window size, zoom and unit speed for everyone. Record all of them, plus build and map seed.
- Give 3 minutes of free play, then one unscored practice per path. Don't explain expected unit behavior.
- Label movement variants **X/Y**. Half the players start with X. If only one variant exists, repeat it as X and Y to measure noise.
- Run A-D at **60, 120 and 200 units** in shuffled order, once per variant (24 trials). Cap trials at 45 s and rest halfway.

## Challenge paths

| Path | Task | What it exposes |
|---|---|---|
| **A. Scoop** | Box-select the marked army beside 20 decoys. Save with Ctrl+1, clear, recall with 1. | Edge misses, accidental extras, group trust |
| **B. River** | Move through three wide gates, issuing each order before the army stops. Reverse once on a cue. | Flow, turning, stragglers, order timing |
| **C. Needle** | Cross an opening 4 unit-widths wide. Repeat with 20 units coming the other way. | Jams, oscillation, unfair waiting |
| **D. Crowd click** | On cue, click one marked unit in an overlapping cluster, then right-click a ground marker beside another unit. | Wrong picks, accidental drags, unclear feedback |

**Boundary check, observer only:** script drags of 4, 5 and 6 px, and double-taps at 250, 299, 300 and 350 ms. In the current code, a drag begins *above* 5 px and a double-tap focuses *below* 300 ms.

## Record pairs, not just clips

Give every input an ID and use one monotonic clock. Save screen video with a visible trial ID and frame counter.

| Input | Observed output |
|---|---|
| Raw down/move/up/key, timestamp, position, modifiers | First frame showing a response |
| Intended target, from the task card | Actual selected or ordered IDs |
| Camera, zoom, mode, prior selection | Pick candidates and winner |
| Order ID, destination, queue flag | Per-tick unit position, velocity and state |

Log ignored inputs too, and mark "no response" explicitly. Selection and right-click orders resolve on **release**. Measure the first illuminated box preview separately from confirmed selection. Right drags above five pixels pan the camera and issue no order.

## Measurements

- **Selection errors:** missed targets ÷ intended targets, and extras ÷ selected units. Report them separately.
- **Response time:** relevant input edge to first frame with the correct visible response. Report median and worst case. Video precision is limited to one frame.
- **Correction:** a repeated or reversed action within 2 s that serves the same task. The observer confirms intent.
- **Arrival spread:** time between the 10th and 90th percentile unit reaching the goal zone.
- **Flow ratio:** time for 90% to arrive ÷ the same units' unobstructed travel time. Compare only equal group sizes and paths.
- **Choke throughput:** unique units fully crossing the exit line per second, between the 10th and 90th percentile crossings.
- **Stuck candidate:** an unarrived unit with an active order makes less than half a unit-width of path progress in 2 s. In C, count orderly queuing separately.
- **Ambiguous click:** two or more pick candidates under the pointer. Wrong-pick rate = wrong winners ÷ ambiguous clicks.

After each trial, ask for a 1-5 rating: **"The army did what I meant."** Then ask: **"What surprised you?"** Avoid "Did it feel laggy?", which plants the answer.

## False-positive controls

| It looks like... | Rule this out first |
|---|---|
| Bad pathfinding | Replay the order with one unit, then with no obstacles |
| Input lag | Check frame time and whether the input was logged; repeat in an empty scene |
| Wrong selection | Compare the task card's IDs, draw order and release position |
| Broken box edge | Boxes test each unit's projected **ground point**, not its artwork. This may be a visual mismatch |
| Jam | Confirm the gap physically fits the unit and the exit is not blocked |
| Better variant | Compare order effects and X/X noise; ask whether the player noticed the change |
| Player mistake | Look for the same error in another player or in replayed input |

Also seed three **no-fault trials** per session and use the same prompts. If observers report faults there, tighten the scoring. Have the scorer label clips without seeing X/Y. Keep resets, dropped frames and aborted trials in the log with reasons.

## Decide what to fix

- **Fix now:** wrong IDs, lost orders or permanent jams that reproduce in 2 of 3 input replays.
- **Tune:** two players independently report the same problem and a measurement agrees.
- **Investigate:** ratings and measurements disagree. Don't average the disagreement away.
- **Leave alone:** a one-off with no matching log or replay.

For each issue, save the **first mismatch**, 3 s before, 5 s after, and the seed. Change one thing, replay the same input, then retest live: replay shows whether behavior changed, and only players show whether it feels better.

## Observer card

`Player __ | Variant X/Y | Path __ | Units __ | Seed __ | Trial __`

`Intended __ | Happened __ | First mismatch at __`

`Rating 1-5 __ | Surprise __ | Reproduced __/3`

**Closing question:** "Which moment made you trust the army least, and what did you expect instead?"