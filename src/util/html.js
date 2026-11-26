const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);

/* Bevan's figures stand shorter than its capitals (67 vs 78 units), so "2026" looked small next to
   "BGS UTSAV" (owner, 26 Nov 2026). Wraps each run of digits in a span the CSS raises to cap
   height in Bevan. Takes escaped HTML; entities (&#39; for an apostrophe) are left whole. */
export const capNumbers = (html) =>
  String(html ?? "").replace(/&#?\w+;|\d+/g, (match) => (match.startsWith("&") ? match : `<span class="cap-num">${match}</span>`));
