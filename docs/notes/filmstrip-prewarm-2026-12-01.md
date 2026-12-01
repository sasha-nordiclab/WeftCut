# Filmstrip tiles: extract on first view against a background prewarm

Probe, 2026-12-01. Question: why do a clip's pictures arrive seconds after the
clip when scrolling or zooming a long timeline, and would extracting them ahead
of time fix it? **Answer:** the delay is the first extraction of a tile from
the source; a tile already on disk draws at once. A background pass over the
clips' source windows removes the delay for every level it has reached.

## Probe and environment

- macOS 27.2, MacBook Air M3, 24 GB. Production bundle through Playwright's
  `_electron`, own user-data directory.
- A 23-minute project, 524 clips over two tracks, 4K HEVC sources whose
  tiles are cut from the originals, not from a proxy. Opened from an APFS
  clone, with the project's filmstrip cache as it stood: 4751 tiles, almost all
  at levels 1 and 2, the zooms the project had been edited at.
- Latency: the track viewport's `scrollLeft` set to an unvisited place, then
  the `data-state` of every on-screen `timeline-filmstrip` sampled at fixed
  delays. Prewarm rate: `.jpg` files under the clone's `Cache/filmstrip`,
  counted every 15 s. The pictures themselves were not inspected.

## Where the time goes

| Tile comes from | On-screen strips `ready` after |
|---|---|
| Memory (shown earlier in the session) | under 50 ms |
| Disk (extracted before) | 100–250 ms |
| The source, first extraction | 2.5–5 s for 7 strips |

## The prewarm

- One extraction at a time: 1.6–2 tiles a second, 800 tiles in 8 minutes.
- Two at a time: about 2.1 tiles a second over 2.5 minutes, 4 a second in the
  first half minute. The gain is well short of double; where the rest of the
  time goes was not profiled.
- After it had covered levels 12 to 4 and part of 3, a jump to an unvisited
  place at three zoom levels found every on-screen strip `ready` within
  100–250 ms.

## Limits

- **Level 0 is not prewarmed.** It holds as many tiles as levels 1–12
  together (about 5500 for this project's 23 minutes of source) and at this
  rate would take most of an hour.
- **A project edited at one zoom has most of its fine tiles already**, so the
  pass here was about 1200 tiles; a fresh import of the same footage would need
  about 5500 at levels 1–12, on the order of 45 minutes at the measured rate.
- **Playback and visible strips hold the pass**, but an extraction already
  running is not cancelled, so one or two ffmpeg processes can overlap the
  start of playback.
- It does not report progress; the app setting `prewarm_timeline_thumbnails`
  turns it off.
