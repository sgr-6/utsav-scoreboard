/**
 * Local show-server adapter: fetch for writes, Server-Sent Events for live state.
 *
 * The last received view is cached so the stage keeps rendering the last known state
 * if the connection drops mid-show, rather than blanking.
 */

import { currentPath } from "../router.js";

const TOKEN_KEY = "bgputsav.token";
const ROLE_KEY = "bgputsav.role";

function readStored(key) {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeStored(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

export function createLocalAdapter() {
  let token = readStored(TOKEN_KEY);
  let role = readStored(ROLE_KEY) || "stage";
  let stream = null;
  let lastView = null;
  let status = "connecting";
  let failures = 0;
  let reopenTimer = null;
  /* The server pings every 25 s. A link that hears nothing for 60 s is half-open (a sleeping
     phone, a Wi-Fi blip, a proxy holding a dead connection): reopen it. */
  const STALE_STREAM_MS = 60000;
  let lastHeard = Date.now();
  let watchdog = null;

  const viewHandlers = new Set();
  const statusHandlers = new Set();
  const soundCheckHandlers = new Set();
  const previewHandlers = new Set();
  const stageReportHandlers = new Set();
  const authLostHandlers = new Set();

  /* Sign-ins live in the server's memory, so a server restart forgets them. A screen still
     holding one then got the public stage view (no scores, every action refused) while showing
     "online". Drop the stale sign-in and tell the screen, so it asks for the PIN again. */
  function signInLost() {
    if (!token) return;
    token = "";
    role = "stage";
    writeStored(TOKEN_KEY, "");
    writeStored(ROLE_KEY, "");
    for (const handler of authLostHandlers) handler();
    openStream();
  }

  const setStatus = (next) => {
    if (next === status) return;
    status = next;
    for (const handler of statusHandlers) handler(status);
  };
  const emit = (view) => {
    lastView = view;
    for (const handler of viewHandlers) handler(view);
  };

  async function request(path, body) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    let res;
    try {
      res = await fetch(path, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined });
    } catch {
      setStatus("offline");
      throw new Error("Cannot reach the show server. Is it running?");
    }

    const data = await res.json().catch(() => ({}));
    if ((res.status === 401 || res.status === 403) && token && path !== "/api/login") signInLost();
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    failures = 0;
    return data;
  }

  function openStream() {
    clearTimeout(reopenTimer);
    lastHeard = Date.now();
    if (!watchdog && typeof setInterval === "function") {
      watchdog = setInterval(() => { if (stream && Date.now() - lastHeard > STALE_STREAM_MS) openStream(); }, 10000);
    }
    if (stream) stream.close();
    const params = new URLSearchParams({ surface: currentPath().slice(1) });
    if (token) params.set("token", token);
    stream = new EventSource(`/api/stream?${params}`);

    stream.onopen = () => {
      failures = 0;
      setStatus("online");
    };
    const current = stream;
    stream.onerror = () => {
      failures += 1;
      setStatus(failures > 2 ? "offline" : "reconnecting");
      // The browser retries a dropped connection by itself, but an error response (a proxy
      // while the show server restarts) closes the stream for good. Reopen it ourselves.
      if (current.readyState === 2 && stream === current) {
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(() => { if (stream === current) openStream(); }, Math.min(10000, 1000 * failures));
      }
    };
    stream.addEventListener("ping", () => { lastHeard = Date.now(); });
    stream.addEventListener("state", (event) => {
      failures = 0;
      lastHeard = Date.now();
      setStatus("online");
      let view;
      try {
        view = JSON.parse(event.data);
      } catch {
        return; /* ignore malformed frame */
      }
      // The server answers a sign-in it does not know with the public view.
      if (token && role !== "stage" && view && view.role === "stage") {
        signInLost();
        return;
      }
      emit(view);
    });
    stream.addEventListener("soundcheck", (event) => {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      for (const handler of soundCheckHandlers) handler(payload);
    });
    stream.addEventListener("preview", (event) => {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      for (const handler of previewHandlers) handler(payload);
    });
    stream.addEventListener("stagereport", (event) => {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      for (const handler of stageReportHandlers) handler(payload);
    });
  }

  return {
    mode: "local",

    connect() {
      window.addEventListener("hashchange", openStream);
      openStream();
    },

    disconnect() {
      clearTimeout(reopenTimer);
      clearInterval(watchdog);
      watchdog = null;
      window.removeEventListener("hashchange", openStream);
      if (stream) stream.close();
      stream = null;
    },

    async login(pin) {
      const data = await request("/api/login", { pin });
      token = data.token;
      role = data.role;
      writeStored(TOKEN_KEY, token);
      writeStored(ROLE_KEY, role);
      openStream(); // re-open so the server sends the view this role is allowed to see
      return { role, view: data.view };
    },

    async logout() {
      try {
        await request("/api/logout", {});
      } catch {
        /* best effort */
      }
      token = "";
      role = "stage";
      writeStored(TOKEN_KEY, "");
      writeStored(ROLE_KEY, "");
      openStream();
    },

    action: (name, opts = {}) => request("/api/action", { action: name, ...opts }),
    submitScore: (payload) => request("/api/score", payload),
    reopenScore: (payload) => request("/api/unlock", payload),
    updateEntries: (payload) => request("/api/entries", payload),
    updateConfig: (config) => request("/api/config", { config }),
    resetShow: (scope, reason) => request("/api/reset", { scope, reason }),

    exportCsvUrl: () => (token ? `/api/export.csv?token=${encodeURIComponent(token)}` : null),
    backupUrl: () => (token ? `/api/backup.json?token=${encodeURIComponent(token)}` : null),
    soundCheck: (cue) => request("/api/soundcheck", { cue }),
    preview: (payload) => request("/api/preview", payload),
    reportStage: (payload) => request("/api/stage-report", payload),

    onSoundCheck(handler) {
      soundCheckHandlers.add(handler);
      return () => soundCheckHandlers.delete(handler);
    },

    onPreview(handler) {
      previewHandlers.add(handler);
      return () => previewHandlers.delete(handler);
    },

    onStageReport(handler) {
      stageReportHandlers.add(handler);
      return () => stageReportHandlers.delete(handler);
    },

    onView(handler) {
      viewHandlers.add(handler);
      if (lastView) handler(lastView);
      return () => viewHandlers.delete(handler);
    },

    onStatus(handler) {
      statusHandlers.add(handler);
      handler(status);
      return () => statusHandlers.delete(handler);
    },

    getStatus: () => status,
    getLastView: () => lastView,
    getRole: () => role,
    onAuthLost(handler) {
      authLostHandlers.add(handler);
      return () => authLostHandlers.delete(handler);
    },
    isAuthenticated: () => Boolean(token),
  };
}
