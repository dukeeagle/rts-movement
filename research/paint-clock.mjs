// The first performance.now() still cuts off the gesture window. Never
// move it to rescue an input or swap. The two adjacent wall reads instead
// provide an independent clock check at each end, even under preemption.
export const clockLimit = 0.5,
  stepLimit = 2;
export const width = (s) => s.until - s.now;

export function pairedClock({ start, end, events }, origin, after) {
  const edges = [start, end];
  const reads = edges.flatMap((s) => [s, s.second]);
  const reject = (issue) => ({ issue });
  if (
    !reads.every(
      (s) =>
        s &&
        Number.isFinite(s.now) &&
        s.now > 0 &&
        Number.isFinite(s.until) &&
        s.until >= s.now &&
        Number.isSafeInteger(s.wall) &&
        s.wall > 0,
    )
  )
    return reject("Invalid document clock reading");
  if (edges.some((s) => s.until !== s.second.now))
    return reject("Nonadjacent document clock readings");
  if (
    edges.some((s) => s.second.until - s.now > stepLimit) ||
    start.second.until > events[0].time + 0.2 ||
    end.second.until > after + 0.2
  )
    return reject("Document clock pair outside observation bounds");
  // The first narrow witness wins, independent of the measured latency.
  if (edges.some((s) => Math.min(width(s), width(s.second)) > clockLimit))
    return reject("No precise document clock reading");
  const used = edges.map((s) => (width(s) <= clockLimit ? 0 : 1));
  const skew = edges.map((s, i) => {
    const t = used[i] ? s.second : s;
    return t.wall - (origin + t.now);
  });
  // Date.now() truncates to whole milliseconds. Each observation bounds
  // the offset in [wall-origin-until, wall+1-origin-now], plus the same
  // half millisecond of short-term tolerance on either side as v3.
  const lower = Math.max(
    ...reads.map((t) => t.wall - origin - t.until - clockLimit),
  );
  const upper = Math.min(
    ...reads.map((t) => t.wall - origin - t.now + 1 + clockLimit),
  );
  if (
    reads.some((s, i) => i && s.wall < reads[i - 1].wall) ||
    Math.abs(skew[0] - skew[1]) > stepLimit ||
    !(lower <= upper)
  )
    return reject("Document clock readings disagree");
  return { used, skew, lower, upper };
}

export const matchesClock = (p, offset) =>
  Number.isFinite(offset) && offset >= p.lower && offset <= p.upper;
