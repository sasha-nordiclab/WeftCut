# Ripple sweep: the cost of moving clips through draft proxies

Probe, 2026-12-01. Question: where does the time go between pressing *Delete
start to playhead* and the timeline changing, on a long timeline? **Answer:**
most of it was `applySweep` (`main/state/mutations/ripple.ts`) locating,
splicing and re-inserting each mover through Immer draft proxies. Moving the
bookkeeping to plain arrays removes it; the edit's result is unchanged.

## Probe and environment

- macOS 27.2, MacBook Air M3, 24 GB. `main` at `096982f70`, production bundle
  (`electron-vite build`), launched through Playwright's `_electron` with its
  own user-data directory.
- A 23-minute project: 524 clips over two tracks (video and its linked audio),
  4K sources. Opened from an APFS clone, so the edits never touched the
  original.
- The playhead was placed by a ruler click mid-timeline, then `Q` or `W`
  pressed. Latency is `keydown` to the first DOM mutation under the track
  viewport (`MutationObserver`). CPU time is from sampling profiles of both
  processes (CDP `Profiler` in the renderer, `node:inspector` in main).

## Result

| | Before | After |
|---|---|---|
| `keydown` → first DOM change | 205–240 ms | 70–98 ms |
| Main process, the commit | ~140 ms | not visible in the profile |
| of which `applySweep` | ~120 ms | not visible in the profile |

A ripple after a cut mid-timeline moves every clip after it, here up to a
few hundred. For each mover the sweep called `locateLayerIn` (a scan over
the composition's draft), spliced it out of its draft lane and `insertSorted`
it back (another scan). Every element read in those scans goes through a proxy
trap, so the work was quadratic in proxy reads.

The sweep now mirrors each lane into plain arrays of ids and starts, does the
same lift-and-reinsert in the same plan order on the mirror, writes the two
times of each mover to the draft, and assigns a lane's array back only if its
order changed. A uniform shift never reorders, so the common case writes
nothing but the times.

## What is left

The remaining 70–98 ms is the renderer: the timeline renders every clip of
every track on each edit, and lays them out.
