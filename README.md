# Utsav Scoreboard: BGS UTSAV 2026 Stage Management and Scoring

**Utsav Scoreboard** runs the stage screen and the scoring for **BGS UTSAV 2026 / 18th Founder's Day**, a cultural fest of the BGS Group of Institutions. One laptop runs a small Node show server. The projector shows the stage, the operator drives the show from a laptop or phone, and the judges' scores are revealed with animation, music and applause. Everything runs **offline over a local Wi-Fi hotspot**, with no internet needed at any point.

It is built with vanilla JavaScript and Vite, plus a dependency-free Node HTTP + Server-Sent Events server.

## Features

- **Three surfaces in one single-page app** (hash routes): the projector **stage** (`#/stage`), the operator **control** panel (`#/control`) and an optional **judge/scorer** entry screen (`#/judge`). They are kept in sync by the server over SSE.
- **Show flow:** Standby → Intro → Score countdown → Score reveal, run step by step or as an **Auto Show** of 20, 25 or 30 seconds per team. Operators can pause, resume, replay a scored team, re-open scoring, hold to reset a team, or reset the whole show.
- **Scoring:** the operator enters three judges' integer scores (0–100) and they are **added, not averaged** (`80 + 90 + 100 = 270`). Scores are confirmed, locked and published, and each judge's score is revealed in turn on a gold badge, followed by the total, glitter, confetti and applause.
- **Five themes** with their own palette, animated backdrop, typography and music: Folk, Semi Classical, Classical, Teacher's Dance and Retro v/s Metro, each with a gold floral stage frame and the Swamiji portrait.
- **Heart countdown** with a beating neon heart, a synchronised heartbeat sound and a heart-shaped reveal into the score screen. The previous ring countdown is still available.
- **Music library:** theme tracks are scanned into an audio manifest with per-track trim, loop points, seamless or crossfade looping, and a standby theme. Edits from two control devices are merged and broadcast to every screen.
- **Stage audio engine** on the Web Audio API: peak normalisation, a look-ahead safety limiter (AudioWorklet), "Hall PA" and "Laptop & phone speakers" profiles, heartbeat focus, an audio delay for laggy projectors, and a choice of heartbeat sounds.
- **Responsive stage:** separate layouts for 16:9/16:10 screens and for square (1:1, 5:4, 4:3) screens.
- **Offline phone access:** the server lists hotspot URLs with QR codes generated in the browser, and a same-origin Content Security Policy blocks every external request.
- **Safety:** operator and scorer PINs, persistent show state, automatic snapshots every 5 minutes, JSON backup, CSV export (formula-safe) and printable standings (PDF).
- **Rehearsal mode:** an in-tab, in-memory backend for dry runs without the server.

## Tech stack

| Part | Details |
| --- | --- |
| Frontend | Vanilla JavaScript (ES modules), HTML and CSS, bundled with Vite 6 |
| Server | Node.js `http` with REST and Server-Sent Events (`server/sync-server.mjs`), JSON file persistence, no npm runtime dependencies |
| Audio | Web Audio API, an AudioWorklet limiter, local OGG/WAV/MP3 assets; `ffmpeg`/`ffprobe` for the audio scan |
| Fonts | Bundled locally: Bevan, Cinzel, Cormorant Garamond, Great Vibes and Audiowide (OFL licences in `public/assets/fonts/`) |
| Tests | Vitest |

## Quick start

Requires Node.js 18 or later.

```bash
git clone https://github.com/sgr-6/utsav-scoreboard.git
cd utsav-scoreboard
npm install
npm run show
```

`npm run show` rebuilds `dist/` only when it is missing or older than the source, then starts the show server on port 8787.

| Surface | Address |
| --- | --- |
| Operator | http://localhost:8787/#/control |
| Projector | http://localhost:8787/#/stage |
| Optional scorer | http://localhost:8787/#/judge |

The server terminal prints the operator and scorer PINs and phone-ready LAN URLs. Keep the PINs private. A server restart keeps the saved show data but ends login sessions, so sign in again.

On Windows, use `npm.cmd` in PowerShell if `npm.ps1` is blocked.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | Show server port |
| `HOST` | `0.0.0.0` | Bind address (must be a LAN-reachable address for phones) |
| `SHOW_OPERATOR_PIN`, `SHOW_SCORER_PIN` | generated | Fixed PINs (set both) instead of the generated ones |
| `SHOW_LAN_INTERFACE` | auto | Network interface to advertise for phone URLs |
| `SHOW_AUDIO_DIR` | `../themewise audio` | Folder of per-theme music scanned by `npm run audio:scan` |
| `FFMPEG_PATH`, `FFPROBE_PATH` | `ffmpeg`, `ffprobe` | Tools used to measure track length and loudness during the audio scan |

### Theme music

Theme tracks are not stored in the repository. `npm run audio:scan` (run automatically before `dev` and `build`) reads the folder in `SHOW_AUDIO_DIR`, by default `themewise audio/` next to the project folder, copies the tracks into `public/audio/themes/` (gitignored) and updates `public/audio-manifest.json`. If the folder is missing, the scan warns and leaves the existing manifest untouched. See [docs/MUSIC_LIBRARY.md](docs/MUSIC_LIBRARY.md).

## Phone controller and judges over a laptop hotspot (offline)

The app needs no internet. Every script, stylesheet, image, audio file, video and font is served by the show server, and devices that open the app through a LAN address always use the live show-server backend, never rehearsal mode.

The intended setup is Wi-Fi only:

- One laptop runs `npm run show` and hosts a Wi-Fi hotspot (access point).
- Every phone joins that laptop hotspot. Don't use a phone hotspot or mobile data for the show.

Steps:

1. Start the show with `npm run show`. The server binds to `0.0.0.0` by default.
2. Keep the laptop's Wi-Fi **on** in hotspot/AP mode. Turning Wi-Fi off removes the phones' path to the laptop.
3. Connect every phone to the laptop's hotspot.
4. Open the **Controller** or **Judge login** URL shown in the operator panel's **Phone access** section (or printed by the server, or returned by `/api/network`). Each address has a **Show QR** button.
5. Sign in with the operator or scorer PIN printed in the server terminal.

With a Linux NetworkManager hotspot, the laptop is usually `10.42.0.1`, so the phone URLs are `http://10.42.0.1:8787/#/control` and `http://10.42.0.1:8787/#/judge`. Check `/api/network` if the hotspot was recreated.

The server lists the laptop's own hotspot first, then its Wi-Fi address (`src/show/network.js`). Hotspots are recognised by adapter or subnet: Windows Mobile Hotspot (`Local Area Connection* N`, `192.168.137.x`), Linux NetworkManager (`10.42.0.x`) and macOS Internet Sharing (`bridgeN`). Wi-Fi client addresses (`wlp*`, `wlan*`, `Wi-Fi`, `wireless`) are labelled "Same Wi-Fi only". Ethernet, VPN, virtual-machine and link-local `169.254.x.x` addresses are never shown. Addresses are read fresh on every request and the operator panel re-checks every 8 seconds, so turning the hotspot on needs no server restart. QR codes are drawn in the browser (`src/util/qrcode.js`) with no internet. If the hotspot uses another interface name, set `SHOW_LAN_INTERFACE=<name>` before starting the server.

### Troubleshooting phone access (Linux)

`/api/network` returns the detected phone URLs (never the PINs). If no correct phone URL appears, make sure the laptop is really hosting the AP: `nmcli device status` should show the Wi-Fi device connected to the hotspot profile, and `iw dev <wifi-device> info` should show `type AP` (`type managed` means it is still a Wi-Fi client).

On Fedora and other distros with `firewalld`, NetworkManager puts a hotspot in the `nm-shared` zone, which may allow only DHCP, DNS and SSH and reject the app port even while the server is listening ("site can't be reached"). Open the port:

```bash
sudo firewall-cmd --permanent --zone=nm-shared --add-port=8787/tcp
sudo firewall-cmd --reload
```

If the laptop keeps switching back to a saved Wi-Fi network instead of hosting the hotspot, turn off that network's autoconnect and raise the hotspot's priority:

```bash
nmcli connection modify '<saved Wi-Fi network>' connection.autoconnect no
nmcli connection modify '<hotspot profile>' connection.autoconnect yes connection.autoconnect-priority 100
nmcli connection up '<hotspot profile>' ifname <wifi-device>
```

## Development and tests

Run the server and the Vite dev server in separate terminals. Vite uses port 5173 and proxies `/api` to the show server on port 8787:

```bash
npm run server
npm run dev
```

```bash
npm test           # Vitest suite (tests/)
npm run build      # production build into dist/
```

`npm run preview` is a static preview of the build, not the full backend-backed show. `npm run audio:heartbeats` rebuilds the "natural" heartbeat sounds (`scripts/build-heartbeats.mjs`).

The build-footprint test (`tests/footprint.test.js`) expects the generated theme audio in `public/audio/themes/`, so it fails in a fresh clone until `npm run audio:scan` has copied the theme music in.

## Runtime data and rehearsal

The live show state is in `server/.show-data.json`, the PINs are in `server/.show-secrets.json`, and automatic restore points go to `server/.show-snapshots/` (at startup and every 5 minutes, newest 72 kept). All three are gitignored. Don't delete, publish or overwrite them with seed data. Back them up before changing the server or its data: the operator panel's **Download backup (JSON)** and the snapshot folder are local copies only. Running a second server on another port does not isolate these files.

Rehearsal mode uses fresh, non-persistent memory in one tab. Its demo codes are operator `0000` and scorer `1111` (not the live PINs). Separate tabs and devices do not sync in rehearsal mode.

## Stage behaviour reference

Most behaviour is set from **Control → Show settings** and **Control → Audio**. The details below describe exactly what the stage does.

### Intro → countdown transition

The countdown crossfades straight in over the intro, with no black or white screen in between (`src/stage/introCrossfade.js`). The countdown is drawn on its own opaque layer above the intro, so fading that layer in is a true crossfade, and the intro is only replaced underneath once the countdown fully covers it. In an Auto Show the stage knows when the intro ends, so it all happens before the switch and the server clock is untouched: the countdown is prepared invisibly 1.6 s before (a calm first number), fades in over the intro for 1.0 s (ease-in-out) while the intro music fades out, and is fully visible exactly when it starts, so the first number and its heartbeat are on time. A pause fades a half-shown countdown back off the intro, and the crossfade is planned again on resume. A manual Next gives no warning, so the countdown fades in over the intro in 0.6 s right after the press, still on the server clock. If the stage page was slowed down and the planned fade had not started by the switch, it gets the same 0.6 s crossfade over the intro.

### Square (1:1) stage screens

The stage detects its screen shape. Anything narrower than 3:2 (1:1, 5:4, 4:3) gets its own square layouts on a 1350 × 1350 design base (`src/stage/stageAspect.js`, `data-aspect="square"` in `src/style.css`); 16:9 and 16:10 keep the original design unchanged. On a square screen:
- **Frame:** the 16:9 floral frame is never stretched. Its left and right thirds and a centre strip (the top and bottom centre ornaments) are joined along the straight rails, so the corners keep their true shape.
- **Standby:** Jai Sri Gurudev under the top ornament, then a larger Swamiji portrait and the title block, centred.
- **Intro:** stacked top to bottom: the header between the top corners, the dancers, the theme title, the college plate and the brand line, all inside the frame's ornaments.
- **Countdown:** the ring is sized to the square and the team name stays centred below it (a wide screen moves it beside the ring, where a square has no room).
- **Score screen:** the team at the top (a long theme name shrinks to fit between the top corners), the score badge in the middle, Swamiji and the judges side by side under it, the title block at the bottom.

Measured on a 540 × 540 stage for every theme and phase: nothing overlaps and every block sits between the top (~10 %) and bottom (~90 %) ornaments.

### Heart countdown

The countdown shows a glowing heart outline instead of rotating circular rings. It squeezes about 9 % on each lub and a little less on each dub, in time with the heartbeat sound, then rests; each beat (lub and dub) sends a heart-shaped outline outward, accelerating until it runs off every edge of the screen as it fades, as the circular ripples did. The shape has two round lobes, a shallow sharp notch, sides that bulge gently down to a softly rounded tip. It is drawn as a bold neon tube: a wide soft halo, the outline in the theme colour (lighter at the top, deeper towards the tip), a hot white core that brightens on each squeeze, a faint inner line for depth, a soft glow inside behind the number, and a bright glint that runs once round the outline every second. **Control → Show settings → Countdown** picks *Heart · theme colour* (default: gold on Folk and Semi Classical, chalk on Teacher's Dance, neon lime on Retro v/s Metro), *Heart · red*, or *Rings (previous look)*. It switches at once, even mid-countdown. Square screens get a larger heart.

**Suspense build-up** (heart looks only): the beat stays one per second, but the tension grows towards 1. A heart-monitor trace runs in from both screen edges and each spike reaches the heart exactly as it beats (on 16:9 the right trace stops short of the team name); a spotlight closes in from the edges; the heart grows a little (0.94 to 1.04) and squeezes harder; the echoes brighten; each new number punches in while the previous one bursts outward and fades; and in the last three seconds every beat gives a small shake and warms the screen edges in the heart's own colour (never a black or white flash). *Rings (previous look)* is unchanged.

**Countdown → score screen (heart looks):** when the count ends, a heart-shaped window opens from the centre of the heart, slowly at first and then rushing out past every edge, with a glowing rim in the heart's colour. The score screen, already in place underneath, shows through it, and the team name fades. It takes 1 s, with no black or white frame. *Rings (previous look)* keeps the 0.65 s dissolve.

### Score screen layout, intro logo and Retro v/s Metro

- **Score screen layout** (Control → Show settings): *Swamiji left · score in the middle* (the original, default) or *Swamiji at the top · score on the left*: Swamiji centred at the top, then the team, then the total score on the left and the judges on the right, with the title block along the bottom. It switches the stage at once, even while a score is showing, and is laid out for both square and 16:9 screens.
- **Intro: BGS & SJB logo** (Control → Show settings): the emblem *beside* the "BGS Group of Institutions" line (default) or *above* it.
- **Retro v/s Metro:** the theme is called RETRO V/S METRO everywhere (stage title, score badge, team plate, Control). A saved show that still has the old "RETRO METRO" name is upgraded when the server starts; a name you set yourself in Theme display names is kept.

### Stage font, score screen and replaying a scored team

- **Stage font (Control → Show settings):** every theme uses Bevan, the Teacher's Dance lettering, on its standby title, intro title, score screen and countdown numbers. Each theme has its own menu to switch back to its previous lettering (Cinzel and the Great Vibes script on Folk and Semi Classical, Audiowide on Retro Metro). The change shows on the stage at once. Bevan is drawn in its real upright weight everywhere (no faked bold or italic). The older single "Stage typography" setting is kept in saved shows but no longer used.
- **Score screen:** the standby title block (organisation, fest name, occasion, from Show settings) runs along the bottom. Under the Swamiji portrait is the fest name ("BGS UTSAV 2026"), with a checkbox in Show settings to hide it. The judges' column is about 13 % larger with bigger scores, and backdrop pieces that sat behind it (the classical fronds and lotus, the teachers' globe and chalk marks, the folk rosette, the retro record) step out while the score is up. On Teacher's Dance the heading uses the badge's maroon on its gold band.
- **Intros:** the college plate sits just under the title.
- **Replay a scored team:** select a team that already has a published score (from the running order) and the run button reads **Replay show (saved score)**. It runs that team's full show again with its published result; no score is re-entered, re-locked or republished. **Replay this team** also works from Standby for such a team. To change a published score, use Re-open scoring as before.

### Countdown to score screen, sound fades, reset and reconnecting

- **Countdown → score screen (Rings look):** the countdown holds its last frame and dissolves straight into the score screen over 0.65 s. The score screen is built underneath while the countdown still covers it, the team rail fades with the countdown, and the final bang lands on the switch. No hard cut, no black or white frame.
- **Sound fades:** nothing starts or stops with a click. Every cue starts with a 6 ms fade-in; the reveal riser fades out over its last 0.12 s where it is cut; leaving the score screen fades the remaining cues over 0.25 s (the applause tail still finishes); a pause fades cues out and back in over 40 ms; a heartbeat cut short (pause, abort, standby) fades over 60-120 ms. Music fades out with the intro as the countdown crossfades in, and returns with Standby, as before. **Standby → intro:** the standby music fades out over 0.6 s, then the team's intro music fades in over 2 s on a smooth S-curve (barely audible at first, halfway at 1 s, landing gently); show updates arriving mid-fade (a volume change, a stage report) continue the same smooth rise instead of cutting it short.
- **No screen refresh for small changes:** picking another team of the same theme in Standby leaves the screen exactly as it is (the standby screen does not depend on the team), and volume or other sound settings never touch the picture. Editing text that is on screen (a college name during its intro, the title lines) updates only that text in place (`src/util/morph.js`), so the backdrop and entrance animations keep running. A new scene or another theme is still drawn fresh.
- **Score badge:** the lettering band is about twice as wide, so the theme name and BGS UTSAV 2026 are set much larger; the judge labels are 48 px, with the judge number raised to the capitals’ height (Bevan’s figures are shorter than its letters). "FINAL SCORE" sits inside the dotted ring.
- **Score screen balance:** Swamiji (460 px) and the judges’ column sit the same distance (100 px) either side of the centred badge.
- **Title lines (Control → Show settings → Title lines):** the three lines on the standby and score screens (group name, fest name, occasion) each have ▲▼ to change the order, A−/A+ or a percent box for size (40–250 %), and a Show checkbox; Line spacing sets the space between them (0–400 %) and Reset puts all of it back. These change the stage at once; the words themselves change on Save settings.
- **Border and decorations:** the gold stage border is at most 90 %. Stickers, backdrop art, cinematic scenery, Retro Metro lights, glitter and particles share one strength, `--decor-opacity` (60 %) at the top of `src/style.css`, so they never compete with names and scores; change that one value to make them all stronger or fainter.
- **Reset:** Reset whole show is in the top bar (it still asks to confirm); Hold to reset team is in the main row next to Go to Standby (still a 1.5 s hold).
- **After a server restart:** sign-ins live in the server's memory, so a restart forgets them. An open control panel (or judge screen) notices and returns to the PIN screen with "The show server restarted. Sign in again" instead of showing "online" with empty scores and refusing every action. The server pings every 25 s and screens reopen a link that has been silent for a minute, so a sleeping phone or a Wi-Fi blip reconnects by itself.

### Stage audio level (both speaker setups)

Every stage sound is set to peak at exactly −1 dBFS at 100 % volume, measured from the decoded audio: cues over the part the show plays (`prepareCue`), music tracks as they are decoded (`normalizePeak` in `src/fx/music.js`), and the heartbeat when it is prepared. That is a plain gain change, so it adds no distortion. The per-track **trim** in the music library applies on top. The volume sliders default to 100 %; at 80 % everything is 1.9 dB quieter.

The last stage before the speakers is a look-ahead safety limiter (`src/fx/stageLimiter.js`, an AudioWorklet) with a −1 dBFS ceiling. It is bit-for-bit transparent while nothing is over and only acts when sounds overlap or the laptop profile pushes into it, lowering the gain smoothly 5 ms ahead of a peak, so the output never exceeds the ceiling and is never clipped. The browser's DynamicsCompressor is not used for limiting, because it adds make-up gain and blunts transients even below its threshold.

### Speaker setup (Control → Audio)

- **Hall PA / subwoofer** (default): the original tone — no EQ, no compression. Measured distortion is 0 % (the path is linear). The heartbeat keeps its 300 Hz bell cut, applied once offline.
- **Laptop & phone speakers**: for devices with no subwoofer. The heartbeat is almost all below 120 Hz, which laptop and phone speakers cannot play, so this profile plays a version rebuilt once from the original (`src/fx/compactHeartbeat.js`): each beat is re-voiced as a padded-drum thump in the range small speakers play, at the original's own times and levels, with silence kept between beats so it still reads as lub-dub (+13.5 dB on a laptop, +31.6 dB on a phone). Every other sound gets a 160 Hz sub cut (the speaker cannot play lower, and that energy only used up peak headroom), upper-bass and presence lift, slow glue compression and make-up gain into the safety limiter (about 3–4 dB of limiting on music). Distortion is at most 0.05 % (1 dB under full scale, 100 Hz–3 kHz).

**Heartbeat focus** (Control → Audio): for big halls on a full sound system. Music, bangs, score sounds and applause play at 50 % (half the signal, −6 dB) while the countdown heartbeat stays at full volume, so the heartbeat stands out without turning the whole system down. It applies at once with a 0.3 s ramp and works with either speaker setup.

**Audio delay** (Control → Audio, under Speaker setup): if the projector or screen shows the picture late, hold every stage sound back by the same amount, 0–500 ms in 10 ms steps (default 0). Music, bangs, score sounds, applause and the countdown heartbeat all move together; the change reaches the stage at once with a 0.15 s glide. To set it, replay a countdown and move the slider until the heartbeat thump lands with the heart's squeeze. (Only the plain fallback countdown, used if the drawn one cannot start, plays its film sound outside this.)

The intro opens on its music alone, with no start tick.

**Heartbeat sound** (Control → Audio, under the Heartbeat slider): pick the countdown's heartbeat; **▶** on each option plays 4 beats on the device you are on, so you can compare before choosing, and **Test heartbeat** plays the chosen one on the stage. It applies from the next countdown.
- **Film** (default): the countdown films' beat. It is a long, steady 50–70 Hz tone (about 150 ms near full level per "lub"), the same every second, which is what makes it sound a little synthetic.
- **Film, varied**: the same beat, each one up to 2.5 % higher or lower and up to 1.5 dB quieter, like a real pulse.
- **Natural · chest / deep / clear**: modelled on real heart sounds (`scripts/build-heartbeats.mjs`, `npm run audio:heartbeats`): a short, noisy, split "lub" (two valves ~25 ms apart, 40–60 Hz, ~100 ms) and a higher, tighter "dub" 0.3 s later, on the countdown's visual pulse. Each file holds four different beats, played in turn with a slight pitch and level change, so no two beats in a row are the same. A gentle tape-style saturation keeps them within 0–3 dB of the film beat's loudness. *Chest* is the most like a real heartbeat; *deep* is fuller with a little body resonance (best with a subwoofer); *clear* has more knock and stays defined on smaller speakers.

The **Laptop & phone speakers** setup still rebuilds whichever heartbeat is chosen into its padded-drum thump for small speakers, so the choice matters most on **Hall PA / subwoofer**.

**Applause recording and speed** (Control → Audio, under the Applause slider): **New · applause new.mpeg** is the supplied `applause new.mpeg` (`applause.mp3`, 10.0 s, the default) and **Old · applause.mpeg** the supplied `applause.mpeg` it replaced (`applause_old.mp3`, 9.6 s, byte-identical to that file). **Speed** plays it at 0.8×, 0.9× or 1× (default); slower is longer (12.5 s / 11.1 s for the new one) and slightly deeper in pitch. Both apply from the next applause, including **Test applause**.

The switch applies on the stage immediately, even mid-countdown. **Test heartbeat** plays the countdown's own beat through the selected profile, so it is exactly what the audience hears. The **Heartbeat** slider sets its level. Tuning values and measurements are in `src/fx/speakerProfile.js`.

## Project structure

```
server/sync-server.mjs   # show server: REST + SSE, PINs, persistence, snapshots, LAN discovery
server/seed.json         # starting running order and config
scripts/show.mjs         # npm run show: build if stale, then start the server
scripts/audio-scan.mjs   # theme music scan into the audio manifest
scripts/build-heartbeats.mjs
src/
├── main.js, router.js   # SPA entry and hash router (#/stage, #/control, #/judge)
├── backend/             # client plus server (live) and memory (rehearsal) adapters
├── control/             # operator panel, score entry, music library panel
├── judge/               # optional scorer screen
├── stage/               # stage renderer, countdown scene, crossfades, backdrops, aspect handling
├── show/                # state machine, Auto Show timings, scoring, exports, music library, network
├── fx/                  # audio engine, limiter, speaker profiles, confetti, glitter, particles
├── theme/               # theme registry (palettes, backdrops, motion, typography, audio)
└── util/                # QR code generator, DOM morphing, HTML helpers
public/                  # fonts, images, countdown videos, audio, audio-manifest.json
tests/                   # Vitest suite
docs/                    # architecture, music library how-to, user guide, future work
```

## Documentation

- [docs/BGS_UTSAV_2026_User_Guide.pdf](docs/BGS_UTSAV_2026_User_Guide.pdf): operator manual for viewing or printing ([.docx](docs/BGS_UTSAV_2026_User_Guide.docx) for editing)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): modules and data flow
- [docs/MUSIC_LIBRARY.md](docs/MUSIC_LIBRARY.md): music library how-to
- [docs/FUTURE_TODO.md](docs/FUTURE_TODO.md): deferred work
- [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md): detailed maintenance handoff (architecture, data contracts, safeguards and history)

## Status

The scoring, show control, themes, music library, audio engine, offline hotspot access, exports and backups are implemented and covered by the test suite. Final content, more per-event music assets and a full venue/network rehearsal are still outstanding, so treat the app as event-ready only after a rehearsal on the actual venue hardware.

## License

The code is released under the [MIT License](LICENSE): anyone can use it for their own college fest or event, change it and share it.

The licence covers the code only. The branding assets belong to the BGS & SJB Group of Institutions and are not covered by it: the Swamiji portraits, the BGS, SJB and ISE logos and emblems (`public/assets/bgs/`, `public/assets/*-logo-clean.png`) and the event artwork. Replace them with your own before using the app for another event. The bundled fonts keep their own SIL Open Font Licence (`public/assets/fonts/`), and the theme images list their sources in their `CREDITS.md` files.
