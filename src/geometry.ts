// Bounded simulation coordinates and angles only. Native transcendental
// functions differ by a few ulps between JS engines. Keep the same sequence
// of arithmetic operations for lockstep, including the rounding of sqrt.
export function length2D(x: number, y: number) {
  return Math.sqrt(x * x + y * y);
}

export function bearing(y: number, x: number) {
  if (!y) return x < 0 ? Math.PI : 0;
  const a = Math.abs(x),
    b = Math.abs(y);
  let z = Math.min(a, b) / Math.max(a, b);
  // Three half angles put |z| below 0.099 for the atan series.
  for (let i = 0; i < 3; i++) z /= 1 + Math.sqrt(1 + z * z);
  const square = z * z;
  let sum = 1 / 15;
  for (let i = 13; i >= 1; i -= 2) sum = 1 / i - square * sum;
  let angle = 8 * z * sum;
  if (b > a) angle = Math.PI / 2 - angle;
  if (x < 0) angle = Math.PI - angle;
  return y < 0 ? -angle : angle;
}
export function sine(angle: number) {
  // Reduce to the nearest quadrant, then evaluate sin or cos on [-pi/4,pi/4].
  const q = Math.round(angle / (Math.PI / 2)),
    x = angle - q * (Math.PI / 2),
    t = x * x;
  const odd = q & 1;
  let sum = 1;
  for (let k = 17 - odd; k >= 2; k -= 2) sum = 1 - (t * sum) / (k * (k - 1));
  const value = odd ? sum : x * sum;
  return q & 2 ? -value : value;
}
export function cosine(angle: number) {
  return sine(angle + Math.PI / 2);
}
