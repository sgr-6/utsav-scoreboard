# Utsav Scoreboard — BGS UTSAV 2026 Stage Management and Scoring

**Utsav Scoreboard** is a local/LAN cultural-event application for **BGS UTSAV 2026 / 18th Founder's Day**, branded **BGS Group of Institutions**. Built with vanilla JavaScript, Vite, and a Node HTTP/SSE show server.

**Start with [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md)** for the complete architecture, operating guide, data contracts, safeguards, verification scope, and remaining work. Another assistant, including OpenCode, should read it before editing. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) maps the modules and data flow; [docs/MUSIC_LIBRARY.md](docs/MUSIC_LIBRARY.md) is the short music-library how-to; [docs/FUTURE_TODO.md](docs/FUTURE_TODO.md) lists deferred work.

For a portable operator manual, use `docs/BGS_UTSAV_2026_User_Guide.pdf` for viewing/printing or `docs/BGS_UTSAV_2026_User_Guide.docx` for editing.

## Important rules

- Local operation only. Ask for fresh approval before every deployment.
- Do not commit or push unless explicitly requested.
- Preserve live show state, scores, running order, team IDs, and PIN files.
- The operator enters judges' scores; judges do not need devices.
- Add three 0–100 integer scores: `80 + 90 + 100 = 270`. Do not average.
- Never show a performance timer.
- Preserve the approved Swamiji portrait and `|| JAI SRI GURUDEV ||`; do not recreate the supplied PPTX's full background.

## Run the complete local application

From the project root, with dependencies installed:

```bash
npm run show
```

This rebuilds `dist/` only when it is missing or older than the source, then starts the show server on port 8787 by default.

| Surface | Address |
| --- | --- |
| Operator | http://localhost:8787/#/control |
| Projector | http://localhost:8787/#/stage |
| Optional scorer | http://localhost:8787/#/judge |

The server terminal prints the actual operator/scorer PINs and phone-ready LAN URLs. Keep the PINs private. Server restart preserves saved show data but invalidates login sessions; sign in again.

### Phone controller and judges over a laptop hotspot (offline)

The app itself needs no internet. It serves every script, stylesheet, image, audio, video, and font reference from the show server. A same-origin Content Security Policy blocks external browser requests, Google Fonts were removed, and devices opening the app through a LAN address are forced to the live show-server backend instead of rehearsal mode.

The intended hardware plan is Wi-Fi only:

- One laptop runs `npm run show` and hosts a Wi-Fi access point.
- Every phone joins that laptop hotspot. Do not use phone hotspot, mobile data, or any internet connection for the show.
- The laptop also does not need internet for the app; no internet is needed at any point.

Steps:

1. Start the show with `npm run show`; the server binds to `0.0.0.0` by default.
2. Keep laptop Wi-Fi **ON** in hotspot/AP mode. Turning Wi-Fi fully off removes the phone path. The laptop Wi-Fi UI may briefly look disconnected while switching from client mode to AP mode; that is normal.
3. Host a hotspot/AP and connect all phones to it. On the verified Linux machine the profile is `Hotspot-1`, SSID `BGS-SHOW-2026`, password `bgs2026show`, AP address `10.42.0.1/24`. These local test credentials are not production secrets; change them if desired.
4. Open the phone-specific `Controller` or `Judge login` URL shown in the operator panel's **Phone access** section, printed by the server, or returned by `/api/network`.
5. Sign in with the operator or scorer PIN printed in the server terminal.

The only intended phone URL is the Wi-Fi hotspot address:

| Phone path | Laptop address | Judge URL |
| --- | --- | --- |
| Laptop Wi-Fi hotspot | `10.42.0.1` | `http://10.42.0.1:8787/#/judge` |

Operator URL: `http://10.42.0.1:8787/#/control`. Re-check `/api/network` or the server terminal if the AP was recreated; do not reuse an old `10.153.x` phone-hotspot address.

The server advertises the laptop's own hotspot first, then its Wi‑Fi address (`src/show/network.js`). Hotspots are recognised by adapter or subnet: Windows Mobile Hotspot (`Local Area Connection* N`, `192.168.137.x`), Linux NetworkManager (`10.42.0.x`) and macOS Internet Sharing (`bridgeN`). Wi‑Fi client addresses (`wlp*`, `wlan*`, `Wi‑Fi`, `wireless`) are labelled "Same Wi‑Fi only". Ethernet, VPN, virtual‑machine and link‑local `169.254.x.x` addresses are never shown. Addresses are read fresh on every request, and the operator panel re-checks every 8 seconds, so turning the hotspot on needs no server restart. Each address has a **Show QR** button that draws a scannable code for the Controller or Judge login URL; the code is generated in the browser (`src/util/qrcode.js`) with no internet. If the hotspot uses some other interface name, set `SHOW_LAN_INTERFACE=<name>` before starting the server.

### Intro → countdown transition

The countdown crossfades straight in over the intro, with no black or white screen in between (`src/stage/introCrossfade.js`; it replaced the 24 Nov dip to black). The countdown is drawn on its own opaque layer above the intro, so fading that layer in is a true crossfade, and the intro is only replaced underneath once the countdown fully covers it. In an Auto Show the stage knows when the intro ends, so it all happens before the switch and the server clock is untouched: the countdown is prepared invisibly 1.6 s before (a calm first number), fades in over the intro for 1.0 s (ease-in-out) while the intro music fades out, and is fully visible exactly when it starts, so the first number and its heartbeat are on time. A pause fades a half-shown countdown back off the intro, and the crossfade is planned again on resume. A manual Next gives no warning, so the countdown fades in over the intro in 0.6 s right after the press, still on the server clock. If the stage page was slowed down and the planned fade had not started by the switch, it gets the same 0.6 s crossfade over the intro.

### Square (1:1) stage screens

The stage detects its screen shape. Anything narrower than 3:2 (1:1, 5:4, 4:3) gets its own square layouts on a 1350 × 1350 design base (`src/stage/stageAspect.js`, `data-aspect="square"` in `src/style.css`); 16:9 and 16:10 keep the original design unchanged. On a square screen:
- **Frame:** the 16:9 floral frame is never stretched. Its left and right thirds and a centre strip (the top and bottom centre ornaments) are joined along the straight rails, so the corners keep their true shape.
- **Standby:** Jai Sri Gurudev under the top ornament, then a larger Swamiji portrait and the title block, centred.
- **Intro:** stacked top to bottom: the header between the top corners, the dancers, the theme title, the college plate and the brand line, all inside the frame's ornaments.
- **Countdown:** the ring is sized to the square and the team name stays centred below it (a wide screen moves it beside the ring, where a square has no room).
- **Score screen:** the team at the top (a long theme name shrinks to fit between the top corners), the score badge in the middle, Swamiji and the judges side by side under it, the title block at the bottom.

Measured on a 540 × 540 stage for every theme and phase: nothing overlaps and every block sits between the top (~10 %) and bottom (~90 %) ornaments.

### Heart countdown

The countdown shows a glowing heart outline instead of the rotating circular rings (after the owner's reference video). It squeezes about 9 % on each lub and a little less on each dub, in time with the heartbeat sound, then rests; each beat (lub and dub) sends a heart-shaped outline outward, accelerating until it runs off every edge of the screen as it fades, as the circular ripples did. The shape follows the owner's reference outline: two round lobes, a shallow sharp notch, sides that bulge gently down to a softly rounded tip. It is drawn as a bold neon tube: a wide soft halo, the outline in the theme colour (lighter at the top, deeper towards the tip), a hot white core that brightens on each squeeze, a faint inner line for depth, a soft glow inside behind the number, and a bright glint that runs once round the outline every second. **Control → Show settings → Countdown** picks *Heart · theme colour* (default: gold on Folk and Semi Classical, chalk on Teacher's Dance, neon lime on Retro v/s Metro), *Heart · red*, or *Rings (previous look)*. It switches at once, even mid-countdown. Square screens get a larger heart.

**Suspense build-up** (heart looks only): the beat stays one per second, but the tension grows towards 1. A heart-monitor trace runs in from both screen edges and each spike reaches the heart exactly as it beats (on 16:9 the right trace stops short of the team name); a spotlight closes in from the edges; the heart grows a little (0.94 to 1.04) and squeezes harder; the echoes brighten; each new number punches in while the previous one bursts outward and fades; and in the last three seconds every beat gives a small shake and warms the screen edges in the heart's own colour (never a black or white flash). *Rings (previous look)* is unchanged.

**Countdown → score screen (heart looks):** when the count ends, a heart-shaped window opens from the centre of the heart, slowly at first and then rushing out past every edge, with a glowing rim in the heart's colour. The score screen, already in place underneath, shows through it, and the team name fades. It takes 1 s, with no black or white frame. *Rings (previous look)* keeps the 0.65 s dissolve.

### Score screen layout, intro logo and Retro v/s Metro

- **Score screen layout** (Control → Show settings): *Swamiji left · score in the middle* (the original, default) or *Swamiji at the top · score on the left*: Swamiji centred at the top, then the team, then the total score on the left and the judges on the right, with the title block along the bottom. It switches the stage at once, even while a score is showing, and is laid out for both square and 16:9 screens.
- **Intro: BGS & SJB logo** (Control → Show settings): the emblem *beside* the "BGS Group of Institutions" line (default) or *above* it.
- **Retro v/s Metro:** the theme is now called RETRO V/S METRO everywhere (stage title, score badge, team plate, Control). A saved show that still has the old "RETRO METRO" name is upgraded when the server starts; a name you set yourself in Theme display names is kept.

### Stage font, score screen and replaying a scored team

- **Stage font (Control → Show settings):** every theme uses Bevan, the Teacher's Dance lettering, on its standby title, intro title, score screen and countdown numbers. Each theme has its own menu to switch back to its previous lettering (Cinzel and the Great Vibes script on Folk and Semi Classical, Audiowide on Retro Metro). The change shows on the stage at once. Bevan is drawn in its real upright weight everywhere (no faked bold or italic). The older single "Stage typography" setting is kept in saved shows but no longer used.
- **Score screen:** the theme and college name sit higher, and the standby title block (organisation, fest name, occasion, from Show settings) runs along the bottom. Under the Swamiji portrait is the fest name ("BGS UTSAV 2026"), with a checkbox in Show settings to hide it. The judges' column is about 13 % larger with bigger scores, and backdrop pieces that sat behind it (the classical fronds and lotus, the teachers' globe and chalk marks, the folk rosette, the retro record) step out while the score is up. On Teacher's Dance the heading uses the badge's maroon on its gold band.
- **Intros:** the college plate now sits just under the title (it was pinned low, leaving a wide gap on Teacher's Dance and Retro Metro).
- **Standby:** the Swamiji portrait is about 15 % larger.
- **Replay a scored team:** select a team that already has a published score (from the running order) and the run button reads **Replay show (saved score)**. It runs that team's full show again with its published result; no score is re-entered, re-locked or republished. **Replay this team** also works from Standby for such a team. To change a published score, use Re-open scoring as before.

### Countdown to score screen, sound fades, reset and reconnecting

- **Countdown → score screen:** the countdown holds its last frame as it is (the white end flash was removed on 25 Nov) and dissolves straight into the score screen over 0.65 s. The score screen is built underneath while the countdown still covers it, the team rail fades with the countdown, and the final bang lands on the switch. No hard cut, no black or white frame.
- **Sound fades:** nothing starts or stops with a click. Every cue starts with a 6 ms fade-in; the reveal riser fades out over its last 0.12 s where it is cut; leaving the score screen fades the remaining cues over 0.25 s (the applause tail still finishes); a pause fades cues out and back in over 40 ms; a heartbeat cut short (pause, abort, standby) fades over 60-120 ms. Music fades out with the intro as the countdown crossfades in, and returns with Standby, as before. **Standby → intro:** the standby music fades out over 0.6 s, then the team's intro music fades in over 2 s on a smooth S-curve (barely audible at first, halfway at 1 s, landing gently); show updates arriving mid-fade (a volume change, a stage report) continue the same smooth rise instead of cutting it short.
- **No screen refresh for small changes:** picking another team of the same theme in Standby leaves the screen exactly as it is (the standby screen does not depend on the team), and volume or other sound settings never touch the picture. Editing text that is on screen (a college name during its intro, the title lines) updates only that text in place (`src/util/morph.js`), so the backdrop and entrance animations keep running. A new scene or another theme is still drawn fresh.
- **Score badge:** the lettering band is about twice as wide, so the theme name and BGS UTSAV 2026 are set much larger; the judge labels are 48 px, with the judge number raised to the capitals’ height (Bevan’s figures are shorter than its letters). "FINAL SCORE" sits inside the dotted ring.
- **Score screen balance:** Swamiji (460 px) and the judges’ column sit the same distance (100 px) either side of the centred badge.
- **Title lines (Control → Show settings → Title lines):** the three lines on the standby and score screens (group name, fest name, occasion) each have ▲▼ to change the order, A−/A+ or a percent box for size (40–250 %), and a Show checkbox; Line spacing sets the space between them (0–400 %) and Reset puts all of it back. These change the stage at once; the words themselves change on Save settings.
- **Border and decorations:** the gold stage border is at most 90 %. Stickers, backdrop art, cinematic scenery, Retro Metro lights, glitter and particles share one strength, `--decor-opacity` (60 %) at the top of `src/style.css`, so they never compete with names and scores; change that one value to make them all stronger or fainter.
- **Reset:** Reset whole show is in the top bar (it still asks to confirm); Hold to reset team is in the main row next to Go to Standby (still a 1.5 s hold).
- **After a server restart:** sign-ins live in the server's memory, so a restart forgets them. An open control panel (or judge screen) now notices and returns to the PIN screen with "The show server restarted. Sign in again" instead of showing "online" with empty scores and refusing every action. The server pings every 25 s and screens reopen a link that has been silent for a minute, so a sleeping phone or a Wi-Fi blip reconnects by itself.

### Stage audio level (both speaker setups)

Every stage sound is set to peak at exactly −1 dBFS at 100 % volume, measured from the decoded audio: cues over the part the show plays (`prepareCue`), music tracks as they are decoded (`normalizePeak` in `src/fx/music.js`), and the heartbeat when it is prepared. That is a plain gain change, so it adds no distortion. The per-track **trim** in the music library still applies on top (the old −16 LUFS target, which turned the mastered standby loop down by 10.4 dB, is gone). The volume sliders default to 100 %; at 80 % everything is 1.9 dB quieter.

The last stage before the speakers is a look-ahead safety limiter (`src/fx/stageLimiter.js`, an AudioWorklet) with a −1 dBFS ceiling. It is bit-for-bit transparent while nothing is over and only acts when sounds overlap or the laptop profile pushes into it, lowering the gain smoothly 5 ms ahead of a peak, so the output never exceeds the ceiling and is never clipped. The browser's DynamicsCompressor is no longer used for limiting (it adds make-up gain and blunts transients even below its threshold), and the soft clipper and the −6 dB cue compressor are gone.

### Speaker setup (Control → Audio)

- **Hall PA / subwoofer** (default): the original tone — no EQ, no compression. Measured distortion is 0 % (the path is linear). The heartbeat keeps its 300 Hz bell cut, applied once offline.
- **Laptop & phone speakers**: for devices with no subwoofer. The heartbeat is almost all below 120 Hz, which laptop and phone speakers cannot play, so this profile plays a version rebuilt once from the original (`src/fx/compactHeartbeat.js`): each beat is re-voiced as a padded-drum thump in the range small speakers play, at the original's own times and levels, with silence kept between beats so it still reads as lub-dub (+13.5 dB on a laptop, +31.6 dB on a phone). Every other sound gets a 160 Hz sub cut (the speaker cannot play lower, and that energy only used up peak headroom), upper-bass and presence lift, slow glue compression and make-up gain into the safety limiter (about 3–4 dB of limiting on music). Distortion is at most 0.05 % (1 dB under full scale, 100 Hz–3 kHz).

**Heartbeat focus** (Control → Audio): for big halls on a full sound system. Music, bangs, score sounds and applause play at 50 % (half the signal, −6 dB) while the countdown heartbeat stays at full volume, so the heartbeat stands out without turning the whole system down. It applies at once with a 0.3 s ramp and works with either speaker setup.

**Audio delay** (Control → Audio, under Speaker setup): if the projector or screen shows the picture late, hold every stage sound back by the same amount, 0–500 ms in 10 ms steps (default 0). Music, bangs, score sounds, applause and the countdown heartbeat all move together; the change reaches the stage at once with a 0.15 s glide. To set it, replay a countdown and move the slider until the heartbeat thump lands with the heart's squeeze. (Only the plain fallback countdown, used if the drawn one cannot start, plays its film sound outside this.)

The intro no longer plays a short "tick" when it starts (it was the sound heard on Run Auto Show); it opens on its music alone.

**Heartbeat sound** (Control → Audio, under the Heartbeat slider): pick the countdown's heartbeat; **▶** on each option plays 4 beats on the device you are on, so you can compare before choosing, and **Test heartbeat** plays the chosen one on the stage. It applies from the next countdown.
- **Film (current)** (default): the countdown films' beat used since 24 Nov. It is a long, steady 50–70 Hz tone (about 150 ms near full level per "lub"), the same every second, which is what makes it sound a little synthetic.
- **Film, varied**: the same beat, each one up to 2.5 % higher or lower and up to 1.5 dB quieter, like a real pulse.
- **Natural · chest / deep / clear**: modelled on real heart sounds (`scripts/build-heartbeats.mjs`, `npm run audio:heartbeats`): a short, noisy, split "lub" (two valves ~25 ms apart, 40–60 Hz, ~100 ms) and a higher, tighter "dub" 0.3 s later, on the countdown's visual pulse. Each file holds four different beats, played in turn with a slight pitch and level change, so no two beats in a row are the same. A gentle tape-style saturation keeps them within 0–3 dB of the film beat's loudness. *Chest* is the most like a real heartbeat; *deep* is fuller with a little body resonance (best with a subwoofer); *clear* has more knock and stays defined on smaller speakers.

The **Laptop & phone speakers** setup still rebuilds whichever heartbeat is chosen into its padded-drum thump for small speakers, so the choice matters most on **Hall PA / subwoofer**.

**Applause recording and speed** (Control → Audio, under the Applause slider): **New · applause new.mpeg** is the supplied `applause new.mpeg` (`applause.mp3`, 10.0 s, the default) and **Old · applause.mpeg** the supplied `applause.mpeg` it replaced (`applause_old.mp3`, 9.6 s, byte-identical to that file). **Speed** plays it at 0.8×, 0.9× or 1× (default); slower is longer (12.5 s / 11.1 s for the new one) and slightly deeper in pitch. Both apply from the next applause, including **Test applause**.

The switch applies on the stage immediately, even mid-countdown. **Test heartbeat** plays the countdown's own beat through the selected profile, so it is exactly what the audience hears. The **Heartbeat** slider sets its level. Tuning values and measurements are in `src/fx/speakerProfile.js`.

`/api/network` returns detected phone URLs and no PINs. If no correct phone URL appears, restart the server only after confirming the laptop is actually hosting the AP. On Linux, `nmcli device status` should show the Wi-Fi device connected to `Hotspot-1`, and `iw dev <wifi-device> info` should show `type AP`; if it shows `type managed`, the laptop is still a Wi-Fi client.

On Fedora/Linux with `firewalld`, NetworkManager puts a hotspot in the `nm-shared` zone. That zone may allow only DHCP/DNS/SSH and reject the app port even while the server listens. This was the actual cause of “site can't be reached” during testing. Port `8787/tcp` was opened live and permanently:

```bash
sudo firewall-cmd --permanent --zone=nm-shared --add-port=8787/tcp
sudo firewall-cmd --reload
```

If the AP keeps falling back to a saved phone-hotspot profile, disable that profile's autoconnect and bring the AP back:

```bash
nmcli connection modify 'Nothing phone (4a)' connection.autoconnect no
nmcli connection modify Hotspot-1 connection.autoconnect yes connection.autoconnect-priority 100
nmcli connection up Hotspot-1 ifname wlp0s20f3
```

Do not manually click the old phone-hotspot Wi-Fi profile on the laptop; doing so disconnects the laptop AP and breaks the phone URLs.

On Windows, use `npm.cmd` in PowerShell if `npm.ps1` is blocked. If Git Bash cannot find Node, the verified PATH workaround is in the handoff.

## Development and tests

Run `npm run server` and `npm run dev` in separate terminals. Vite normally uses port 5173 and proxies `/api` to the Node server on port 8787.

```bash
npm test
npm run build
```

`npm run preview` is a static build preview, not the complete backend-backed show. There is no `npm start` or current browser-E2E script.

## Runtime data and rehearsal

Actual show state is in `server/.show-data.json`; PINs are in `server/.show-secrets.json`; automatic restore points go to `server/.show-snapshots/` (startup and every 5 minutes, newest 72 kept). All are ignored by Git. Do not delete, publish, or overwrite them with seed data. Back them up privately before server/data changes — the operator panel's **Download backup (JSON)** and the snapshot folder are local copies only. A second server port does not isolate these files.

Rehearsal mode uses fresh, nonpersistent memory in one tab/adapter. Demo codes are operator `0000` and scorer `1111`; they are not live PINs. Separate tabs/devices do not synchronize rehearsal state.

## Status

Summed scoring, saved-result migration, operator controls, exports, bundled vintage stage typography, looping local music, Swamiji standby handoffs, countdown clock hardening, large sequential judge-score reveals with bangs aligned to complete score appearances, a circular gold total badge without a score-equation caption, full native-speed 9.8-second applause, single-press exit to standby, and distinct animated folk/semiclassical/classical themes are implemented. Folk uses saffron/coral dancers, marigolds, dhol and its supplied folk loop only during INTRO; all other folk phases use the default royal music when music is allowed; semiclassical uses teal/copper temple bells, lotuses and diyas; classical uses garnet/plum female dance shadows, mudras, fan skirts and ghungroo. Decorations recede during performances/judging and respect pause/reduced motion; the approved portrait and shared gold frame remain. CSV formula neutralization, offline hotspot access, six-place standings paging, hold-to-reset, JSON backup, server snapshots and sound-check cues are also implemented. Background music is cut in 0.3 s when the countdown starts and stays off for the whole score reveal (only the applause plays); it returns with the next Standby; every standby and standings screen uses the original default royal loop rather than the selected team's theme track. The latest audio-control repair passed 98 tests and an isolated production build; standby controls no longer restart music, countdown music mute reaches the video, and heartbeat startup/retry and authenticated-stage sound checks are corrected. After explicit approval, that repair was rebuilt and applied to the local show server with all state and PINs preserved; refresh stage/controller pages, sign in again and enable audio on the stage. The music-library playback pass now drives all stage music from `themewise audio/` through the manifest: active-track selection, per-track trim/loudness gain, seamless or crossfade looping with loop points, standby theme, stage preview from the controller, and the existing phase rules (INTRO/JUDGING theme, PERFORMANCE and score reveals silent, ducked original countdown, applause restore). That pass passed 110 tests and an isolated build, and was verified in a browser against an isolated server (STANDBY → INTRO → PERFORMANCE → JUDGING, preview cue, no console errors); the live show state was never touched. The Phase 4 persistence pass stores theme names and per-track settings in the show data, merges edits from two control devices per theme/track, broadcasts every change to all surfaces, and retries the manifest after an offline start; 112 tests pass, including restart persistence and SSE sync, and the live show state was again not touched. Phase 5 adds coverage for very short and very long tracks, a missing track or preview file, simultaneous edits from two control devices, and SSE loss/recovery (119 tests, 8 files); the operator how-to is in `docs/MUSIC_LIBRARY.md`. Earlier isolated Chrome verified INTRO-only folk music, replay, default royal judging/countdown/applause/standby, performance silence, and no external requests; earlier browser checks verified source-speed audio and theme layouts at projector sizes. Earlier real-device testing resolved the Fedora `nm-shared` firewall block on port 8787.

The generated 10-second countdown is **not integrated**. Countdown synchronization/audio fixes, final content, additional per-event music assets, and full venue/network rehearsal remain outstanding. Do not claim complete event readiness.

During an earlier Windows maintenance pass, the show server at `http://localhost:8787` and Vite at `http://localhost:5173` returned HTTP 200. The earlier Linux hotspot configuration above is machine-specific; use `/api/network` for current phone URLs. Browser flow tests used synthetic isolated state, and saved live state was preserved. After the latest INTRO-only folk change, the show and Vite servers remain stopped as requested. No deployment or new commit was performed.

## Repository warning

This repository previously hosted an unrelated launch-countdown application. The current Utsav Scoreboard working tree has substantial uncommitted/untracked work; cloning or restoring old HEAD alone does not reproduce it. The app is served only by the local Node show server; no hosting configuration in the tree authorizes deployment.

OpenCode starting instruction:

> Read PROJECT_CONTEXT.md and inspect the current working tree before changes. Preserve live data and summed scoring. Do not deploy, commit, reset, or make unrelated changes without explicit approval; implement only my next requested change.
