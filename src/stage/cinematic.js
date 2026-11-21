import { escapeHtml } from "../util/html.js";

const ASSETS = {
  marigold: "/assets/bgs/dancers/folk-duo-v1.webp",
  temple: "/assets/bgs/dancers/semiclassical-duo-v1.webp",
  classical: "/assets/bgs/dancers/semiclassical-duo-v1.webp",
};

export function cinematicAsset(pack) {
  return ASSETS[pack?.backdrop?.kind] || null;
}

function mandala() {
  const petals = Array.from({ length: 24 }, (_, i) => `
    <g transform="rotate(${i * 15})">
      <path d="M0 -212 C-32 -245 -30 -286 0 -316 C30 -286 32 -245 0 -212Z"/>
      <path d="M0 -234 C-15 -257 -14 -276 0 -293 C14 -276 15 -257 0 -234Z"/>
      <path d="M0 -174 Q-19 -197 0 -219 Q19 -197 0 -174Z"/>
      <circle cy="-333" r="2.5"/>
      <path d="M0 -149 L0 -161 M-9 -325 L0 -339 L9 -325"/>
    </g>`).join("");
  return `<svg class="cinema-mandala" viewBox="-360 -360 720 720" aria-hidden="true" focusable="false">
    <g fill="none" stroke="currentColor" stroke-width="1.15">
      <circle r="342"/><circle r="349" stroke-dasharray="1 9"/>
      <circle r="204"/><circle r="196" stroke-dasharray="2 7"/>
      <circle r="164"/><circle r="139" stroke-dasharray="1 8"/>
      ${petals}
    </g>
  </svg>`;
}

export function renderCinematicScenery(pack) {
  const asset = cinematicAsset(pack);
  if (!asset) return "";
  const dust = Array.from({ length: 18 }, (_, i) => `<i style="--dust-x:${8 + (i * 37) % 84}%;--dust-y:${12 + (i * 23) % 73}%;--dust-delay:${-i * .73}s;--dust-size:${i % 3 + 2}px"></i>`).join("");
  return `<div class="cinema-scenery" aria-hidden="true">
    <div class="cinema-aura"></div>
    <div class="cinema-beams"><i></i><i></i></div>
    <div class="cinema-orbit">${mandala()}</div>
    <div class="cinema-floor"></div>
    <img class="cinema-edge-photo" src="${asset}" alt="" draggable="false" />
    <div class="cinema-dust">${dust}</div>
  </div>`;
}

export function renderCinematicIntro({ pack, label, config = {} }) {
  const asset = cinematicAsset(pack);
  const heading = String(label || "Dance").replace(/\s*dance\s*$/i, "").trim();
  const letters = Array.from(heading).map((char, i) => `<span aria-hidden="true" style="--letter-delay:${(.8 + i * .055).toFixed(3)}s">${char === " " ? "&nbsp;" : escapeHtml(char)}</span>`).join("");
  const tiles = Array.from({ length: 24 }, (_, i) => {
    const x = i % 6, y = Math.floor(i / 6);
    return `<i class="cinema-photo-tile" style="--tile-x:${x};--tile-y:${y};--tile-bx:${x * 20}%;--tile-by:${y * 100 / 3}%;--tile-delay:${(.12 + x * .12 + y * .085).toFixed(3)}s"></i>`;
  }).join("");
  return `<div class="phase-intro cinematic-intro" data-intro-duration="6">
    <header class="cinema-header">
      ${escapeHtml([config.occasion, config.festName].filter(Boolean).join(" & "))}
    </header>
    <div class="cinema-composition">
      <div class="cinema-performers" aria-hidden="true" style="--cinema-photo:url('${asset}')">
        <div class="cinema-photo-arrival">
          <img class="cinema-photo-solid" src="${asset}" alt="" draggable="false" fetchpriority="high" />
          <div class="cinema-photo-tiles">${tiles}</div>
          <div class="cinema-photo-light"></div>
        </div>
      </div>
      <div class="cinema-title ${heading.length > 10 ? "cinema-title-long" : ""}">
        <h1 class="cinema-title-category" aria-label="${escapeHtml(heading)}">${letters}</h1>
        <div class="cinema-title-dance"><span class="cinema-title-word">Dance</span></div>
        <div class="cinema-title-rule" aria-hidden="true"><span></span><i></i><span></span></div>
      </div>
    </div>
    <div class="cinema-brand">${escapeHtml(config.primaryBrand || "")}</div>
  </div>`;
}
