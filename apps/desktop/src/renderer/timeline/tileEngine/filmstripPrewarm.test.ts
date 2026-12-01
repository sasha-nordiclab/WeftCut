import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectSummary } from "../../ipc";
import { FILMSTRIP_MAX_LOD, spacingUs } from "./FilmstripTileProducer";
import {
  PREWARM_HOLD_POLL_MS,
  PREWARM_MIN_LOD,
  PREWARM_SETTLE_MS,
  planFilmstripPrewarm,
  prewarmTileId,
  startFilmstripPrewarm,
  type PrewarmTile,
} from "./filmstripPrewarm";

const S = 1_000_000;

describe("planFilmstripPrewarm", () => {
  it("covers a clip's source window at every prewarmed level, coarse levels first", () => {
    const plan = planFilmstripPrewarm([{ mediaId: "m", srcInUs: 10 * S, srcOutUs: 14 * S, durationUs: 60 * S }]);
    expect(plan[0]!.lod).toBe(FILMSTRIP_MAX_LOD);
    expect(plan.at(-1)!.lod).toBe(PREWARM_MIN_LOD);
    for (let lod = PREWARM_MIN_LOD; lod <= FILMSTRIP_MAX_LOD; lod++) {
      const times = plan.filter((t) => t.lod === lod).map((t) => t.index * spacingUs(lod));
      expect(times.length).toBeGreaterThan(0);
      // Nothing starts at or after the clip's out point, and the first tile
      // starts at or before its in point.
      expect(Math.max(...times)).toBeLessThan(14 * S);
      expect(Math.min(...times)).toBeLessThanOrEqual(10 * S);
    }
    // Every grid point inside the window at the finest prewarmed level.
    const spacing = spacingUs(PREWARM_MIN_LOD);
    const fine = new Set(plan.filter((t) => t.lod === PREWARM_MIN_LOD).map((t) => t.index));
    for (let index = Math.ceil((10 * S) / spacing); index * spacing < 14 * S; index++) expect(fine.has(index)).toBe(true);
  });

  it("asks once for a tile two clips share", () => {
    const clip = { mediaId: "m", srcInUs: 0, srcOutUs: 2 * S, durationUs: 60 * S };
    const plan = planFilmstripPrewarm([clip, { ...clip, srcInUs: S, srcOutUs: 3 * S }]);
    expect(new Set(plan.map(prewarmTileId)).size).toBe(plan.length);
  });

  it("stays inside the media's duration", () => {
    const plan = planFilmstripPrewarm([{ mediaId: "m", srcInUs: 0, srcOutUs: 10 * S, durationUs: 2 * S }]);
    for (const tile of plan) expect(tile.index * spacingUs(tile.lod)).toBeLessThan(2 * S);
  });
});

describe("startFilmstripPrewarm", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const summaryOf = (srcOutUs: number) => ({
    media: [{ id: "m", duration_us: 60 * S }],
    compositions: { root: { tracks: [{ layers: [
      { params: { kind: "VideoClip", media_id: "m", src_in_us: 0, src_out_us: srcOutUs }, t_start_us: 0, t_end_us: srcOutUs },
      { params: { kind: "Audio", media_id: "a", src_in_us: 0, src_out_us: srcOutUs }, t_start_us: 0, t_end_us: srcOutUs },
    ] }] } },
  }) as unknown as ProjectSummary;

  function harness() {
    const fetched: PrewarmTile[] = [];
    const state = { busy: false, enabled: true, summary: summaryOf(S) as ProjectSummary | null, onChange: () => {} };
    const stop = startFilmstripPrewarm({
      enabled: () => state.enabled,
      fetchTile: async (tile) => { fetched.push(tile); },
      busy: () => state.busy,
      summary: () => state.summary,
      subscribe: (onChange) => { state.onChange = onChange; return () => {}; },
    });
    return { fetched, state, stop };
  }

  it("waits for the project to settle, then asks for the video clips' tiles only", async () => {
    const { fetched, stop } = harness();
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS - 1);
    expect(fetched).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetched.length).toBeGreaterThan(0);
    expect(fetched.every((t) => t.mediaId === "m")).toBe(true);
    stop();
  });

  it("starts no extraction while playback or a visible strip is busy", async () => {
    const { fetched, state, stop } = harness();
    state.busy = true;
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 10 * PREWARM_HOLD_POLL_MS);
    expect(fetched).toEqual([]);
    state.busy = false;
    await vi.advanceTimersByTimeAsync(PREWARM_HOLD_POLL_MS + 1000);
    expect(fetched.length).toBeGreaterThan(0);
    stop();
  });

  it("asks for a tile once across re-plans, and only for what an edit added", async () => {
    const { fetched, state, stop } = harness();
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 1000);
    const first = fetched.length;
    state.onChange();
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 1000);
    expect(fetched.length).toBe(first);
    state.summary = summaryOf(3 * S);
    state.onChange();
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 1000);
    expect(fetched.length).toBeGreaterThan(first);
    expect(new Set(fetched.map(prewarmTileId)).size).toBe(fetched.length);
    stop();
  });

  it("asks for nothing while the switch is off, and starts when it turns on", async () => {
    const { fetched, state, stop } = harness();
    state.enabled = false;
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 1000);
    expect(fetched).toEqual([]);
    state.enabled = true;
    state.onChange();
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 1000);
    expect(fetched.length).toBeGreaterThan(0);
    stop();
  });

  it("leaves a source that is not ready for the pass, and asks it again in the next", async () => {
    const calls: PrewarmTile[] = [];
    let ready = false;
    let onChange = () => {};
    const stop = startFilmstripPrewarm({
      enabled: () => true,
      fetchTile: async (tile) => { calls.push(tile); if (!ready) throw new Error("not_ready"); },
      busy: () => false,
      summary: () => summaryOf(4 * S),
      subscribe: (fn) => { onChange = fn; return () => {}; },
    });
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 1000);
    // One refusal per worker at most, not one per tile.
    expect(calls.length).toBeLessThanOrEqual(2);
    ready = true;
    onChange();
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 1000);
    expect(calls.length).toBeGreaterThan(4);
    stop();
  });

  it("stops", async () => {
    const { fetched, stop } = harness();
    stop();
    await vi.advanceTimersByTimeAsync(PREWARM_SETTLE_MS + 1000);
    expect(fetched).toEqual([]);
  });
});
