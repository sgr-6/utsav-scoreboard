/**
 * Backend client factory.
 *
 * "local"     -> the Node show server (server/sync-server.mjs). Real multi-device sync
 *                over your LAN, and the server is the scoring authority.
 * "rehearsal" -> in-tab memory adapter. No server, no network, for dry runs (#37).
 *
 * Both expose the identical surface, so no UI code knows which one is live.
 */

import { createLocalAdapter } from "./localAdapter.js";

const MODE_KEY = "bgputsav.backend";
const DEFAULT_MODE = "local";

export const BACKEND_MODES = [
  { id: "local", label: "Show server (multi-device)" },
  { id: "rehearsal", label: "Rehearsal (offline, this device only)" },
];

export function isLanAccess() {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return Boolean(host) && !["localhost", "127.0.0.1", "::1"].includes(host);
}

export function getBackendMode() {
  if (isLanAccess()) return "local";
  try {
    const stored = localStorage.getItem(MODE_KEY);
    if (stored && BACKEND_MODES.some((m) => m.id === stored)) return stored;
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_MODE;
}

export function setBackendMode(mode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* storage unavailable */
  }
}

export async function createBackend(mode = getBackendMode()) {
  if (mode === "rehearsal") {
    const { createMemoryAdapter } = await import("./memoryAdapter.js");
    return createMemoryAdapter();
  }
  return createLocalAdapter();
}
