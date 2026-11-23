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
