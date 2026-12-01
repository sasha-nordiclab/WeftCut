import { describe, expect, it } from "vitest";
import { fitTrackHeights, moveFitBoundary } from "./trackFit";

describe("fitTrackHeights", () => {
  it("shares the available height by weight and never exceeds it", () => {
    expect(fitTrackHeights([56, 56], 300, 24)).toEqual([150, 150]);
    expect(fitTrackHeights([100, 50], 300, 24)).toEqual([200, 100]);
    const rows = fitTrackHeights([56, 56, 56], 301, 24);
    expect(rows.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(301);
  });

  it("holds every row at the minimum when the viewport is too short", () => {
    expect(fitTrackHeights([56, 56], 30, 24)).toEqual([24, 24]);
    expect(fitTrackHeights([200, 24], 100, 24)).toEqual([89, 24]);
  });
});

describe("moveFitBoundary", () => {
  it("gives the upper row what the lower one loses", () => {
    // 2 px per unit: 20 px down is 10 units.
    expect(moveFitBoundary(56, 56, 20, 2, 24, 200)).toEqual([66, 46]);
    expect(moveFitBoundary(56, 56, -20, 2, 24, 200)).toEqual([46, 66]);
  });

  it("stops where either row would leave its range", () => {
    expect(moveFitBoundary(56, 56, 1000, 2, 24, 200)).toEqual([88, 24]);
    expect(moveFitBoundary(56, 56, -1000, 2, 24, 200)).toEqual([24, 88]);
    expect(moveFitBoundary(190, 190, 1000, 2, 24, 200)).toEqual([200, 180]);
  });
});
