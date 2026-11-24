/**
 * RETRO METRO background glitter, after the owner's reference (a "rising colourful light
 * particles" VJ loop, 24 Nov 2026). Two styles, switched from /control (metroGlitter.js):
 *
 * "lights": colourful light particles rising through the scene.
 *
 * Three depths: soft out-of-focus bokeh drifting slowly at the back, mid glow dots, and
 * small sharp sparks in front, some of which flash a four-point glint. Everything is
 * drawn additively from pre-rendered glow sprites so ~380 lights stay cheap at 60 fps.
 * Motion is time-based, so a slow frame never changes the speed.
 *
 * "streaks": thin rising light streaks with bright heads, coloured by height like the
 * reference still (red/orange at the top, gold through the middle, blue at the bottom),
 * kept deliberately sparser and softer than the reference so the stage stays readable.
 */

export const RISING_LIGHT_COLORS = [
  "#B6FF3B", // RETRO METRO lime
  "#2F6BFF", // electric blue
  "#FF3BD4", // magenta
  "#3BE8FF", // cyan
  "#9B5BFF", // violet
  "#FFC83B", // warm gold
];

const SPRITE_SIZE = 64;
const MAX_DT = 0.05;

function hexToRgb(hex) {
  const int = parseInt(String(hex).replace("#", ""), 16);
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

function glowSprite(color, { core = 0.18, soft = false } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext("2d");
  const { r, g, b } = hexToRgb(color);
  const half = SPRITE_SIZE / 2;
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
  if (soft) {
    // Bokeh: an even disc with a soft rim, no hot centre.
    gradient.addColorStop(0, `rgba(${r},${g},${b},0.55)`);
    gradient.addColorStop(0.62, `rgba(${r},${g},${b},0.42)`);
    gradient.addColorStop(0.8, `rgba(${r},${g},${b},0.16)`);
    gradient.addColorStop(1, `rgba(${r},${g},${b},0)`);
  } else {
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(core, `rgba(${r},${g},${b},0.95)`);
    gradient.addColorStop(0.45, `rgba(${r},${g},${b},0.28)`);
    gradient.addColorStop(1, `rgba(${r},${g},${b},0)`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  return canvas;
}

const DEPTHS = [
  // share of lights, size px (at 1080p), rise px/s, alpha, sprite
  { share: 0.2, size: [34, 96], speed: [16, 34], alpha: [0.34, 0.58], soft: true },
  { share: 0.4, size: [10, 24], speed: [34, 70], alpha: [0.65, 1], soft: false },
  { share: 0.4, size: [4, 9], speed: [60, 125], alpha: [0.8, 1], soft: false },
];

const rand = (min, max) => min + Math.random() * (max - min);

// Streak colour by height (0 = top of the screen): red → orange → gold → sky → blue.
const STREAK_STOPS = [
  [0, [255, 52, 30]],
  [0.28, [255, 128, 28]],
  [0.48, [255, 200, 60]],
  [0.66, [80, 175, 255]],
  [1, [28, 98, 255]],
];

export function streakColorAt(fraction) {
  const f = Math.min(1, Math.max(0, fraction));
  for (let i = 1; i < STREAK_STOPS.length; i++) {
    const [at, to] = STREAK_STOPS[i];
    if (f <= at) {
      const [from, start] = STREAK_STOPS[i - 1];
      const t = (f - from) / (at - from || 1);
      return start.map((value, c) => Math.round(value + (to[c] - value) * t));
    }
  }
  return STREAK_STOPS[STREAK_STOPS.length - 1][1];
}

export class RisingLights {
  constructor(canvas, { colors = RISING_LIGHT_COLORS, density = 1 } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    if (!this.ctx) throw new Error("2D canvas unavailable");
    this.colors = colors;
    this.density = density;
    this.lights = [];
    this.streaks = [];
    this.style = "both";
    this.running = false;
    this.paused = false;
    this.enabled = false;
    this.frame = null;
    this.last = 0;
    this.width = 0;
    this.height = 0;
    this.scale = 1;
    this.sprites = colors.map((color) => ({ glow: glowSprite(color), soft: glowSprite(color, { soft: true }) }));
    this.reducedMotion = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.tick = this.tick.bind(this);
    this.resize = this.resize.bind(this);
    this.onVisibility = this.onVisibility.bind(this);
    window.addEventListener("resize", this.resize);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.round(rect.width || window.innerWidth);
    const height = Math.round(rect.height || window.innerHeight);
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const resized = Math.abs(width - this.width) > 2 || Math.abs(height - this.height) > 2;
    this.width = width;
    this.height = height;
    this.scale = height / 1080;
    if (resized || (!this.lights.length && !this.streaks.length)) this.seed();
    if (!this.running) this.draw(0);
  }

  showsLights() {
    return this.style === "lights" || this.style === "both";
  }

  showsStreaks() {
    return this.style === "streaks" || this.style === "both";
  }

  seed() {
    // With both styles on, the lights thin out so the pair is no busier than either alone.
    const lightShare = this.style === "both" ? 0.6 : 1;
    const count = this.showsLights() ? Math.round(Math.min(380, (this.width * this.height) / 5500) * this.density * lightShare) : 0;
    this.lights = [];
    for (let i = 0; i < count; i++) this.lights.push(this.spawn(true));
    // About one streak per 9 px of width: roughly a third of the reference's wall of light.
    const streakCount = this.showsStreaks() ? Math.round(Math.min(230, this.width / 9) * this.density) : 0;
    this.streaks = [];
    for (let i = 0; i < streakCount; i++) this.streaks.push(this.spawnStreak(true));
  }

  spawnStreak(anywhere = false) {
    const near = Math.random() < 0.2;   // a few longer, brighter streaks in front
    const length = (near ? rand(220, 460) : rand(70, 260)) * this.scale;
    return {
      x: Math.random() * this.width,
      y: anywhere ? Math.random() * (this.height + length) : this.height + rand(0, 200) * this.scale,
      length,
      speed: (near ? rand(150, 260) : rand(70, 170)) * this.scale,
      width: Math.max(1, (near ? rand(2.2, 3.4) : rand(1.1, 2.2)) * this.scale),
      alpha: near ? rand(0.75, 0.95) : rand(0.45, 0.75),
      head: Math.random() < 0.6,
      headSize: Math.max(1.6, rand(2.2, 4.4) * this.scale),
      twinkle: rand(1.5, 4),
      phase: Math.random() * Math.PI * 2,
    };
  }

  /** "lights", "streaks", "both" or "off"; anything else is treated as "both". */
  setStyle(style) {
    const next = ["lights", "streaks", "both", "off"].includes(style) ? style : "both";
    if (next === this.style) return;
    this.style = next;
    this.seed();
    if (!this.running) this.draw(this.time || 0);
  }

  spawn(anywhere = false) {
    const roll = Math.random();
    let acc = 0;
    const depth = DEPTHS.find((item) => (acc += item.share) >= roll) || DEPTHS[DEPTHS.length - 1];
    const size = rand(...depth.size) * this.scale;
    const color = Math.floor(Math.random() * this.colors.length);
    return {
      x: Math.random() * this.width,
      y: anywhere ? Math.random() * this.height : this.height + size,
      size,
      speed: rand(...depth.speed) * this.scale,
      alpha: rand(...depth.alpha),
      soft: depth.soft,
      sprite: depth.soft ? this.sprites[color].soft : this.sprites[color].glow,
      color: this.colors[color],
      swayAmp: rand(6, 26) * this.scale,
      swayFreq: rand(0.15, 0.5),
      phase: Math.random() * Math.PI * 2,
      baseX: 0,
      twinkle: rand(1.2, 3.4),
      // Only the small front sparks glint, and only now and then.
      glint: !depth.soft && size < 9 * this.scale && Math.random() < 0.6,
      glintPeriod: rand(1.8, 4.5),
      glintOffset: Math.random() * 6,
    };
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.canvas.classList.toggle("is-active", this.enabled);
    if (this.enabled) this.start();
    else this.stop();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) this.stop();
    else this.start();
  }

  onVisibility() {
    if (document.hidden) this.stop();
    else this.start();
  }

  start() {
    if (!this.enabled || this.running || this.paused || document.hidden) return;
    if (this.reducedMotion) {
      this.draw(0);
      return;
    }
    this.running = true;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  tick(now) {
    if (!this.running) return;
    const dt = Math.min(MAX_DT, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.time = (this.time || 0) + dt;
    for (let i = 0; i < this.lights.length; i++) {
      const light = this.lights[i];
      light.y -= light.speed * dt;
      if (light.y < -light.size * 2) this.lights[i] = this.spawn(false);
    }
    for (let i = 0; i < this.streaks.length; i++) {
      const streak = this.streaks[i];
      streak.y -= streak.speed * dt;
      if (streak.y + streak.length < 0) this.streaks[i] = this.spawnStreak(false);
    }
    this.draw(this.time);
    this.frame = requestAnimationFrame(this.tick);
  }

  draw(time) {
    const { ctx, width, height } = this;
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = "lighter";
    for (const streak of this.streaks) this.drawStreak(streak, time);
    for (const light of this.lights) {
      const x = light.x + Math.sin(time * light.swayFreq * Math.PI * 2 + light.phase) * light.swayAmp;
      // Fade in off the floor and out as the lights near the top.
      const rise = 1 - light.y / height;
      const edge = Math.min(1, Math.max(0, light.y / (height * 0.06)));
      const fade = Math.min(1, Math.max(0, rise / 0.12)) * Math.min(1, Math.max(0, (1 - rise) / 0.3 + 0.15)) * edge;
      const shimmer = light.soft ? 1 : 0.72 + 0.28 * Math.sin(time * light.twinkle * Math.PI * 2 + light.phase);
      const alpha = light.alpha * fade * shimmer;
      if (alpha <= 0.01) continue;
      const d = light.size * 2;
      ctx.globalAlpha = alpha;
      ctx.drawImage(light.sprite, x - d / 2, light.y - d / 2, d, d);
      if (light.glint) this.drawGlint(light, x, time, alpha);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  drawStreak(streak, time) {
    const { ctx, height } = this;
    const top = streak.y;
    const bottom = streak.y + streak.length;
    if (bottom < 0 || top > height) return;
    const [r, g, b] = streakColorAt(top / height);
    const [r2, g2, b2] = streakColorAt(bottom / height);
    const shimmer = 0.8 + 0.2 * Math.sin(time * streak.twinkle * Math.PI * 2 + streak.phase);
    // Fade in as a streak clears the floor so none pops into view.
    const enter = Math.min(1, Math.max(0, (height - top) / (height * 0.12)));
    const alpha = streak.alpha * shimmer * enter;
    if (alpha <= 0.01) return;
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, `rgba(${Math.min(255, r + 60)},${Math.min(255, g + 60)},${Math.min(255, b + 60)},${alpha})`);
    gradient.addColorStop(0.25, `rgba(${r},${g},${b},${alpha * 0.75})`);
    gradient.addColorStop(1, `rgba(${r2},${g2},${b2},0)`);
    ctx.fillStyle = gradient;
    // A soft halo three times as wide under the bright core, like the reference's glow.
    const halo = streak.width * 3;
    ctx.globalAlpha = 0.3;
    ctx.fillRect(streak.x - halo / 2, top, halo, streak.length);
    ctx.globalAlpha = 1;
    ctx.fillRect(streak.x - streak.width / 2, top, streak.width, streak.length);
    if (streak.head) {
      const d = streak.headSize * 4;
      ctx.globalAlpha = Math.min(1, alpha * 1.3);
      ctx.drawImage(this.headSprite(), streak.x - d / 2, top - d / 2, d, d);
    }
  }

  headSprite() {
    if (!this.streakHead) this.streakHead = glowSprite("#FFD84A", { core: 0.3 });
    return this.streakHead;
  }

  /** A brief four-point star flash, peaking for ~0.35 s once per glint period. */
  drawGlint(light, x, time, alpha) {
    const t = ((time + light.glintOffset) % light.glintPeriod) / light.glintPeriod;
    const flash = t < 0.08 ? Math.sin((t / 0.08) * Math.PI) : 0;
    if (flash <= 0.02) return;
    const { ctx } = this;
    const reach = light.size * (3 + 5 * flash);
    const { r, g, b } = hexToRgb(light.color);
    ctx.globalAlpha = Math.min(1, alpha * 1.4) * flash;
    ctx.strokeStyle = `rgba(${Math.min(255, r + 120)},${Math.min(255, g + 120)},${Math.min(255, b + 120)},1)`;
    ctx.lineWidth = Math.max(0.8, light.size * 0.22);
    ctx.beginPath();
    ctx.moveTo(x - reach, light.y);
    ctx.lineTo(x + reach, light.y);
    ctx.moveTo(x, light.y - reach);
    ctx.lineTo(x, light.y + reach);
    ctx.stroke();
  }

  destroy() {
    this.stop();
    window.removeEventListener("resize", this.resize);
    document.removeEventListener("visibilitychange", this.onVisibility);
  }
}
