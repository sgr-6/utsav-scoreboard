import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalAdapter } from "../src/backend/localAdapter.js";

let adapter;

afterEach(() => {
  adapter?.disconnect();
  vi.unstubAllGlobals();
});

describe("connection loss", () => {
  it("keeps the last view, steps through reconnecting/offline, and recovers", () => {
    const streams = [];
    vi.stubGlobal("window", {
      location: { hash: "#/stage" },
      addEventListener() {},
      removeEventListener() {},
    });
    vi.stubGlobal("localStorage", { getItem: () => "test-session" });
    vi.stubGlobal("EventSource", class {
      constructor(url) { this.url = url; this.handlers = new Map(); this.close = vi.fn(); streams.push(this); }
      addEventListener(name, handler) { this.handlers.set(name, handler); }
      emit(name, data) { this.handlers.get(name)?.({ data: JSON.stringify(data) }); }
    });
    adapter = createLocalAdapter();
    const statuses = [];
    adapter.onStatus((status) => statuses.push(status));
    adapter.connect();
    const stream = streams.at(-1);
    const intro = { showState: { phase: "INTRO" }, config: {} };

    stream.emit("state", intro);
    expect(adapter.getStatus()).toBe("online");
    stream.onerror();
    expect(adapter.getStatus()).toBe("reconnecting");
    stream.onerror();
    expect(adapter.getStatus()).toBe("reconnecting");
    stream.onerror();
    expect(adapter.getStatus()).toBe("offline");
    expect(adapter.getLastView()).toEqual(intro);

    stream.emit("state", { showState: { phase: "SCORE_COUNTDOWN" }, config: {} });
    expect(adapter.getStatus()).toBe("online");
    stream.onerror();
    expect(adapter.getStatus()).toBe("reconnecting");
    adapter.disconnect();
    adapter = null;
  });
});

describe("stage sound-check subscriptions", () => {
  it("keeps authentication but reports the current surface across route changes", () => {
    const streams = [];
    const listeners = new Map();
    const location = { hash: "#/control" };
    vi.stubGlobal("window", {
      location,
      addEventListener: (name, handler) => listeners.set(name, handler),
      removeEventListener: (name, handler) => { if (listeners.get(name) === handler) listeners.delete(name); },
    });
    vi.stubGlobal("localStorage", { getItem: (key) => key === "bgputsav.token" ? "test-session" : "operator" });
    vi.stubGlobal("EventSource", class {
      constructor(url) { this.url = url; this.close = vi.fn(); streams.push(this); }
      addEventListener() {}
    });
    adapter = createLocalAdapter();
    adapter.connect();
    expect(new URLSearchParams(streams[0].url.split("?")[1]).get("surface")).toBe("control");
    location.hash = "#/stage";
    listeners.get("hashchange")();
    expect(streams[0].close).toHaveBeenCalledOnce();
    const params = new URLSearchParams(streams[1].url.split("?")[1]);
    expect(params.get("surface")).toBe("stage");
    expect(params.get("token")).toBe("test-session");
    expect(adapter.getRole()).toBe("operator");
    adapter.disconnect();
    expect(listeners.has("hashchange")).toBe(false);
    expect(streams[1].close).toHaveBeenCalledOnce();
    adapter = null;
  });
});

describe("sign-in lost after a server restart", () => {
  function setup(stored) {
    const streams = [];
    const writes = new Map();
    vi.stubGlobal("window", { location: { hash: "#/control" }, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal("localStorage", { getItem: (key) => stored[key] ?? null, setItem: (key, value) => writes.set(key, value), removeItem: (key) => writes.set(key, null) });
    vi.stubGlobal("EventSource", class {
      constructor(url) { this.url = url; this.handlers = new Map(); this.close = vi.fn(); streams.push(this); }
      addEventListener(name, handler) { this.handlers.set(name, handler); }
      emit(name, data) { this.handlers.get(name)?.({ data: JSON.stringify(data) }); }
    });
    adapter = createLocalAdapter();
    adapter.connect();
    return { streams, writes };
  }

  it("drops a sign-in the server no longer knows and asks the screen for the PIN", () => {
    const { streams, writes } = setup({ "bgputsav.token": "old-token", "bgputsav.role": "operator" });
    const lost = vi.fn();
    const views = [];
    adapter.onAuthLost(lost);
    adapter.onView((view) => views.push(view));
    expect(streams.at(-1).url).toContain("token=old-token");

    // A real operator view keeps the sign-in.
    streams.at(-1).emit("state", { role: "operator", showState: { phase: "STANDBY" }, config: {} });
    expect(lost).not.toHaveBeenCalled();
    expect(adapter.isAuthenticated()).toBe(true);

    // After a restart the server answers with the public view.
    streams.at(-1).emit("state", { role: "stage", showState: { phase: "STANDBY" }, config: {} });
    expect(lost).toHaveBeenCalledTimes(1);
    expect(adapter.isAuthenticated()).toBe(false);
    expect(adapter.getRole()).toBe("stage");
    expect(writes.get("bgputsav.token")).toBeNull(); // removed from storage
    expect(views).toHaveLength(1); // the public view never reaches the operator panel
    expect(streams.at(-1).url).not.toContain("token=");
  });

  it("treats a refused action the same way", async () => {
    setup({ "bgputsav.token": "old-token", "bgputsav.role": "operator" });
    const lost = vi.fn();
    adapter.onAuthLost(lost);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: "Operator PIN required." }) })));
    await expect(adapter.action("NEXT")).rejects.toThrow(/Operator PIN required/);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(adapter.isAuthenticated()).toBe(false);
  });

  it("does nothing for a stage screen that never signed in", () => {
    const { streams } = setup({});
    const lost = vi.fn();
    adapter.onAuthLost(lost);
    streams.at(-1).emit("state", { role: "stage", showState: { phase: "STANDBY" }, config: {} });
    expect(lost).not.toHaveBeenCalled();
  });
});

describe("stream closed for good", () => {
  it("reopens the stream itself after an error response closes it", () => {
    vi.useFakeTimers();
    const streams = [];
    vi.stubGlobal("window", { location: { hash: "#/control" }, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.stubGlobal("EventSource", class {
      constructor(url) { this.url = url; this.handlers = new Map(); this.readyState = 0; this.close = vi.fn(); streams.push(this); }
      addEventListener(name, handler) { this.handlers.set(name, handler); }
    });
    adapter = createLocalAdapter();
    adapter.connect();
    expect(streams).toHaveLength(1);
    // A dropped connection the browser will retry: no extra stream.
    streams[0].onerror();
    vi.advanceTimersByTime(15000);
    expect(streams).toHaveLength(1);
    // Closed for good: reopened after a short wait.
    streams[0].readyState = 2;
    streams[0].onerror();
    vi.advanceTimersByTime(2100);
    expect(streams).toHaveLength(2);
    vi.useRealTimers();
  });
});

describe("half-open stream", () => {
  it("reopens a link that has heard nothing for a minute, and keeps one that is pinged", () => {
    vi.useFakeTimers();
    const streams = [];
    vi.stubGlobal("window", { location: { hash: "#/stage" }, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.stubGlobal("EventSource", class {
      constructor(url) { this.url = url; this.handlers = new Map(); this.close = vi.fn(); streams.push(this); }
      addEventListener(name, handler) { this.handlers.set(name, handler); }
      emit(name) { this.handlers.get(name)?.({ data: "{}" }); }
    });
    adapter = createLocalAdapter();
    adapter.connect();
    // Pinged every 25 s: never reopened.
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(25000);
      streams.at(-1).emit("ping");
    }
    expect(streams).toHaveLength(1);
    // Silent for over a minute: reopened.
    vi.advanceTimersByTime(71000);
    expect(streams).toHaveLength(2);
    expect(streams[0].close).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
