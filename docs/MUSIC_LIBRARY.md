# Music library — short operator how-to

Everything stays local: the scanner reads folders, writes a manifest, and the stage plays
from it. No internet is used.

## 1. Put audio files in the theme folders

```
../themewise audio/
  semiclassical/   ← Semi Classical Dance (classical-dance) theme
  folk/            ← Folk Dance theme
  standby/         ← STANDBY music (royal loop)
  teachers/        ← TEACHER'S DANCE (teachers dance.mpeg)
  retrometro/      ← RETRO METRO (retro metro.mpeg)
```

Since 24 Nov 2026 each folder holds only the owner's selected track (Semi Classical 2,
Folk 2, the royal loop, and the two supplied `.mpeg` files); the other tracks were removed
to keep the project small. To offer more choices again, drop files back in and rescan.

The scanner's default source is the **sibling** `themewise audio/` directory, not a folder
inside this project. `SHOW_AUDIO_DIR` can override it. Files are copied into local public
assets by the scanner; the browser never reads the source folder or a remote URL.

- The **folder** decides the theme. Any `.ogg`, `.m4a`, `.mp3`, `.mpeg` or `.wav` is picked up; more than
  one file per folder is fine. `.mpeg` is treated as a legacy MP3 container and only used when a
  folder has no newer format. The owner can add 3–4 approved instrumental tracks to each new folder.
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

Audio needs one click, tap or key press per browser tab before it can start (browser rule). The stage shows no
button for this: click once anywhere on the stage screen; `/control` shows “Stage audio: needs one click on the stage
screen” until it is unlocked. Control previews ask you to press Preview/Play.

## 3. What plays when

| Phase | Music |
| --- | --- |
| STANDBY | Standby theme (royal loop) |
| INTRO | The selected team's theme track (teachers/retrometro use the supplied `.mpeg` file; the royal loop only if a folder has no audio). It is decoded during Standby; the standby music fades out over 0.6 s and the intro track then fades in smoothly over 2 s (slow start, gentle landing) |
| SCORE_COUNTDOWN | Theme music is silent; the drawn countdown plays one heartbeat per number (the supplied films' own lub-dub, saved as `/assets/audio/heartbeat_beat.wav`) |
| SCORE_REVEAL | Theme music off. Each judge's number lands on the supplied score sound, the total on the total-score swell, then the applause (10 s); music returns with the next Standby |

The live flow is STANDBY → INTRO → SCORE_COUNTDOWN → SCORE_REVEAL → **Go to Standby**.
Scores can be entered in STANDBY/INTRO before Auto Show. PERFORMANCE/JUDGING are retired
saved-phase aliases of INTRO, and RESULT_HOLD is an alias of SCORE_REVEAL.

Every countdown is drawn live in its theme and always counts down from 7. The per-category
countdown films, their selector, the countdown video sound and the heartbeat volume slider
were removed on 24 Nov 2026; if a drawn countdown ever fails to start, a plain numbered
countdown is shown instead.

Music volume and mute are in `/control` → Audio (with Bang and Applause). Ordinary INTRO
updates and replay of the same track do not restart the music.

## 4. Saving, sync, and failures

- Track choices, trim, loop settings and theme names are saved in the show data and survive a
  server restart. Two control devices can edit different themes without erasing each other;
  every change reaches the stage live.
- If the manifest is missing: `/control` warns and the stage uses the pack's local fallback
  (the royal loop).
- If a folder is emptied and rescanned, that theme shows the missing-track warning (not an
  error) and falls back to `/assets/audio/royal_loop.ogg` until a replacement is scanned.
- If the selected track disappears after a rescan: the theme default is used and the panel names
  the missing track.
- If a file cannot be decoded: the mp3 sibling is tried, then the current loop keeps playing.
- If the laptop hotspot drops: the stage keeps playing its decoded loop and the pages reconnect
  when the server returns.

## 5. Deferred

Future: add a lock for theme music selection once the show starts, only when requested by the owner.
