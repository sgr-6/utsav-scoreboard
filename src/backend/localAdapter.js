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

  const viewHandlers = new Set();
  const statusHandlers = new Set();
  const soundCheckHandlers = new Set();
  const previewHandlers = new Set();
  const stageReportHandlers = new Set();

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
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    failures = 0;
    return data;
  }

  function openStream() {
    if (stream) stream.close();
    const params = new URLSearchParams({ surface: currentPath().slice(1) });
    if (token) params.set("token", token);
    stream = new EventSource(`/api/stream?${params}`);

    stream.onopen = () => {
      failures = 0;
      setStatus("online");
    };
    stream.onerror = () => {
      failures += 1;
      setStatus(failures > 2 ? "offline" : "reconnecting");
    };
    stream.addEventListener("state", (event) => {
      failures = 0;
      setStatus("online");
      try {
        emit(JSON.parse(event.data));
      } catch {
        /* ignore malformed frame */
      }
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
    isAuthenticated: () => Boolean(token),
  };
}
