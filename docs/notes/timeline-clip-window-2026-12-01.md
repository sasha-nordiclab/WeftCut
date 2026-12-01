# Timeline lanes: mounting every clip against mounting the visible ones

Probe, 2026-12-01. Question: why does a zoom gesture on a long timeline land a
few frames a second? **Answer:** every lane mounted every clip of its track, and
a zoom step changes the inline `left`/`width` of each one, so Chromium
recalculated style for all of them on every step. Mounting only the clips near
the viewport makes the step cost follow what is on screen.

## Probe and environment

- macOS 27.2, MacBook Air M3, 24 GB. Production bundle, launched through
  Playwright's `_electron` with its own user-data directory.
- A 23-minute project: 524 clips over two tracks, opened from an APFS clone.
  The track viewport was about 1700 px wide.
- A gesture is a `wheel` event with `ctrlKey` dispatched on the track viewport
  every 8 ms for 1–2.5 s, anchored at 60 % of the viewport's width. A **step**
  is a frame in which the timeline's width changed, so steps per second is the
  rate at which the zoom is seen to move. Synthetic events stand in for a
  trackpad; no physical pinch was measured.
- Style cost is from a CDP trace (`devtools.timeline` and its invalidation
  tracking); JS cost from a sampling profile.

## Where the time went

One zoom step on `main` (`096982f70`), every clip mounted:

- `UpdateLayoutTree` (style recalculation) 190–250 ms for ~2850 elements, up to
  640 ms on a step that crossed a clip-detail tier. The invalidations were
  "inline style declaration was mutated" on each `.timeline-layer` and its
  canvases.
- React render of the lanes about 60 ms, layout about 10 ms, paint about 2 ms.

Recalculation ran at roughly 70–90 µs an element, so the fix is fewer elements,
not a cheaper change per element: moving the scale into a CSS custom property
on an ancestor would invalidate the same elements through inheritance.

## Result

Steps per second, same gestures, at a dense stretch (about 27 clips on screen):

| Gesture (`deltaY` per event, duration) | `main` | windowed |
|---|---|---|
| in, 1.5 px, 1 s | 4 | 17 |
| out, 1.5 px, 1 s | 3 | 15 |
| out, 6 px, 1.5 s | 2 | 10 |
| in, 6 px, 1.5 s | 2.7 | 7 |
| out to near fit, 12 px, 2.5 s | 2.8 | 5 |
| in from near fit, 12 px, 2.5 s | 2.4 | 5.6 |

At a sparse stretch (about 6 clips on screen) the windowed timeline took 23–25
steps a second with frames of 17–50 ms. Clips mounted: all 524 on `main`;
13–63 windowed at working zooms, rising to ~210 near fit.

*Delete start / end at the playhead*, `keydown` to first DOM change, on the
same project: 164–222 ms on `main`; 69–99 ms at the dense stretch and 35–58 ms
at the sparse one with the window and the plain-array sweep
([ripple-sweep-proxy-cost-2026-12-01.md](ripple-sweep-proxy-cost-2026-12-01.md))
together.

The `main` column zoomed by a smaller ratio per event than the windowed one
(the pinch constant differed between the two builds), so its steps were
cheaper per step, not dearer; the comparison understates the gain.

## What it does not fix

- **Near fit, every clip is on screen**, so the window holds all of them and a
  step costs what it did. The gain grows as the view narrows.
- **About 1 ms per mounted clip per step remains** (waveform and filmstrip tile
  redraws, the per-clip style write). A dense stretch is still short of 60
  steps a second.
- **The first render mounts every clip**: the viewport is measured in a layout
  effect, so the window exists from the second render on.

## The window is in time, not pixels

A zoom keeps the anchored time still. Held as a time span, the window in hand
already covers what a zoom-in shows, and covers a zoom-out of up to 3x about an
on-screen anchor (the keyboard step is 2x). A pixel window has to be rebuilt
against the new scale and the re-anchored scroll offset in the same frame, and
one frame of the new scale against the old offset draws the wrong clips. For
the same reason the zoom re-anchor publishes its scroll offset as it writes it.
