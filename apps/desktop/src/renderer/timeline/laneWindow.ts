import { useEffect, useRef, useState } from "react";
import {
  timelineScrollKey,
  timelineScrollLeftPx,
  useTimelineScrollStore,
} from "../state/timelineScrollStore";

/// The span of a lane worth mounting clips for, in timeline time.
///
/// A lane that mounts every clip pays for all of them on each zoom step and
/// each edit, so both slow down with the length of the project instead of with
/// what is on screen (docs/notes/timeline-clip-window-2026-12-01.md has the
/// numbers). The window is the viewport plus overscan either side.
///
/// It is held in TIME, not pixels: a zoom keeps the anchored time still, so the
/// span on screen after a zoom-in lies inside the one before it, and after a
/// zoom-out it grows about the anchor. A pixel window would have to be rebuilt
/// against the new scale and the re-anchored scroll offset in the same frame.
export interface LaneWindow {
  startUs: number;
  endUs: number;
}

export interface LaneView {
  scrollLeftPx: number;
  viewportWidthPx: number;
  pxPerSec: number;
}

/// Overscan a fresh window carries either side, in viewport widths. One zoom
/// step may widen the visible span by up to `1 + 2 * (OVERSCAN - KEEP)` about
/// an anchor on screen before a clip is missing: 3x here, above the keyboard's
/// doubling (`zoom.steppedPxPerSec`).
const OVERSCAN_VIEWPORTS = 1.5;
/// The overscan that must remain for a window to be kept. Between the two, the
/// view moves without the lanes rendering.
const KEEP_VIEWPORTS = 0.5;
/// A kept window may not exceed this many viewport widths: after a deep
/// zoom-in the old window still covers the screen, and without the cap it
/// would keep every clip the zoomed-out view showed.
const MAX_VIEWPORTS = 8;

/// The window for a view, reusing `prev` (same object, so no render) while it
/// still covers the viewport with overscan to spare. Null: no measured
/// viewport (first render, a hidden Panel, jsdom), which mounts every clip.
export function nextLaneWindow(prev: LaneWindow | null, view: LaneView): LaneWindow | null {
  const { scrollLeftPx, viewportWidthPx, pxPerSec } = view;
  if (!(viewportWidthPx > 0) || !(pxPerSec > 0)) return null;
  const usPerPx = 1_000_000 / pxPerSec;
  const startUs = scrollLeftPx * usPerPx;
  const spanUs = viewportWidthPx * usPerPx;
  if (
    prev !== null &&
    prev.startUs <= startUs - KEEP_VIEWPORTS * spanUs &&
    prev.endUs >= startUs + (1 + KEEP_VIEWPORTS) * spanUs &&
    prev.endUs - prev.startUs <= MAX_VIEWPORTS * spanUs
  ) {
    return prev;
  }
  return {
    startUs: startUs - OVERSCAN_VIEWPORTS * spanUs,
    endUs: startUs + (1 + OVERSCAN_VIEWPORTS) * spanUs,
  };
}

export function inLaneWindow(bounds: LaneWindow | null, tStartUs: number, tEndUs: number): boolean {
  return bounds === null || (tEndUs >= bounds.startUs && tStartUs <= bounds.endUs);
}

/// One lane's window, following the scroll store (see timelineScrollStore.ts on
/// why the offset is not a prop) and the zoom. Renders the lane only when the
/// window is replaced.
export function useLaneWindow(
  compositionId: string | null,
  viewportWidthPx: number,
  pxPerSec: number,
): LaneWindow | null {
  const [bounds, setBounds] = useState<LaneWindow | null>(() =>
    nextLaneWindow(null, {
      scrollLeftPx: timelineScrollLeftPx(compositionId),
      viewportWidthPx,
      pxPerSec,
    }),
  );
  const viewRef = useRef({ viewportWidthPx, pxPerSec });
  viewRef.current = { viewportWidthPx, pxPerSec };
  useEffect(() => {
    const apply = (scrollLeftPx: number) =>
      setBounds((prev) => nextLaneWindow(prev, { scrollLeftPx, ...viewRef.current }));
    // The zoom re-anchor publishes its scroll offset before effects run
    // (`useTimelineView`), so the offset read here already matches the scale.
    apply(timelineScrollLeftPx(compositionId));
    return useTimelineScrollStore.subscribe((s) =>
      apply(s.scrollLeftPx[timelineScrollKey(compositionId)] ?? 0),
    );
  }, [compositionId, viewportWidthPx, pxPerSec]);
  return bounds;
}
