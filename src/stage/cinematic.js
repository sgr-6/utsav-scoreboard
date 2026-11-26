import { escapeHtml, capNumbers } from "../util/html.js";
import { sequenceTimings } from "../show/stateMachine.js";

const ASSETS = {
  marigold: "/assets/bgs/dancers/folk-duo-v1.webp",
  temple: "/assets/bgs/dancers/semiclassical-duo-v1.webp",
  classical: "/assets/bgs/dancers/semiclassical-duo-v1.webp",
};

// The cinematic intro is paced to the Auto Show intro step of the chosen 20/25/30 s sequence;
// CSS reads it via --intro-duration.
// One scene per theme, with every dancer together in it (like the folk/classical duos).
const CAST_SCENES = {
  chalkboard: [
    "/assets/themes/teachers/cast/teachers-cast-01.webp",
  ],
  metro: [
    "/assets/themes/retrometro/cast/retrometro-cast-01.webp",
  ],
};

export function cinematicAsset(pack) {
  return ASSETS[pack?.backdrop?.kind] || null;
}

export function cinematicCast(pack) {
  return CAST_SCENES[pack?.backdrop?.kind] || [];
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

function performers(asset, tiles, extraStyle = "") {
  return `<div class="cinema-performers" aria-hidden="true" style="--cinema-photo:url('${asset}')${extraStyle}">
        <div class="cinema-photo-arrival">
          <img class="cinema-photo-solid" src="${asset}" alt="" draggable="false" fetchpriority="high" />
          <div class="cinema-photo-tiles">${tiles}</div>
          <div class="cinema-photo-light"></div>
        </div>
      </div>`;
}

export function renderCinematicIntro({ pack, label, config = {}, entry = {} }) {
  const asset = cinematicAsset(pack);
  const cast = cinematicCast(pack);
  const INTRO_SECONDS = sequenceTimings(config.sequenceSeconds).introMs / 1000;
  const hasDance = /\bdance\s*$/i.test(label || "Dance");
  const heading = hasDance ? String(label || "Dance").replace(/\s*dance\s*$/i, "").trim() : "";
  const word = hasDance ? "Dance" : String(label || "Dance");
  const letters = Array.from(heading).map((char, i) => `<span aria-hidden="true" style="--letter-delay:${(.8 + i * .055).toFixed(3)}s">${char === " " ? "&nbsp;" : escapeHtml(char)}</span>`).join("");
  const tiles = Array.from({ length: 24 }, (_, i) => {
    const x = i % 6, y = Math.floor(i / 6);
    return `<i class="cinema-photo-tile" style="--tile-x:${x};--tile-y:${y};--tile-bx:${x * 20}%;--tile-by:${y * 100 / 3}%;--tile-delay:${(.12 + x * .12 + y * .085).toFixed(3)}s"></i>`;
  }).join("");
  const castMarkup = cast.length
    ? `<div class="cinema-cast" data-count="${cast.length}">${cast.map((src, index) => performers(src, tiles, `;--scene-delay:${(index * INTRO_SECONDS / cast.length).toFixed(3)}s`)).join("")}</div>`
    : asset ? performers(asset, tiles) : "";
  const introClass = cast.length ? " cast-intro" : asset ? "" : " theme-intro";
  return `<div class="phase-intro cinematic-intro${introClass}" data-intro-duration="${INTRO_SECONDS}" style="--intro-duration:${INTRO_SECONDS}s">
    <header class="cinema-header">
      ${capNumbers(escapeHtml([config.occasion, config.festName].filter(Boolean).join(" & ")))}
    </header>
    <div class="cinema-composition">
      ${castMarkup}
      <div class="cinema-title ${heading.length > 10 ? "cinema-title-long" : ""}">
        ${hasDance ? `<h1 class="cinema-title-category" aria-label="${escapeHtml(heading)}">${letters}</h1>
        <div class="cinema-title-dance"><span class="cinema-title-word">Dance</span></div>` : `<h1 class="cinema-title-dance cinema-title-full"><span class="cinema-title-word">${escapeHtml(word)}</span></h1>`}
        <div class="cinema-title-rule" aria-hidden="true"><span></span><i></i><span></span></div>
      </div>
      ${entry.college ? `<div class="cinema-entry"><div class="cinema-entry-text">
        <h2 class="cinema-team">${escapeHtml(entry.college)}</h2>
      </div></div>` : ""}
    </div>
    <div class="cinema-brand">
      <img class="cinema-brand-logo" src="/assets/bgs/brand/bgs-sjb-emblem.webp" alt="" draggable="false" />
      ${config.primaryBrand ? `<span class="cinema-brand-name">${escapeHtml(config.primaryBrand)}</span>` : ""}
    </div>
  </div>`;
}
