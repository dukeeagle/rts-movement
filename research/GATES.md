# Opposing gate traffic

The parity report includes this stress sweep. To reproduce a single case, run it from the repository root with Bun. It uses a single process and no renderer.

```sh
bun research/gate-sweep.mjs --json > /tmp/gates.json
bun research/gate-sweep.mjs --case=1
bun research/gate-sweep.mjs --case=1 --ticks=3000 --json
```

Exit status 1 means at least one case raised a diagnostic. Read the completed report even then. The programmatic entry point is `gateSweep({ case, ticks })`, with both options optional. A single case adds `replay` with remaining unit positions. To reproduce a dashboard run, use its source revision, CSV, case number and any tick override.

## Inputs

The CSV freezes 1,256 distinct layouts from local gate investigations. The code checks its row count, sequential case IDs and SHA-256 after CRLF normalization. The seed controls position jitter. Seven gate widths repeat seed 34, so use the case number as the key. Cases 1–96 are selected probes, 97–276 vary speed and geometry, 277–456 use equal speeds, 457–1076 probe nearby speeds, and 1077–1256 span wider speed ratios. These deliberately difficult split formations share layouts and design choices. Their rates do not estimate how often players encounter trouble.

Each side has `n` actors arranged `rank` across. `gap` is the opening, `width` the wall thickness, and `shift` the wall's x coordinate. `spacing` and `jitter` set lateral spacing and total jitter range. Eastbound and westbound groups use `speed` and `returnSpeed`. `queue` adds a turn after the crossing and `reverse` reverses processing order after both groups receive orders. Measurements use world tiles and 60 ticks per second.

## Reading a report

- Arrival requires every path to finish within half a radius of its assigned final slot. `stalled` means unfinished within the recorded budget, which ranges from 1,200 to 1,600 ticks. A longer replay can distinguish slow arrivals. Regions describe remaining positions relative to the two wall faces expanded by actor radius.
- `reversals` counts cases with four sharp reversals in fewer than 30 ticks for one actor. Both steps must exceed a fifth of a full stride and the direction cosine must be below −0.85. Individual issue records count qualifying windows, which can overlap.
- `overlaps` counts cases with more than 0.001 tiles of swept body overlap. `invalid` covers rejected orders, speed or wall violations, and consumed destinations missed by more than one stride.
- A `clean` case arrives with no other flags. Flags can coincide. Mean and nearest-rank p95 ticks include all arrivals. The dashboard reports these counts separately. The full suite requires all 1,256 to finish without position reversals, overlap or invalid movement. Repeated facing changes are counted separately below. The 180 varied cases and 72 queued cases also have to finish on time without overlaps, illegal moves, rejected orders or divergent saves. We still measure reversals in both sets. The standalone sweep exits with status 1 on any enabled flag.

## Asymmetric traffic

`gateStress({ case, ticks })` runs the separate 180-case register in `gate-stress.csv`. Both options are optional. The original `gateSweep()` and its 1,256 layout IDs are unchanged.

```sh
bun research/gate-sweep.mjs --stress --json > /tmp/gate-stress.json
bun research/gate-sweep.mjs --stress --case=30083
bun research/gate-sweep.mjs --stress --case=30006 --ticks=4000 --json
```

IDs 30001–30180 also seed the jitter stream. The six families have 30 cases each. They vary approach distance, rank spacing, relative speed, force size, lateral offset, wall alignment and processing order. Queued cases add two or three diagonal turns. Controls include other opening widths. The budget scales with travel and speed. Reaching the budget means unfinished and does not establish a permanent deadlock.

The report groups cases by `byKind`. Each issue records the last first crossing and the last completion in each direction, eastbound then westbound. A null means some actors on that side have yet to pass the farthest wall face or finish. `leg` counts orders starting at one. `firstMissing` is the first unfinished actor in processing order, and `lastMove` is its last step longer than 0.0000001 tiles. Use a single case to inspect every remaining actor.

The first six IDs in each block of 60 restore the complete roster from JSON at tick 120 on a fresh field. The report counts only checkpoints with at least one later frame. Every subsequent frame through arrival or timeout must serialize identically. A mismatch records its case and tick and counts as invalid. This cohort uses the same swept overlap, speed, wall, waypoint, arrival and reversal checks as the original.

## Queued turns after a crossing

```sh
bun research/gate-sweep.mjs --turns --json
bun research/gate-sweep.mjs --turns --case=40003
```

Cases 40001–40072 use a separate frozen set of approaches. Each side receives the crossing order and then two or three more destinations before the first tick. The two groups have 36 cases each. We vary the opening, initial ranks, speeds, stagger and handling order. Each run uses the same per-unit stride, overlap, gate progress and route checks as the varied crossings.

Checkpoints cover cases 40001–40006 and 40061–40066. A run can resume exactly and still stall. The full parity run rejects late arrivals, invalid movement, overlaps and restore mismatches. The standalone command also returns a failure for reversals. Keep the three suites separate because their difficulty and sampling differ.

## Crowded crossings

Run `bun research/gate-sweep.mjs --columns --facing` for 480 additional layouts. Add `--case=50005` to follow two squads with 22 and 23 units. The same case number opens in the viewer.

The 20,011 actors in this set have one to four orders each. Each order count has 120 layouts. Each side has 12 to 27 units in ranks of four to eight. On 114 layouts, alternating members move at three quarters of their side's speed. The CSV freezes the first sample, including every failure. The movement and heading checks use the same limits as the other sets. The first six cases in each block of 60 also resume a save at tick 120.

For another 960 layouts, run `bun research/gate-sweep.mjs --columns --sample=4 --facing`. A positive sample number starts a separate random stream. For instance, sample 4 covers cases 54001 through 54960. Copy a case number into `--columns --case=54504 --facing` or open `Play.html?gate=54504&unit=17&tick=675`. Either command recovers the sample from the case number. Sample 0 always reads the frozen 480 rows. The ledger uses this frozen set so that adding samples cannot change its denominator.

The ledger counts late units and late layouts separately. Missing a deadline can mean the last unit is still walking. A stationary group needs a closer look. A run fails if a unit misses its slot, a pair overlaps, a step is invalid, a save diverges, or a unit repeatedly reverses or turns in place.

The parity command also reruns 68 earlier failures from samples 1 through 8 at their original deadlines. These are regression cases. To test an unfamiliar crowd, pick a fresh sample number. For a useful comparison, keep the sample, tick limits and order of the units the same on both builds.

In `Play.html?gate=57673&tick=330` two files meet at a narrow entrance. Watch the new arrivals wait until the file in front clears the turn. In `Play.html?gate=58102&unit=18&tick=496` a follower blocks the middle of a step that looks clear at both ends. In `Play.html?gate=58308&unit=19&tick=1252` a detour passes through a teammate’s assigned position.

## Repeated turns

`bun research/gate-sweep.mjs --turns --facing --case=40064` reports abrupt turns on one leg of an order. It catches units that alternate headings even when separation cancels most of the requested movement. The check resets on a new leg. Four turns of at least 60 degrees in 30 ticks trigger a flag if each turn returns within 45 degrees of the previous starting angle and the unit ends within one body radius of its starting position.

The report counts qualifying end ticks. Consecutive windows can overlap. `underThreshold` counts those where the last step was at most one fifth of a stride. `otherwiseClean` counts layouts where only the facing check flagged a problem. The dashboard subtracts those once from the movement total. Run with `--stress --facing` to inspect the other 180 layouts.

In case 40032, five soldiers used to miss their last slots. Focus on unit 30 at tick 1402. A teammate stepping across its exit used to force the same detour to restart on every other tick. The teammate can now step aside while both units keep their final destinations. Case 40002 covers a similar shortcut with a parked soldier in the way.

On longer turns a soldier can start right on top of a teammate’s destination. The first step may finish inside a single tick. The teammate must clear the next step too. Cases 40015 and 40063 exercise that exit. In case 30053 a shorter sidestep would land on the next bend and trap a second soldier.

In case 40050, watch unit 33 at tick 1855. Two files are about to turn through its final slot. It steps outside the bend until they clear. In 40035 at tick 498, the crowd has already pushed unit 25 a full body past its lane marker. It heads for the exit if the way is clear. Explicit waypoints still have to be visited.

## Watch a crossing

Cases 40008 and 40006 each used to leave two soldiers outside their assigned positions. The final approach checks whether arriving soldiers would seal both open slots against a ring of parked neighbors. The nearer pair can use the opening first. The browser check now steps through both cases, scrubs to the last arrival and returns to the marked frame.

Open `Play.html?gate=40051&unit=37&tick=944` in the built movement demo. The dashboard links to the first flagged turn, reversal or last step of an unfinished unit. The viewer runs the current movement build using the same starting ranks, orders and time limit as the diagnostic. A saved report may describe an older build.

- Use 1–1256 for standard gates, 30001–30180 for varied approaches, 40001–40072 for queued turns or 50001–50480 for the first set of crowded crossings. The viewer also accepts generated cases such as 54504. Omit the unit for an overview.
- Click a unit to follow it. Blue starts on the left, red on the right. Gold marks the rider or soldier in focus.
- Step with ← and →. Hold Shift to move a second. The tick button returns to the marked moment. Playback runs from ⅛× through 16×.
- Run `bun research/gate-sweep.mjs --turns --case=40051 --facing --json` for the underlying measurements. Use `--stress` instead of `--turns` for varied gates and neither option for standard gates. All four suites check repeated turns in the parity report.

The viewer records poses at 60 ticks per second. It reuses them when you scrub, so changing speed or losing a display frame never advances physics by a larger step.
