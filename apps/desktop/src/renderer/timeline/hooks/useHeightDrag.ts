import { useCallback, useState } from "react";
import { usePointerGesture } from "../../hooks/usePointerGesture";
import { trackHeightBaseline, trackHeightPx } from "../geometry";
import { moveFitBoundary } from "../trackFit";
import { UI_METRICS } from "../../settings/uiMetrics";

interface HeightDragState {
  trackId: string;
  startY: number;
  startHeight: number;
}

/// Track-height resize drag: pointerdown on a lane's resize handle
/// starts the drag; window-level pointermove/pointerup listeners track
/// it until release. The gesture runs in CSS pixels; the stored height is
/// its baseline (see `trackHeightBaseline`).
export function useHeightDrag(opts: {
  trackHeightsRef: React.MutableRefObject<Record<string, number>>;
  setTrackHeights: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  /// Set while the rows share the viewport's height (`trackFit.ts`). A drag
  /// then moves the line between a row and the one below it, trading height
  /// between the two; the last row has no line to move. Null: a drag sets one
  /// row's own height.
  fitRef?: React.MutableRefObject<{
    below: (trackId: string) => string | null;
    pxPerUnit: number;
  } | null>;
}): {
  heightDrag: { trackId: string; startY: number; startHeight: number } | null;
  beginHeightDrag: (trackId: string) => (e: React.PointerEvent) => void;
} {
  const { trackHeightsRef, setTrackHeights, fitRef } = opts;
  const [heightDrag, setHeightDrag] = useState<HeightDragState | null>(null);
  const beginGesture = usePointerGesture();

  // -------- Track-height drag --------

  const beginHeightDrag = useCallback(
    (trackId: string) => (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      // A height drag must not also start the lane's selection marquee.
      e.stopPropagation();
      e.preventDefault();
      const current = trackHeightPx(trackHeightsRef.current[trackId]);
      const startY = e.clientY;
      const previous = trackHeightsRef.current[trackId];
      const fit = fitRef?.current ?? null;
      const belowId = fit?.below(trackId) ?? null;
      if (fit !== null && belowId === null) return;
      const previousBelow = belowId === null ? undefined : trackHeightsRef.current[belowId];
      const { min, max, default: fallback } = UI_METRICS.timeline.trackHeight;
      const restore = (heights: Record<string, number>, id: string, value: number | undefined) => {
        if (value === undefined) delete heights[id];
        else heights[id] = value;
      };
      beginGesture(e.pointerId, {
        move: (event) => {
          if (fit !== null && belowId !== null) {
            // From the weights the gesture started with, so the line follows
            // the pointer and a clamp at one end does not drift the pair.
            const [upper, lower] = moveFitBoundary(
              previous ?? fallback, previousBelow ?? fallback,
              event.clientY - startY, fit.pxPerUnit, min, max,
            );
            setTrackHeights((prev) =>
              prev[trackId] === upper && prev[belowId] === lower
                ? prev
                : { ...prev, [trackId]: upper, [belowId]: lower });
            return;
          }
          const next = trackHeightBaseline(current + event.clientY - startY);
          setTrackHeights((prev) => prev[trackId] === next ? prev : { ...prev, [trackId]: next });
        },
        release: () => setHeightDrag(null),
        cancel: () => {
          setHeightDrag(null);
          setTrackHeights((prev) => {
            const next = { ...prev };
            restore(next, trackId, previous);
            if (belowId !== null) restore(next, belowId, previousBelow);
            return next;
          });
        },
      });
      setHeightDrag({ trackId, startY, startHeight: current });
    },
    [trackHeightsRef, setTrackHeights, beginGesture, fitRef],
  );

  return { heightDrag, beginHeightDrag };
}
