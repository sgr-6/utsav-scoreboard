# Utsav Scoreboard — Future Work

Deliberately not implemented yet. Do not start any of these without a fresh request from the owner.

- Replace `public/assets/bgs/swamijis/nirmalanandanatha.png` (currently 500×500) with the owner's
  higher-resolution cut-out once supplied; the SCORE_REVEAL medallion now displays it at 380 px design scale.

- Future: add a lock for theme music selection once the show starts, only when requested by the owner.
- Integrate the purpose-built 10-second countdown asset (the legacy film currently plays at 1.5×).
- Add the two remaining event themes and their audio folders when the event roster is final.
- Install ffmpeg and rerun `npm run audio:scan` so loudness is measured and per-track gain is real.
- Verify loop points and crossfades on the actual PA/projector, and rehearse the full venue network.
- Complete the remaining Phase 5 checks live: a real phone disconnect/reconnect, and swapping a
  file while the show is running. Very short/long tracks, missing files and two control devices
  are covered by tests.
