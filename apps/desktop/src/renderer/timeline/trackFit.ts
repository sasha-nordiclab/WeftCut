// Row heights when the timeline shows a fixed, small set of tracks (A/B Roll):
// the rows share the track viewport's height instead of leaving it empty below
// them, and a drag on the line between two rows moves that line. Pure; the
// measuring and the gesture are `Timeline.tsx`'s and `hooks/useHeightDrag.ts`'s.
// docs/features.md#track-heights.

/// Each row's height in CSS pixels: its share of `availablePx` by weight, never
/// under `minPx`. Rows that cannot all fit at `minPx` overflow, and the
/// viewport scrolls as it does for a tall stack. The shares are floored, so
/// the rows never exceed `availablePx` by a rounding pixel and force a scroll.
export function fitTrackHeights(
  weights: readonly number[],
  availablePx: number,
  minPx: number,
): number[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (!(total > 0)) return weights.map(() => minPx);
  return weights.map((w) => Math.max(minPx, Math.floor((availablePx * w) / total)));
}

/// The two rows either side of a dragged line, after it moved `deltaPx` down:
/// the upper row gains what the lower one gives up, so the rows beyond them
/// keep their heights. `pxPerUnit` is how many pixels one unit of weight is
/// worth in the current fit. Both stay inside `[min, max]`; a pair that cannot
/// is returned unchanged.
export function moveFitBoundary(
  upper: number,
  lower: number,
  deltaPx: number,
  pxPerUnit: number,
  min: number,
  max: number,
): [number, number] {
  const sum = upper + lower;
  const lo = Math.max(min, sum - max);
  const hi = Math.min(max, sum - min);
  if (!(pxPerUnit > 0) || lo > hi) return [upper, lower];
  const next = Math.min(hi, Math.max(lo, upper + deltaPx / pxPerUnit));
  const rounded = Math.round(next * 100) / 100;
  return [rounded, Math.round((sum - rounded) * 100) / 100];
}
