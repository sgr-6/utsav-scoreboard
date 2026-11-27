# Utsav Scoreboard — BGS UTSAV 2026 Project Context and Maintenance Handoff

Last verified: **19 November 2026**. This document describes the current working tree, not just the last Git commit. It is intended for OpenCode or another developer/assistant continuing this project.

## 1. Read this first

The project is **Utsav Scoreboard** (folder `utsav-scoreboard`): a **local/LAN cultural-event stage management and scoring system** for **BGS UTSAV 2026 / Founders Day**, branded **BGS Group of Institutions**. It replaced an unrelated launch-countdown application in the same repository.

The most important constraints are:

1. **Run locally only. Do not host or deploy without fresh, explicit approval for that deployment.** The user said: “for now just run locally ill ask u later to host it” and “no deploy for now ask mee everytime ur gonna deploy”.
2. **Do not commit or push unless explicitly requested.** Do not change Git configuration or bypass hooks.
3. **Preserve the existing running order, team IDs, scores, published results, phase, and PIN files.** Never reset the real show or replace its state with demo data to test a change.
4. **Judges do not have to use the application.** The operator collects their scores verbally and enters them. The alternate scorer route is optional, not a judge-device requirement.
5. **Add the three judge scores; never average them.** Each score is an integer from 0 to 100. For example, `80 + 90 + 100 = 270`; three judges can total 300. Older memories or specifications about averages are superseded.
6. **Never display a performance timer.** An entry's stored `durationSec` is not permission to add one.
7. Keep the current cultural-event styling. From the supplied PPTX, only the **Swamiji portrait** and **`|| JAI SRI GURUDEV ||`** were approved. On 18 November 2026 the user separately approved two supplied artworks and asked to replace the earlier drawn frame: the **golden floral frame** from `golden borders/abstract-golden-floral-frame-border-dark-blue-banner-design` (now the only stage border, transparent fill so each theme shows through) and the **circular medallion ring** from `imgs/swamiji round logo.png` (revolving slowly clockwise around the upright portrait). The same day the user asked for the heavy vintage slab lettering in `imgs/font.png` throughout and for a SCORE_REVEAL badge in the style of `imgs/score bg (1).jpg`; both are now implemented (local Bevan font, circular gold ribbon badge). Do not recreate the PPTX invitation background, ribbon, or its other rings/corners.
8. Preserve the portrait's full head/crown. A previously cropped head was corrected.
9. Implement only the requested change. This handoff does not authorize unrelated redesign, dependency upgrades, new infrastructure, paid generation, or unfinished-feature implementation.
10. For the offline phone workflow, keep every browser asset and API request same-origin. Do not reintroduce Google Fonts, CDNs, analytics, or any external network call.

Current source and the user's latest instruction take precedence over this dated document. Verify relevant source before changing it.

## 2. Completion status and immediate runtime state

### Implemented and verified

- Hash-routed stage, operator, and optional scorer surfaces.
- Server-authoritative local/LAN synchronization using REST and Server-Sent Events (SSE).
- Persistent show state, separate operator/scorer PINs, and operator-only show control.
- Show phases, running-order editing, score entry, confirmations, reopening, locking, and score publication.
- Summed totals throughout shared scoring, both backends, stage display, operator/scorer views, leaderboards, CSV, and printable standings.
- Existing saved average-based reveals are recalculated from their original judge scores on server startup without discarding the show.
- Removed judge slots are excluded from raw scores, summaries, published totals, and rankings.
- Larger, higher-contrast stage typography, including long-name wrapping; the projected show has no standings screen (printable standings remain an operator report).
- Corrected Swamiji portrait and approved Gurudev text on standby; the Gurudev line sits at the top of the header area, and the standby no longer shows a `Next up` line.
- The countdown screen no longer renders an extra `Reveal in` caption; its compact team nameplate moves slowly to a right-side rail to avoid text baked into the video.
- The countdown clock now pauses and resumes without losing elapsed time, seeks on reload from the backend timestamp, retries video playback after an audio-gesture click, and pauses/resumes fallback timers and audio together.
- Score reveal plays a supplied riser, then shows each judge's score at full total size in the middle of the badge so the hall can read it, holds it about 0.95 s, and flies it into that judge's card on the right before the next judge; the settled total then lands with glitter and confetti. Applause starts 650 ms after the total and plays the supplied 9.8-second recording at native 1× speed without truncating its tail. The reveal stays on screen until the operator presses **Go to Standby** (which selects the next team, or the final standby after the last entry); there is no separate result-hold screen. Leaderboard rows hit on scaled booms for the first page only; later pages cross-fade in silently every 9 s. Performers are no longer shown on the stage nameplate.
- 2026-11-18 evening batch: every stage phase gets the approved gold floral SVG frame (vine and heart-leaf corners, centre crest, side ornaments, twinkling glints, gradient dots, chrome spark and sheen; dimmed during PERFORMANCE and SCORE_COUNTDOWN). The standby screen renders the deco purple smoke with a **grand** denser-scrollwork variant plus a top-center crest and a gold medallion ring around the Swamiji portrait (per the approved deco reference), and the "Stage ready" caption was removed. Three theme packs (`folk`, `semiclassical`, `classical`) carry palette/backdrop/motion/particles/typography/audio/border and are referenced by event types; event-type packs resolve one hop to a theme ref. Music only crossfades between scenes (never overlapping sources). The legacy countdown film now plays at 1.5× so the countdown phase lasts about 10.3 s end to end.
- 2026-11-18 late: the drawn SVG frame is removed from every phase and replaced by the supplied golden floral artwork, pre-rendered as a transparent 3840×2160 `public/assets/bgs/stage/golden-floral-frame.png` (the dark blue fill is keyed out so each theme's backdrop shows through; it still dims under PERFORMANCE and SCORE_COUNTDOWN). The standby medallion is now the supplied ornate ring, cropped to transparent `public/assets/bgs/swamijis/medallion-ring.png`, revolving clockwise once every 60 s with a GPU transform while the approved upright portrait and `|| JAI SRI GURUDEV ||` stay still and uncropped. The external source folders (`golden borders/`, `imgs/`) are read-only and are never read at runtime.
- 2026-11-18 late (font + score reveal): the display/digital/cert/title faces are now the local Bevan vintage slab (the face closest to the supplied `imgs/font.png` headline), bundled same-origin from `public/assets/fonts/bevan.ttf` (SIL OFL 1.1, licence alongside) with no runtime Google Fonts/CDN request; the four theme packs reference it too. SCORE_REVEAL is rebuilt with breathing room: Swamiji medallion (same revolving ring) on the left, a 600×600 circular gold-ribbon score badge in the middle (event label on the top arc, "FINAL SCORE" on the inner arc, "BGS UTSAV 2026" on the lower gold band, maroon rings/stars on a diamond-pattern rim) with the summed total overlaid, and the judge rows stacked on the right, all vertically centred on the badge. The badge's slam/riser/glitter/applause choreography is unchanged. Top HUD text on PERFORMANCE/JUDGING and the leaderboard header were moved below the frame crest, and the PERFORMANCE/JUDGING nameplate was lifted above the bottom crest, because those crests paint over the scene.
- 2026-11-18 final polish: the badge's curved text is optically aligned (event label on a 204 px top arc at 27–36 px, "BGS UTSAV 2026" on a 228 px lower arc at 23 px, total at 55%); judge scores reveal one at a time at 148 px and fly into the right-hand stack; INTRO no longer shows "Performance x of y"; PERFORMANCE no longer shows an "in progress" hint; the college logo/wordmark is removed from every stage nameplate; and the occasion reads "18th Founder's Day" (seed, page title, standby, leaderboard). A saved legacy RESULT_HOLD phase is mapped to the SCORE_REVEAL actions, so old live data still advances with one press.
- Operator audio panel now controls music, bang, and applause volume/mute plus three countdown modes (`original` = ducked theme loop with countdown video sound, `heartbeat` = heartbeat ramp with muted video, `video` = full video sound plus heartbeat). Mode changes apply to the next countdown; the heartbeat slider is shared by the two heartbeat modes. Config, normalization, defaults, and the strict whitelist are shared by both backends (`src/show/audioConfig.js`).
- Footer is hidden app-wide (operator toggle retained in config only). The operator audit-log panel was removed, and reopening a score no longer requires or records a reason; all writes still require an authenticated operator.
- CSV exports neutralize spreadsheet formula prefixes in text cells.
- Operator safety additions: reset-entry now requires a 1.5 s press-and-hold (keyboard hold supported); the panel can download a full JSON show backup; the server writes a timestamped snapshot on startup and every 5 minutes to `server/.show-snapshots/` (newest 72 kept, ignored by Git); sound-check buttons send a test bang, applause, or heartbeat to connected stage screens without changing show state.
- The browser is fully same-origin/offline: external font links are removed, a strict Content Security Policy blocks external requests, and printable standings use a delegated click handler instead of inline script.
- Phone controller and judge login work over the laptop hotspot LAN. `/api/network` returns phone-ready URLs, the operator panel shows them, LAN-hostname devices are forced to the live backend, and both operator/scorer logins were verified through a non-loopback LAN address.
- Real-device diagnosis found and fixed the final blocker: Fedora `firewalld` puts NetworkManager hotspots in `nm-shared`, which rejected port 8787 until explicitly opened. A laptop Wi-Fi AP with phones joined over Wi-Fi only was verified; the user confirmed the phones reached the site.
- Latest audio-control repair (19 November 2026): 98 tests across 7 files and an isolated production build passed. Standby volume/mute updates keep the same loop source instead of restarting it and use the short control fade. Countdown music mute now reaches the video/fallback audio without muting heartbeat or reveal cues. Heartbeat seeking includes load/resume delay and retries after audio unlock even when muted video already plays; its sound-check stop timer starts only after playback. SSE subscriptions report their current surface separately from authentication so sound checks reach operator-authenticated stage tabs without reaching controller tabs. Isolated browser checks verified live slider/mute values, a nonzero heartbeat signal, sound-check cleanup, both heartbeat countdown modes, pause/resume seeking and captured-mode behavior. Physical speaker loudness remains unverified. The existing live server/build were not restarted or replaced during these tests. After the user explicitly approved "Restart now", fresh private state/PIN backups were taken, the confirmed port-8787 Node process was stopped during STANDBY, the repaired build was generated into `dist/`, and the local server restarted. Public config/event types/entries/judges/show state/reveals/leaderboard matched the pre-restart view, both runtime files remained byte-identical, the saved operator PIN authenticated, and HTTP served `index-j1DBI5G9.js`. Devices must refresh, reauthenticate and enable stage audio again.
- Earlier music pass: 91 automated tests and a production build passed. Isolated Chrome confirmed INTRO-only folk playback (including replay), royal music in JUDGING/countdown/applause/standby, and performance/reveal fades to silence. Prior checks confirmed zero music gain throughout score appearances, a 1.5 s fade-in only at actual applause startup, selected-volume restoration, default standby music before and after classical events, and theme motion safeguards (section 13).
- Folk theme audio: folk-dance and its drama stub use the supplied `folk_loop.mp3` only in INTRO. All their other phases select the default royal loop, retaining PERFORMANCE silence and score-reveal silence until applause. Classical scene music is unchanged.
- 2026-11-19 JUDGING centre: the "Judges are scoring" screen now shows `|| JAI SRI GURUDEV ||` above the same Swamiji portrait inside the revolving medallion ring (`medallion("judging-guru")`, 360 px design-scale, 60 s clockwise turn), centred between the top banner and the bottom nameplate with a gentle fade-up entrance. It pauses with operator pause/hidden tab and stays still under reduced motion. Verified in an isolated browser run across folk, semiclassical and classical themes; the user guide was not regenerated for this visual-only change.
- Portable DOCX and PDF operator guides in `docs/` were regenerated on 19 November 2026 as Version 2.8 with an INTRO-only folk loop plus silent score reveals, applause-triggered music fade-in, default standby music, complete scores on impact, native-speed full-length applause, single-press standby and operator controls (8 pages).
- 2026-11-19 repository cleanup and modular pass: the project is now **Utsav Scoreboard** (`utsav-scoreboard`, version 2.0.0 in `package.json` and `package-lock.json`) in `G:\Projects\sagar\v2\problem stmts\utsav-scoreboard`. Old launch-countdown artifacts were removed (root `test-*.png` screenshots, unused root `countdown.mp4` duplicate, Firebase hosting files and local artifacts, duplicate `public/audio.mp3`/`.mpeg`, empty docs lock folder). App-owned sources (`themewise audio/`, `bg music/`, `bgs_utsav_audio/`, `golden borders/`, `imgs/`, `temp1/`, `vibe_videos/`) were preserved. The operator module was split: shared escaping in `src/util/html.js`, the music-library panel in `src/control/musicLibraryPanel.js`, leaving `control.js` as the panel shell. `docs/ARCHITECTURE.md` and `docs/FUTURE_TODO.md` were added.
- 2026-11-19 music-library playback (Phase 3): stage music now resolves the active track from the manifest and operator config instead of hard-coded theme URLs. `src/fx/music.js` applies loudness/trim gain, seamless looping with loop points or scheduled crossfade loops, an LRU decoded-buffer cache, and the standby theme for STANDBY/LEADERBOARD. The phase choreography is unchanged: team theme for INTRO/JUDGING, silence in PERFORMANCE and score appearances, 25% duck for `original` countdown, applause-triggered restore, 1.5 s transitions without overlapping sources. Stage preview cues from `/control` play through a separate looping source and resume the show track on stop. 110 tests and an isolated production build passed; an isolated server/browser run verified STANDBY → INTRO → PERFORMANCE → JUDGING, the preview cue reaching only the stage, and zero console errors. Live state and PINs were not touched.
- 2026-11-19 music-library persistence (Phase 4): theme display names and per-track settings (active track, trim, loop mode, overlap, loop start/end) are merged per theme and per track in `PATCH /api/config`, persisted into `server/.show-data.json`, and broadcast to every surface, so two control devices cannot erase each other's edits and the settings survive a restart. Display names flow through `displayThemeName`/`eventTypeDisplayName` on the stage, control order, judge header and settings form. Offline fallbacks: a missing manifest or ffmpeg leaves the stage on the legacy royal loop with a control warning; a removed active track falls back to the theme default; a failed decode tries the mp3 sibling; a lost SSE connection keeps the decoded loop playing until reconnect. A stage preview cue re-fetches the manifest once so a rescan performed after an offline start is picked up. `tests/server.test.js` now proves restart persistence and SSE sync; `tests/musicLibrary.test.js` covers the manifest-less fallbacks. 112 tests across 8 files passed; live state and PINs were not touched.
- 2026-11-19 music-library testing and how-to (Phase 5): edge cases are covered by tests — a 0.5 s track falls back to a seamless loop with no crossfade timer, a two-hour track keeps loop points inside the buffer and schedules its crossfade at the loop end, a missing track or preview file fades out and recovers without exceptions, two operator sessions editing different themes merge without loss, and SSE errors step through reconnecting → offline while keeping the last view and recover on the next state frame (`failures` now resets on open/state). The operator how-to is `docs/MUSIC_LIBRARY.md` (folders, scanning, active track, trim, loop settings, names, preview, phase rules, failures). 119 tests across 8 files passed; live state and PINs were not touched. Live PA/projector and a real phone disconnect/reconnect remain rehearsal items.
- 2026-11-19 stage JUDGING: the "Judges are scoring" banner and its pulsing red dot are removed from the stage screen; the phase now shows only `|| JAI SRI GURUDEV ||`, the Swamiji medallion and the compact nameplate. The banner/dot CSS and keyframes were deleted with the markup.
- 2026-11-21 countdown films and applause replaced: the owner supplied `edits ss/countdown_folk.mp4` and `countdown_semiclassical.mp4` (12 s, heartbeat only, burst at 10.0 s) and `edits ss/applause.mpeg`. They now sit at `public/video/countdown/folk-dance/countdown.mp4`, `.../classical-dance/countdown.mp4` and `public/assets/audio/applause.mp3` (the stale `applause.ogg` was removed). The `video-manifest.json` was rescanned (1920×1080, 12 s, start 3 s, burst 10 s) and the video scanner gained an MP4 header fallback for width/height when ffprobe is absent. The applause recording is trimmed of lead-in silence and loudness-matched at decode time (applause cue only), with existing triggers, volume controls and master mute unchanged. Previous recordings are kept outside `public/` in `backups/countdown-2026-11-21/` and `backups/audio-2026-11-21/` (gitignored) until the owner confirms the replacements.
- 2026-11-23 INTRO brand corrections: the cinematic INTRO header forces lining numerals (`font-variant-numeric: lining-nums`, OpenType `lnum`) so "18th" and "2026" render at full cap height instead of Cormorant's old-style figures. The owner-supplied BGS & SJB emblem now sits left of the institution name in the INTRO footer on every theme; it is a local transparent 448×448 WebP (`public/assets/bgs/brand/bgs-sjb-emblem.webp`, credits alongside). The principal's quote was reviewed and explicitly not added. No live show data was changed.
- 2026-11-21 UI pass on the projector screens: the cinematic INTRO header now uses Cormorant Garamond 600 with a soft backing plate for contrast while keeping the photo visible; the rule under "Dance" is measured from the word span and sits ~11 px below it at any theme-name length ("Folk Dance", "Semi Classical Dance", edited names); the bottom brand line was resized and lifted clear of the frame ornaments. SCORE_REVEAL now shows the theme label larger at the top, the **college name centred between the heading and the score badge** (new `np-college` line, wrapped and balanced for long college names), the Swamiji medallion enlarged from 300 px to 380 px design scale, and a soft warm light pool with edge vignette behind the badge row so the judge cards and total stay readable. Verified on an isolated server at 1920×1080, 1366×768 and 2560×1080 for both themes; 245 tests pass. Live state, PINs and the port-8787 server were not touched.

- 2026-11-23 Teacher's Dance score badge: the owner supplied `temp/teachers dance score.jpeg` "only for teachers dance score". It is cut out to transparent 908×908 WebPs (background flood-filled from the edges, rim un-blended so no grey halo) and split at radius 298 px, inside the solid dark ring, into `public/assets/themes/teachers/score/teachers-score-ring.webp` (dotted ring + petals, turns) and `teachers-score-core.webp` (labels + white window, still); the ring layer extends 6 px under the core so the join never shows. They are referenced as `scoreBadge.ring`/`.core` on the `teachers` theme pack; every other theme keeps the drawn gold badge. Its labels are baked in, so a renamed display name does not change them. Its white window is ~40% of the badge, so this badge renders at 620 px design width with a 100 px total centred in the window. On every badge only the outer border rotates (`.score-badge-ring` / the drawn badge's `.score-badge-rim`, 60 s clockwise like the medallion), paused with the show/hidden tab and still under reduced motion. **The supplied artwork read "BGS UTSAV 2025"; the year was corrected to 2026 in the core layer (the 5 erased and a matching 6 drawn at the same spot in Segoe UI Bold sized to the existing digits; the previous layer is kept in `backups/teachers-cast-2026-11-23/teachers-score-core.2025.webp`).** A cleaner artwork file from the owner can still replace it.
- 2026-11-23 College-only naming (owner: "hardcode remove team name section, only clg name to be included in the whole application"): the college is now the only name for an entry everywhere. Stage INTRO card, countdown plate and SCORE_REVEAL nameplate show `entry.college` (omitted when blank); the operator running order and "now" card, scorer header, printable standings (`College` column) and CSV (`Event, Order, College, ...`) no longer show a team. Like `department`, stored `teamName` values stay in `.show-data.json`/backups but are stripped from every role view and the leaderboard, and the entry API no longer writes them. The entry form has no team-name field; College is required for new entries and can't be blanked (server and rehearsal both reject with "College is required."). At the time of the change two live entries had no college; fill them in the operator panel or they show no name on stage.
- 2026-11-23 20-second show (owner: "the total show for a team shld be 20seconds", then "keep 7 seconds countdown as it was before"): Auto Show is standby 1 s → intro 6 s → countdown 7 s → reveal 6 s. Every intro entrance animation already finishes by ~3.7 s, and the reveal's total still lands at 5.3 s with applause at 5.95 s (it plays out on the held score screen). The countdown and films are unchanged from before the 20 s work: 7 s, films from 3 s to the 10 s burst (`public/video-manifest.json` back to start 3 s). Verified on an isolated stage with a real run: intro 1.06 s, countdown 7.03 s, reveal 14.05 s, Auto Show finished at 20.06 s, film first frame at ~3.2 s.
- 2026-11-23 Music cut and reveal silence (owner: the intro song interfered with the start of the countdown, music must stop right after the countdown starts, and after the score reveal only the applause is wanted): going quiet now fades the theme music over 0.3 s instead of 1.5 s (a folk-style track swap at that moment is cut the same way, and no new loop is started under a silent scene), and the music no longer returns when the applause starts, so the score screen carries only the applause. Coming back is unchanged: the next Standby/Intro fades in over 1.5 s. Read straight from the music gain during a full run: 1.0 until the countdown began, 0.87 → 0.50 → 0.17 → 0 within 0.3 s, and 0 through the whole reveal. Note: "fade in the intro song a bit faster" was read as fading the intro song OUT faster at the countdown; if a quicker fade-IN at the start of the intro was meant, the intro fade is still 1.5 s (`FADE_SEC` in `src/fx/music.js`).
- 2026-11-23 Sequence time switches (owner: "three switches in control ... 20 / 25 / 30 seconds and adjust the screen timings accordingly"): `config.sequenceSeconds` (20 | 25 | 30) is set from three radio-style switches above the Auto Show button (click or arrow keys; they lock while a run is in progress, and a timeline bar plus the button label and hint line show exactly how the chosen time is split). The profiles live only in `SEQUENCE_PROFILES` (`src/show/stateMachine.js`): longer shows give the intro more hold time after its ~3.7 s entrances, count down from a higher number (7, 8 or 9 numbers, always a steady 1 s per beat, never a slower beat) and hold the score longer over the ~9.5 s applause. The server and rehearsal backend validate and persist it identically; the clock (`updateShowClock`), transitions (`resolve`), the stage (intro `--intro-duration`, countdown length) and the operator copy all read the same profile. Auto Show no longer rejects a run because the selected film's cue times differ from 7 s: the drawn countdown follows the profile, and a fallback film is retimed so its burst lands at the end. Verified live (30 s profile): Intro 1.02 s, Countdown 11.02 s, Reveal 20.02 s, 9 s countdown with 9 heartbeats a second apart; 466 tests pass. **Superseded 24 Nov: every profile now counts down from 7 (see below).**
- 2026-11-23 Live-drawn themed countdowns (owner: sync the ripple to the heartbeat once per number, fix the grainy look, and make four themed countdowns; chose "draw them live in code"). Analysis: the supplied films' ripple is baked into their frames and pulses with the film's own speeding-up heartbeat (rings every 0.12-0.6 s), and the grain is soft/hazy frames, not compression (H.264, 14-16 Mbps, 1920x1080, very low pixel noise), so neither could be fixed by editing playback. `src/stage/countdownScene.js` now draws every countdown on a device-pixel canvas in four designs picked from the entry's theme pack backdrop: **folk** (marigold petal rings, saffron sun-rays, Bevan gold digit), **classical** (lotus line-art, temple arches, diya flames, Cinzel gold digit), **teachers** (green chalkboard with smudges, chalk-wobbled rings, classroom doodles, chalk digit), **retrometro** (night sky, scrolling neon grid floor, vinyl grooves, lime/blue neon ring, Audiowide tube digit). Each beat (one per whole second, 7 for the 7 s countdown) launches a ripple ring from the centre (a second softer ring on the dub 0.3 s later), swells the ornament, thumps the digit and fills the sweep ring, all from the server countdown clock (`countdownState`/`pulseAt`/`beatPlan`, unit-tested); a short flash precedes the reveal bang. The heartbeat is the film's own first lub-dub (cut while the film preloads) or, with no film, the supplied `heartbeat_countdown_ramp` cue's first beat, through the shared filter/limiter chain (`createHeartbeatChain`, exported from `countdownFilm.js`) at the operator's Heartbeat level. The stage (`startCountdown`) tries the scene first and falls back to the film, then the standard numbered countdown, if a scene can't start; reduced-motion drops glow, sparks and background motion. Verified on an isolated stage: all four themes render; 7 heartbeats at 1.010-6.008 s (+/-8 ms of each whole second) then the bang at 7.08 s; 446 tests pass. Not yet judged on the real projector/PA.
- 2026-11-23 Countdown heartbeat in step with the digits (owner: "make the heartbeat sync with countdown, no need to increase pace"): measured on both films, the digit changes exactly on each whole film second but the film's own heartbeat speeds up (gaps ~1.0 s → under 0.6 s) and drifts off the digits. `src/stage/countdownFilm.js` now cuts the film's own first lub-dub (0.28-1.22 s, lub 0.02 s in) while the film preloads (offline decoder, so before audio unlock), mutes the film's soundtrack, and plays that beat at every whole film second from the start offset to the reveal cue (film 3..9 s = one per digit, 7 beats), through the same heartbeat filter/level/limiter. Beats follow the film's playback position (re-timed after any re-sync seek) and stop on pause/reveal/abort; a digit on screen for under 0.45 s still gets its beat at once (the picture starts a moment after the clock), an older one waits for the next digit. If the beat can't be cut or Web Audio is locked, the film's own (filtered/native) sound plays as before. Verified at the output on an isolated stage: 7 beats, 1.00 s apart (±8 ms), last at ~6.1 s, before the 7 s bang. Picture-to-beat alignment needs a visible window (a hidden browser pane freezes video) — check it at rehearsal.
- 2026-11-23 Bang at the countdown's end (owner: "at the end of countdown video there shld be a loud bang"): at the first instant of every reveal the stage plays a new `burst` cue = `reveal_bang_final` from 2.45 s at full level (measured the loudest/fastest supplied bang: -0.5 dBFS peak 91 ms in), with the riser in the same instant; guarded like the riser (not on a late/reloaded stage, stopped by Go to Standby, respects bang volume/mute). Verified live: starts in the same instant the countdown ends.
- 2026-11-24 Intro music on time (owner: "the music comes a bit late for intro ... starts right after the intro screen comes"): STANDBY → INTRO used to fade the standby loop out for 1.5 s, then fetch/decode the team's track, then fade it in for another 1.5 s (≈3 s+ late). Now the stage decodes the selected team's intro track during STANDBY (`music.prefetch`, sharing one decode with the real start) and entering INTRO hands over in 0.25 s out + 0.25 s in (`INTRO_FADE_SEC` in `src/fx/music.js`). Other fades are unchanged.
- 2026-11-24 New score/total/applause sounds (owner supplied `bgs_utsav_audio/score sound.mpeg`, `score sound total.mpeg`, `applause new.mpeg`; all plain MP3): copied to `public/assets/audio/score_sound.mp3`, `score_sound_total.mp3` and over `applause.mp3` (the old applause is in git history; there is no `applause.ogg`, so the new file is the one loaded). Measured in the browser: score sound = 0.22 s swish, transient at 0.43 s, -12.3 dB loudest 400 ms; total = swell from 0.10 s cresting at 0.60–0.64 s, 3.1 s long; applause 10.0 s, 30 ms lead-in (still trimmed/loudness-matched by `prepareCue`). Each judge's number now gets `score_sound` and the total gets `score_sound_total`, each started early (`SCORE_CUES` in `src/stage/stage.js`: judge 0.23 s early from 0.2 s in, total 0.5 s early from 0.1 s in) so the hit lands on the frame the number appears; a late/reloaded stage still skips them. `reveal_bang_boom_only` is no longer played. The countdown-end `burst` (reveal_bang_final) is unchanged, and the `reveal_bang` riser still builds under it but is cut at 1.8 s, just before its own boom, so it never doubles the first score sound (the cut is kept across pause/resume). Sound check "bang" now plays the score sound. Applause timing unchanged (650 ms after the total).
- 2026-11-27 No intro tick; audio delay (owner: "remove the bing sound when i press run autoshow also theres lag in video so give an option to sync audio so that i can lag audio to the video"): the "bing" was `sound.playThemeTransition()` (an 880->1200 Hz triangle blip) called from stage.js onPhaseEntered on every INTRO entry; removed (tests now count intro entries by particles.setPalette and assert no tick). New config `audioDelayMs` (0-500, 10 ms steps, `normalizeAudioDelay` in audioConfig.js; server normalizeConfig, rehearsal CONFIG_KEYS/seedState, seed 0). audio.js builds a DelayNode (max 0.6 s) as the last node: post -> [limiter worklet] -> delay -> destination, so all Web Audio (output bus, cue buses, music, heartbeatOutput) shifts together; `setAudioDelay` glides delayTime over 0.15 s. Control -> Audio slider with a live "N ms" readout. Verified in the browser: DelayNode present, delayTime 0.18 for 180 ms. The fallback film countdown's HTMLAudio is not delayed.
- 2026-11-26 Heart-window reveal (owner: "keep an good transition from countdown to score plz it looks bland"): heart styles replace the 0.65 s opacity dissolve with `revealThroughHeart` in countdownScene.js: each frame redraws the held last frame, cuts a heart window with destination-out (opaque #000 fill; a translucent inherited fillStyle first left a ghost frame) scaled by `revealWipeScale(q)` = 7.5 q^2.4 around the number over `REVEAL_WIPE.durationMs` 1000, strokes a glowing theme-colour rim (constant 16-unit screen width, fading in the last quarter), fades the carried rail, then tears down. The layer's .stage-film black backing is set transparent during the wipe (it otherwise showed as a black heart). The draw loop does not reschedule while `wiping`. Rings keep the dissolve. Verified by sampling the canvas every ~100 ms (window opens at ~0.25 s, clear at ~0.78 s, removed at 1.0 s) and a frozen composite frame showing the score screen inside the gold-rimmed window. tests/countdownDigits.test.js covers the cut and the teardown.
- 2026-11-26 FINAL SCORE legibility (owner: "final score text increase its not visible"): gold badge inner label 21 -> 30 units on a 600 badge, letter-spacing 0.3 -> 0.16 em so the arc stays over the top (about 27-153 degrees), arc radius 148 -> 150; checked large with the widest total "200": inside the dotted ring (r 176), clear above the number. The Teacher's Dance label is baked into its artwork (unchanged).
- 2026-11-26 Countdown number transition fix (owner sent a screen recording: "look its very bad transition"). The H.264 recording would not play in the built-in browser; frames were extracted with Windows.Media.Editing MediaComposition.GetThumbnailAsync from PowerShell (ICollection<MediaClip>.Add via reflection). It showed (1) the held final frame drawn with the old "2" mid-burst at full opacity and the "1" at 0.25 (at t = total, sinceBeat = 0), so "2" came back and dissolved into the score screen, and (2) a muddy 2/1 overlap at each change. `drawPunchedDigit` now draws only the final number, still, when waiting, reduced motion, `holdFinal` or remaining <= 0; the new number is solid at once (punch 1.3x -> 1); the old one starts at 0.45 opacity and is gone in 0.2 s. tests/countdownDigits.test.js draws the scene on a recording fake canvas to pin both. Verified on the test copy by hooking fillText: after "1" appears only "1" is painted through the reveal.
- 2026-11-26 Countdown suspense (owner: "can u make more interesting and suspense type"): tempo kept at 1 beat/s (owner's earlier steady-heartbeat request). `SUSPENSE` + `suspenseAt` (eased 0..1 build over the count) + `ecgAt` (P, QRS on the lub, T, smaller spike on the dub) in countdownScene.js; heart styles only: `drawSpotlight` (edge darkness to 0.62, closing in; last 3 s a glow-coloured edge pulse per beat), `drawEcg` (a trace each side, signal sampled d/speed ahead so spikes travel in over 0.65 s and hit the heart on the beat; wide screens stop the right trace 410 units from the edge, clear of the rail), heart size 0.94 -> 1.04 and squeeze +60 %, echo alpha 0.7 -> 1.2x, `drawPunchedDigit` (new digit 1.35x -> 1 over 0.24 s, previous digit bursts to 1.9x and fades over 0.32 s), last-3-s shake of 7 units on the lub. Verified at 1:1 and 16:9 on the test copy.
- 2026-11-26 Heart shape and finish (owner sent an outline heart icon: "use this type of shape and also make it more good looking like outstanding type"): the parametric 16 sin^3 curve is replaced by `HEART_SHAPE` measured from the image in half-widths (lobes: circles r 0.52 at x +-0.48, y 0.52; notch at y 0.32; widest x 1 at y 0.52; sides a cubic to the tip at y 1.77, 0.75 wide at y 1.14 and 0.38 at y 1.5, all pinned by tests). `HEART.halfWidth` 336 (wide) / 384 (square), drawn around the number (`digitAt` 0.8). Finish: radial inner glow, 0.9x inner line, 30-unit halo, 17-unit gradient tube (top lighter, tip deeper; `mixHex`), 4-unit white core, and a dash-offset glint once round per second; the wireframe grid is gone.
- 2026-11-26 Total score as large as possible (owner: "increase the total score as much as its possible without any distortion or overlap"): measured Bevan in the stage page (a first canvas measurement without the stage's @font-face used a fallback font and was wrong): widest total "200" inks 1.92 em x 0.68 em, 0.025 em below the line box centre, so width limits it. Gold SVG badge: cream disc r 178 -> 190 and dotted ring 164 -> 176 (lettering keeps >= 12 units clear), FINAL SCORE arc r 138 -> 148; total = 0.266 x badge width (was 128/540 = 0.237), "200" corners at r 163. Teacher's Dance artwork is fixed: window r 0.40, FINAL SCORE -0.38..-0.19, so 0.185 x badge width is already its maximum (unchanged). All total sizes are now written as badge width x ratio in style.css.
- 2026-11-26 Swamiji in a still gold ring (owner: "remove the revolving border on swamiji everywhere but keep that static small gold border"): medallion-ring.png measured by radius: gold ring 67-75 % of its radius inside the purple patterned band. `.guru-medallion` no longer rotates (guruRevolve removed) and a radial mask keeps only the solid gold, 68.3-74.9 % (owner then flagged a seam: the ring's inner cream/mauve bevel lines and a sliver of background, because nirmalanandanatha.png is opaque only to 95.5 % of its radius); portrait 66 % -> 97 % so its edge tucks under the gold and the ring image scaled 4/3 (left/top -16.667 %, 133.333 %) so the gold ring's outer edge meets the old medallion edge: same footprint on standby and both score layouts, Swamiji's photo a third larger.
- 2026-11-26 Heart countdown + Teacher's badge (owner sent heartbeat.webm: "instead of a circular borders rotating place a heart outline which beats accordingly to timing and the outline lines go away as circular lines move ... colour of outline shld match the theme ... keep a option in control to set it for red colour"; then "increase the teachers theme total score size and its logo size"). Reference measured by sampling frames in the browser (seeking did not refresh frames; played at 0.5x with requestVideoFrameCallback): a glowing wireframe heart that shrinks ~10 % (w 253 -> 227 px) twice per beat ~0.33 s apart, then rests. countdownScene.js: `HEART`, `heartBeatAt` (lub 1, dub 0.7, 70 ms squeeze, relax 9/s), `drawHeart` (classic heart curve, k = 21 design units wide / 24 square, centred 22 units above the digit's centre; echoes per lub/dub over 2.2 s growing as 1 + 5.5 q^1.4 to 6.5x, off every screen edge (owner: "the lines shld go outward of screen"), constant on-screen line width; clipped wireframe; glow outline 9 units + white core). New config `countdownStyle` ("heart-theme" default | "heart-red" | "rings") in revealLayout.js, validated on server/rehearsal, read live via the scene's `countdownStyle` getter; "rings" keeps the old ornament, ripples and sweep. Theme colour = the theme's ring colour/glow. Teacher's Dance image badge: total number 88 -> 100 per 540 badge everywhere; badge 390 (square classic), 385 (square Swamiji-on-top, ends 79.3 % vs title block 79.9 %), 305 (wide Swamiji-on-top); guru-top square row gap 12 -> 8.
- 2026-11-26 Retro v/s Metro, score layout switch, intro logo switch (owner: "also change retro metro to Retro v/s Metro everywhere how about swamiji goes at top and total scores move to left at scores screen keep an option to switch in control login" + "also keep option to move sjb bgs logo above sjb bgs inst... text"): theme name "RETRO V/S METRO" in audio-themes.json, audio-manifest.json and the seed label; `upgradeRetroName` in sync-server.mjs hydrateState upgrades a saved "RETRO METRO" theme-name override and event label only (verified on a copy of the live show). Control labels say "Retro v/s Metro". New config `revealLayout` ("classic" default | "guru-top") and `brandLogoPosition` ("beside" default | "above") in `src/show/revealLayout.js`, validated (400 / rejected) on server and rehearsal, set as data-reveal-layout / data-brand-logo on .stage-root (CSS only, live switch). guru-top makes .phase-reveal a grid ("guru guru" / "name name" / "badge cards") with .reveal-stage display: contents; wide uses Swamiji 190, badge 320 and a 140px team-block budget in fitRevealNameplate; square Swamiji 272, badge 400. Square classic Swamiji 330 -> 310 so the caption clears the title block on Retro v/s Metro. Square one-line intro title (RETRO V/S METRO) 86px, nowrap. Measured at 540² and 768x432, caption on and off: no overlaps.
- 2026-11-26 Real team list (owner sent "teams scoreboard.pdf", 4 scanned pages, no text layer; page images extracted and read): `server/seed.json` now holds the 2026 programme in schedule order, 55 teams: Day I 27.11 Semi Classical 14 (e1-e14) then Teacher's Dance 13 (e15-e27); Day II 28.11 Folk 14 (e28-e41) then Retro Metro 14 (e42-e55). Event type order follows the programme (Semi Classical 1, Teacher's 2, Folk 3, Retro Metro 4). Names as printed with spacing tidied ("BGS NPS(H)" -> "BGS NPS (H)"). Kept as printed, to confirm with the organisers: Teacher's Dance lists BGS IRS twice (#6 and #9) and has no BGS IPS; "SJB IT" vs "SJBIT" spelling differs between lists; Folk writes "SJB SAP/ADA/B.ED"; Retro Metro #4/#6 and #5/#7 share printed time slots (order kept). The seed replaces the placeholder list (the same 12 colleges in every theme); a running show keeps its saved teams until they are loaded.
- 2026-11-26 Intro header numbers at cap height: `capNumbers` moved to `src/util/html.js` and also used on the intro header ("18th Founder's Day & BGS UTSAV 2026") and Swamiji's caption on the score screen; the Bevan 1.164em rule covers `.cinema-header` and `.reveal-fest-caption`.
- 2026-11-26 Square score screen (owner: "make swamiji prominent increase size and rectify the total score, its getting out of borders"): the total's font was the wide badge's fixed 128 (88 on the image badge) on a 540 badge, so on the 380 square badge it overflowed the inner circle. Square screens now size it in the same proportion to the 370 badge (370 x 128 / 540, and x 88 / 540). Swamiji 280 -> 330. Measured at 540²: "237" spans 44 % of the badge width (inside the inner circle), "294" inside the Teacher's Dance window; Swamiji's column ends ~79 % with the caption on, above the title block (81.5 %).
- 2026-11-26 Square stage (owner: "the stage setup is for 1:1 ratio please gracefully set up everything for that ratio plz rectify if any overlapping or empty blank space is seen do it professionally"): before, a 1:1 screen got the 1920 × 1080 design scaled to its width (scale 0.5625 at 1080²) with empty bands, a stretched frame, JAI SRI GURUDEV on the top ornament, the Retro Metro dancer over the title, and the score screen squeezed into the top third with its bottom row on the title block. Now `applyScale` sets `data-aspect="square"` and scale = side / 1350 for w/h < 1.5 (`src/stage/stageAspect.js`); a square-only CSS block (end of style.css, prefixed `[data-aspect="square"][data-typography]` to outrank the font rules) stacks each scene. The frame adds a `.stage-frame-square` sibling of the unchanged `<img>`: background thirds of the same PNG (left/right at full height, centre strip), joined on the straight rails. Countdown ring scale side / 1540 on square screens; the team rail stays centred below it. `fitRevealNameplate` also shrinks the event line to 64 % of the width on square screens. Verified at 540² in an iframe (viewport emulation forced DPR 2 and cropped captures) on an isolated server copy, for all four themes (standby, intro, countdown, score), plus 4:3 (square layouts) and 16:9 (unchanged).
- 2026-11-26 No refresh on small changes, smooth intro fade-in (owner: "whenever i change any volume or clg(team) within a same theme the screen refreshes please rectify and also from going standby to intro the volume shld raise smoothly (fade in)"): reproduced on an isolated server copy with a DOM mutation recorder. A same-theme team pick in STANDBY was treated as a new scene (entryId in the structural signature) and rebuilt the whole scene, replaying every entrance animation; it is now not structural when the event type is unchanged (the standby markup does not depend on the team). Volume changes alone never touched the DOM. Non-structural re-renders now patch the scene in place (`src/util/morph.js`; the override panel is still drawn fresh), so a college rename during its intro changes one text node. Music: standby out 0.6 s (`INTRO_OUT_SEC`), intro in 2 s (`INTRO_IN_SEC`) on a smoothstep curve built from 24 linear ramps (not setValueCurveAtTime, which a later ramp cannot interrupt); `smoothUntil` keeps that curve going when a show update re-applies the level mid-fade.
- 2026-11-26 Heartbeat sound options (owner: "heartbeat slightly looks synthetic can u give some options which are natural here only ill select"): new config `heartbeatSound` ("film" default | "film-varied" | "chest" | "deep" | "clear"), list and per-beat variation in `src/show/audioConfig.js` (`HEARTBEAT_SOUNDS`, `heartbeatBeatVariation`), normalized on server and rehearsal. No natural recording exists locally: the `bgs_utsav_audio` cues were made by its own `synth.py`, and the film beat measures as a steady 50–70 Hz tone, identical every second. The natural ones are generated by `scripts/build-heartbeats.mjs` (`npm run audio:heartbeats`, seeded, files byte-checked by tests) into `public/assets/audio/heartbeats/` (22.05 kHz mono, four 1 s beats each, ~176 KB): noise-excited damped resonances for M1/T1 and A2/P2 with a quick upper knock, chest low-pass, small body response, tape-style saturation (within 0–3 dB of the film beat's loudness; S1 above −12 dB for 70–170 ms). The countdown scene plays variants in turn with ±1 % rate and up to −0.8 dB per beat (film-varied: ±2.5 %, −1.5 dB), fixed per digit so re-plans never change a beat. Control → Audio has a card per sound with ▶ to hear it on the control device (`playHeartbeatPreview({ soundId })`). The compact (laptop/phone) profile still re-voices any choice. Not yet heard by the owner on the venue PA.
- 2026-11-25 No black or white screens (owner: "theres black screen when switching btwn intro and countdown and also theres white one same after countdown to score please dont put any kind of black or white screen. fade in fade out perfectly"): the intro -> countdown dip to black (`introDip.js`, `.stage-dip`) is replaced by a direct crossfade (`src/stage/introCrossfade.js`): the countdown scene is prepared transparent on its own opaque layer above the intro and faded in with `player.fadeTo()` (Auto Show: prepared 1.6 s before the switch, 1.0 s ease-in-out fade landing on it; manual Next, or a planned fade that had not started by the switch: 0.6 s after it), and the intro is only replaced once covered. The countdown's white "bloom" (75 % cream over the last 0.28 s, then held and dissolved) is removed, so its real last frame dissolves into the score screen. Verified on an isolated test server copy (port 8797, scratch data): intro replaced at countdown opacity 0.9998, score screen built under opacity 1, held last frame dark (11,3,8). Note: a backgrounded browser page throttles timers to ~1 s, which is why the late-switch path exists.
- 2026-11-25 Applause recording and speed (owner: "put this for applause audio and keep option to select old and new and also option to change its speed from 0.8x 0.9x and 1x"): `applause new.mpeg` was already `applause.mp3` (byte-identical); the replaced recording is restored from git (blob `ac26f48`, commit before `82659ec`) as `public/assets/audio/applause_old.mp3` (9.6 s). New config `applauseTrack` ("new" default | "old") and `applauseSpeed` (0.8 | 0.9 | 1 default), normalized in `src/show/audioConfig.js` for server and rehearsal; anything else falls back to the defaults. Control → Audio has Recording and Speed buttons under the Applause slider. Both recordings are preloaded and trimmed/peak-matched; speed is the buffer playbackRate (pitch drops with it), kept across pause/resume. Applies from the next applause and to Test applause.
- 2026-11-24 Countdown always from 7 (owner: "in each time selection ie 20 25 30 the countdown shld be from 7 seconds only"): `SEQUENCE_PROFILES` are now 20 = 1/6/7/6, 25 = 1/9/7/8, 30 = 1/11/7/11 s (standby/intro/countdown/reveal); the freed seconds go to the intro hold and the score hold over the ~10 s applause.
- 2026-11-24 Stage audio button removed (owner: "remove that open stage audio thing"): the "Enable stage audio" button is gone from `index.html`, `main.js` and the CSS. Audio still needs one gesture per stage tab (browser rule): any click/tap/key press on the stage unlocks it, the stage reports its audio state to the operator panel 0.6 s after mounting, and the panel's hint now says to click once on the stage screen before the show.
- 2026-11-24 RETRO METRO background glitter (owner reference: a "rising colourful light particles" VJ loop on YouTube; only its title could be read): `src/fx/risingLights.js` draws colourful lights (lime, electric blue, magenta, cyan, violet, gold) rising through the scene in three depths — soft bokeh at the back, glow dots, small sparks in front, some flashing four-point glints — additively from pre-rendered sprites, time-based, ~380 lights at 1080p (raised 24 Nov on request: denser, brighter, more frequent glints). A persistent `.stage-rising-lights` canvas (z-index 11: above the backdrop, below stickers and content) is enabled only for the metro backdrop, follows show pause/hidden tab, dims to 0.7 in the countdown and 0.85 on the score screen, and draws a still frame under reduced motion. Checked visually on the dev server over the metro backdrop; not yet judged on the projector.
- 2026-11-24 RETRO METRO light streaks + glitter switch (owner sent a still from the reference video: dense vertical light streaks, red/orange at the top, gold in the middle, blue at the bottom; asked for it alongside the lights, "reduce strength and density a bit", with a switch in control): `risingLights.js` gains a `streaks` style — thin rising streaks (1–3.4 px core with a 3× soft halo, 70–460 px long, 60% with a gold glowing head) coloured by screen height (`streakColorAt`), about one per 9 px of width (~210 at 1920 px, roughly a third of the reference's density). `config.metroGlitter` (`src/theme/metroGlitter.js`: `both` default, `lights`, `streaks`, `off`) is validated and saved by the server and rehearsal backend, shown as **Settings → Retro Metro glitter** in /control and applied to the stage the moment it is changed (no Save needed). With `both`, the colour lights thin to 60% so the pair stays readable. Verified on the dev server: streaks alone and with lights over the metro backdrop, and the control switch in rehearsal mode; 472 tests pass.
- 2026-11-24 Footprint cut and simpler control (owner: keep only the selected audios, remove the heartbeat volume slider and the countdown video selector because the countdowns are now drawn per theme, and delete everything in this folder and its parents that the project doesn't use; "keep git data untouched", delete permanently, keep the recorded scoreboard videos). **Music:** only the tracks selected in the live show are kept, in `public/audio/themes/` and in the scanner source `../themewise audio/`: Semi Classical 2 (`semi_classical_2.ogg`), Folk 2 (`folk_2.ogg`), the royal loop, `teachers dance.mpeg`, `retro metro.mpeg`; `audio-themes.json` defaults now point at them; theme packs' legacy fallbacks now use the royal loop. Also removed: `classical_loop`/`folk_loop` copies, `reveal_bang_boom_only`, mp3 duplicates of ogg cues, `royal_loop.mp3`, and the 13 MB `assets/audio.mpeg`/`audio.mp3`. **Countdown films retired:** `public/video/`, `video-manifest.json`, `scripts/video-scan.mjs` (and the `video:scan` step), `src/stage/countdownFilm.js`, `src/show/countdownVideoConfig.js` and `src/control/countdownVideoPanel.js` are gone; the films' own first heartbeat (identical in both films) was cut once in the browser to `public/assets/audio/heartbeat_beat.wav` (0.94 s, same 0.28–1.22 s cut and fades) and `loadCueHeartbeat` now loads it, so the countdown sounds the same; the filter/limiter path moved to `src/stage/heartbeatChain.js`. If a drawn countdown can't start the stage reports it and shows the plain numbered countdown (`countdown.js`, still using the small `assets/countdown-video-*.mp4`). A manual countdown is a fixed 7 s; `config.countdownVideos` is dropped on load and ignored if sent. **Control:** Audio now shows Music, Bang and Applause only (heartbeat slider, countdown video select and video-sound slider removed); `heartbeatVolume` stays at its saved value. **Deleted folders:** in the project `.qa-new-themes/` (2.8 GB of QA runs), `backups/`, `vibe_videos/`; outside it `edits ss`, `temp`, `vibe_images`, a stray `node_modules`, and in `problem stmts` the source images, reference videos, original countdown films, old audio copies, `temp1`, `imgs`, `golden borders`, empty folders and a screenshot. Kept: `.git`, `dist`, `node_modules`, `server/.show-data.json` + snapshots + secrets, the recorded scoreboard videos. The project went from 3.5 GB to ~410 MB and a fresh build is ~11 MB (the current `dist/` is still the old 80 MB build until the next `npm run build`). Also repaired `docs/MUSIC_LIBRARY.md`, whose sections 3–5 an earlier edit that day had cut off.
- 2026-11-23 Retro Metro intro: the two dancers are combined side by side in one 1200 × 800 scene (`retrometro-cast-01.webp`, his reaching hand meeting her raised hand, no enlargement) instead of cycling one after the other; `retrometro-cast-02.webp` and the two-scene CSS cycle are removed; previous scenes in `backups/retrometro-cast-2026-11-23/`.
- 2026-11-23 Replay this team now replays the reveal's sound (owner: "Yes, fix it"). Previously every replayed reveal was silent: the reveal guard only fires cues for a reveal under 15 s old (`REVEAL_MAX_AGE_MS`) and measured that from the original publication, which a replay intentionally does not repeat. `runScoreReveal` in `src/stage/stage.js` now measures the age from when the current Auto Show reveal step started (`autoShow.stepStartedAt`), falling back to the publication time when no run is in progress. A replay has a new reveal token and a fresh step, so it plays the countdown bang, riser, judge booms, total bang and applause again; a stage reloading during the replay (same token already stored) or after it (no run, old publication) still settles silently. Verified live on a result published over an hour earlier: bang + riser 0 s, judge booms 2.94/4.03 s, total bang 5.29 s, applause 5.94 s.
- 2026-11-23 Teacher's Dance intro image: the owner's Gemini group image (eight teachers in traditional dress) replaces the two-teacher scene as `public/assets/themes/teachers/cast/teachers-cast-01.webp` (1800 × 1200, transparent, group left-aligned to stay clear of the college card); preparation and sources are in that folder's `CREDITS.md`, originals in `backups/teachers-cast-2026-11-23/`.
- 2026-11-23 Countdown film audio, heartbeat only (owner: "remove the bell or whistle sound, just keep the heartbeat sound"): the earlier 420 Hz shelf is replaced by four Butterworth 300 Hz low-passes (48 dB/octave), then +2 dB drive into the limiter and a -1.23 dB ceiling trim. Measured live at the speaker output on a real countdown: bell band -64 dB and whistle band -89 dB relative to the heartbeat. The paragraph below records the earlier shelf/limiter analysis.
- 2026-11-23 Countdown film audio: the supplied films' heartbeat is already mastered to full scale and dense (average only ~8 dB under peak; the files run slightly over 0 dBFS). When Web Audio is unlocked, the film's sound is routed through two high shelves (420 Hz, -7.5 dB each: the 400 Hz-3.2 kHz bell strikes drop ~11 dB to >20 dB under the heartbeat), +2 dB drive (times the operator video level) into a limiter (-1 dB threshold, ratio 20, knee 0, 2 ms attack, 120 ms release), then a -1.21 dB ceiling trim. Measured with these exact nodes over everything played (3-12 s) on both films: peak -1 dBFS, heartbeat ~1.3 dB louder than a plain clip-free trim, added distortion ~-52 dB (inaudible). More drive was tested and gains almost nothing (even a true look-ahead limiter at +8 dB gained only ~1.2 dB with rising distortion), so this is the clean software maximum; anything louder must come from the laptop/PA. Locked audio keeps native playback. Verified end to end on an isolated stage: the folk film's audio is routed, the element runs at unity, and sound flows. Values live in `FILM_AUDIO` in `src/stage/countdownFilm.js`.
- 2026-11-23 Retro Metro: on SCORE_REVEAL the disco ball and beams fade to 12% and the RETRO METRO label sits on a dark neon plate; the left vinyl record is removed from the metro backdrop and the right one is 75% size.
- 2026-11-23 Countdown heartbeat audibility repair (owner: "the heartbeat countdown is not at all in the project rectify professionally"): the synced beat only existed once Web Audio was decoded and unlocked at countdown start; a stage still locked at that moment (no gesture yet this load, a refresh during standby, a projector that swallows the click) fell back to the film's native track for the whole entry, and a beat that decoded after the start was thrown away. `src/stage/countdownFilm.js` now watches the stage AudioContext (`statechange`), resumes it when it unlocks, builds the filter/limiter route then, and adopts a late-decoded beat by sinking the film's captured element into a zero-gain node (still connected, so Chromium keeps the picture clock running) and scheduling the beats from the current digit. Play, resume-after-pause and the retry path all go through this one `syncAudio`. Each digit is beaten once: the plan position is remembered so the start-seek does not double the first schedule, started digits are tracked so a drift re-sync only re-times the digits still to come (never a second thump for the digit already sounding), and only future beats are cancelled on a re-plan. The beat is mixed at the operator **Heartbeat** level (new slider in `/control` → Audio, default 0.8), independent of Video sound. Verified in headed Chrome with a real countdown: unlocked stage planned 7 beats, one thump at film 3 s then 1.00 s apart; a click 2 s in gave one catch-up thump then one beat per digit, audible pulses ~0.55 RMS every second. 439 tests pass; `dist/` rebuilt. Physical speaker loudness and the venue PA still need a rehearsal check.

**Pending asset (owner will supply):** `public/assets/bgs/swamijis/nirmalanandanatha.png` is only 500×500. The portrait is now displayed larger in the medallion, so a higher-resolution cut-out (ideally ≥1000×1000, same framing on transparent/white background) is needed for maximum sharpness on the projector. When supplied, replace that file (keep a backup), rebuild, and recheck the medallion in STANDBY, JUDGING and SCORE_REVEAL.

### Not finished

- The generated **10-second countdown video is not integrated**. The legacy 15-second film is played at 1.5× so the countdown lasts about 10.3 seconds; the purpose-built 10-second asset remains unused.
- The supplied royal loop is integrated on /stage with Web Audio looping, default-only standby/standings playback, restart-at-zero after performance/track changes, and phase-driven fades (silent during PERFORMANCE and score reveals until applause starts; 25% during SCORE_COUNTDOWN only in `original` mode). Volume/mute and three countdown modes are server-backed. The music library now drives all of this from `themewise audio/` with active-track selection, per-track trim, loop points and crossfade/seamless modes. ffmpeg is not installed on the current machine, so manifest `loudnessLufs` values are `null` and gains stay at 1.00× until `npm run audio:scan` can measure them. Track licensing, loudness balance against live performance sound, and venue sound validation remain.
- The generated 10-second countdown video is still unused; the legacy film plays at 1.5×. Countdown asset readiness and physical audio behavior (heartbeat audibility, video volume, new booms/applause through the venue PA) still need venue validation; see section 12.
- Some event themes are placeholders. Final event roster, additional approved portraits, and physical venue/multi-device rehearsal remain outstanding. Fonts no longer require internet.
- Public hosting and any cloud/Firestore backend are deferred and unimplemented.

**Do not describe the whole application as fully event-ready merely because tests pass.** Scoring/readability work is complete; audiovisual and venue-readiness work remains.

Listener state changes during maintenance; check `http://localhost:8787/api/health` and `/api/network` before assuming a server/network state. During the prior Windows audiovisual/theme pass, the live show server on 8787 and Vite development server on 5173 returned HTTP 200. Flow checks used a synthetic isolated server on 8791, not the live API. During the later music pass, the live server again returned HTTP 200 and served the rebuilt HTML/JS/CSS byte-for-byte from `dist/`; those checks also used isolated state only. The earlier Linux `Hotspot-1`/`10.42.0.1` and firewall configuration is historical machine-specific evidence, not a claim about the current Windows network. A current built `dist/` exists. After the latest INTRO-only folk change, ports 8787 and 5173 were confirmed stopped as requested, and the temporary verification server was stopped. No remote deployment or new Git commit was made.

## 3. Environment and commands

Current workspace: `G:\Projects\sagar\v2\problem stmts\utsav-scoreboard` on Windows, with Git Bash. The parent path contains spaces: quote it in shell commands.

Verified environment:

- Node.js `v24.22.1`.
- Package identity: `utsav-scoreboard`, version `2.0.0`, ES modules.
- Installed Vite `6.4.5` and Vitest `3.2.7` at verification time.
- Declared development dependency ranges: Vite `^6.2.0`, Vitest `^3.0.5`.
- No runtime server dependencies: the backend uses Node built-ins.

### Node/npm on Windows

Run commands from the project root. If Git Bash cannot find Node/npm, the verified installation is accessible with:

```bash
export PATH="/c/Users/Sagar/AppData/Local/Programs/nodejs:$PATH"
node --version
npm --version
```

In PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`; do not change execution policy merely to run npm.

Existing dependencies are already installed in this workspace. On a new machine, install dependencies after inspecting the supplied package files. Do not reinstall or upgrade them merely to edit documentation.

### Complete local show: one server, built frontend

```bash
npm run show
```

This rebuilds `dist/` only when it is missing or older than the source, then runs the Node server, so the served UI always matches the code. Default access addresses, derived from the server's startup output:

- Operator: `http://localhost:8787/#/control`
- Projector: `http://localhost:8787/#/stage`
- Optional scorer: `http://localhost:8787/#/judge`
- Health: `http://localhost:8787/api/health`

The terminal prints the actual operator/scorer PINs and detected LAN addresses. Treat that output as private. **Real PINs and tokens are intentionally not copied into this document.**

Default server settings are `PORT=8787` and `HOST=0.0.0.0`. The latter permits LAN access, subject to the network and firewall. Internet access is not required for local server synchronization; working LAN connectivity is required for separate devices. All browser assets are local and same-origin.

### Phone controller and judges over hotspot (offline)

The intended hardware set is one laptop plus phones, with no router and no internet connection. The laptop hosts a Wi-Fi AP; every phone joins that AP. Phone hotspot, mobile data, and any internet connection are not part of the show path.

1. Start the show with `npm run show`; the server binds to `0.0.0.0` by default.
2. Enable the laptop's Wi-Fi/hotspot and keep the application server running. Wi-Fi must remain ON in hotspot/AP mode; turning Wi-Fi fully off removes the phone path. The desktop UI may briefly show Wi-Fi disconnected while switching from client to AP mode; verify with `nmcli device status`.
3. Connect every phone to the laptop AP. On the verified machine: profile `Hotspot-1`, SSID `BGS-SHOW-2026`, password `bgs2026show`, AP address `10.42.0.1/24`. These are local test credentials, not production secrets.
4. Open the phone-specific `Controller` or `Judge login` URL from the operator panel's **Phone access** section, server terminal, or `/api/network`.
5. Enter the operator or scorer PIN printed in the server terminal.

The only intended phone URL is the Wi-Fi hotspot address:

| Path | Laptop address | Example judge URL |
| --- | --- | --- |
| Laptop Wi-Fi hotspot | `10.42.0.1` | `http://10.42.0.1:8787/#/judge` |

Operator URL: `http://10.42.0.1:8787/#/control`. Re-check `/api/network` if the AP was recreated. The older phone-hotspot network `10.153.x` is not the intended path and must not be used while the laptop is the AP.

`lanAddresses()` deliberately filters to Wi‑Fi interface names (`wlp*`, `wlan*`, `Wi‑Fi`, `wireless`), so unrelated Ethernet/tether addresses are no longer printed at startup or returned by `/api/network`. `SHOW_LAN_INTERFACE=<name>` can override the filter if a future hotspot uses a different interface name. If no Wi‑Fi address exists, the endpoint returns a warning rather than listing unrelated interfaces.

The frontend has no external font/CDN/analytics URLs and its CSP uses `connect-src 'self'` plus `script-src 'self'`, so browser requests cannot leave the show server. LAN-hostname devices are forced to the live show-server backend, even if that browser previously stored rehearsal mode. The app cannot control OS-level background traffic; it guarantees the application itself needs no internet.

The laptop has one Wi-Fi radio. When it hosts the AP, it cannot remain connected to a phone's Wi-Fi hotspot; that is normal. Do not manually click the saved `Nothing phone (4a)` profile during the show. On the verified machine it was set to `connection.autoconnect no`, while `Hotspot-1` was set to `connection.autoconnect yes` with priority `100`. To restore the AP:

```bash
nmcli connection modify 'Nothing phone (4a)' connection.autoconnect no
nmcli connection modify Hotspot-1 connection.autoconnect yes connection.autoconnect-priority 100
nmcli connection up Hotspot-1 ifname wlp0s20f3
```

On Fedora/Linux with `firewalld`, NetworkManager puts a hotspot in the `nm-shared` zone. That zone allowed DHCP/DNS/SSH but rejected app traffic even while the Node server listened on `0.0.0.0:8787`. This was the actual root cause of “site can't be reached” during the 18 November 2026 diagnostic. Port `8787/tcp` was opened live and permanently; a temporary `8788/tcp` diagnostic port was removed after success:

```bash
sudo firewall-cmd --permanent --zone=nm-shared --add-port=8787/tcp
sudo firewall-cmd --reload
```

If `iw dev <wifi-device> info` shows `type managed`, the laptop is still a Wi-Fi client, not an AP. If it shows `type AP` and `nm-shared` has `8787/tcp`, but a phone still fails, check phone-side VPN/Private DNS and confirm the phone IP is `10.42.0.x`.

### Development with hot reload

Use two terminals, both in the project root:

```bash
# Terminal 1
npm run server
```

```bash
# Terminal 2
npm run dev
```

Vite normally runs on port 5173, serves the frontend, and proxies `/api` to `http://localhost:8787`. Use the actual address Vite prints; a port conflict may change its listening port. If the backend port changes, its proxy must also be deliberately updated.

Do not launch a second real show backend just to test a feature. Changing `PORT` or `HOST` does **not** isolate its state files.

### Other supported commands

| Command | Purpose |
| --- | --- |
| `npm test` | Run all Vitest tests, including isolated HTTP server tests. |
| `npm run build` | Build the frontend to `dist/`; this does not start a server or deploy. |
| `npm run server` | Start the Node backend and serve an existing build. |
| `npm run show` | Start the complete local show server; rebuilds `dist/` first only when it is stale. |
| `npm run dev` | Vite frontend/HMR; local mode still needs the Node backend. |
| `npm run preview` | Static Vite build preview, not a complete backend-backed show environment. |

There is no `npm start` script and no current browser-E2E npm script. The old hackathon verification scripts have been removed.

### Portable user documentation

A nontechnical operator manual is available in `docs/BGS_UTSAV_2026_User_Guide.docx` (editable Word format) and `docs/BGS_UTSAV_2026_User_Guide.pdf` (printable/viewable format, 8 pages by `pdfinfo`). The DOCX is the editable master; the PDF is exported from it with LibreOffice headless. Both were refreshed for the department removal and again for the standby grand border, Stage-ready removal, and the 1.5× (~10-second) countdown on 18 November 2026. They cover startup, the three browser screens, phone controller/judge access over a laptop hotspot without internet, the full phase workflow, score entry, stage music, standby behavior, countdown timing and the right-rail layout, running order, exports, rehearsal mode, data safety, troubleshooting, and limitations. When changing operator-visible behavior, update this handoff and regenerate the user guide.

## 4. Architecture and source map

Stack: vanilla JavaScript ES modules, HTML/CSS, Vite, Node HTTP server, Vitest, Web Audio, HTML video/audio, and canvas/CSS effects. There is no React application, database, service worker, IndexedDB store, persistent offline write queue, Firebase scoring adapter, or Cloud Functions backend.

```text
operator/scorer UI -> backend adapter -> REST writes -> Node authoritative state
                                                      |
                                                      +-> SSE role-shaped views
                                                      +-> debounced JSON persistence
                                                      +-> published reveal

stage UI <- backend adapter <- SSE views

rehearsal UI <-> per-adapter in-memory state using shared scoring/state machine
```

### Entry points and backend

| File | Responsibility |
| --- | --- |
| [index.html](index.html) | HTML shell, app/canvas/audio-gate mounting elements, local-only assets, and strict CSP. |
| [src/main.js](src/main.js) | Initializes shared backend, effects/audio, routes, surfaces, view/status listeners. |
| [src/router.js](src/router.js) | Hash routes `/stage`, `/control`, `/judge`; unknown paths fall back to stage. |
| [src/backend/client.js](src/backend/client.js) | Backend-mode persistence, LAN hostname force-to-local behavior, and local/rehearsal adapter factory. |
| [src/backend/localAdapter.js](src/backend/localAdapter.js) | REST client, EventSource, cached last view, authentication storage, connection status. |
| [src/backend/memoryAdapter.js](src/backend/memoryAdapter.js) | Fresh in-memory seed per adapter, rehearsal auth, actions/scoring, local timer. |
| [server/sync-server.mjs](server/sync-server.mjs) | HTTP/SSE, `/api/network`, sessions, authoritative state, mutations, persistence, CSV, countdown scheduling, static/media serving. |
| [server/seed.json](server/seed.json) | Initial configuration, demo entries, judges, event types, empty show state. |

### Domain logic and surfaces

| File | Responsibility |
| --- | --- |
| [src/show/stateMachine.js](src/show/stateMachine.js) | `PHASE`, `ACTION`, `resolve()`, transition guards and effects. |
| [src/show/scoring.js](src/show/scoring.js) | Scale validation, `parseScore()`, `computeTotal()`, `formatScore()`, slot summaries, published leaderboard. |
| [src/show/countdown.js](src/show/countdown.js) | `mountCountdown()`: video, digit/audio fallback, completion/cleanup/pause methods. |
| [src/show/export.js](src/show/export.js) | `buildStandingsHtml()`: escaped, printable published results with CSP-safe delegated print handler. |
| [src/control/control.js](src/control/control.js) | Operator gate, transport, running order, settings, exports, audit/toasts, backend-mode selector, phone-access panel. |
| [src/control/scoreEntry.js](src/control/scoreEntry.js) | Shared score grid, two-click confirmation, submission/reopen handling. |
| [src/judge/judge.js](src/judge/judge.js) | Optional larger scorer form, active-entry display, phone/offline gate copy. |
| [src/stage/stage.js](src/stage/stage.js) | Phase rendering, branding/nameplates, totals, countdown film, effects, local visual override. |
| [src/stage/backdrops.js](src/stage/backdrops.js) | Procedural cultural backdrop SVGs. |
| [src/theme/eventTypeRegistry.js](src/theme/eventTypeRegistry.js) | Theme defaults, pack merging, references, CSS-variable application. |
| [src/style.css](src/style.css) | Shared UI styles and independently scaled projector typography/layout. |

Effects: [src/fx/audio.js](src/fx/audio.js), [src/fx/music.js](src/fx/music.js), [src/fx/particles.js](src/fx/particles.js), [src/fx/glitter.js](src/fx/glitter.js), [src/fx/confetti.js](src/fx/confetti.js).

Tests: [tests/show.test.js](tests/show.test.js), [tests/rehearsal.test.js](tests/rehearsal.test.js), [tests/export.test.js](tests/export.test.js), [tests/server.test.js](tests/server.test.js), [tests/offline.test.js](tests/offline.test.js).

User documentation: `docs/BGS_UTSAV_2026_User_Guide.docx` and `docs/BGS_UTSAV_2026_User_Guide.pdf`.

Build/configuration: [package.json](package.json), [package-lock.json](package-lock.json), [vite.config.js](vite.config.js), [.gitignore](.gitignore).

### Render and effect lifecycle

`src/main.js` maintains one backend while replacing route surfaces. It forwards views to the mounted surface, updates the document title, starts particles on stage, and stops particles on control/scorer routes. The first click, tap or key press anywhere on the stage initializes the sound engine because browsers restrict autoplay; since 24 Nov there is no on-screen "Enable stage audio" button (owner asked to remove it), and the operator panel shows "Stage audio: needs one click on the stage screen" until it is unlocked.

Stage rendering uses phase, entry ID, `replayToken`, and `revealToken` to recognize structural changes. Ordinary SSE updates must not replay an intro, countdown, or celebration. Team/branding/judge changes refresh content without replaying phase effects; countdown is deliberately not remounted for text edits. Phase transitions and destruction clean up the countdown. Preserve this separation when editing.

## 5. Backend modes, authentication, and reconnection

### Local/server mode

Default mode. All clients connected to one Node server share its authoritative show. Writes use JSON REST requests; SSE sends updated views. The current server serves the built frontend as well as `/api`.

Authentication:

- Unauthenticated users are stage viewers.
- Operator PIN grants show control, configuration/running-order mutations, score entry/reopening, reset, and CSV export.
- Scorer PIN permits score entry for the active entry while judging, but not show control.
- There are no individual judge accounts or per-judge login/device assignments.
- Tokens are random server-memory sessions. **Server restart invalidates sessions**, even when persisted PINs remain unchanged. Reauthenticate after a restart; stale client tokens are not proof of a valid server session.
- PIN source: both `SHOW_OPERATOR_PIN` and `SHOW_SCORER_PIN` environment variables if provided, otherwise saved runtime secrets, otherwise newly generated six-digit PINs. Do not rotate/override them as an incidental maintenance step.

Browser storage keys:

```text
bgputsav.backend
bgputsav.token
bgputsav.role
```

Storage is origin-wide. Tabs on the same browser origin can share role/token storage, while `localhost`, a LAN address, and different ports are different origins. SSE and CSV URLs use a token query parameter; other requests support a Bearer header. Do not share token-bearing URLs or log their contents publicly.

The local adapter keeps its last view during disconnects and reports connecting/connected/reconnecting/offline states. EventSource reconnects, but there is **no durable offline cache and no queued/retried score writes**. A failed submission must not be assumed successful. Restore connectivity, inspect current slot state, then decide whether to resubmit.

### Rehearsal mode

A fresh seed is cloned into each memory adapter. It is **not persisted or synchronized across tabs/devices**. Switching a route in one tab shares that tab's adapter; opening a second stage tab creates a separate show. Reloading discards rehearsal progress.

Public demo codes only:

- Operator: `0000`
- Scorer: `1111`

These are not the live server PINs. The operator backend-mode selector stores the selected mode and reloads the app. Always verify the mode before an actual show.

Both adapters expose `connect`, `disconnect`, `login`, `logout`, `action`, `submitScore`, `reopenScore`, `updateEntries`, `updateConfig`, `resetShow`, `exportCsvUrl`, `backupUrl`, `soundCheck`, `onView`, `onSoundCheck`, `onStatus`, `getStatus`, `getLastView`, `getRole`, and `isAuthenticated`.

Shared interface does not imply identical implementation: rehearsal has simpler score history/validation, no CSV export or backup download (`exportCsvUrl`/`backupUrl` return null), no persistence, and an empty `disconnect()` implementation. Its `soundCheck()` resolves `{ ok: true, stageClients: 0 }` because a rehearsal tab has no separate stage screen, and `onSoundCheck()` never fires. Its scorer payload also differs from the server's. For scoring/phase changes, verify both backends rather than assuming rehearsal proves server correctness.

## 6. Persistent state and scoring contracts

### Files that must not be lost or published

- `server/.show-data.json`: actual show configuration, entries, scores, reveals, audit, and phase.
- `server/.show-secrets.json`: actual PINs.
- `server/.show-snapshots/`: automatic local restore points (`show-<ISO>.json`, newest 72 kept). Wallet-style convenience only; not off-machine backups.
- `server/.show-data.json.tmp`: a save in progress. Each save is written to this file, flushed to disk and renamed over the live file, so a crash or power cut leaves either the old or the new show, never a truncated one. A leftover `.tmp` after a crash is harmless.
- `server/.show-data.json.corrupt-<ISO>`: if the live file is unreadable at startup (23 November 2026 change), the server renames it aside untouched, restores the **newest readable snapshot** (at most about 5 minutes old) and immediately writes it back as the live file; only with no readable snapshot does it start from the seed. The terminal shows a `!!!` banner naming both files. Check the latest scores in the operator panel after such a restart. The server refuses to start rather than overwrite the damaged file if it can neither move nor copy it. Both patterns are gitignored (`server/.show-data.json.*`).

All are ignored by Git. Their absence on another machine causes fresh initialization; a repository clone is **not** a backup of the live show. Never include their contents in documentation, patches, screenshots, public logs, or commits.

The server loads seed defaults and overlays saved state. Saved entries/configuration take precedence. Startup now reconciles event types with `mergeEventTypeDefaults()`: add missing seed categories, remove unused `drama`/`singing`/`fashion-show`, and retain any category referenced by an entry, with an explicit warning for a used retired stub. `traditional-dance` and custom saved categories are preserved. Entries are never deleted or retyped by this migration. The migration is in-memory until normal persistence follows an operator edit; startup does not immediately rewrite the runtime file. Existing score/config/clock normalization remains unchanged. Back up both runtime files privately before any approved live application; there is no event-type/theme CRUD API.

Writes are debounced approximately 150 ms using `fs.writeFile`, not atomic/journaled database transactions. A crash or forced stop can lose recent writes or damage state. A parse failure falls back to seed with a warning; treat unexpected demo state as a recovery incident, not permission to continue scoring over it.

### State shape

```text
state = {
  config, eventTypes, entries, judges,
  showState, scores, revealedScores, auditLog
}

showState = {
  phase, entryId, index, paused,
  standbyMode, replayToken, revealToken, countdownStartedAt, countdownPausedAt,
  updatedAt, updatedBy
}

standbyMode is optional: absent/null means opening standby,
"between" pre-selects the next entry, and "final" ends the show.
countdownPausedAt is null except while a countdown is paused; resuming shifts
countdownStartedAt forward by the paused duration so remaining time is preserved.

scores[entryId][judgeId] = {
  value, status, submittedAt, submittedBy, locked, revisions,
  ...reopen metadata when applicable
}

revealedScores[entryId] = {
  entryId,
  scores: [{ judgeId, label, value }],
  total, totalLabel, judgeCount,
  revealedAt, revealedBy, revealToken
}
```

`entryId` and `judgeId` are stable identity keys. Running order is based on numeric `order`, not the physical order of the persisted array. When checking preservation against an API view, sort stored entries by `order` first.

### Score math and publication

- Default scale: `{ min: 0, max: 100, decimals: 0 }`.
- `parseScore()` rejects blank, nonnumeric/nonfinite, out-of-range, and invalid-precision values.
- `computeTotal([80, 90, 100])` returns `{ count: 3, total: 270 }`.
- Submitted zeros count: `[0, 0, 0]` yields total `0`, not absent results.
- No finite scores yields `total: null`, not zero.
- `summarizeEntry()` returns `slots`, `filledCount`, configured `judgeCount`, `allSlotsFilled`, `total`, `totalLabel`, and normalized `range`.
- Published reveals use `total`/`totalLabel`, not `average`/`averageLabel`.
- A reveal's `judgeCount` means the number of **submitted scores included**, important for a forced partial reveal; it is not necessarily the configured slot count.
- `formatScore()` trims a trailing `.0` and formats at most one decimal. Current default integer sums display as integers.
- Leaderboards include **published reveals only**, descending by total, with alphabetical team-name ordering for equal totals. Displayed ranks are sequential row positions, not shared competition ranks. The stage pages the list six at a time, but ranks remain global across pages.

Entering countdown locks submitted scores. Reopening scoring retracts the published result and unlocks records. Reopening an individual slot requires an operator; its status becomes pending until resubmitted.

Removing a judge prunes that judge's raw records and published score list, recalculates totals/counts, and removes an empty reveal. Increasing/reducing judges is supported by implementation, but the approved show default remains three; do not change it unasked.

### Saved average-to-total migration

At server startup, each saved reveal's original score values are added, `total` and `totalLabel` are set, `judgeCount` is recalculated, and obsolete average fields are deleted. Existing team/score/reveal metadata and current phase are preserved. The migration is reflected in runtime immediately and persisted on a subsequent normal write, not by an immediate startup write.

Do not replace original judge values with the total, divide totals by three, or manufacture missing values. Keep frontend, server, memory adapter, exports, and tests on the same contract.

## 7. State machine and operator workflow

Normal path:

```text
STANDBY -> INTRO -> SCORE_COUNTDOWN (7 s transition) -> SCORE_REVEAL
        -> STANDBY -> next INTRO / final STANDBY
```

There is no standings/stage scoreboard screen. Printable standings (`src/show/export.js`) remain an operator-initiated report only.

`resolve(phase, action, context)` is shared by UI availability checks and backends. It returns success/phase/effects or a rejection reason. Preserve its guards rather than adding client-only shortcuts.

| Phase/action | Result |
| --- | --- |
| STANDBY + START/NEXT | INTRO for the selected entry; final standby rejects (the show is complete). |
| INTRO + NEXT or REVEAL_NOW | SCORE_COUNTDOWN; validate submissions and lock scores. |
| SCORE_COUNTDOWN + NEXT or REVEAL_NOW | SCORE_REVEAL; publish the result. |
| SCORE_REVEAL + NEXT | Rejected: use Go to Standby (`BACK_TO_STANDBY`), which selects the next entry or final standby. |
| RESULT_HOLD / PERFORMANCE / JUDGING (legacy saved phases) | Normalized to SCORE_REVEAL / INTRO. No workflow produces them. |
| LEADERBOARD (legacy saved phase) | Normalized to STANDBY. No workflow produces it. |
| REOPEN_SCORING from countdown/reveal | INTRO, retract reveal and unlock scores. |
| RESET_ENTRY | Return to INTRO and clear current-entry scores; retract reveal where required. |
| SKIP | Move directly to next INTRO, or final STANDBY at the end. |
| REPLAY_INTRO | Same entry's INTRO, increment replay token. |
| PREVIOUS | Step through prior phases; from INTRO select previous entry or STANDBY. |
| PAUSE/RESUME | Toggle overlay flag without changing phase; not a universal freeze of all actions/effects. |

Both backends persist `standbyMode` from the shared transition result and include it in the action context. The stage keeps the approved opening standby visual between teams (no next-team line), and final standby shows `SHOW COMPLETE`. The same Swamiji portrait and Gurudev text remain. `SKIP` intentionally bypasses standby.

Auto Show is one click after all judge scores are confirmed, and runs 20, 25 or 30 seconds per team as chosen with the **Sequence time per team** switches on /control (default 20): 20 s = STANDBY 1 / INTRO 6 / COUNTDOWN 7 / REVEAL 6; 25 s = 1 / 8 / 8 / 8; 30 s = 1 / 10 / 9 / 10 (owner's requests of 23 November 2026). The steps live only in `AUTO_SHOW_STEPS` (`src/show/stateMachine.js`); the cinematic intro (`INTRO_DURATION_MS`, CSS `--intro-duration`), the film start (`VIDEO_CUE_DEFAULTS.startOffset` = burst 10 s − countdown 7 s = 3 s) and the operator button/hint text all derive from it. It ends on the score screen and stays there; **Go to Standby** moves on to the next team (or final standby), and **Replay this team** runs the same team's intro → countdown → reveal again from the score screen without changing or republishing its scores. It never starts on the third score and supports pause/resume plus emergency Go to Standby.

Normal reveal requires every configured judge slot. Force permits partial reveal but **never** reveal with no submitted score. The operator must initiate countdown; the backend then automatically publishes after its countdown timer. The stage browser's video completion callback does not publish or mutate server state.

### Show-day operator sequence

1. Verify local/server mode, correct server, network, running order, branding, judge count, and PIN source. Do not reset a show that already has results.
2. Open the stage route on the projector display and control route on the operator display/device. Avoid projecting the control panel.
3. Allow audio with a gesture on the stage browser. Confirm laptop/output levels physically; laptop speakers were the initially requested output, not a validated final venue sound system. Use **Audio → Sound check** to test bang, applause, or heartbeat on the stage without changing the show.
4. Scores can be entered for the active team in STANDBY or INTRO, before Auto Show. START introduces the selected team. There is no PERFORMANCE/JUDGING phase or performance clock.
5. Collect each judge's 0–100 integer score and enter it in the corresponding slot.
6. Each submission uses **Enter**, then **Confirm N?**. Verify the submitted value/status; typing alone is not submission.
7. Correct an entered score by reopening its slot while score entry is open. If already in countdown/reveal, first use REOPEN_SCORING, understanding that the public result is retracted. **Hold to reset entry** clears current scores/reveal; never use this to test on live state.
8. When all slots are submitted, NEXT from INTRO starts countdown. Use Force only intentionally for a partial result, or REVEAL_NOW during countdown to publish immediately. Alternatively, Run Auto Show from STANDBY after all scores are confirmed.
9. Check the individual values and their **sum**. The reveal stays on screen after the run. Press **Go to Standby** when ready; it selects the next team (final standby after the last team). **Replay this team** repeats the show without changing its scores. **Run Auto Show** lasts the chosen 20, 25 or 30 s (20 s = 1/6/7/6); the earlier fixed 22 s and 30 s versions are superseded.
10. Export CSV/printable standings when appropriate. CSV/PDF are reports, not full state backups: use **Download backup (JSON)** or copy `server/.show-snapshots/` to another device. The server snapshots on startup and every 5 minutes.

Countdown pause/resume now preserves remaining time in both backends. Verify physical media/audio behavior during venue rehearsal; prefer a planned stop between phases for critical transitions.

## 8. HTTP API and role-shaped views

All routes below are on the Node server. Bodies are JSON. Authentication is checked by the backend, not merely hidden UI buttons.

| Method/path | Body or response purpose | Access |
| --- | --- | --- |
| GET `/api/health` | `{ ok, phase, clients }` snapshot. | Public |
| GET `/api/network` | `{ port, bindHost, internetRequired, lanReachable, addresses, urls, phoneUrls, warning }`; no PINs. Drives phone-access UI. | Public |
| POST `/api/login` | `{ pin }` -> `{ token, role, view }`. | Valid PIN |
| POST `/api/logout` | End the session. | Current session |
| GET `/api/bootstrap` | Current role-shaped view. | Public/authenticated |
| GET `/api/stream` | SSE `event: state` with JSON view; heartbeat about every 25 seconds. Stage clients also receive `event: soundcheck` with `{ cue }`. | Public/authenticated |
| POST `/api/action` | `{ action, force? }`. Unknown action: 400; illegal transition: 409. | Operator |
| POST `/api/score` | `{ entryId, judgeId, value }`. Active entry during STANDBY/INTRO before Auto Show; validate scale/lock. | Operator/scorer |
| POST `/api/unlock` | `{ entryId, judgeId }`. Active entry while score entry is open; no reason required. | Operator |
| POST `/api/entries` | Create/update/delete/select/reorder payloads below. | Operator |
| POST `/api/config` | `{ config: { ...allowedFields } }`. | Operator |
| POST `/api/reset` | `{ scope: "show" or "all", reason }`. Destructive; do not test on live show. | Operator |
| POST `/api/soundcheck` | `{ cue: "bang"|"applause"|"heartbeat" }`. Sends a transient SSE cue to stage clients only; returns `{ ok, stageClients }`; does not change state. | Operator |
| GET `/api/export.csv` | Operator CSV download; token query supported. | Operator |
| GET `/api/backup.json` | Full show JSON download (`bgs-utsav-backup-<ISO>.json`); token query supported; no PINs. | Operator |

Entry operations:

```text
{ op: "create", entry: { ... } }
{ op: "update", entry: { id, ... } }
{ op: "delete", id }
{ op: "select", id }
{ op: "reorder", ids: [ ... ] }
```

Entry fields include `eventTypeId`, `teamName`, `college`, `logoUrl`, `performers` array, numeric `order`, `durationSec`, and `status`. Selecting an entry enters between-team STANDBY and clears pause/countdown state; START then enters INTRO. Deleting a team also deletes its scores and reveal; deleting the active entry selects a remaining entry. Reordering updates the active index. The operator form still accepts performers for data compatibility, but the stage nameplate no longer displays them. Per the 2026-11-18 change request, `department` is hide-only: legacy values may remain in `seed.json`/`.show-data.json` but the server strips `department` from every role view (stage, scorer, operator), the leaderboard rows, the operator entry form/payload, and the CSV export; the update whitelist no longer accepts it, so nothing new is written.

Config scalar whitelist: `sequenceSeconds` (20, 25 or 30 only, else 400; locked with 409 while Auto Show runs; missing/invalid saved values read as 20), `festName`, `occasion`, `appTitle`, `primaryBrand`, `footerBrand`, `judgeCount`, `scoreScale`, `revealMode`, `autoAdvance`, `musicVolume`, `musicMuted`, `countdownVideo`, `countdownVideoVolume`, `heartbeatVolume`, `stageTypography`, `bangVolume`, `bangMuted`, `applauseVolume`, `applauseMuted`. Theme names, music library and per-category `countdownVideos` merge separately. Volumes are clamped 0–1; mute flags are booleans. `countdownMode` is no longer a live setting and is deleted at startup. `stageTypography` accepts cinematic/original; those are typography choices, not countdown audio modes. Nested `footer` and `eventTypes` are not in that API whitelist. Judge count remains bounded 1–8, not a changed user requirement.

Reset semantics:

- `scope: "show"` (the UI's whole-show reset): replace show state from seed and clear scores/reveals, retaining existing entries/configuration.
- `scope: "all"`: replace all state with seed.

Neither operation is a safe restart or testing technique.

View contracts:

- Stage: config, event types, ordered entries, judge descriptors, show state, **published** reveals, derived leaderboard, server time. No unrevealed raw-score buckets or audit log.
- Operator: adds raw scores, entry summaries, and recent reversed audit records (last 100 in the view).
- Scorer: active entry, score summary, judges/config/event types/show state and published results; not the full running order/raw score buckets.

The server shapes views by authentication role, **not hash route**. A stage tab carrying an operator token can receive the larger operator payload. For strict separation, use an unauthenticated projector browser/profile/origin, while the stage renderer must still use only published reveals.

## 9. Branding, event themes, and stage readability

Seed branding:

- Fest: BGS UTSAV 2026.
- Occasion: 18th Founder's Day (with the apostrophe, in the seed, page title, standby and leaderboard).
- Primary brand: BGS Group of Institutions.
- Footer data still exists (`footerBrand`, `footer.showOn: "LEADERBOARD"`, department/SJBIT logos) but the footer is **hidden on every render path**, per the approved change. Do not re-enable it as part of unrelated work.
- Three judges, 0–100 integer scale, `revealMode: "operator"`, `autoAdvance: false`.
- Audio defaults: `musicVolume: 1` (maximum; the supplied track already peaks at −0.4 dBFS), `musicMuted: false`, `countdownMode: "original"`, `countdownVideoVolume: 1`, `heartbeatVolume: 0.8`, `bangVolume: 0.8`, `bangMuted: false`, `applauseVolume: 0.8`, `applauseMuted: false`. All are operator-controlled through `/api/config` and broadcast in every role-shaped view.

Those config fields do not cancel the hard-coded countdown auto-publication described above. Do not interpret them as proof of complete automatic-flow configuration support.

Theme packs contain palette, backdrop, motion, particles, typography, audio, glitter and border groups. `resolvePack()` merges defaults with the named `folk`, `semiclassical`, `classical`, `teachers` or `retrometro` pack. `applyPackVars()` sets local CSS variables. Supported backdrop kinds: marigold, temple, rangoli, deco, spotlight, classical, chalkboard and metro. Native inline SVG art lives inside `.bd`, uses kind-prefixed IDs/local references, and animates transforms/opacity only. INTRO entrances are distinct: folk/temple/classical use the single supplied dancer photo with the tile reveal, while `chalkboard` shows its one owner-selected cast pair for the full 12 s and `metro` cycles three supplied cast scenes in the same left-hand photo well (4 s each, staggered arrival, `cinemaCastCycle1/3`). Ambient art recedes, freezes under pause/hidden-tab/reduced-motion, and is hidden in standby/countdown. PERFORMANCE/JUDGING mentions in older notes refer to retired aliases, not extra live screens.

`stageBorder()`/`borderSvg()` still use the single approved `/assets/bgs/stage/golden-floral-frame.png`; theme border fields do not change it. The approved portrait, revolving medallion and `|| JAI SRI GURUDEV ||` remain unchanged.

Current seed event types:

| ID / label | Pack, art and assets |
| --- | --- |
| `folk-dance` / FOLK DANCE | `folk`: saffron/coral/pink, marigolds/pennants/dhol, Bevan; folk audio library. |
| `classical-dance` / SEMI CLASSICAL DANCE | `classical`: garnet/plum/gold, dance shadows/mudras/ghungroo, Bevan; existing `semiclassical` audio-library mapping remains unchanged. |
| `teachers-dance` / TEACHER'S DANCE | `teachers`: #1F3B33/#2E5A4C, chalk-white #F2EFE6 and mustard #E8B84A; Bevan, slow chalk dust, handwriting/books/pen/globe/graduation cap/turning page, chalk-rise entrance; one supplied cast scene (both selected teachers together) over the chalkboard. |
| `retro-metro-dance` / RETRO METRO | `retrometro`: black #0B0B0F, blue #2F6BFF, lime #B6FF3B and silver #D9DCE1; local Audiowide title, neon sparkles, disco beams/vinyl/cassettes/grid/train/city lights, metro-slide entrance; three supplied cast scenes over the metro art. The title wraps to two lines in the right column and the underline measures the widest rendered line. |

`drama`, `singing` and `fashion-show` are absent from the seed and default selects/maps. A used saved stub remains available and logs a warning; unused saved stubs are removed safely at startup. The inspected live roster contains no stub entries blocking removal. `traditional-dance` is not present in the current seed or saved types, and neither seed nor saved entries reference it; **no removal was performed**, and any future removal needs owner approval. Its existing semiclassical pack remains supported.

Both new categories reuse the existing folk countdown manifest entry (3 s start, 10 s reveal cue), without copying the film or changing duration constants. Explicit category overrides/no-film remain meaningful. Empty `teachers`/`retrometro` audio folders warn in the library and use the local royal-loop pack fallback; new themes retain the current classical audio rules described in section 11.

The existing STANDBY renderer uses the active pack's ambient background, not an unconditional shared purple backdrop. New SVG art is hidden on STANDBY/countdown, but the teachers standby background is therefore green. PERFORMANCE/JUDGING are retired aliases, so no separate receded-art screens were added; the existing reveal keeps the pack backdrop. This task preserves the source phase/background handling rather than redesigning it to match historical descriptions.

Pack references are resolved one hop, not recursively with cycle handling. Do not introduce nested reference chains without deliberate support/tests.

Seed contains six demo teams: Nritya Sanje, Samskruti, Kalavrinda, Rangamitra, Natya Dhruva, Veena Vadani. They are placeholders, **not a confirmed final roster**. The real persisted roster/order may differ; never overwrite it with this list.

### Approved portrait and assets

- [public/assets/bgs/swamijis/nirmalanandanatha.png](public/assets/bgs/swamijis/nirmalanandanatha.png): corrected 500×500 transparent circular portrait with full head/crown, currently on standby inside the revolving medallion.
- [public/assets/bgs/swamijis/medallion-ring.png](public/assets/bgs/swamijis/medallion-ring.png): 416×416 transparent ornate ring cropped from the supplied `imgs/swamiji round logo.png`; measured inner opening radius 138 px (66.3%); rotates clockwise every 60 s. The 2025 title, smoke and backdrop from that image are not used.
- [public/assets/bgs/stage/golden-floral-frame.png](public/assets/bgs/stage/golden-floral-frame.png): 3840×2160 transparent 9-slice render of the supplied golden floral reference; the only stage frame. Derived source folders are read-only and never read at runtime.
- [public/assets/fonts/bevan.ttf](public/assets/fonts/bevan.ttf) and [public/assets/fonts/OFL.txt](public/assets/fonts/OFL.txt): local Bevan display face (SIL OFL 1.1) matching the supplied `imgs/font.png` headline; loaded via `@font-face` from the app's own origin and used for display, digital, certificate and title tokens. The score-reveal ribbon badge is drawn in SVG in `src/stage/stage.js` (`scoreBadge()`), not a bitmap.
- [public/assets/ise-dept-logo-clean.png](public/assets/ise-dept-logo-clean.png) and [public/assets/sjbit-logo-clean.png](public/assets/sjbit-logo-clean.png): footer logos, still present in config/assets but not rendered because the footer is hidden.
- The supplied source presentation was `BGS UTSAV-2025 Semi classical Ad.pptx` from the user's Downloads. Its 2025 title is not the current event year.
- More portraits throughout the show were discussed, but only one portrait is currently implemented. Do not invent or generate identity images as a substitute for supplied approved assets.

### New-theme implementation files

This task changed the following files, preserving unrelated pre-existing work:

- Categories/migration: `server/seed.json`, `server/sync-server.mjs`, `src/theme/eventTypeRegistry.js`.
- Stage/appearance: `src/stage/backdrops.js`, `src/stage/cinematic.js`, `src/stage/stage.js`, `src/stage/stickers.js` (new), `src/style.css`, `src/fx/particles.js`.
- Countdown/music: `src/show/countdownVideoConfig.js`, `audio-themes.json`, generated `public/audio-manifest.json`, and scanner-refreshed metadata in `public/video-manifest.json`; no film media was copied or replaced.
- Assets: `public/assets/fonts/audiowide.ttf`, `public/assets/fonts/audiowide-OFL.txt`, empty `public/assets/themes/teachers/stickers/stickers.json` / `public/assets/themes/retrometro/stickers/stickers.json`, and the approved cast scenes `public/assets/themes/{teachers,retrometro}/cast/*.webp` with `CREDITS.md` in each cast folder, and the INTRO emblem `public/assets/bgs/brand/bgs-sjb-emblem.webp` with `CREDITS.md`.
- Browser shell: `index.html` now points its favicon to the existing local medallion-ring PNG, avoiding the development browser's automatic missing-favicon request; the image itself is unchanged.
- Tests: `tests/server.test.js`, `tests/show.test.js`, `tests/audio.test.js`, `tests/musicLibrary.test.js`, `tests/countdownVideoConfig.test.js`, `tests/stageAutoShow.test.js`, `tests/particles.test.js` (new).
- Documentation: `PROJECT_CONTEXT.md`, `docs/MUSIC_LIBRARY.md`. No DOCX/PDF guide was regenerated.
- Prep/verification only: gitignored `backups/sticker-originals/`, and local `.qa-new-themes/` scripts, isolated build, synthetic state, reports/screenshots and live-file hash guard. None is a live application step.

### New-theme photo stickers and local font

Audiowide is bundled as `public/assets/fonts/audiowide.ttf` with `audiowide-OFL.txt` (SIL OFL 1.1), downloaded from the official Google Fonts repository with owner approval. No runtime Google Fonts/CDN request is used.

`src/stage/stickers.js` reads local manifests at `public/assets/themes/{teachers,retrometro}/stickers/stickers.json`. Both still ship as `{ "stickers": [] }` because the owner supplied full-body scene photos rather than separate sticker sheets. Four safe edge slots (`left-upper`, `left-lower`, `right-upper`, `right-lower`) accept PNG/WebP filenames, sizes 140–200 design pixels and rotation −8° to 8°. A persistent INTRO-only host preserves element identity during ordinary SSE/text/config updates, restarts on entry/phase/replay changes, fades out, and freezes on operator pause/hidden tab; reduced motion is static.

On 2026-11-23 the owner approved the supplied Gemini images for INTRO cast scenes. `src/stage/cinematic.js` (`cinematicCast()`) holds the local scene lists, and `renderCinematicIntro()` renders `cast-intro` with a `.cinema-cast` well that plays each scene through the existing tile-arrival and light-sweep motion; a single-scene theme holds its scene for the whole 12 s, while multi-scene themes cycle. Teachers: only the two owner-selected images (blue-book teacher and blue-shirt pointer teacher) are used; both appear together in `teachers-cast-01.webp`, which stays visible for the full 12 s INTRO. Retro Metro: only the two owner-selected images (male paisley-shirt dancer and female orange-saree dancer), one per scene in `retrometro-cast-01/02.webp` (6 s each). Both stay under 130 KB, use no external requests, and fall back to the `theme-intro` centered layout if a scene list is absent. To change photos, replace the composed 1200×800 transparent WebPs, keep `cast/CREDITS.md` current, and re-check the 1920×1080 fit and the 12 s cycle.

Also on 2026-11-23 the owner supplied the theme music for the two new categories: `../themewise audio/teachers/teachers dance.mpeg` and `../themewise audio/retrometro/retro metro.mpeg`. `scripts/audio-scan.mjs` now accepts `.mpeg` as a legacy MP3 container, but only falls back to it when a folder has no newer format, so the existing semiclassical/folk families keep their OGG versions. The rescan copied both files to `public/audio/themes/{teachers,retrometro}/` and wrote one track per theme into `public/audio-manifest.json` (8.438 s and 10.606 s). ffmpeg is still absent, so both have `loudnessLufs: null` and play at 1.00× gain until a scan with ffmpeg is run. INTRO plays these scans for the mapped event types; there is no royal-loop fallback for these two folders any more.

Countdown-film freeze repaired (2026-11-23): the synced-heartbeat mode captured the film element with `createMediaElementSource` but connected its source to nothing, and Chromium then stops advancing that element's media clock (`paused` stays false, `currentTime` freezes), so the countdown showed one still frame. `routeFilmAudio` now sinks the muted film source through a zero-gain node into the destination, which keeps the picture clock running; the synced beats still go through the filter/limiter chain. Verified in a visible Chrome window (film advanced 3.2 s → 9.5 s across the 7 s countdown) and covered by `tests/countdownFilm.test.js`.

Before populating sticker manifests: retain untouched originals in gitignored `backups/sticker-originals/`; require faculty consent and owner-supplied realistic non-celebrity imagery; cut out/split sheets offline at prep time; export transparent PNG/WebP ≤1200 px long side and approximately ≤600 KB; record source/licence in each populated folder's `CREDITS.md`; preview every cut-out to the owner before stage use. Sticker placement and cut-out quality remain unreviewed because no sticker manifests are populated.

### Typography/layout

Stage dimensions use a 1920×1080 design space and:

```text
--stage-scale = min(viewportWidth / 1920, viewportHeight / 1080)
```

Recent work increased **stage-specific font sizes**, weight and contrast, not global geometry or operator/scorer fonts. Representative design-scale values: main team 116 px, fest 94 px, event label 50 px, college 36 px, judge values 62 px (reveal cards), total 148 px inside the badge, leaderboard team 36 px and score 56 px. Compact phase nameplates use smaller dedicated values. Display text (`--font-display`, `--font-digital`, `--font-cert`, `--font-title`, and existing theme-pack title/subtitle) uses the bundled Bevan face, except the new retrometro pack's Audiowide title; body/operator UI stays on Inter. Bevan has very short descenders and no bold weight file, so browsers synthesise the 700–900 weights.

Do not increase the global scale merely to enlarge text; it also changes spacing, logos, and geometry. Preserve wrapping/min-width behavior for long names. Standings render six places per page and auto-cycle every 9 s with a `Places x–y of N` counter; the current page scales down (transform only) when wrapped names make its rows taller, so rows never collide with the counter. Pages are visual only: ranks continue across pages, and booms play on the first page only. A 12-team synthetic roster was verified at 1920×1080; still confirm rear-seat readability with the final roster.

## 10. Exports

CSV is generated by the server for operators. Columns: Event, Order, Team, College, each configured judge, Total score, Revealed (the Department column was removed hide-only; stored values are untouched). All cells are quoted, embedded quotes doubled, and rows use CRLF. Text cells beginning with `=`, `+`, `-`, `@`, tab, or carriage return are prefixed with a single quote to reduce spreadsheet-formula injection. Raw submitted judge values may appear before public reveal because the export is operator-only; total/timestamp are populated from published reveals.

Printable standings are generated client-side by `buildStandingsHtml()` from the shared published leaderboard. It returns no document until at least one result is revealed, excludes unrevealed teams, and escapes branding/team metadata. The user prints or selects Save as PDF through the browser. This is not a server PDF generator or a PDF-library integration. Pop-up permission may be needed.

The operator panel also downloads a full JSON backup (`GET /api/backup.json`, operator-only, token query supported): `{ app, exportedAt, state }` with entries, scores, reveals, config, and audit — never PINs. The server writes the same payload to `server/.show-snapshots/show-<ISO>.json` at startup and every 5 minutes while it runs, pruning to the newest 72 files. These are local restore points, not off-machine backups; copy the JSON download or the snapshot folder to another device after the show.

CSV and standings are result reports, not full persistence/PIN backups. Preserve HTML escaping, formula neutralization, and score publication rules in future changes.

## 11. Current audiovisual assets and behavior

Active media:

- [public/assets/audio/royal_loop.ogg](public/assets/audio/royal_loop.ogg) and [public/assets/audio/royal_loop.mp3](public/assets/audio/royal_loop.mp3): supplied 40-second seamless royal loop; OGG is decoded first, MP3 is the fallback.
- [public/assets/audio/classical_loop.ogg](public/assets/audio/classical_loop.ogg) and [public/assets/audio/classical_loop.mp3](public/assets/audio/classical_loop.mp3): the user-supplied classical instrumental (`temp1/classical audio.mpeg`) converted offline with ffmpeg to a 15.94 s loop. A 1 s tail-to-head crossfade (`acrossfade`) makes the loop point seamless. Used as the `audio.track` of the classical-dance pack.
- [public/assets/audio/folk_loop.mp3](public/assets/audio/folk_loop.mp3): the user-supplied folk track (`temp1/folk theme/folk audio.mpeg`, MPEG-1 Layer III at 48 kHz) copied byte-for-byte under a `.mp3` extension because the browser decodes it directly; decoded duration is approximately 7.61 s. No offline re-encode or crossfade was applied, so it loops exactly as supplied. Used as the `audio.track` of the folk-dance pack only in INTRO; `StageMusic.setScene()` selects the default royal loop in every other phase when given this track. Existing performance/countdown/reveal silence rules still apply. Other packs keep their existing tracks.
- Cue assets copied from the user-supplied ceremony audio folder into [public/assets/audio](public/assets/audio) as both `.ogg` and `.mp3`: `reveal_bang`, `reveal_bang_boom_only`, `reveal_bang_final`, `applause`, `heartbeat_countdown_ramp`. The source folder stays read-only and is never referenced at runtime; nothing from it is staged or committed.
- [public/assets/countdown.mp4](public/assets/countdown.mp4): current legacy countdown, approximately 15.1 seconds according to its existing implementation.
- [public/assets/countdown.wav](public/assets/countdown.wav): separate fallback countdown sound.
- [public/assets/audio.mpeg](public/assets/audio.mpeg) and [public/assets/audio.mp3](public/assets/audio.mp3): existing background/fallback assets. Their presence does not prove ceremony playback is integrated or usage rights are established.
- [vibe_videos/bgs-utsav-countdown-10s_1794921393.mp4](vibe_videos/bgs-utsav-countdown-10s_1794921393.mp4): generated 10-second, 1920×1080 cinematic countdown background, reported by the generation tool. **Not copied into the active public path or referenced by stage code.**

The root `countdown.mp4` is a historical duplicate; the active URL is `/assets/countdown.mp4` from the public asset folder. Vite copies public assets into the build.

Current behavior:

- Stage music uses `AudioContext` + cached `AudioBufferSourceNode` loops and a separate gain bus, unlocked by a browser gesture. STANDBY resolves the standby royal loop; INTRO resolves the selected team's library track or local pack fallback. Teachers/retrometro have no supplied tracks yet and fall back to royal. SCORE_COUNTDOWN sets theme music silent, cut in 0.3 s (`SILENCE_FADE_SEC`); SCORE_REVEAL stays silent for the whole screen (only the bang, judge booms and applause play) and the music returns with the next Standby; the earlier applause-triggered return (`resumeForApplause`) was removed on 23 November 2026, so older notes below that mention it are superseded. Ordinary updates preserve the loop/handoff. PERFORMANCE/JUDGING normalize to INTRO; LEADERBOARD normalizes to STANDBY. Old `original`-mode ducking instructions do not describe the current engine. Cached decoding and MP3 fallback remain local.
- `/control` volume/mute writes `musicVolume`/`musicMuted` through `/api/config`; SSE carries them to every stage browser.
- INTRO plays a brief synthesized transition sound.
- Category films resolve from `public/video-manifest.json` and `config.countdownVideos`; playback/reload seek uses backend elapsed time plus the selected start offset. New categories alias folk's countdown without a separate media file. No-film/failed-film categories use the standard seven-second countdown.
- Film audio uses the configured category volume and existing mute controls; theme music stays silent underneath. The removed `countdownMode` original/heartbeat/video selector is not restored by this theme addition. Legacy fallback assets and heartbeat sound-check support remain in the code.
- Pause and resume pause the video, safety timeout, fallback digit timer, fallback audio, and heartbeat together. Both backends preserve remaining countdown time by shifting `countdownStartedAt` forward by the paused duration.
- SCORE_REVEAL starts `reveal_bang` immediately, then waits 1.85 s from actual audio startup for its measured first boom; each judge's full score appears on that impact, holds 950 ms, and flies into its card over 620 ms. Later judges use immediate `reveal_bang_boom_only` impacts. The total appears complete on `reveal_bang_final` seeked to 2.45 s (no extra riser or count-up delay), with glitter and confetti. Cue promises resolve only after audio loading/startup so decoding cannot delay a bang behind its number; a reveal-generation predicate prevents both loaded and synthesized late bangs after skip/destroy/content replacement, and stale visual callbacks are ignored. If the first riser file fails, the first score explicitly requests a bare/synthesized impact after the fallback riser. The score equation beneath the badge is removed. Applause starts 650 ms after the total at explicit playbackRate 1 and detune 0, plays the original 9.8 s recording including its supplied tail, and fades out early only when leaving the screen. Runtime OGG/MP3 cues are byte-identical to supplied files; 44.1 kHz decoding preserves duration, not tempo conversion. Leaderboard rows play booms at gain 1.15/0.95/0.8.
- Bang, applause, and heartbeat each have their own gain bus into a shared compressor/limiter so a boom plus applause cannot clip. Operator volume/mute changes ramp the live buses over 0.12 s; muted buses produce no sources. If a cue buffer cannot load, the code falls back to the old synthesized riser/hit/applause/heartbeat.
- Countdown cleanup clears timers/listeners, pauses video, stops the heartbeat, and fades fallback music.

The user's preferred direction is **grand royal Indian orchestral instrumental music**, smooth transitions except for the distinct countdown, appropriate for a large formal event. The supplied cues are accepted as licensed for classical use. Licensing/approval for additional tracks, physical loudness balance against performance audio, and venue sound validation remain outstanding.

## 12. Known limitations and prioritized next work

The following audiovisual findings were verified from source; they are not claims of exhaustive physical-device testing.

### Priority 1: Finish countdown consistently

Relevant files: `src/show/stateMachine.js`, `src/show/countdown.js`, `src/stage/stage.js`, `src/main.js`, `server/sync-server.mjs`, `src/backend/memoryAdapter.js`, `src/fx/audio.js`, and countdown tests.

- Source correction (22 November 2026): `COUNTDOWN_DURATION_MS = 7000`; Auto Show totals 30000 ms. Selected category films use cue-minus-start timing; the new folk aliases use 10−3 = 7 s. Earlier 10333 ms/1.5× legacy-video notes are historical and must not drive the current flow.
- Stage `onComplete` deliberately does not advance the show. Keep publication backend-authoritative; do not let an unauthenticated projector publish scores.
- Pause/resume no longer resets the backend clock; both backends shift `countdownStartedAt` by the paused duration and store `countdownPausedAt`.
- Client pause now pauses the video, safety timeout, fallback digit timer, and fallback audio together; resume restores the remaining time.
- Stage reload seeks to the backend `countdownStartedAt` offset. An already-paused countdown is mounted and then immediately paused through the same controller path.
- Clicking the stage audio gate retries a video whose playback was previously rejected. Mute toggles target `.countdown-video`, and the countdown audio error fallback checks the configured WAV source.
- `preload="auto"` is still not a readiness barrier. The video is mounted at countdown entry, not guaranteed decoded/ready beforehand.
- Fallback digits are approximate to the remaining time and do not recreate exact video frames. Add a deterministic HTML/CSS numeric overlay if a future background requires it.
- Replacing the legacy video with the generated 10-second asset still requires changing the shared duration, fallback timing, and visual design together. Do not assume generated visual text is exact or that the asset's audio meets the event requirement. No new generation is authorized by this handoff.

### Priority 2: Ceremony audio lifecycle

The royal/folk/classical loops coexist with supplied cues through separate bang/applause/heartbeat buses and a shared limiter. Current countdown theme music is silent, not mode-dependent ducking. Remaining work needs approved teachers/retrometro tracks, venue-level listening checks, and physical verification of loop/transition loudness. Test doubles and isolated browser checks do not establish actual projector/PA/phone readiness.

### Priority 3: Final content and venue readiness

- Confirm the final event types/teams/running order; implement distinct packs for placeholder events if requested.
- Add additional supplied approved portraits only with clear placement requirements.
- Fonts are local-only now; no external font packaging work remains. Verify the intended fallback font appearance on the actual presenter laptop.
- Validate actual rear-seat readability, fullscreen/projector configuration, physical audio output, and performance-source coexistence with the final roster (paging is tested with synthetic 12-team data).
- Test real stage/controller/judge phones on the venue laptop hotspot with interruptions, server restart, rejected writes, reconnect, and authentication recovery. The isolated LAN-IP checks are not a complete physical hotspot rehearsal.
- Reduced-motion/performance behavior is not fully established. Ambient stage particles now respect `prefers-reduced-motion`, but reveal glitter/confetti still deliberately ignore it for the projector experience.
- Agree on a durable backup strategy. The server now writes local 5-minute snapshots and the operator can download JSON, but both live on the show laptop; copy at least one backup to another device before and after the event.

### Security/hosting boundary

The server is intended for a trusted local/LAN environment, not hardened public internet hosting. There is no implemented TLS, login rate limiting, or session expiry. Token-bearing SSE/export URLs and operator/scorer browser storage need a deliberate security review before public exposure. Do not expose the server through public tunnels or deploy it on the assumption that a PIN alone is sufficient.

Historical Firebase configuration serves static files; it does not provide the current Node API. A static-only deployment would break local-mode scoring/synchronization. Hosting architecture and approval must be resolved separately; Firestore was discussed as a possible future option, not implemented.

### Emergency visual override

On stage, **Ctrl+Shift+O** opens a last-resort local phase-display override. Its buttons change that screen's in-memory view only, not the backend show state. It does not submit scores, publish results, or provide authorization. The next server view can supersede the override. Treat it as a visual fallback, not offline synchronized show control; it cannot invent missing published scores.

## 13. Tests and actual verification scope

Latest automated verification (23 November 2026, server data-safety pass): **18 files, 420 tests passed**. The new `tests/serverResilience.test.js` (6 tests, isolated temp folders only) covers recovery from a damaged live file via the newest complete snapshot, seed fallback that still keeps the damaged file, serialised atomic saves, and a missing build file answering 503 instead of crashing the server (previously an unhandled read-stream error killed the process, e.g. when `npm run build` emptied `dist/` during a live show); three of those tests fail against the previous server code. The live server and its runtime files were not touched; the fix takes effect only after an approved restart. Earlier in the day: **17 files, 413 tests passed**. `npm run build -- --outDir .qa-new-themes/dist` passed without replacing live `dist/`. Missing new music tracks and unavailable ffmpeg/ffprobe emit existing scanner warnings, not build errors. At completion of isolated verification, the theme work had not yet been applied to the normal frontend/server; runtime files matched the private pre-change backups, and all 119 guarded runtime/snapshot/build files were unchanged. The owner subsequently authorized full-project local activation, recorded below. No public deployment, commit, PIN rotation, dependency upgrade or live-show reset was performed.

| Current test file | Passed |
| --- | ---: |
| `tests/show.test.js` | 59 |
| `tests/stageAutoShow.test.js` | 60 |
| `tests/particles.test.js` | 14 |
| `tests/server.test.js` | 73 |
| `tests/serverAutoShow.test.js` | 7 |
| `tests/rehearsal.test.js` | 42 |
| `tests/autoShow.test.js` | 25 |
| `tests/audio.test.js` | 50 |
| `tests/musicLibrary.test.js` | 19 |
| `tests/countdown.test.js` | 21 |
| `tests/countdownVideoConfig.test.js` | 29 |
| `tests/countdownFilm.test.js` | 1 |
| `tests/showLauncher.test.js` | 3 |
| `tests/footprint.test.js` | 3 |
| `tests/export.test.js` | 3 |
| `tests/localAdapter.test.js` | 2 |
| `tests/offline.test.js` | 2 |

New coverage proves safe category additions/idempotence, unused-stub removal/used-stub preservation, byte-identical serialized entries/scores/reveals, distinct art/local SVG IDs, escaped cast-intro titles, the widest-line retro underline, local-only cast scene lists, empty safe sticker manifests, no SSE pop replay, pause/visibility/reduced-motion safeguards, royal music fallback and folk-film aliases with explicit overrides. Existing average-to-total normalization is unchanged.

### Full-project local activation (23 November 2026)

The owner explicitly requested the full application with existing project data rather than an isolated preview. The isolated preview was stopped. Both runtime files were privately backed up and byte-verified, along with the previous build, under `C:/Users/Sagar/utsav-private-backups/full-app-2026-11-22T18-45-41-297Z/`. `npm run build` then successfully replaced the normal `dist/` with the current source build.

A normal project server appeared on port 8787 during startup; the duplicate launch failed with EADDRINUSE and was not retried. The existing process was retained, and read-only checks confirmed it serves the current normal build and the real persisted roster with both new categories. The stage was opened in the browser and rendered RETRO METRO with the existing team's result. Operator roster/phase/score edits were occurring during these checks and were not overwritten or restored. The PIN file remained byte-identical to the pre-start backup. No show reset, entry deletion/retyping, test-PIN override, commit or public deployment was performed. Full stage/control/judge URLs are `http://localhost:8787/#/stage`, `http://localhost:8787/#/control` and `http://localhost:8787/#/judge`; use the existing PINs. Physical venue verification remains outstanding.

### New-theme isolated browser verification (23 November 2026)

Brand-correction rerun (built mode): `.qa-new-themes/run-XNJu6b/report.json`; all three Chrome cases passed at 1920×1080, 1366×768 and 2560×1080 with lining header numerals and the BGS & SJB emblem beside the footer institution name. A follow-up fix (2026-11-23) moved the ornamental rule under a wrapped two-line cast title (RETRO / METRO) — the canvas ink measurement now advances to the last rendered line (`src/stage/stage.js` fitCinemaTitle) and the stacked cast title line-height tightened 1.24 → 1.12 (`src/style.css`); re-verified in `.qa-new-themes/run-0JWyfd/report.json` at all three viewports. A second layout pass the same day dropped long dance headings (SEMI CLASSICAL) closer to the nameplate (`.cinema-title-long` with entry: top 29% → 31.5%) and lowered the footer emblem + institution row (`cinema-brand` bottom 102px → 70px) so it clears the performers and anchors above the bottom frame; previews in `.qa-new-themes/preview-checks/` (classical 1920/1366, folk 1920) and `.qa-new-themes/run-iKAie7/report.json`. Cast-scene rerun (built mode): `.qa-new-themes/run-i3X6P6/report.json`; all three Chrome cases passed at 1920×1080, 1366×768 and 2560×1080 after Teachers was reduced to the owner-selected pair shown simultaneously. A timed capture (`.qa-new-themes/run-H7TIhv/timed-cast/`) confirmed both teachers stay visible at 2.5/7/10.5 s and Retro Metro still switches at 0/4/8 s with every image loaded and contained. The earlier two-teachers version is recorded in `.qa-new-themes/run-48JeIJ/report.json` and `.qa-new-themes/run-A7WXsw/cast-cycle/`. Earlier full walkthrough: `.qa-new-themes/run-GiPEJZ/report.json`; all six built/dev Chrome cases passed at the same viewports. Each case used a fresh browser context and an isolated synthetic backend with one teachers team and one retrometro team, test-only PINs and private QA runtime/snapshot files. The walkthrough covered STANDBY → INTRO → SCORE_COUNTDOWN → backend-automatic SCORE_REVEAL → standby, with total 270 from 80/90/100, unpublished-score privacy, local Bevan/Audiowide glyphs, royal-loop fallback and the shared folk film. Pause/resume, countdown/reveal exit cleanup, reduced-motion reloads and hidden-visibility listeners passed. No console errors, uncaught exceptions, HTTP errors or external/live-server URL attempts occurred; canceled local blob-video requests on phase exit were expected. Representative screenshots were visually reviewed for title/nameplate containment, apostrophe/full-title underline, distinct palettes and the unchanged approved frame/portrait.

Hidden-tab behavior was exercised through a `document.hidden`/visibility-event shim, not a physical OS background-tab test. The cast scenes are owner-supplied and owner-approved (2026-11-23); video stills were visually reviewed at 1920×1080 for containment and overlap. Sticker manifests remain empty, so sticker placement and separate sticker cut-outs are still unapproved. Final physical cut-out review on the venue projector was not performed. No projector, PA/speakers, rear-seat readability or real phone/hotspot validation was performed. Earlier failed QA reports are retained: their issues were a font probe on the parent rather than the actual label, a missing development favicon, and a film-URL assertion that omitted its cache-busting query; the final rerun corrected these without changing the show flow.

Full-screen text audit (2026-11-23, built mode, isolated four-team fixture): screenshots in `.qa-new-themes/audit-text/` cover standby/intro/countdown/reveal for folk, semi-classical, teachers and retro-metro plus `/control` (operator) and `/judge` (scorer) at 1920×1080; every headline, nameplate, medallion arc, judge row, setting label and footer string was visually reviewed clean. One real defect surfaced: the countdown entry rail (category + team name) was invisible for teachers and retro-metro because those categories alias the folk countdown film, and the film host (z-index 30) stacked above the phase container (z-index 20) that trapped the rail. The rail now renders as a direct scene child at z-index 31 with its own fade-in, and the pause rule covers it (`src/stage/stage.js` renderCountdown, `src/style.css` .countdown-entry); probes in `.qa-new-themes/audit-text/probe-retro-countdown.png` and `probe-folk-countdown.png` confirm the rail shows above the film for retro and unchanged for folk.

The following coverage table and older browser entries are historical handoff records, not current test counts or live phase instructions. Earlier explicitly approved live builds/restarts remain historical; the separate owner authorization for these new themes is recorded under full-project local activation above.

| Test file | Count at handoff | Coverage |
| --- | --- | --- |
| `tests/show.test.js` | 44 | Phase path/actions/guards/effects, single-press reveal-to-standby handoff (plus the legacy RESULT_HOLD alias), between/final standby handoff, leaderboard handoff, empty and partial forced reveal, locking/reopen/reset/skip/pause/previous, invalid actions, score scale, totals/zero/absence, summaries, published ranking, theme-audio defaults/seed merge, distinct SVG art/entrances, local ID references, frame separation and motion safeguards. |
| `tests/rehearsal.test.js` | 10 | Demo login, full flow and timed reveal, countdown pause/resume clock preservation, validation/reopen without reason, current-phase/current-entry restrictions, operator role, removed-judge cleanup, audio-config normalization/whitelist and role guard, stage payload privacy, sound-check/backup rehearsal behavior. |
| `tests/export.test.js` | 3 | No results before publication, descending totals/exclusion of unrevealed teams, HTML escaping. |
| `tests/server.test.js` | 15 | Real HTTP saved-average migration/preservation/CSV with formula neutralization, new total/publication/privacy/removed-judge behavior, clamped music config broadcast, audio-config normalization/mode fallback/scorer rejection, PIN-free `/api/network` phone URLs, countdown pause/resume clock preservation, operator-only backup JSON without PINs, seed event-type preservation with merged theme names/library across devices, simultaneous two-device edits, restart persistence plus SSE broadcast of library settings, and cue validation/sound-check/preview authorization. |
| `tests/musicLibrary.test.js` | 8 | Theme-name/track-settings normalization and clamping, merge semantics for two-device patches, display-name overrides and event-label fallbacks, active-track/track-settings resolution with defaults, manifest-less offline fallbacks, and loudness gain with trim. |
| `tests/localAdapter.test.js` | 2 | Surface-aware SSE subscriptions preserve authentication and reconnect on route changes; connection loss keeps the last view, reports reconnecting/offline, and recovers on the next state frame. |
| `tests/offline.test.js` | 2 | No external `http(s)` references or inline event handlers in the app shell, and presence of strict same-origin CSP directives. |
| `tests/audio.test.js` | 35 | Standby controls without source restart, countdown video mute separation, load-delay heartbeat seeking/cancellation and unlock retry;  Cue bus levels/mutes, native-speed full-length applause and phase-exit fade, deferred riser startup, immediate/final impact offsets, stale bang cancellation, failed-riser handoff, heartbeat seek/stop, actual/cancelled/muted/fallback applause callbacks, score-music silence and selected-level restoration, default standby/standings track, INTRO-only folk selection across all phases and replay, stale folk/other theme decode rejection, unchanged classical judging, MP3 fallback caching, library gain with loop points, crossfade source scheduling, looping stage preview with show-track restore, short-track seamless fallback, long-track loop clamping and crossfade timing, missing track/preview recovery, and preserved performance/countdown rules against a fake `AudioContext`. |

The HTTP tests create their **own temporary seed and state directory**, rewrite the server imports/root in a temporary copy, bind to an ephemeral localhost port, and use test-only PIN environment values. They stop only their own child process and delete only their own temporary folder. This avoids the live runtime files. If refactoring the server's literal imports/root/listen setup, adjust this fixture deliberately; its source transformation is coupled to those lines.

Do not reproduce those tests by running the normal server on another port: it would still use the real `server/.show-data.json`.

### Browser verification already performed

An isolated Chrome exercise tested actual operator UI:

- START -> INTRO -> PERFORMANCE -> JUDGING.
- Rejection of out-of-range `101`.
- Two-click entry of `80`, `90`, `100`.
- No public total before reveal.
- Countdown -> immediate reveal -> result hold, showing total **270** on stage and in running order.

Layout checks covered 18 phase/viewport combinations: STANDBY, INTRO, PERFORMANCE, JUDGING, RESULT_HOLD, LEADERBOARD at 1920×1080, 1366×768, and 1280×800. Six demo standings rows fit. Long team/college text was checked (department is hidden app-wide since 2026-11-18). Screenshots were visually reviewed for the standby portrait, performance, result, leaderboard, and long intro. No browser exceptions or in-app console errors/warnings were observed in that exercise.

An isolated Chrome check with temporary seed/state verified stage music: after the gate gesture, STANDBY and INTRO played one looping 40-second `AudioBufferSourceNode` at gain 1, PERFORMANCE faded to 0, JUDGING started a second source at offset 0, and RESULT_HOLD -> STANDBY started a third source at offset 0 after the 1.5 s fade out/in. Earlier checks covered 0.25 gain during SCORE_REVEAL, 0.33/0 from config changes, working /control slider and mute writes, and no console errors. The countdown keeps the loop only in `original` mode, ducked to 25%; `heartbeat`/`video` modes silence it. These stage-music observations predate the later rule that score reveals are fully silent until applause begins; see the 2026-11-18 score/applause music paragraph below.

An isolated port-8799 copy then verified the standby handoff: RESULT_HOLD + NEXT produced `STANDBY` / `standbyMode: "between"` with entry `e2`, and the stage DOM showed `NEXT UP / FOLK DANCE · Samskruti` with the Swamiji image and Gurudev text. A final-entry copy produced `standbyMode: "final"` and `FINAL STANDINGS`; START then moved to LEADERBOARD. Live state was not changed for these checks. Another isolated 1920×1080 check measured the countdown nameplate moving from roughly `(1160, 604)` to `(1524, 431)` over the 2.2 s rail animation, with no `.countdown-caption` in the DOM.

The offline/LAN pass was verified with `npm test` (5 files, 42 tests), `npm run build` (live `dist/` at that time, assets `index-C9Xlvh09.css` and `index-DSBkI9BZ.js`), and a grep of `dist/index.html` that found only the CSP plus local hashed assets. An isolated temporary server bound to `0.0.0.0` on an ephemeral port reported `lanReachable: true`, served the app on a detected non-loopback LAN address with CSP present, and returned HTTP 200 with roles `operator` and `scorer` for test PIN logins from that LAN address. No live state was changed. That stage-behavior build (sequential score reveal, totalSlam fix, deco backdrop, classical audio) passed the 5-file/43-test suite and produced `dist/assets/index-CR4u_wKB.css` and `dist/assets/index-CVNUqoX0.js`.

A later hotspot diagnostic found the laptop was connected to a phone hotspot (`Nothing phone (4a)`, `10.153.27.100`) rather than hosting one. The saved profile's autoconnect was temporarily disabled, a real AP profile (`BGS-SHOW-2026`) was activated on `wlp0s20f3`, and the laptop obtained `10.42.0.1/24`. The live server was listening on `0.0.0.0:8787`; `/#/judge` and `/api/network` returned HTTP 200 on `http://10.42.0.1:8787`, and `/api/network` exposed the correct `10.42.0.1` phone URLs. A phone later associated as `10.42.0.33`, but the page was still unreachable because `firewalld` had `wlp0s20f3` in `nm-shared` with only DHCP/DNS/SSH allowed and a reject rule. Port `8787/tcp` was opened live and permanently in `nm-shared`; port `8788/tcp` was used only for a temporary diagnostic and removed after the phone connection succeeded. The app address passed local HTTP checks, and the user confirmed the phones reached the site over Wi‑Fi. The temporary diagnostic server and its port were removed. After the user reported that startup still printed an unrelated Ethernet/tether address, `lanAddresses()` was changed to Wi‑Fi-only filtering; a private state/secrets backup was taken, the server was restarted, and both startup output and `/api/network` then listed only `10.42.0.1`. The show server was later restarted for the stage-behavior build and is currently listening on `0.0.0.0:8787`; the diagnostic server is on `8788`. `Hotspot-1` remains active with `BGS-SHOW-2026` on 2.4 GHz channel 6, WPA2, and AP isolation off. `nm-shared` now retains `8787/tcp 8788/tcp`, forwarding, and masquerading. The Nothing 4a still needs a final browser retest after the latest hotspot/firewall fix.

The 2026-11-18 evening batch (theme packs, ornamental borders, reveal bang, department hide-only, standby grand border, no Stage ready caption, countdown 1.5×) passed `npm test` (5 files, 57 tests) and `npm run build`, producing `dist/assets/index-VaQZJ0t8.css` and `dist/assets/index-Dbnw6dnx.js`. An isolated Chrome CDP run (fresh profile, temporary server on port 8899 with synthetic state, real build served) then exercised the stage headlessly with zero console errors/warnings and zero exceptions across 22 checks: leaderboard stagger lands all six rows with the guard set and no department text; reload settles instantly; standby shows the deco smoke, the grand border with crest, gold border vars, and no "Stage ready" text; folk/semiclassical/classical intros resolve marigold/temple/deco with garland/arch/filigree corners and the expected primary colors (that run predates the shared floral frame; all phases now use the floral gold frame); the three stubs inherit the mapped themes; the border dims to ~0.47 during PERFORMANCE; the countdown video reports playbackRate 1.5 and the server auto-advances to the reveal at ~10.36 s without a manual NEXT; the reveal guard sets with cards still hidden, all three cards land after the riser, the total shows 259 for judge values 80/86/93, and a reload settles to SCORE_REVEAL with three cards and no replay; a long team name stays inside the frame; volume/mute config round-trips. The pre-audio-gesture screen is dimmed by the existing gate overlay, so brightness was additionally confirmed post-gesture with bright standby and intro screenshots matching the approved deco reference (purple smoke, dense gold filigree corners, top crest, gold medallion portrait ring). Headless verification cannot judge audio loudness/crossfade audibility or the video's visual pacing; those still need venue rehearsal.

The audio-panel/countdown-mode batch passed `npm test` (6 files, 65 tests) and `npm run build` (`dist/assets/index-DmknmUh4.css`, `dist/assets/index-DC0Lltia.js`). An isolated in-app browser check then served that build from three temporary servers (8899 control/JUDGING, 8900 heartbeat countdown, 8901 video countdown) with synthetic seed/state and test-only PINs; the live `server/.show-data.json` was never read or written. Results: operator login showed the new Audio rows and three mode buttons; Original highlighted by default with both mode sliders hidden, Heartbeat showed only the heartbeat slider, Video showed both, and each click persisted `countdownMode` on the server. The footer and audit panel were absent. On stage, JUDGING accepted 80/90/100, the video-mode countdown mounted `.countdown-video` with `data-audio-mode="video"`, unmuted audio at volume 1 (0.8 in the dedicated video-mode state), playbackRate 1.5 and playing; the backend auto-revealed and an instrumented `AudioBufferSourceNode` captured the cue sequence: an 8.25 s source at sequence start, two 6.4 s boom-only sources about 0.7 s apart, the 8.85 s final source seeked to 2.45 s, and a 9.8 s applause source hard-stopped 6.05 s after it started. The stage settled on cards 80/90/100 with total 270; reload reinstated 270 with the reveal guard set and no replay. The only console error was the intentional 409 from a late `REVEAL_NOW` probe. In the heartbeat state the paused countdown showed `data-audio-mode="heartbeat"`, muted video, volume 0; the video-mode state showed unmuted video at 0.8. Heartbeat audio itself was not confirmed by ear: the synthetic buffers were still decoding on resume, so the synth fallback path likely ran, and the shortened test clock then auto-revealed; seek/pause/stop behavior is covered by `tests/audio.test.js`. No console exceptions occurred in those two pages. Audible loudness, PA/speaker balance, video pacing, projector performance, real autoplay policy on the venue laptop, and multi-device sync remain unverified.

The floral-frame/medallion batch passed `npm test` (6 files, 67 tests) and `npm run build` (`dist/assets/index-BGmzbIyy.css`, `dist/assets/index-CSRf6Fau.js`). An isolated copy of the server + built app on port 8791 (temporary directory, test-only PINs, synthetic seed) was used; the live `.show-data.json` was neither read nor written. The stage served exactly one `.stage-frame-art` image (the 4K transparent frame) on STANDBY, INTRO (folk) and PERFORMANCE, with the old SVG frame gone; the frame dimmed to its performance opacity. The medallion measured 6°/s clockwise from `matrix` values sampled 3 s apart (60 s per revolution, `guruRevolve`), the portrait transform stayed a static `translate(-50%, -50%)`, and its width measured 66% of the ring box (the ring's measured inner opening is 66.3%) so the full head/crown sits inside the rotating frame. Badge markers and the JAI text were unchanged. No console errors or exceptions. Frame geometry was additionally inspected at 4K in crop form (bottom crest crisp). Smoothness on the venue projector, perceived motion at viewing distance, and 4K upscaling of the 416 px ring remain unverified in the hall.

The Bevan-font/score-reveal batch passed `npm test` (6 files, 67 tests) and `npm run build` (final `dist/assets/index-RA_XwDWJ.css`, `dist/assets/index-Cxs-BXSY.js`; intermediate hashes during the fixes are not current). The same isolated port-8791 copy was used with synthetic seed and test-only PINs; live state was untouched. `document.fonts.check('16px Bevan')` returned true, the only font-face loaded `/assets/fonts/bevan.ttf` same-origin, and the stage had no external requests. SCORE_REVEAL at a 966×586 CSS viewport showed the medallion, circular badge (271.7 px) and judge stack with their centres matched (cards 350.9 vs badge 351.0), total 263 from 88+91+84 and 257 from 86+93+78 earlier, the bottom arc moved onto the gold band so "BGS UTSAV 2026" no longer crosses the cream border, and the sum note at 28 px. Walking STANDBY → INTRO → PERFORMANCE → JUDGING → LEADERBOARD showed Bevan on every stage label with no overflow (`scrollWidth`/`scrollHeight` equal to the viewport). The frame crest overlapped the top HUD and the bottom nameplate because the crest paints above the scene, so `.perf-hint`/`.judging-banner` moved to a 112 px design-scale top, the PERFORMANCE/JUDGING nameplate to a 118 px bottom, and the leaderboard to a 104 px top padding; all three then cleared the ornament. The reveal ring still reported `guruRevolve 60s` and a changing rotation matrix, and the browser console had no messages. Readability at projector distance, the long-label arc fit for every possible event name, and venue perf remain unverified.


The standings-paging/operator-safety batch passed `npm test` (6 files, 68 tests) and `npm run build` (`dist/assets/index-DeZelbPm.css`, `dist/assets/index-Bv914Esg.js`). An isolated CDP run at 1920×1080 with a temporary server on port 8925 and synthetic 12-team state verified: page 1 showed ranks 1–6 with `Places 1–6 of 12`, one leader highlight, no list/phase overflow, and the last row at y=920 of 1080; page 2 showed ranks 7–12 with `Places 7–12 of 12`, the note at y=943, no overlap, and an automatic `--lb-fit` of 0.927 for the long wrapped names; pages advanced every 9.0 s and looped continuously (transition log at 10.3, 19.3, 28.3, 37.3 s). The operator panel then rejected a 320 ms press (score 88 and JUDGING unchanged), cleared the entry after a 1,750 ms hold (INTRO, score gone, "Entry reset." toast), confirmed the sound check reached the stage (`AudioBufferSourceNode.start` count 0→1 and "Sound check sent to the stage: bang." toast), and downloaded a 200 OK backup containing 12 entries, 12 reveals, and no PINs. The isolated server also wrote valid startup snapshots to its temporary `.show-snapshots/`. Console exceptions: none. The live `server/.show-data.json` was untouched.

The reveal/polish batch passed `npm test` (6 files, 68 tests) and `npm run build` (`dist/assets/index-Pc8QjAlx.css`, `dist/assets/index-GhMQQHIz.js`). The same isolated port-8791 copy (temporary directory, synthetic seed, test-only PINs) was used; live state was untouched. Badge geometry: event label on a 204 px arc at 27–36 px, "BGS UTSAV 2026" on a 228 px arc at 23 px, total at 55% height, so no glyph crosses the cream ring or gold band. In the 966×586 viewport run, the big judge value appeared at 148 px around `(488, 350)`, held, and flew to the first card at about `(799, 335)`; the sequence then repeated for the remaining judges and landed total 270. From SCORE_REVEAL, one **Next** press went to `STANDBY` / `standbyMode: "between"` (final standby after the last entry) and the control button read "Next team" / "Final standby". STANDBY, INTRO, final standby and the leaderboard all rendered "18th Founder's Day" with the apostrophe; INTRO had no "Performance x of y", PERFORMANCE had no in-progress hint, and no stage nameplate contained a college name or logo. The isolated leaderboard showed ranks 1–6 with totals 270/255/255/255/255/240. No console exceptions occurred. Projector-distance legibility and the fly-to-card timing on the venue laptop remain unverified.

The generated portable guide was updated to Version 2.4 for the reveal/polish batch, then Version 2.5 for complete scores on impact, removal of the score equation, and the full original-speed 9.8-second applause. It was re-exported to PDF through Word in read-only mode; both files remain 8 A4 pages. The flow diagram no longer lists RESULT_HOLD, section 3.6 is now "SCORE_REVEAL" and describes each score appearing large and flying into its card with a single Next press back to standby, section 3.2 no longer claims college text on the intro, the Next row of the operator reference states that one press after the reveal returns to standby, and the title reads "18th Founder's Day". The DOCX was re-read block by block after saving, and `pdftotext` confirmed the new title, version and reveal instructions with no remaining RESULT_HOLD text. Page layout was not rasterized again. The v2.3 PDF was backed up outside the repository before the export, and the earlier v2.2 backup is also retained.

The countdown-clock fixes were verified with deterministic tests: the rehearsal backend kept the phase in countdown through a 10-second pause and revealed only after the remaining active time elapsed; the HTTP test confirmed `countdownStartedAt` was preserved during PAUSE and shifted forward on RESUME. The HTTP export test also confirmed a `=SUM(...)` team name is written as a quoted literal cell. Final consistency checks found no stale test-count or countdown-limitation claims, `git diff --check` was clean, and the live `/api/health` endpoint responded OK without a rebuild/restart. These changes were not re-exercised in a physical browser during this pass.

The 2026-11-18 lively-theme/audio pass used only a synthetic port-8791 server and test PINs. Native audio provenance checks confirmed the runtime OGG/MP3 files are byte-identical to supplied assets: applause is 9.8 s at 44.1 kHz, the first bang attack is 1.85 s into its file, the bare boom is immediate, and the final attack is 2.45 s in. An initial in-app run measured complete judge/total appearances within 1–5 ms of their cue attacks; the final headless run measured approximately 22/2/3/9 ms for judges 1/2/3 and total (render-frame scheduling), applause at rate 1/detune 0 for 9.799 s, total 270 and cards 80/90/100, with no equation caption. Reload settled all three cards/270 without replay, and one Next returned to deco standby with the next team. Visual inspection covered all three INTRO and PERFORMANCE themes at 1920×1080 plus classical INTRO at 1366×768 and 1280×800, with distinct colours and recognizable perimeter art, readable centres, no overflow and one shared frame. The final run also verified JUDGING/reveal, pause and simulated hidden-tab freezing, zero running artwork animations under reduced motion, hidden art/frame during countdown, and zero runtime exceptions or external requests. Failed-load/stale bang paths are additionally covered by audio mocks; physical venue acoustics and projector performance remain unverified. Guide Version 2.5 was saved, re-read and exported to an 8-page PDF; PDF text confirms the updated reveal and applause instructions, but page layout was not raster-reviewed again.

The 2026-11-18 score/applause music pass used a fresh headless Chrome profile and synthetic state on port 8791. Classical-team standby played the 40 s royal loop at gain 1; INTRO switched to classical, PERFORMANCE faded to zero, JUDGING resumed classical, and Original countdown retained its 0.25 level. At SCORE_REVEAL the music ramped to zero over 1.5 s: 222 samples during complete judge-score appearances had gain exactly 0. Applause began at gain 0, rate 1/detune 0 and played for 9.8 s; only its actual startup triggered the 1.5 s music fade-in to the selected 0.35 volume. Cards 80/90/100 summed to 270. One Next returned to royal-loop standby at 0.35 even with another classical team selected. There were no runtime exceptions or external requests. Deferred/muted/cancelled applause and stale theme decoding are covered by mocks. Guide Version 2.6 was saved and re-read, and its 8-page PDF text confirms the new audio rules; visual pagination and venue acoustics were not checked. The previous v2.5 PDF is backed up outside the repository.

The initial 2026-11-19 folk-theme pass (before the subsequent INTRO-only change) copied the supplied `temp1/folk theme/folk audio.mpeg` byte-for-byte to `public/assets/audio/folk_loop.mp3` (MPEG-1 Layer III, 48 kHz, 153,644 bytes) without re-encoding. An isolated port-8791 server with synthetic e1 folk standby served it as `audio/mpeg` with bytes identical to the build. Headless Chrome confirmed: standby played the 40 s royal loop even with a folk team next; INTRO and JUDGING each started the folk loop at gain 1, rate 1, detune 0 and a decoded duration of 7.609 s; PERFORMANCE ramped music to 0 and stopped the folk source. There were no runtime exceptions or external requests. The source folder remained read-only. The new track loops exactly as supplied, with no crossfade.

The subsequent 2026-11-19 INTRO-only folk pass used synthetic seed/state and test-only PINs on an ephemeral loopback server (port 58438), serving the production build. Headless Chrome verified royal standby, the 7.609 s folk loop at native 1× only in INTRO, stopped music during PERFORMANCE, royal JUDGING, Replay intro returning to folk then royal JUDGING again, royal Original countdown at 25%, reveal fade to silence and royal music restoration after actual applause, total 270 from 80/90/100, and royal standby after Next. There were no runtime exceptions, console errors, or external requests. Late folk decoding and unchanged classical JUDGING are covered by unit tests. Guide Version 2.8 was saved, re-read and exported to an 8-page PDF; extracted PDF text confirms the INTRO-only rule and default royal music afterward. The first Word automation attempt stalled without modifying the old PDF; its own process was stopped and a fresh read-only export with prompts disabled succeeded. The v2.7 PDF was backed up outside the repository. Visual pagination and venue acoustics remain unverified.

Temporary verification scripts/build/screenshots use isolated `.qa-tmp`/`.qa-shots` folders during the latest pass and are removed afterward; older checks used `/tmp/opencode`. These are not part of the app. There is **no durable current browser E2E harness**. Root `test-*.png` screenshots from the old application were removed during the 2026-11-19 cleanup. Countdown/audio/network edge cases and physical venue conditions were not comprehensively tested by that layout exercise.

For UI changes, use the application in a browser before declaring success; unit tests and type/build checks do not establish feature correctness. Use isolated state for flows that write scores or change phases. Never exercise destructive test paths against the actual show.

## 14. Safe maintenance and restart checklist

### Before edits

1. Read this handoff and inspect relevant current source and `git status`. Identify existing staged/unstaged/untracked work; do not overwrite or discard it.
2. Confirm whether a real show server is active and whether the operator is using it. Do not kill all Node processes or rely only on a port guess.
3. Establish the requested scope. Do not silently implement the backlog while fixing a smaller issue.
4. For state/schema/server changes, obtain a safe maintenance window and make a fresh private backup of both runtime files to a durable, restricted location outside Git. Existing temporary snapshots are not sufficient.

### Implement and verify

1. Keep summed scoring/publication/identity contracts intact. Share domain logic rather than duplicating math in a view.
2. Update both backends when their common behavior changes. Preserve role checks, system-boundary validation, escaping and cleanup.
3. Run `npm test` and `npm run build` as appropriate. Confirm HTTP tests remain isolated from live files.
4. Test changed UI in a browser with isolated state, including the golden path and relevant edge cases. Explain any verification that cannot be performed.
5. Compare entry IDs/orders, judge values, phase/tokens and publication metadata before/after a migration. Do not include private records in transferable reports.

### Apply locally when explicitly needed

1. Verify the exact existing process/command before stopping it, and stop only the intended server after backup and a safe window. Avoid forced termination near the persistence debounce.
2. Build frontend/backend-compatible code together. Do not serve a new total-schema frontend against an obsolete backend, or rebuild a live show's assets mid-performance without coordination.
3. Start with `npm run show`, or `npm run server` if the correct build is already prepared. Starting without runtime files creates seed state/new secrets; check for this before accepting it as the real show.
4. Inspect health/bootstrap privately, ensure preserved state, and reauthenticate because server-memory sessions were lost.
5. Refresh the projector in a controlled phase; if it reloads during countdown, verify the seeked position before continuing.
6. Verify backend mode, correct origin/server, stage-only projection, score privacy, and result totals. Report local success without claiming deployment.

Never use resets, deleting state files, `git reset --hard`, `git clean`, restoring the repository to old HEAD, or broad process killing as a troubleshooting shortcut. Diagnose first. A user explicitly requesting a reset or rollback needs its separate scope and backup, not an inference from “fix the app”.

## 15. Repository history, transfer, and legacy traps

At verification, the active branch was `main`; `hackathon-archive` also existed. The most recent commit was `1ddd65d` (`test: archive in-progress event readiness checks before cultural refactor`). The **current BGS conversion is largely uncommitted**, with many modified/deleted files, staged effect-file moves, and untracked backend/control/stage/domain/test folders and assets.

Consequences:

- A clean clone of the last commit does **not** reproduce this working application.
- Another assistant must work with the current supplied directory/working tree, not restore HEAD or the archive as a baseline.
- Do not interpret existing deletions/renames as mistakes to undo; they include the intentional removal of the old launch-countdown application.
- Stage only explicit reviewed files if the user later requests a commit. Generated `vibe_videos/` is untracked and not ignored at handoff; avoid accidental broad staging or uploading private/large files.
- For transfer to another application on the same machine, open this existing project root and read this document first. For transfer to another machine, securely transfer the complete required current working-tree source/assets and separately arrange live state/secrets if continuity is intended. Git and dependencies alone do not preserve the show.

Legacy traps:

- Historical comments and screenshots from the old application were purged in the 2026-11-19 cleanup; remaining references to “problem release”, 24-hour timers, sponsors, or old source paths are only in Git history, not current requirements.
- Package metadata is now `utsav-scoreboard` version `2.0.0` in both `package.json` and `package-lock.json`; dependency constraints were not regenerated.
- Firebase hosting files (`.firebaserc`, `firebase.json`), local Firebase artifacts, duplicate media, old root screenshots and the unused `countdown.mp4` duplicate were removed in the 2026-11-19 cleanup. The app is served only by the local Node show server; nothing in the tree authorizes deployment.
- `.gitignore` excludes `node_modules/`, `dist/`, generated `public/audio/themes/`, runtime data/secrets/snapshots, and Firebase local artifacts. Ignored runtime files still require private backup.
- No `AGENTS.md` was introduced by this handoff. If an assistant does not auto-read this filename, explicitly instruct it to read `PROJECT_CONTEXT.md` before changes.

## 16. OpenCode starting prompt

Copy this into OpenCode after opening the current project directory:

> Read PROJECT_CONTEXT.md, README.md, and the portable guide in docs/ when an operator-facing reference is useful, then inspect the current working tree and the source relevant to my request before editing. This is Utsav Scoreboard, the BGS UTSAV 2026 local/LAN stage and operator scoring application. Preserve all existing uncommitted work, live show state, team/judge IDs, scores and PIN files. Keep three 0–100 integer scores added, not averaged; judges do not need to use the app; never add a performance timer or recreate the supplied PPTX background. Keep all browser assets/APIs same-origin so phones can use the laptop hotspot offline. Do not deploy, commit, push, reset the show, rotate credentials, or make unrelated changes without explicit approval. Use isolated state for tests, verify UI changes in a browser, and report outstanding countdown/audio/venue limitations honestly. Implement only the specific change I request next.

This document provides verified context and safeguards, not a guarantee against mistakes. Keep it current when an approved change alters commands, architecture, data contracts, behavior, or remaining work.
