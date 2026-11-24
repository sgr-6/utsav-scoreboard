# Utsav Scoreboard — Architecture

Vanilla JavaScript, Vite, and one zero-dependency Node server. No runtime package dependencies,
no external network calls: every asset and API is served same-origin so phones work on a laptop
hotspot with the internet off.

## Surfaces

| Route | Module | Purpose |
| --- | --- | --- |
| `#/stage` | `src/stage/stage.js` | Projector: phase rendering, themes, reveal/leaderboard choreography, stage audio |
| `#/control` | `src/control/control.js` | Operator: transport, running order, scoring, settings, audio, music library |
| `#/judge` | `src/judge/judge.js` | Optional scorer device: only the active entry and its score form |

`src/router.js` maps hashes to `createStage` / `createControl` / `createJudge`; `src/main.js`
owns the backend connection, audio unlock gesture, and shared effects.

## Layering

```
src/
  main.js, router.js          boot, routing, audio unlock on first gesture
  backend/
    client.js                 backend-mode selection and localStorage
    localAdapter.js           REST writes + SSE stream for the real show server
    memoryAdapter.js          rehearsal state in one tab (PINs 0000 / 1111)
  show/                       shared rules, used by browser and server
    stateMachine.js           phases, actions, transitions
    scoring.js                parse/format scores, summed totals, leaderboard
    audioConfig.js            audio defaults, volume/mode normalization
    musicLibrary.js           manifest access, theme/track resolution, settings, loudness gain
    countdown.js, export.js   countdown clock, CSV/print output
  control/
    control.js                panel shell and transport/order/settings wiring
    musicLibraryPanel.js      library markup, track selection, preview, theme names
    scoreEntry.js             judge-score entry form
  stage/
    stage.js                  phase scenes and choreography
    backdrops.js, revealGuard.js
  judge/judge.js
  fx/                         Web Audio cues, confetti, particles, stage music
  theme/eventTypeRegistry.js  event-type theme packs and CSS variables
  util/html.js                shared HTML escaping
```

`show/` is the single source of truth for rules. The server imports the same modules for
validation and view shaping; do not duplicate scoring or totals in a surface.

## Data flow

1. `sync-server.mjs` keeps `server/.show-data.json`, authenticates PINs, and exposes
   role-shaped views (`/api/bootstrap`) plus SSE `/api/stream?surface=stage|control|judge`.
2. `localAdapter` applies writes over REST and re-renders from the next SSE `state` event;
   `memoryAdapter` applies the same pure rules locally for rehearsal.
3. Stage renders whatever the latest view says; it holds no authoritative state. Reloading
   resumes from backend timestamps (including countdown seek and reveal guards).
4. The control panel edits running order, config, scores, and the music library; every
   library/config change is normalized server-side and broadcast back to all surfaces.

## Music

- Source folders live at the workspace root: `themewise audio/<theme>/` (themes plus `standby`).
  `scripts/audio-scan.mjs` scans them into `public/audio-manifest.json`, measures duration and
  loudness (ffmpeg when installed), and copies files to gitignored `public/audio/themes/<id>/`.
- `musicLibrary.js` resolves the active track per theme from `config.musicLibrary`, then the
  manifest default, then the first track. Per-track settings: display name, trim dB, loop mode
  (`seamless` or `crossfade`), overlap seconds, loop start/end.
- `fx/music.js` plays the resolved track on `/stage`. It decodes into a small LRU cache, applies
  loudness gain (`targetLoudnessLufs - measured + trim`), loops seamlessly or schedules a
  crossfade inside the loop region, and keeps the phase rules: INTRO/JUDGING play the team
  theme, PERFORMANCE and score appearances are silent, `original` countdown ducks to 25%,
  applause restores the track, STANDBY always uses the standby theme.
- The operator preview uses the same track files on `/control`; when "Also play preview on
  stage" is checked, `/api/preview` sends a stage-only SSE cue. The stage fades its show track
  out, loops the preview, then resumes the show track on stop.
- Operator steps for folders, scanning, tracks, loops, names and preview: `docs/MUSIC_LIBRARY.md`.

## Settings, sync, and offline fallbacks

- Theme names (`config.themeNames`) and per-track settings (`config.musicLibrary`) are ordinary
  config: `PATCH /api/config` merges them per theme and per track, so two control devices editing
  different themes cannot erase each other. The merged config is persisted into
  `server/.show-data.json` and broadcast to every connected surface, so the stage labels and the
  library panel update live and the settings survive a server restart.
- Display names are applied everywhere through `displayThemeName` / `eventTypeDisplayName`
  (stage banner, control running order, judge header, settings form). Folder ids never change.
- Offline or degraded states:

  | Situation | Behaviour |
  | --- | --- |
  | `public/audio-manifest.json` missing | Control shows a warning; the stage keeps its last view and falls back to the legacy pack track (royal loop) |
  | ffmpeg not installed | Manifest marks loudness unmeasured; gain stays 1.00× until a rescan with ffmpeg |
  | Selected track removed by a rescan | Theme default is used and the control panel names the missing track; a stage preview cue re-fetches the manifest once |
  | Audio file fails to decode | ogg falls back to mp3, then the engine keeps the current loop and logs a warning |
  | LAN/SSE connection lost | Surfaces mark the connection, the stage keeps playing the decoded loop, and `localAdapter` reconnects |

## Runtime files (never commit or reset)

- `server/.show-data.json` — live show state.
- `server/.show-secrets.json` — operator/scorer PINs.
- `server/.show-snapshots/` — startup and 5-minute restore points. If the live file is unreadable
  at startup it is renamed to `.show-data.json.corrupt-<ISO>` and the newest readable snapshot is
  restored automatically. Saves go through `.show-data.json.tmp` and an atomic rename.
- `public/audio/themes/` and `public/audio-manifest.json` — generated from the source folders.

Back up the first three privately before any server or data change.
