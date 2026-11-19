/** Native CSS/SVG stage scenery; all artwork is local and decorative. */
const LAYER_SETS = {
  marigold: ["base", "rays", "garland", "motes", "vignette"],
  temple: ["base", "arch", "lampglow", "rays", "vignette"],
  rangoli: ["base", "ring", "ring-alt", "petals", "vignette"],
  deco: ["base", "haze", "motes", "vignette"],
  classical: ["base", "ivoryglow", "bokeh", "carpet", "vignette"],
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
      ${backdropSvg(kind)}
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

/** Filled profile, bun, bent knees, pleated costume fan and articulated mudra hands. */
function dancer(kind, x, y, scale, pose, delay, mirror = false) {
  const raised = pose === "raised";
  const forearm = raised
    ? `<path d="M63 19 Q67 -6 56 -28 L66 -32 Q82 -5 78 20Z"/>
       <path d="M56 -27 L47 -39 Q43 -45 47 -47 L58 -37 L53 -53 Q55 -59 59 -54 L65 -38 L67 -51 Q71 -56 73 -50 L72 -31 L65 -24Z"/>`
    : `<path d="M70 97 Q95 81 102 57 L112 61 Q109 89 81 110Z"/>
       <path d="M102 60 L100 46 Q101 39 105 43 L109 51 L115 35 Q119 32 120 38 L115 54 L127 46 Q132 45 130 50 L116 64 L110 67Z"/>`;
  return `<g class="bd-dancer bd-dancer-${kind}" transform="translate(${x} ${y}) scale(${mirror ? -scale : scale} ${scale})" style="--beat-delay:${delay}s">
    <g class="bd-dancer-motion" fill="var(--dancer-shadow)" stroke="var(--dancer-rim)" stroke-width="1.5" stroke-linejoin="round">
      <ellipse cx="0" cy="322" rx="91" ry="9" fill="#000" stroke="none" opacity=".22"/>
      <g class="bd-dancer-head">
        <circle cx="-24" cy="12" r="14"/>
        <path d="M-18 4 Q-12 -12 4 -9 Q23 -6 21 10 L28 19 L19 22 Q21 35 8 41 L8 58 L-11 57 L-8 37 Q-27 27 -18 4Z"/>
        <path d="M-20 2 Q-1 -16 17 1 L16 8 Q-3 -1 -19 14Z" fill="var(--dancer-thread)" stroke="none"/>
        <circle cx="11" cy="31" r="3.5" fill="var(--dancer-thread)" stroke="none"/>
        <path d="M-25 19 Q-38 63 -19 100" fill="none" stroke="var(--dancer-shadow)" stroke-width="12"/>
      </g>
      <path d="M-13 53 Q-30 59 -28 87 L-20 122 L-29 154 Q0 171 28 151 L17 119 L27 83 Q24 64 9 55Z"/>
      <path d="M-23 71 Q0 85 23 73 M-17 112 Q0 122 18 109" fill="none" stroke="var(--dancer-thread)" stroke-width="4"/>
      <g class="bd-arm bd-arm-left" style="transform-origin:-21px 71px">
        <path d="M-21 61 Q-40 65 -65 83 L-88 61 L-97 71 Q-73 105 -62 102 Q-36 90 -17 82Z"/>
        <g class="bd-forearm" style="transform-origin:-90px 67px">
          <path d="M-97 72 Q-112 55 -108 29 L-98 28 Q-99 48 -85 61Z"/>
          <path d="M-108 31 L-115 15 Q-115 8 -110 13 L-103 21 L-102 4 Q-98 -2 -96 5 L-96 22 L-89 10 Q-84 8 -86 15 L-92 33 L-100 37Z"/>
          <path d="M-108 36 L-97 36" stroke="var(--dancer-thread)" stroke-width="5"/>
        </g>
      </g>
      <g class="bd-arm bd-arm-right" style="transform-origin:20px 73px">
        <path d="${raised ? "M18 63 Q40 48 63 13 L78 20 Q60 59 26 83Z" : "M20 63 Q47 72 80 96 L71 110 Q40 96 17 83Z"}"/>
        <g class="bd-forearm bd-forearm-right" style="transform-origin:${raised ? "71px 18px" : "76px 103px"}">
          ${forearm}
          <path d="${raised ? "M57 -22 L69 -25" : "M101 65 L113 69"}" stroke="var(--dancer-thread)" stroke-width="5"/>
        </g>
      </g>
      <path d="M-39 207 Q-64 224 -76 253 Q-80 265 -66 285 L-56 306 L-40 302 L-48 276 L-53 260 L-22 240Z"/>
      <path d="M37 209 Q59 232 69 251 Q74 262 63 277 L47 299 L56 312 L72 303 L83 273 Q94 254 81 237 L58 206Z"/>
      <path d="M-57 301 Q-76 308 -83 316 Q-83 322 -71 321 L-40 314 L-40 303Z M47 299 L37 314 Q37 321 50 320 L80 315 Q87 308 71 303 L59 296Z"/>
      <g class="bd-costume-fan" style="transform-origin:0px 148px">
        <path d="M-26 141 L-91 222 Q-64 250 0 259 Q62 251 91 222 L27 141 Q0 154 -26 141Z"/>
        <path d="M0 153 L-70 230 Q0 265 70 230Z" fill="var(--dancer-fan)" stroke="none"/>
        ${repeat(9, (i) => `<path d="M0 154 L${(i - 4) * 16} ${246 - Math.abs(i - 4) * 3}" fill="none" stroke="var(--dancer-thread)" stroke-width="2" opacity=".68"/>`)}
        <path d="M-87 219 Q0 274 87 219" fill="none" stroke="var(--dancer-thread)" stroke-width="5"/>
      </g>
      <path d="M-28 147 Q0 162 28 147" fill="none" stroke="var(--dancer-thread)" stroke-width="7"/>
      ${[-52, 58].map((ax) => `<g transform="translate(${ax} 298)">
        <path d="M-12 0 L12 0" stroke="var(--dancer-thread)" stroke-width="7"/>
        ${repeat(5, (i) => `<circle cx="${(i - 2) * 5}" cy="5" r="3.5" fill="url(#${kind}-brass)" stroke="none"/>`)}
      </g>`).join("")}
    </g>
  </g>`;
}

function folkDancer(x, y, mirror, delay, male = false) {
  return `<g class="bd-dancer bd-dancer-marigold" transform="translate(${x} ${y}) scale(${mirror ? -1.04 : 1.04} 1.04)" style="--beat-delay:${delay}s">
    <g class="bd-dancer-motion" stroke="#ffd08a" stroke-width="1.5" stroke-linejoin="round">
      <ellipse cy="322" rx="91" ry="9" fill="#000" stroke="none" opacity=".2"/>
      <path d="M-14 5 Q0 -10 18 5 L19 20 L26 27 L18 32 Q15 43 5 45 L7 60 L-13 60 L-9 40 Q-23 25 -14 5Z" fill="#e4a06b"/>
      ${male
        ? `<path d="M-24 8 Q-29 -13 -4 -17 Q17 -31 28 -9 L25 10 Q-3 -1 -24 8Z" fill="#ffc752"/><path d="M-24 -2 Q-2 2 25 -9 M-13 -11 Q1 -4 25 -3" fill="none" stroke="#d77736" stroke-width="4"/><path d="M-21 7 Q-34 47 -24 90 L-12 78 L-14 9Z" fill="#e9883d"/>`
        : `<path d="M-25 13 Q-26 -12 -3 -14 Q24 -15 25 9 Q5 -1 -14 15 L-10 60 L-40 91 L-50 35Z" fill="#d94078"/><path d="M-23 14 Q-24 60 -18 96" fill="none" stroke="#341728" stroke-width="9"/><path d="M-45 32 Q-33 -8 0 -13" fill="none" stroke="#ffca68" stroke-width="5"/>`}
      <path d="M-16 56 Q-37 70 -29 102 L-20 133 L-33 166 Q0 181 35 163 L23 128 L30 91 Q26 66 9 56Z" fill="${male ? "#e98c38" : "#c43b70"}"/>
      <path d="M-26 72 Q-1 92 23 72 M-23 134 Q0 145 23 133" fill="none" stroke="#ffe09a" stroke-width="5"/>
      <g class="bd-arm bd-arm-left" style="transform-origin:-24px 74px" fill="#e4a06b">
        <path d="M-28 68 Q-47 66 -64 84 L-91 62 L-101 75 Q-70 108 -59 101 L-18 85Z"/>
        <path d="M-101 76 Q-116 55 -111 28 L-108 12 Q-105 5 -102 13 L-102 26 L-94 15 Q-88 12 -91 20 L-98 38 Q-100 52 -88 63Z"/>
        <path d="M-103 38 L-94 39" fill="none" stroke="#ffe09a" stroke-width="6"/>
      </g>
      <g class="bd-arm bd-arm-right" style="transform-origin:22px 74px" fill="#e4a06b">
        <path d="M20 65 Q47 52 62 23 L76 29 Q66 62 26 85Z"/>
        <path d="M61 25 Q63 2 54 -17 L50 -31 Q51 -38 55 -32 L62 -22 L66 -38 Q70 -43 72 -36 L70 -18 Q83 9 76 30Z"/>
        <path d="M56 -13 L69 -17" fill="none" stroke="#ffe09a" stroke-width="6"/>
      </g>
      ${male
        ? `<path d="M-29 160 L-66 239 L-50 302 L-29 302 L-36 243 L-4 202 L19 240 L39 298 L60 290 L42 232 L32 160Z" fill="#f6c778"/><path d="M-5 174 L-26 240 L-13 263 L2 212 L28 244" fill="none" stroke="#bd7640" stroke-width="4"/><g class="bd-costume-fan" style="transform-origin:0px 148px"><path d="M-30 135 L-58 191 Q0 217 56 187 L29 134Z" fill="#e98c38"/><path d="M-55 185 Q0 208 53 183" fill="none" stroke="#ffd579" stroke-width="7"/></g>`
        : `<path d="M-44 252 L-48 305 L-29 307 L-17 258 M29 258 L47 306 L64 300 L51 249" fill="#e4a06b"/><g class="bd-costume-fan" style="transform-origin:0px 148px"><path d="M-28 141 Q-57 173 -108 254 Q0 307 111 252 Q58 177 28 141Z" fill="#cf3c77"/><path d="M-55 176 Q0 195 57 176 L80 211 Q0 241 -81 212Z" fill="#f5963d"/><path d="M-105 250 Q0 292 107 249" fill="none" stroke="#ffd270" stroke-width="10"/>${repeat(9, (i) => `<path d="M${(i - 4) * 21} ${251 - Math.abs(i - 4) * 1.6} l-4 -8 l4 -8 l4 8Z" fill="#ffdc8c" stroke="none"/>`)}<path d="M0 154 Q-29 223 -32 272 M11 156 Q48 228 58 267" fill="none" stroke="#f5a75d" stroke-width="3" opacity=".6"/></g>`}
      <path d="M-50 300 Q-77 309 -75 318 L-27 316 L-28 303Z M45 298 L36 316 Q53 325 79 315 L62 299Z" fill="#672741"/>
      <path d="M-26 58 Q-3 114 49 153 L59 143 Q19 115 7 61Z" fill="#ffc95c" opacity=".95"/>
    </g>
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
      <path d="M18 91 Q220 284 435 96" fill="none" stroke="#af7141" stroke-width="5"/>
      ${repeat(25, (i) => {
        const t = i / 24;
        return `<use href="#marigold-flower" transform="translate(${18 + t * 417} ${91 + 386 * t * (1 - t) + t * 5}) scale(${i % 3 === 0 ? 1.2 : 1})"/>`;
      })}
    </g>
    <path d="M15 79 Q222 142 445 73" fill="none" stroke="#efc274" stroke-width="2"/>
    ${repeat(6, (i) => `<g transform="translate(${35 + i * 73} ${85 + Math.sin(i / 5 * Math.PI) * 32})">
      <g class="bd-pennant" style="--beat-delay:${-i * 0.29}s">
        <path d="M-22 0 L24 0 L8 67Z" fill="${["#ef7255", "#ffc45a", "#dc3976"][i % 3]}" stroke="#ffd98a" stroke-width="2"/>
        <path d="M-12 9 L14 9 L6 45Z" fill="none" stroke="#fff0be" opacity=".7"/>
      </g></g>`)}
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
    <circle cx="90" cy="490" r="310" fill="url(#marigold-halo)"/><circle cx="1510" cy="490" r="310" fill="url(#marigold-halo)"/>
    ${swag(false)}${swag(true)}
    ${rosette(kind, 110, 320, 1.1)}${rosette(kind, 1490, 320, 1.1, -8)}
    ${rosette(kind, 305, 785, 0.65, -4)}${rosette(kind, 1295, 785, 0.65, -12)}
    ${folkDancer(190, 400, false, 0)}${folkDancer(1410, 400, true, -0.6, true)}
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
    <circle cx="155" cy="505" r="250" fill="url(#temple-halo)"/><circle cx="1445" cy="505" r="250" fill="url(#temple-halo)"/>
    ${bell(102, 78, 1.15, 0)}${bell(273, 83, 0.8, -1.8)}${bell(1498, 78, 1.15, -2.6)}${bell(1327, 83, 0.8, -0.9)}
    <g transform="translate(155 342)"><g class="bd-lotus-medallion"><circle r="71" fill="none" stroke="#c69e62" stroke-width="2"/><circle r="62" fill="none" stroke="#c69e62" stroke-dasharray="2 8"/><use href="#temple-lotus" transform="scale(.78)"/></g></g>
    <g transform="translate(1445 342)"><g class="bd-lotus-medallion" style="--beat-delay:-3s"><circle r="71" fill="none" stroke="#c69e62" stroke-width="2"/><circle r="62" fill="none" stroke="#c69e62" stroke-dasharray="2 8"/><use href="#temple-lotus" transform="scale(.78)"/></g></g>
    <g class="bd-light-sweep" fill="none" stroke="#efc77f" stroke-width="3" opacity=".45"><path d="M15 727 C306 699 265 430 56 480 C-78 515 104 708 321 609"/><path d="M1585 727 C1294 699 1335 430 1544 480 C1678 515 1496 708 1279 609"/></g>
    ${dancer(kind, 163, 444, 1.02, "open", 0)}${dancer(kind, 1437, 444, 1.02, "raised", -2.8, true)}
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
    ${halo(154)}${halo(1446)}
    ${palm(false)}${palm(true)}
    <g class="bd-lotus-corner" opacity=".6"><use href="#classical-lotus" transform="translate(178 242) scale(.9)"/><use href="#classical-lotus" transform="translate(1422 242) scale(.9)"/></g>
    ${dancer(kind, 184, 354, 1.36, "raised", 0)}${dancer(kind, 1416, 354, 1.36, "open", -1.5, true)}
    ${ghungrooCluster(kind, 105, 831, 1.05, 0)}${ghungrooCluster(kind, 303, 808, 0.75, -1.2)}
    ${ghungrooCluster(kind, 1495, 831, 1.05, -2)}${ghungrooCluster(kind, 1297, 808, 0.75, -0.7)}
    <g opacity=".65"><use href="#classical-ghungroo" transform="translate(54 715) rotate(-17) scale(.8)"/><use href="#classical-ghungroo" transform="translate(1546 715) rotate(17) scale(.8)"/></g>
    <path d="M29 870 Q190 810 374 866 M1226 866 Q1410 810 1571 870" fill="none" stroke="#ad8954" stroke-width="2" opacity=".45"/>
  </svg>`;
}

/** Exported separately for deterministic artwork tests; never mounted in the frame host. */
export function backdropSvg(kind) {
  if (kind === "marigold") return folkSvg();
  if (kind === "temple") return templeSvg();
  if (kind === "classical") return classicalSvg();
  return "";
}

/** The single approved transparent floral-gold frame, unchanged in every theme. */
export function borderSvg() {
  return `<img class="stage-frame-art" src="/assets/bgs/stage/golden-floral-frame.png" alt="" aria-hidden="true" draggable="false" />`;
}

export function stageBorder() {
  return borderSvg();
}
