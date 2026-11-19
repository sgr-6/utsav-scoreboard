# Music library — short operator how-to

Everything stays local: the scanner reads folders, writes a manifest, and the stage plays
from it. No internet is used.

## 1. Put audio files in the theme folders

```
themewise audio/
  semiclassical/   ← Semi Classical Dance theme
  folk/            ← Folk Dance theme
  standby/         ← STANDBY and leaderboard music (royal loop)
```

- The **folder** decides the theme. Any `.ogg`, `.m4a`, `.mp3` or `.wav` is picked up; more than
  one file per folder is fine.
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
| STANDBY, LEADERBOARD | Standby theme (royal loop) |
| INTRO, JUDGING | The selected team's theme track |
| PERFORMANCE | Silent |
| SCORE_COUNTDOWN (`original`) | Theme track ducked to 25% under the countdown |
| SCORE_COUNTDOWN (`heartbeat` / `video`) | Silent |
| SCORE_REVEAL, RESULT_HOLD | Silent until the applause cue starts, then the theme returns |

Music volume and mute are in `/control` → Audio. Judging after a replay continues the same
track instead of restarting it.

## 4. Saving, sync, and failures

- Track choices, trim, loop settings and theme names are saved in the show data and survive a
  server restart. Two control devices can edit different themes without erasing each other;
  every change reaches the stage live.
- If the manifest is missing: `/control` warns and the stage plays the legacy royal loop.
- If the selected track disappears after a rescan: the theme default is used and the panel names
  the missing track.
- If a file cannot be decoded: the mp3 sibling is tried, then the current loop keeps playing.
- If the laptop hotspot drops: the stage keeps playing its decoded loop and the pages reconnect
  when the server returns.

## 5. Deferred

Future: add a lock for theme music selection once the show starts, only when requested by the owner.
