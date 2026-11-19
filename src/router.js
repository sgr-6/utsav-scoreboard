/**
 * Hash router. One SPA, three surfaces: #/stage, #/control, #/judge.
 * Hash routing keeps the existing Firebase/static rewrite working with no server config.
 */

export const ROUTES = ["/stage", "/control", "/judge"];
const DEFAULT_ROUTE = "/stage";

const listeners = new Set();

export function currentPath() {
  const raw = window.location.hash.replace(/^#/, "");
  const path = raw.startsWith("/") ? raw.split("?")[0] : `/${raw}`;
  return ROUTES.includes(path) ? path : DEFAULT_ROUTE;
}

export function navigate(path, { replace = false } = {}) {
  const target = ROUTES.includes(path) ? path : DEFAULT_ROUTE;
  const hash = `#${target}`;
  if (window.location.hash === hash) {
    emit();
    return;
  }
  if (replace) window.location.replace(hash);
  else window.location.hash = hash;
}

function emit() {
  const path = currentPath();
  for (const listener of listeners) listener(path);
}

export function onRouteChange(listener) {
  listeners.add(listener);
  window.addEventListener("hashchange", emit);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("hashchange", emit);
  };
}

export function startRouter(listener) {
  const unsubscribe = onRouteChange(listener);
  listener(currentPath());
  return unsubscribe;
}
