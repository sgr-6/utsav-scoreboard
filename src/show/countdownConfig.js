// The version query busts long-lived media caches when a film is re-encoded.
const ASSET_VERSION = "3";

export const COUNTDOWN_VIDEOS = [
  { id: "video-1", label: "Countdown video 1", src: `/assets/countdown-video-1.mp4?v=${ASSET_VERSION}` },
  { id: "video-2", label: "Countdown video 2", src: `/assets/countdown-video-2.mp4?v=${ASSET_VERSION}` },
];

export const DEFAULT_COUNTDOWN_VIDEO = "video-1";

export function normalizeCountdownVideo(value) {
  return COUNTDOWN_VIDEOS.some((video) => video.id === value) ? value : DEFAULT_COUNTDOWN_VIDEO;
}
