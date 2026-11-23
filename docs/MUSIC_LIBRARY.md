# Music library — short operator how-to

Everything stays local: the scanner reads folders, writes a manifest, and the stage plays
from it. No internet is used.

## 1. Put audio files in the theme folders

```
../themewise audio/
  semiclassical/   ← Semi Classical Dance (classical-dance) theme
  folk/            ← Folk Dance theme
  standby/         ← STANDBY music (royal loop)
  teachers/        ← TEACHER'S DANCE; empty until owner supplies tracks
  retrometro/      ← RETRO METRO; empty until owner supplies tracks
```

The scanner's default source is the **sibling** `themewise audio/` directory, not a folder
inside this project. `SHOW_AUDIO_DIR` can override it. Files are copied into local public
assets by the scanner; the browser never reads the source folder or a remote URL.

- The **folder** decides the theme. Any `.ogg`, `.m4a`, `.mp3` or `.wav` is picked up; more than
  one file per folder is fine. The owner can add 3–4 approved instrumental tracks to each new folder.
- The folder names, theme ids and the event-type → theme mapping live in
  `audio-themes.json`. `standby` uses `"kind": "standby"`.
- Rescan after adding or renaming files:

```bash
npm run audio:scan
```

`npm run dev` and `npm run build` run it automatically. Install ffmpeg to measure loudness;
without it every track plays at 1.00× gain and `/control` shows a warning.

## 2. Choose the music in `/control` → Music library

- **Active track** — click a track's radio button. That track plays for the theme on the stage.
- **Trim** — ±dB on top of loudness matching; the displayed `gain` shows the result.
- **Loop & crossfade** — `Seamless` uses the file's own loop; `Crossfade` overlaps the loop end
  with its start (`Overlap` seconds). `Loop start` / `Loop end` narrow the looped region;
  leave the end blank to use the whole file.
- **Display name** — shown on the stage banner, running order and judge header. Folder names
  never change. You can edit names in the library header or in Settings.
- **Preview** — plays on the control device. Tick **Also play preview on stage** to hear it on
  the projector; the stage fades its show track out, plays the preview loop, and resumes on stop.

Audio needs one click/tap per browser tab before it can start (the stage shows an “Enable
audio” gate; control previews ask you to press Preview/Play).

## 3. What plays when

| Phase | Music |
| --- | --- |
| STANDBY | Standby theme (royal loop) |
| INTRO | The selected team's theme track; royal-loop fallback for empty teachers/retrometro folders |
| SCORE_COUNTDOWN | Theme music is silent; the selected countdown film carries its own audio |
| SCORE_REVEAL | Silent until the applause cue actually starts, then the theme returns |

The live flow is STANDBY → INTRO → SCORE_COUNTDOWN → SCORE_REVEAL → **Go to Standby**.
Scores can be entered in STANDBY/INTRO before Auto Show. PERFORMANCE/JUDGING are retired
saved-phase aliases of INTRO, and RESULT_HOLD is an alias of SCORE_REVEAL. Older instructions
about a silent PERFORMANCE phase or `original`-mode 25% ducking are historical, not live
controls; `countdownMode` is removed during configuration normalization. This theme addition
preserves that source behavior rather than restoring the old modes.

Both new categories default to the same folk countdown film, from 3 s to the 10 s reveal cue
(seven seconds). Explicit per-category film/cue/volume choices or no-film choices remain respected.

Music volume and mute are in `/control` → Audio. Ordinary INTRO updates and replay of the same
track do not restart the music.

## 4. Saving, sync, and failures

- Track choices, trim, loop settings and theme names are saved in the show data and survive a
  server restart. Two control devices can edit different themes without erasing each other;
  every change reaches the stage live.
- If the manifest is missing: `/control` warns and the stage uses the pack's local fallback.
- Empty `teachers`/`retrometro` folders produce the existing missing-track warning, not an error;
  both packs use `/assets/audio/royal_loop.ogg` until approved tracks are scanned and selected.
- If the selected track disappears after a rescan: the theme default is used and the panel names
  the missing track.
- If a file cannot be decoded: the mp3 sibling is tried, then the current loop keeps playing.
- If the laptop hotspot drops: the stage keeps playing its decoded loop and the pages reconnect
  when the server returns.

## 5. Deferred

Future: add a lock for theme music selection once the show starts, only when requested by the owner.
