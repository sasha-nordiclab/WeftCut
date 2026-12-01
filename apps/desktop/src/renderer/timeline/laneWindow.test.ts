import { describe, expect, it } from "vitest";
import { inLaneWindow, nextLaneWindow } from "./laneWindow";

// 100 px/s and a 1000 px viewport: 10 s on screen.
const view = (scrollLeftPx: number, pxPerSec = 100) => ({ scrollLeftPx, viewportWidthPx: 1000, pxPerSec });
const S = 1_000_000;

describe("nextLaneWindow", () => {
  it("does not window an unmeasured viewport", () => {
    expect(nextLaneWindow(null, { scrollLeftPx: 0, viewportWidthPx: 0, pxPerSec: 100 })).toBeNull();
    expect(inLaneWindow(null, 0, 1)).toBe(true);
  });

  it("covers the viewport with overscan either side", () => {
    const bounds = nextLaneWindow(null, view(10_000))!; // 100 s .. 110 s on screen
    expect(bounds.startUs).toBeLessThan(100 * S);
    expect(bounds.endUs).toBeGreaterThan(110 * S);
    expect(inLaneWindow(bounds, 99 * S, 101 * S)).toBe(true);
    expect(inLaneWindow(bounds, 0, 50 * S)).toBe(false);
    expect(inLaneWindow(bounds, 200 * S, 210 * S)).toBe(false);
  });

  it("keeps the same window while the view moves inside its overscan", () => {
    const bounds = nextLaneWindow(null, view(10_000));
    expect(nextLaneWindow(bounds, view(10_600))).toBe(bounds);
    expect(nextLaneWindow(bounds, view(9_400))).toBe(bounds);
  });

  it("replaces the window once the view nears its edge, and still covers the screen", () => {
    const bounds = nextLaneWindow(null, view(10_000));
    const moved = nextLaneWindow(bounds, view(12_000))!;
    expect(moved).not.toBe(bounds);
    expect(inLaneWindow(moved, 120 * S, 130 * S)).toBe(true);
  });

  // The anchor stays put, so the doubled span reaches half a viewport further
  // each side: the window in hand must already hold those clips.
  it("already covers the span a keyboard zoom-out step reveals", () => {
    const bounds = nextLaneWindow(null, view(10_000))!;
    // Zoomed out 2x about the viewport's centre (105 s): 95 s .. 115 s.
    expect(inLaneWindow(bounds, 95 * S, 95 * S)).toBe(true);
    expect(inLaneWindow(bounds, 115 * S, 115 * S)).toBe(true);
  });

  it("drops a window left far wider than the screen by a zoom-in", () => {
    const wide = nextLaneWindow(null, view(1_000, 10))!; // 100 s on screen
    const zoomed = nextLaneWindow(wide, view(14_500, 100))!; // 145 s .. 155 s
    expect(zoomed).not.toBe(wide);
    expect(zoomed.endUs - zoomed.startUs).toBeLessThan(wide.endUs - wide.startUs);
  });
});
