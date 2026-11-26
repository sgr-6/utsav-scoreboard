/** Local stage scenery; all artwork is decorative.
 *  Pieces wrapped in "bd-judge-side" sit where the judges' scores appear on the score screen
 *  (right of the badge, mid height) and step out while the score is up (style.css). */
import { renderCinematicScenery } from "./cinematic.js";

const LAYER_SETS = {
  marigold: ["base", "rays", "garland", "motes", "vignette"],
  temple: ["base", "arch", "lampglow", "rays", "vignette"],
  rangoli: ["base", "ring", "ring-alt", "petals", "vignette"],
  deco: ["base", "haze", "motes", "vignette"],
  classical: ["base", "ivoryglow", "bokeh", "carpet", "vignette"],
  chalkboard: ["base", "chalkdust", "vignette"],
  metro: ["base", "cityglow", "vignette"],
  spotlight: ["base", "cone", "haze", "motes", "vignette"],
};

export function backdropKind(pack) {
  const kind = pack && pack.backdrop && pack.backdrop.kind;
  return LAYER_SETS[kind] ? kind : "spotlight";
}

/** @param {'show'|'ambient'} intensity INTRO/reveal or quiet performance scenery. */
export function renderBackdrop(pack, intensity = "show") {
  const kind = backdropKind(pack);
  const layers = pack.backdrop.layers || LAYER_SETS[kind].length;
  const speed = pack.backdrop.speed || 1;

  return `
    <div class="bd" data-kind="${kind}" data-intensity="${intensity}" aria-hidden="true" style="--bd-speed:${speed}; --bd-layers:${layers}; pointer-events:none">
      ${LAYER_SETS[kind].map((layer) => `<div class="bd-layer bd-${layer}"></div>`).join("")}
      <div class="bd-decor">${backdropSvg(kind)}</div>
      <div class="bd-decor">${renderCinematicScenery(pack)}</div>
      <div class="bd-layer bd-grain"></div>
    </div>`;
}

const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join("");

function metalDefs(kind) {
  return `<linearGradient id="${kind}-brass" x1="0" y1="0" x2="1" y2="1">
    <stop stop-color="#fff0b5"/><stop offset=".32" stop-color="#dbaa48"/>
    <stop offset=".64" stop-color="#8b4e25"/><stop offset="1" stop-color="#efc878"/>
  </linearGradient>
  <radialGradient id="${kind}-halo">
    <stop stop-color="var(--art-halo)" stop-opacity=".55"/>
    <stop offset=".65" stop-color="var(--art-halo)" stop-opacity=".15"/>
    <stop offset="1" stop-color="var(--art-halo)" stop-opacity="0"/>
  </radialGradient>
  <g id="${kind}-lotus" fill="var(--art-gold)" stroke="var(--art-outline)" stroke-width="1.5">
    <path d="M0 32 C-43 24 -67 1 -62 -30 C-27 -27 -10 -7 0 32Z"/>
    <path d="M0 32 C43 24 67 1 62 -30 C27 -27 10 -7 0 32Z"/>
    <path d="M0 32 C-38 5 -38 -30 -25 -49 C-4 -31 5 0 0 32Z"/>
    <path d="M0 32 C38 5 38 -30 25 -49 C4 -31 -5 0 0 32Z"/>
    <path d="M0 32 C-22 6 -22 -27 0 -65 C22 -27 22 6 0 32Z"/>
    <path d="M-63 36 Q0 61 63 36 Q0 45 -63 36Z"/>
  </g>`;
}

function ghungrooDefs(kind) {
  return `<g id="${kind}-ghungroo" fill="url(#${kind}-brass)" stroke="#744326" stroke-width="1.2">
    <path d="M-6 -7 Q-7 -20 0 -20 Q7 -20 6 -7" fill="none" stroke="#e7bc68" stroke-width="3"/>
    <circle r="13"/>
    <path d="M-10 -3 Q0 -9 10 -3 M-7 6 L7 6 M0 6 L0 12" fill="none"/>
    <ellipse cx="-4" cy="-5" rx="3" ry="2" fill="#fff1ba" stroke="none"/>
  </g>`;
}

function ghungrooCluster(kind, x, y, scale = 1, delay = 0) {
  return `<g transform="translate(${x} ${y}) scale(${scale})" class="bd-ghungroo-cluster">
    <path d="M-56 -15 Q0 -31 56 -15 L54 -4 Q0 -18 -54 -4Z" fill="#8f3c35" stroke="#d9ab56" stroke-width="2"/>
    ${repeat(7, (i) => `<g transform="translate(${(i - 3) * 17} ${i % 2 ? 12 : 5})">
      <g class="bd-foot-bell" style="--beat-delay:${delay - i * 0.13}s"><use href="#${kind}-ghungroo"/></g>
    </g>`)}
    <path d="M-54 -9 Q-83 -27 -88 -2 M54 -9 Q83 -27 88 -2" fill="none" stroke="#d9ab56" stroke-width="3"/>
  </g>`;
}

function rosette(kind, x, y, scale = 1, delay = 0) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <g class="bd-rosette" style="--beat-delay:${delay}s" fill="var(--art-gold)">
      <circle r="78" fill="none" stroke="var(--art-gold)" stroke-width="2" stroke-dasharray="2 9"/>
      ${repeat(12, (i) => `<path d="M0 -15 C-20 -36 -18 -63 0 -70 C18 -63 20 -36 0 -15Z" transform="rotate(${i * 30})" opacity="${i % 2 ? ".65" : ".95"}"/>`)}
      <circle r="23" fill="var(--art-pink)"/><circle r="14" fill="none" stroke="var(--art-gold)" stroke-width="3"/>
      <circle r="5"/>
    </g>
  </g>`;
}

function folkSvg() {
  const kind = "marigold";
  const swag = (mirror) => `<g transform="${mirror ? "translate(1600 0) scale(-1 1)" : "translate(0 0)"}">
    <g class="bd-marigold-swag">
      <path d="M18 0 Q220 378 435 5" fill="none" stroke="#af7141" stroke-width="5"/>
      ${repeat(25, (i) => {
        const t = i / 24;
        return `<use href="#marigold-flower" transform="translate(${(18 + t * 417).toFixed(1)} ${(750 * t * (1 - t) + t * 5).toFixed(1)}) scale(${i % 3 === 0 ? 1.2 : 1})"/>`;
      })}
    </g>
    <path d="M15 0 Q222 218 445 -4" fill="none" stroke="#efc274" stroke-width="2"/>
    ${repeat(6, (i) => {
      const x = 35 + i * 73;
      const t = (x - 15) / 430;
      const y = 2 * t * (1 - t) * 218 - 4 * t * t + 5;
      return `<g transform="translate(${x} ${y.toFixed(1)})">
      <g class="bd-pennant" style="--beat-delay:${-i * 0.29}s">
        <path d="M-22 0 L24 0 L8 67Z" fill="${["#ef7255", "#ffc45a", "#dc3976"][i % 3]}" stroke="#ffd98a" stroke-width="2"/>
        <path d="M-12 9 L14 9 L6 45Z" fill="none" stroke="#fff0be" opacity=".7"/>
      </g></g>`;
    })}
  </g>`;
  const dhol = (x, y, angle, delay) => `<g transform="translate(${x} ${y}) rotate(${angle})">
    <g class="bd-dhol" style="--beat-delay:${delay}s">
      <path d="M-69 -38 Q0 -60 69 -38 L69 38 Q0 60 -69 38Z" fill="#bf3e55" stroke="#ffc96e" stroke-width="3"/>
      ${repeat(6, (i) => `<path d="M${-60 + i * 24} -39 L${-36 + i * 24} 39 M${-60 + i * 24} 39 L${-36 + i * 24} -39" fill="none" stroke="#f2cf85" stroke-width="2"/>`)}
      <ellipse cx="-69" rx="17" ry="39" fill="#f1c688" stroke="#994d30" stroke-width="4"/>
      <ellipse cx="69" rx="17" ry="39" fill="#ffdfa2" stroke="#994d30" stroke-width="4"/>
      <ellipse cx="69" rx="10" ry="30" fill="none" stroke="#b98346" stroke-width="2"/>
      <path d="M-51 -41 Q0 -93 53 -41" fill="none" stroke="#e59c51" stroke-width="5"/>
    </g>
    <g class="bd-dhol-stick" style="--beat-delay:${delay}s"><path d="M-55 -81 L6 -30 M-6 -90 L48 -39" stroke="#ffe3a3" stroke-width="7" stroke-linecap="round"/></g>
  </g>`;
  return `<svg class="bd-svg bd-svg-marigold" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" style="pointer-events:none">
    <defs>${metalDefs(kind)}
      <g id="marigold-flower" fill="#ffb52e">
        ${repeat(9, (i) => `<ellipse cy="-9" rx="6" ry="10" transform="rotate(${i * 40})" fill="${i % 2 ? "#f38124" : "#ffc54d"}"/>`)}
        <circle r="7" fill="#d86c23"/><circle r="3" fill="#ffe095"/>
      </g>
    </defs>
    <circle cx="90" cy="490" r="310" fill="url(#marigold-halo)"/><g class="bd-judge-side"><circle cx="1510" cy="490" r="310" fill="url(#marigold-halo)"/></g>
    ${swag(false)}${swag(true)}
    ${rosette(kind, 110, 320, 1.1)}<g class="bd-judge-side">${rosette(kind, 1490, 320, 1.1, -8)}</g>
    ${rosette(kind, 305, 785, 0.65, -4)}${rosette(kind, 1295, 785, 0.65, -12)}
    ${dhol(135, 772, -16, 0)}${dhol(1465, 772, 16, -0.6)}
    <path d="M0 875 Q190 798 380 867 M1220 867 Q1410 798 1600 875" fill="none" stroke="#efb84f" stroke-width="3" stroke-dasharray="3 13" opacity=".55"/>
  </svg>`;
}

function templeSvg() {
  const kind = "temple";
  const bell = (x, y, scale, delay) => `<g transform="translate(${x} ${y}) scale(${scale})">
    <g class="bd-temple-bell" style="--beat-delay:${delay}s">
      <path d="M0 0 L0 105" stroke="#d9b76d" stroke-width="3"/>
      <path d="M-6 105 Q-11 91 0 91 Q11 91 6 105 M-27 151 Q-21 131 -20 119 Q0 98 20 119 Q21 131 27 151 L35 161 Q0 174 -35 161Z" fill="url(#temple-brass)" stroke="#e3bb77" stroke-width="2"/>
      <path d="M-21 144 Q0 152 21 144" fill="none" stroke="#ffe1a0" stroke-width="2"/>
      <g class="bd-bell-clapper"><path d="M0 153 L0 177" stroke="#a96e35" stroke-width="4"/><circle cy="177" r="6" fill="#f4cd7e"/></g>
    </g>
  </g>`;
  const diya = (x, y, scale, delay) => `<g transform="translate(${x} ${y}) scale(${scale})" style="--beat-delay:${delay}s" class="bd-diya">
    <ellipse cy="-22" rx="82" ry="70" fill="url(#temple-halo)"/>
    <g class="bd-flame"><path d="M0 -12 C-29 -35 -9 -58 1 -83 C8 -60 30 -34 0 -12Z" fill="#ffb342"/><path d="M0 -15 Q-14 -34 1 -52 Q15 -31 0 -15Z" fill="#fff0bb"/></g>
    <path d="M-48 -8 Q0 0 48 -8 Q34 26 0 28 Q-34 26 -48 -8Z" fill="url(#temple-brass)" stroke="#f1cb86" stroke-width="2"/>
    <ellipse cy="-8" rx="49" ry="8" fill="#85552d" stroke="#edc780" stroke-width="2"/>
    <path d="M-4 -9 L2 -17" stroke="#f8dc9e" stroke-width="4"/>
    <path d="M-7 27 L-10 49 L-27 55 Q0 65 27 55 L10 49 L7 27Z" fill="url(#temple-brass)"/>
  </g>`;
  return `<svg class="bd-svg bd-svg-temple" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" style="pointer-events:none">
    <defs>${metalDefs(kind)}</defs>
    <g class="bd-court-arches" fill="none" stroke="#c99a5a" stroke-width="2" opacity=".4">
      <path d="M22 835 V335 Q25 245 155 160 Q284 245 288 335 V835 M42 835 V341 Q45 263 155 188 Q264 263 268 341 V835"/>
      <path d="M1312 835 V335 Q1316 245 1445 160 Q1575 245 1578 335 V835 M1332 835 V341 Q1336 263 1445 188 Q1555 263 1558 341 V835"/>
      <path d="M10 850 H305 M1295 850 H1590 M18 858 H295 M1305 858 H1582" stroke-width="5"/>
    </g>
    <circle cx="155" cy="505" r="250" fill="url(#temple-halo)"/><g class="bd-judge-side"><circle cx="1445" cy="505" r="250" fill="url(#temple-halo)"/></g>
    ${bell(102, 78, 1.15, 0)}${bell(273, 83, 0.8, -1.8)}${bell(1498, 78, 1.15, -2.6)}${bell(1327, 83, 0.8, -0.9)}
    <g transform="translate(155 342)"><g class="bd-lotus-medallion"><circle r="71" fill="none" stroke="#c69e62" stroke-width="2"/><circle r="62" fill="none" stroke="#c69e62" stroke-dasharray="2 8"/><use href="#temple-lotus" transform="scale(.78)"/></g></g>
    <g class="bd-judge-side" transform="translate(1445 342)"><g class="bd-lotus-medallion" style="--beat-delay:-3s"><circle r="71" fill="none" stroke="#c69e62" stroke-width="2"/><circle r="62" fill="none" stroke="#c69e62" stroke-dasharray="2 8"/><use href="#temple-lotus" transform="scale(.78)"/></g></g>
    <g class="bd-light-sweep" fill="none" stroke="#efc77f" stroke-width="3" opacity=".45"><path d="M15 727 C306 699 265 430 56 480 C-78 515 104 708 321 609"/><path d="M1585 727 C1294 699 1335 430 1544 480 C1678 515 1496 708 1279 609"/></g>
    ${diya(80, 810, 1, 0)}${diya(278, 810, 0.8, -0.9)}${diya(1520, 810, 1, -1.7)}${diya(1322, 810, 0.8, -2.2)}
  </svg>`;
}

function classicalSvg() {
  const kind = "classical";
  const halo = (x) => `<g transform="translate(${x} 524)" class="bd-radial-halo">
    <circle r="242" fill="url(#classical-halo)"/>
    <g fill="none" stroke="#c6a164" opacity=".35"><circle r="188"/><circle r="177" stroke-dasharray="2 12"/>
      ${repeat(32, (i) => `<path d="M0 -199 L0 -221" transform="rotate(${i * 11.25})"/>`)}
    </g></g>`;
  const palm = (mirror) => `<g transform="${mirror ? "translate(1600 0) scale(-1 1)" : "translate(0 0)"}">
    <g class="bd-frond" style="transform-origin:35px 845px" fill="#ab8950" opacity=".5">
      <path d="M35 845 Q-18 585 137 393" fill="none" stroke="#ad8c52" stroke-width="5"/>
      ${repeat(8, (i) => {
        const y = 790 - i * 45, x = 22 + i * i * 1.6;
        return `<path d="M${x} ${y} Q${x - 84} ${y - 25} ${x - 65} ${y - 95} Q${x - 14} ${y - 64} ${x} ${y}Z M${x} ${y} Q${x + 23} ${y - 86} ${x + 113} ${y - 74} Q${x + 58} ${y - 26} ${x} ${y}Z"/>`;
      })}
    </g></g>`;
  return `<svg class="bd-svg bd-svg-classical" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" style="pointer-events:none">
    <defs>${metalDefs(kind)}${ghungrooDefs(kind)}</defs>
    ${halo(154)}<g class="bd-judge-side">${halo(1446)}</g>
    ${palm(false)}<g class="bd-judge-side">${palm(true)}</g>
    <g class="bd-lotus-corner" opacity=".6"><use href="#classical-lotus" transform="translate(178 242) scale(.9)"/><use class="bd-judge-side" href="#classical-lotus" transform="translate(1422 242) scale(.9)"/></g>
    ${ghungrooCluster(kind, 105, 831, 1.05, 0)}${ghungrooCluster(kind, 303, 808, 0.75, -1.2)}
    ${ghungrooCluster(kind, 1495, 831, 1.05, -2)}${ghungrooCluster(kind, 1297, 808, 0.75, -0.7)}
    <g opacity=".65"><use href="#classical-ghungroo" transform="translate(54 715) rotate(-17) scale(.8)"/><use href="#classical-ghungroo" transform="translate(1546 715) rotate(17) scale(.8)"/></g>
    <path d="M29 870 Q190 810 374 866 M1226 866 Q1410 810 1571 870" fill="none" stroke="#ad8954" stroke-width="2" opacity=".45"/>
  </svg>`;
}

function chalkboardSvg() {
  return `<svg class="bd-svg bd-svg-chalkboard" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" style="pointer-events:none">
    <defs>
      <linearGradient id="chalkboard-paper"><stop stop-color="#F2EFE6"/><stop offset="1" stop-color="#c8c7b5"/></linearGradient>
      <radialGradient id="chalkboard-globe"><stop stop-color="#5e9b80"/><stop offset="1" stop-color="#2E5A4C"/></radialGradient>
      <g id="chalkboard-book"><path d="M-80 -15 L70 -15 L78 15 L-73 15 Q-90 0 -80 -15Z" fill="#2E5A4C" stroke="#E8B84A" stroke-width="3"/><path d="M-70 -9 H68 V9 H-70" fill="url(#chalkboard-paper)"/><path d="M-60 -4 H60 M-60 3 H64" stroke="#aaa992" stroke-width="1.5"/></g>
    </defs>
    <g class="bd-chalk-texture" stroke="#F2EFE6" stroke-width="1" opacity=".06">
      ${repeat(30, (i) => `<path d="M${(i * 139) % 1600} ${80 + i * 25} l${100 + i % 5 * 30} -8 m-90 13 l135 -4"/>`)}
    </g>
    <g class="bd-chalk-strokes" fill="none" stroke="#F2EFE6" stroke-width="3" stroke-linecap="round" opacity=".35">
      <path d="M86 373 q25 -37 43 0 t43 0 m-79 16 l76 -8 M1322 264 q24 -28 38 6 q17 -36 40 -5 m-74 14 l91 -9 M90 610 l30 -22 l29 22 l-29 19Z"/>
      <path d="M128 226 l18 -25 l18 25 m-30 -8 h21 M80 686 q40 -30 85 -6"/>
      <path class="bd-judge-side" d="M1513 579 l-28 47 l55 -6Z M1360 573 q33 -25 62 3 t64 -2"/>
      ${repeat(12, (i) => `<circle${i % 2 ? ' class="bd-judge-side"' : ""} cx="${i % 2 ? 1480 - i * 6 : 90 + i * 8}" cy="${340 + i * 34}" r="${i % 3 + 1}" fill="#F2EFE6" stroke="none"/>`)}
    </g>
    <g class="bd-graduation-cap" transform="translate(162 290)">
      <path d="M-73 -12 L0 -42 L73 -12 L0 19Z" fill="#2E5A4C" stroke="#F2EFE6" stroke-width="3"/>
      <path d="M-44 2 V32 Q0 62 44 32 V2 M63 -6 V45" fill="none" stroke="#E8B84A" stroke-width="4"/>
      <path d="M57 44 L69 44 L73 66 L54 66Z" fill="#E8B84A"/>
    </g>
    <g class="bd-pen-nib" transform="translate(137 512) rotate(20)">
      <path d="M-24 -50 L24 -50 L32 18 L0 70 L-32 18Z" fill="#E8B84A" stroke="#F2EFE6" stroke-width="2"/>
      <path d="M0 0 V65 M-32 18 L0 0 L32 18" fill="none" stroke="#1F3B33" stroke-width="3"/><circle r="7" fill="#1F3B33"/>
    </g>
    <g class="bd-globe bd-judge-side" transform="translate(1430 436)">
      <path d="M-55 -83 Q-138 0 -55 83 Q20 123 78 38 M0 90 V127 M-47 132 H47" fill="none" stroke="#E8B84A" stroke-width="5"/>
      <circle r="76" fill="url(#chalkboard-globe)" stroke="#F2EFE6" stroke-width="3"/>
      <g fill="none" stroke="#F2EFE6" stroke-width="1.5" opacity=".7"><ellipse rx="32" ry="76"/><ellipse rx="76" ry="24"/><path d="M-76 0 H76 M0 -76 V76"/></g>
      <path d="M-54 -40 l23 -15 l29 8 l-3 21 l20 16 l-17 31 l-21 -4 l-10 24 l-18 -9 l6 -31 l-19 -16Z M30 12 l21 -6 l14 18 l-22 32 l-19 -9Z" fill="#F2EFE6" opacity=".65"/>
    </g>
    <g class="bd-book-stack" transform="translate(1430 766)"><use href="#chalkboard-book" transform="translate(0 33) rotate(-4)"/><use href="#chalkboard-book" transform="rotate(5)"/><use href="#chalkboard-book" transform="translate(-8 -33) rotate(-6)"/></g>
    <g transform="translate(180 780)">
      <path d="M0 -40 Q-64 -69 -115 -30 V46 Q-51 12 0 43 Q55 12 115 46 V-30 Q60 -69 0 -40Z" fill="url(#chalkboard-paper)" stroke="#E8B84A" stroke-width="4"/>
      <path d="M0 -40 V43 M-96 -20 Q-48 -42 -17 -22 M-96 -3 Q-48 -25 -17 -5 M-96 14 Q-48 -8 -17 12 M17 -22 Q48 -42 96 -20 M17 -5 Q48 -25 96 -3" fill="none" stroke="#2E5A4C" stroke-width="2"/>
      <g class="bd-book-page"><path d="M0 -40 Q53 -79 109 -49 V27 Q47 5 0 43Z" fill="#F2EFE6" stroke="#c8c7b5" stroke-width="2"/><path d="M15 -28 Q56 -50 91 -37 M15 -10 Q56 -32 91 -19 M15 8 Q56 -14 91 -1" fill="none" stroke="#2E5A4C" stroke-width="2" opacity=".5"/></g>
    </g>
  </svg>`;
}

function metroSvg() {
  return `<svg class="bd-svg bd-svg-metro" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" style="pointer-events:none">
    <defs>
      <radialGradient id="metro-ball"><stop stop-color="#D9DCE1"/><stop offset=".6" stop-color="#67779b"/><stop offset="1" stop-color="#202735"/></radialGradient>
      <g id="metro-record"><circle r="82" fill="#101016" stroke="#2F6BFF" stroke-width="3"/><g fill="none" stroke="#D9DCE1" opacity=".25"><circle r="67"/><circle r="58"/><circle r="49"/><path d="M-59 -20 A63 63 0 0 1 -20 -59 M20 59 A63 63 0 0 1 59 20" stroke-width="7"/></g><circle r="25" fill="#B6FF3B"/><circle r="6" fill="#0B0B0F"/><path d="M-16 -9 H15 M-16 9 H12" stroke="#0B0B0F" stroke-width="2"/></g>
      <g id="metro-cassette"><rect x="-92" y="-48" width="184" height="96" rx="9" fill="#172445" stroke="#2F6BFF" stroke-width="3"/><rect x="-76" y="-33" width="152" height="43" rx="4" fill="#D9DCE1"/><circle cx="-43" cy="-10" r="16" fill="#0B0B0F" stroke="#2F6BFF" stroke-width="3"/><circle cx="43" cy="-10" r="16" fill="#0B0B0F" stroke="#2F6BFF" stroke-width="3"/><path d="M-26 -10 H26 M-56 34 L-40 18 H40 L56 34Z" fill="none" stroke="#B6FF3B" stroke-width="3"/><circle cx="-78" cy="34" r="3" fill="#D9DCE1"/><circle cx="78" cy="34" r="3" fill="#D9DCE1"/></g>
    </defs>
    <g class="bd-disco" transform="translate(800 185)">
      <g class="bd-disco-beams" opacity=".08" fill="#2F6BFF"><path d="M0 0 L-720 680 L-200 710Z M0 0 L720 680 L200 710Z"/><path d="M0 0 L-690 270 L-690 450Z M0 0 L690 270 L690 450Z" fill="#B6FF3B"/></g>
      <path d="M0 -185 V-65" stroke="#D9DCE1" stroke-width="2"/>
      <g class="bd-disco-ball"><circle r="62" fill="url(#metro-ball)" stroke="#D9DCE1" stroke-width="2"/><g fill="none" stroke="#0B0B0F" stroke-width="2" opacity=".5"><ellipse rx="24" ry="62"/><ellipse rx="47" ry="62"/><ellipse rx="62" ry="25"/><ellipse rx="62" ry="47"/><path d="M-62 0 H62 M0 -62 V62"/></g><path d="M-26 -44 L-13 -44 L-13 -31 L-26 -31Z M12 6 H27 V21 H12Z M-42 1 H-28 V15 H-42Z" fill="#D9DCE1"/></g>
    </g>
    <g fill="#142142" stroke="#2F6BFF" stroke-width="1" opacity=".55">
      ${repeat(18, (i) => { const x = i < 9 ? i * 44 : 1210 + (i - 9) * 44; const h = 45 + i * 31 % 125; return `<path d="M${x} 740 V${740 - h} H${x + 33} V740Z"/>`; })}
    </g>
    <g class="bd-city-lights" fill="#B6FF3B" opacity=".55">${repeat(36, (i) => `<rect x="${i < 18 ? 14 + i % 6 * 52 : 1280 + i % 6 * 52}" y="${655 + i % 3 * 24}" width="7" height="9"/>`)}</g>
    <g class="bd-neon-grid" fill="none" stroke="#2F6BFF" stroke-width="1.5" opacity=".38">
      ${repeat(13, (i) => `<path d="M800 712 L${-450 + i * 208} 900"/>`)}
      ${[733, 762, 804, 860, 898].map((y) => `<path d="M0 ${y} H1600"/>`).join("")}
      <path d="M0 712 H1600" stroke="#B6FF3B" stroke-width="2"/>
    </g>
    <g class="bd-judge-side" transform="translate(1468 441) scale(.75)"><g class="bd-vinyl-spin" style="--beat-delay:-5s"><use href="#metro-record"/></g></g>
    <use href="#metro-cassette" transform="translate(153 759) rotate(-12)"/><use href="#metro-cassette" transform="translate(1447 759) rotate(12)"/>
    <g transform="translate(0 848)"><g class="bd-metro-train" opacity=".55">
      <path d="M0 -49 H395 Q437 -49 465 -16 L480 12 H0Z" fill="#171d2d" stroke="#D9DCE1" stroke-width="2"/>
      ${repeat(7, (i) => `<rect x="${20 + i * 51}" y="-37" width="33" height="23" rx="3" fill="#2F6BFF"/>`)}
      <path d="M393 -37 H412 L439 -14 H393Z" fill="#B6FF3B"/><path d="M0 1 H473" stroke="#B6FF3B" stroke-width="3"/>
      ${repeat(5, (i) => `<circle cx="${44 + i * 84}" cy="15" r="9" fill="#0B0B0F" stroke="#67779b" stroke-width="2"/>`)}
    </g></g>
    <g class="bd-neon-sparks" fill="#B6FF3B">${repeat(12, (i) => `<path d="M${i % 2 ? 1410 + i * 5 : 94 + i * 6} ${310 + i * 33} l4 8 l8 4 l-8 4 l-4 8 l-4 -8 l-8 -4 l8 -4Z" opacity="${i % 2 ? .3 : .55}"/>`)}</g>
  </svg>`;
}

/** Exported separately for deterministic artwork tests; never mounted in the frame host. */
export function backdropSvg(kind) {
  if (kind === "marigold") return folkSvg();
  if (kind === "temple") return templeSvg();
  if (kind === "classical") return classicalSvg();
  if (kind === "chalkboard") return chalkboardSvg();
  if (kind === "metro") return metroSvg();
  return "";
}

/** The single approved transparent floral-gold frame, unchanged in every theme. The image is
    16:9; square screens (stageAspect.js) show the same artwork re-joined instead of stretched:
    its left and right halves at full height, plus a centre strip for the top and bottom centre
    ornaments. The rails are straight, so the joins do not show and nothing is distorted. */
export function borderSvg() {
  return `<img class="stage-frame-art" src="/assets/bgs/stage/golden-floral-frame.png" alt="" aria-hidden="true" draggable="false" />` +
    `<div class="stage-frame-art stage-frame-square" aria-hidden="true"><span class="sf-left"></span><span class="sf-right"></span><span class="sf-centre"></span></div>`;
}

export function stageBorder() {
  return borderSvg();
}
