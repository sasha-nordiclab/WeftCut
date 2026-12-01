// Background extraction of the filmstrip tiles a project's timelines can
// show, so a tile is on disk before a clip first scrolls or zooms into view.
// Owns the plan and the idle loop; the tiles themselves, their grid and the
// interactive fetch gate are `FilmstripTileProducer.ts`'s.
// docs/timeline-content-preview.md#prewarm.
import { getFilmstripTile, type ProjectSummary } from "../../ipc";
import { sourceIn, sourceOut } from "../../layerTiming";
import { approximateTime } from "../../timeMapping";
import { useAppSettingsStore } from "../../settings/appSettingsStore";
import { usePlaybackStore } from "../../state/playbackStore";
import { useProjectStore } from "../../state/projectStore";
import {
  FILMSTRIP_MAX_LOD,
  filmstripFetchesInFlight,
  spacingUs,
  visibleTileRange,
} from "./FilmstripTileProducer";

export interface PrewarmClip {
  mediaId: string;
  srcInUs: number;
  srcOutUs: number;
  durationUs: number | null;
}

export interface PrewarmTile {
  mediaId: string;
  lod: number;
  index: number;
}

/// A thumbnail's width in source time, as a multiple of its level's spacing.
/// The strip picks the level whose spacing is nearest the thumbnail's width
/// (`chooseFilmstripLod` rounds in log2), so the width is within √2 of the
/// spacing; planning with the upper bound covers the tile that starts before
/// a clip's head and still reaches into it.
const THUMB_WIDTH_SPACINGS = Math.SQRT2;

/// The finest level prewarmed. Level 0 holds as many tiles as every coarser
/// level together and is the target only at the deepest zooms; left to the
/// strips that show it, which paint level 1 as their fallback meanwhile.
export const PREWARM_MIN_LOD = 1;

export function prewarmTileId(tile: PrewarmTile): string {
  return `${tile.mediaId}|${tile.lod}|${tile.index}`;
}

/// Every tile the clips can show from `PREWARM_MIN_LOD` up, each once. Coarse levels
/// first: they are few, and the strip paints a level up to three steps away
/// as a fallback, so an early stop still leaves every clip with a picture.
export function planFilmstripPrewarm(clips: readonly PrewarmClip[]): PrewarmTile[] {
  const out: PrewarmTile[] = [];
  const seen = new Set<string>();
  for (let lod = FILMSTRIP_MAX_LOD; lod >= PREWARM_MIN_LOD; lod--) {
    const spacing = spacingUs(lod);
    for (const clip of clips) {
      const { first, last } = visibleTileRange(
        clip.srcInUs, clip.srcOutUs, spacing, spacing * THUMB_WIDTH_SPACINGS, clip.durationUs,
      );
      for (let index = first; index <= last; index++) {
        const tile = { mediaId: clip.mediaId, lod, index };
        const id = prewarmTileId(tile);
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(tile);
      }
    }
  }
  return out;
}

/// The video clips of every composition: a Group's inner clips show their own
/// strips when its timeline is opened.
export function prewarmClipsOf(summary: ProjectSummary): PrewarmClip[] {
  const durations = new Map(summary.media.map((m) => [m.id, m.duration_us]));
  const clips: PrewarmClip[] = [];
  for (const composition of Object.values(summary.compositions)) {
    for (const track of composition.tracks) {
      for (const layer of track.layers) {
        if (layer.params.kind !== "VideoClip") continue;
        clips.push({
          mediaId: layer.params.media_id,
          srcInUs: approximateTime(sourceIn(layer.params)),
          srcOutUs: approximateTime(sourceOut(layer)),
          durationUs: durations.get(layer.params.media_id) ?? null,
        });
      }
    }
  }
  return clips;
}

/// How long the project must sit unchanged before a pass plans: a drag or a
/// run of edits re-plans once, at its end.
export const PREWARM_SETTLE_MS = 3000;
/// Extractions in flight at once. Each is an ffmpeg seeking into the source;
/// two finish a long timeline in about half the time and leave the interactive
/// gate's four (`FILMSTRIP_MAX_CONCURRENT_FETCHES`) the room they had.
export const PREWARM_CONCURRENCY = 2;
/// How often a held loop looks again while playback or a visible strip has
/// the decoder.
export const PREWARM_HOLD_POLL_MS = 500;

export interface PrewarmDeps {
  /// The user's switch (`prewarm_timeline_thumbnails`). Off, nothing is
  /// planned and a pass under way stops at its next tile.
  enabled: () => boolean;
  fetchTile: (tile: PrewarmTile) => Promise<unknown>;
  /// True while the loop must not start an extraction: each one is an ffmpeg
  /// over the source, and playback and the strips on screen come first.
  busy: () => boolean;
  summary: () => ProjectSummary | null;
  /// Calls back when the project or the switch changed.
  subscribe: (onChange: () => void) => () => void;
}

const liveDeps: PrewarmDeps = {
  enabled: () => useAppSettingsStore.getState().settings.prewarm_timeline_thumbnails,
  fetchTile: (tile) => getFilmstripTile(tile.mediaId, tile.lod, tile.index),
  busy: () => usePlaybackStore.getState().playing || filmstripFetchesInFlight() > 0,
  summary: () => useProjectStore.getState().summary,
  subscribe: (onChange) => {
    const offProject = useProjectStore.subscribe((s, prev) => {
      if (s.summary !== prev.summary) onChange();
    });
    const offSettings = useAppSettingsStore.subscribe((s, prev) => {
      if (s.settings.prewarm_timeline_thumbnails !== prev.settings.prewarm_timeline_thumbnails) onChange();
    });
    return () => {
      offProject();
      offSettings();
    };
  },
};

/// Runs the prewarm until the returned function is called, and only while
/// `busy()` is false. A tile asked for once is not asked
/// for again in the session: a tile already on disk answers at once, and a
/// failed extraction is left to the strip that shows it, which retries on its
/// own terms. The exception is `not_ready` (a proxy still pending): that
/// source is skipped for the rest of the pass and asked again by the next.
export function startFilmstripPrewarm(deps: PrewarmDeps = liveDeps): () => void {
  const asked = new Set<string>();
  let stopped = false;
  let settle: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  const pass = async (mine: number) => {
    const summary = deps.summary();
    if (summary === null || !deps.enabled()) return;
    const plan = planFilmstripPrewarm(prewarmClipsOf(summary));
    // Media that answered `not_ready` in this pass (a proxy still pending).
    // The rest of their tiles would answer the same, so the pass leaves them;
    // the proxy landing changes the summary, and the next pass asks again.
    const waiting = new Set<string>();
    let next = 0;
    const worker = async () => {
      while (next < plan.length) {
        if (!deps.enabled()) return;
        const tile = plan[next++]!;
        const id = prewarmTileId(tile);
        if (asked.has(id) || waiting.has(tile.mediaId)) continue;
        // Claimed before the wait, so two workers never hold the same tile.
        asked.add(id);
        while (deps.busy()) {
          await new Promise((resolve) => setTimeout(resolve, PREWARM_HOLD_POLL_MS));
          if (stopped || mine !== generation) { asked.delete(id); return; }
        }
        try {
          await deps.fetchTile(tile);
        } catch (err) {
          if (String(err).includes("not_ready")) {
            waiting.add(tile.mediaId);
            asked.delete(id);
          }
          // Anything else is left to the strip that shows the tile.
        }
        // A newer plan supersedes this one; the tiles both hold are in `asked`.
        if (stopped || mine !== generation) return;
      }
    };
    await Promise.all(Array.from({ length: PREWARM_CONCURRENCY }, worker));
  };

  const schedule = () => {
    if (settle !== null) clearTimeout(settle);
    settle = setTimeout(() => {
      settle = null;
      void pass(++generation);
    }, PREWARM_SETTLE_MS);
  };

  const unsubscribe = deps.subscribe(schedule);
  schedule();
  return () => {
    stopped = true;
    if (settle !== null) clearTimeout(settle);
    unsubscribe();
  };
}

let holders = 0;
let stopLive: (() => void) | null = null;

/// One prewarm for the app however many timeline Panels are open: the first
/// holder starts it and the last one's release stops it.
export function holdFilmstripPrewarm(): () => void {
  if (holders++ === 0) stopLive = startFilmstripPrewarm();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--holders === 0) {
      stopLive?.();
      stopLive = null;
    }
  };
}
