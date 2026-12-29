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
- A `clean` case arrives with no other flags. Flags can coincide. Mean and nearest-rank p95 ticks include all arrivals. The dashboard reports these counts separately. The full suite fails on wall, speed and waypoint violations or a rejected order. The standalone sweep exits with status 1 on any flag.
