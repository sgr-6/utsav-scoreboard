/**
 * Update an element's content to new HTML in place, touching only what changed (owner,
 * 26 Nov 2026: "whenever i change any volume or clg(team) within a same theme the screen
 * refreshes"). Replacing innerHTML rebuilds every node, which restarts every entrance and
 * backdrop animation; patching keeps unchanged nodes (and their running animations) as they
 * are and only edits changed text and attributes. Where the structure itself differs, that
 * part alone is replaced. Without a DOM (tests, very old browsers) it falls back to innerHTML.
 */
export function patchHtml(target, html) {
  const doc = typeof document !== "undefined" ? document : null;
  const template = doc && typeof doc.createElement === "function" ? doc.createElement("template") : null;
  if (!template || !("content" in template) || !target || !target.childNodes) {
    target.innerHTML = html;
    return;
  }
  template.innerHTML = html;
  syncChildren(target, template.content);
}

function syncChildren(from, to) {
  const current = [...from.childNodes];
  const next = [...to.childNodes];
  if (current.length !== next.length) {
    from.replaceChildren(...next);
    return;
  }
  for (let i = 0; i < current.length; i++) patchNode(current[i], next[i]);
}

function patchNode(node, next) {
  if (node.nodeType !== next.nodeType || node.nodeName !== next.nodeName) {
    node.replaceWith(next);
    return;
  }
  if (node.nodeType === 3 || node.nodeType === 8) {
    if (node.nodeValue !== next.nodeValue) node.nodeValue = next.nodeValue;
    return;
  }
  if (node.nodeType !== 1 || node.isEqualNode(next)) return;
  for (const { name } of [...node.attributes]) if (!next.hasAttribute(name)) node.removeAttribute(name);
  for (const { name, value } of [...next.attributes]) if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  syncChildren(node, next);
}
