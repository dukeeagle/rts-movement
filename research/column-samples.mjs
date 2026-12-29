// Use the case number to reconstruct a specific layout in either the CLI or
// the browser. Each sample has its own stream, so adding runs to one sample
// never changes the inputs to another.
export const sampleFor = (id) => Math.floor((id - 50001) / 1000);
export function columnSample(sample) {
  const first = 50001 + sample * 1000;
  const cohortSize = sample === 0 ? 480 : 960;
  if (
    !Number.isSafeInteger(sample) ||
    sample < 0 ||
    first + cohortSize - 1 > 0xffffffff
  )
    throw RangeError(
      "Sample must be a nonnegative integer with 32-bit case numbers",
    );
  let state = 0x5da7c071 + sample * 1000;
  const between = (lo, hi) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return lo + ((hi - lo) * state) / 2 ** 32;
  };
  const pick = (a) => a[Math.floor(between(0, a.length))];
  const spacing = () => pick([0.58, 0.66, 0.77, 0.86, 0.92, 1.05, 1.12, 1.3]);
  const count = () => pick([12, 15, 16, 18, 20, 21, 22, 23, 24, 25, 26, 27]);
  const speed = () => pick([1.4, 1.6, 2.1, 2.4, 2.8, between(1.4, 3.8)]);
  const rank = () => pick([4, 5, 6, 7, 8]);
  const kinds = ["direct", "one", "two", "three"];
  const rows = [
    "case,kind,n,otherN,speed,returnSpeed,gap,shift,stagger,width,start,otherStart,y,spacing,otherSpacing,rank,otherRank,target,queue,reverse,mixed",
  ];
  for (let i = 0; i < cohortSize; i++) {
    const queue = i % kinds.length;
    const left = rank(),
      right = rank();
    rows.push(
      [
        first + i,
        kinds[queue],
        count(),
        count(),
        speed(),
        speed(),
        between(2.08, 2.65),
        between(-0.75, 0.75),
        between(-0.3, 0.3),
        between(0.62, 2.03),
        between(4.8, 8.5),
        between(4.8, 8.5),
        between(-0.72, 0.72),
        spacing(),
        spacing(),
        left,
        right,
        between(5.05, 6.75),
        queue,
        pick([0, 1]),
        pick([0, 0, 0, 1]),
      ].join(","),
    );
  }
  return { first, sample, cohortSize, csv: rows.join("\n") + "\n" };
}
