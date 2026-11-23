/**
 * Canvas Particle System
 * Renders drifting, twinkling colored dots.
 * Performant, capped particle count, respects prefers-reduced-motion unless the
 * caller opts out (the stage screen must keep its ambient motion alive).
 */

const DEFAULT_COLORS = [
  { r: 63, g: 216, b: 255 },  // Cyan
  { r: 34, g: 224, b: 122 },  // Green
  { r: 255, g: 210, b: 63 },  // Yellow/Gold
  { r: 255, g: 107, b: 181 }, // Pink
];

function toRgb(color) {
  if (color && typeof color === "object" && "r" in color) return color;
  const hex = String(color).replace("#", "");
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  const int = parseInt(full, 16);
  if (!Number.isFinite(int)) return DEFAULT_COLORS[0];
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

export class ParticleBackground {
  constructor(canvasElement, options = {}) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext("2d");
    this.particles = [];
    this.animId = null;
    this.isRunning = false;
    this.paused = false;
    this.type = "glitter";
    this.width = 0;
    this.height = 0;
    this.density = Number.isFinite(options.density) ? Math.min(Math.max(options.density, 0), 2) : 1;

    this.colors = Array.isArray(options.colors) && options.colors.length
      ? options.colors.map(toRgb)
      : DEFAULT_COLORS;

    this.reducedMotion = !options.ignoreReducedMotion
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.handleResize = this.handleResize.bind(this);
    this.animate = this.animate.bind(this);
    this.handleVisibility = this.handleVisibility.bind(this);

    window.addEventListener("resize", this.handleResize);
    document.addEventListener("visibilitychange", this.handleVisibility);

    this.handleResize();
    this.initParticles();
  }

  setPalette(colors, density, type = "glitter") {
    if (Array.isArray(colors) && colors.length) this.colors = colors.map(toRgb);
    if (Number.isFinite(density)) this.density = Math.min(Math.max(density, 0), 2);
    this.type = type;
    this.initParticles();
    if (!this.isRunning) this.renderStaticFrame();
  }

  handleResize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;

    this.canvas.width = this.width * dpr;
    this.canvas.height = this.height * dpr;
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Re-adjust particle positions if needed
    if (this.particles.length === 0) {
      this.initParticles();
    }
  }

  initParticles() {
    const isMobile = this.width < 768;
    const count = Math.round((isMobile ? 35 : 70) * this.density); // Capped for 60fps performance
    this.particles = [];

    for (let i = 0; i < count; i++) {
      const color = this.colors[Math.floor(Math.random() * this.colors.length)];
      this.particles.push({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        radius: this.type === "chalk" ? Math.random() + 0.5 : Math.random() * 2 + 1,
        vx: (Math.random() - 0.5) * (this.type === "chalk" ? 0.08 : 0.4),
        vy: this.type === "chalk" ? -0.04 - Math.random() * 0.08 : -0.2 - Math.random() * 0.4,
        baseAlpha: this.type === "chalk" ? 0.14 + Math.random() * 0.2 : 0.2 + Math.random() * 0.6,
        alphaPhase: Math.random() * Math.PI * 2,
        twinkleSpeed: this.type === "chalk" ? 0.004 : 0.02 + Math.random() * 0.03,
        color,
      });
    }
  }

  handleVisibility() {
    if (document.hidden) {
      this.stop();
    } else {
      this.start();
    }
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) this.stop();
    else this.start();
  }

  start() {
    if (this.isRunning || this.paused || document.hidden) return;
    if (this.reducedMotion) {
      // Just render a static frame if reduced motion is requested
      this.renderStaticFrame();
      return;
    }
    this.isRunning = true;
    this.animId = requestAnimationFrame(this.animate);
  }

  stop() {
    this.isRunning = false;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  renderStaticFrame() {
    this.ctx.clearRect(0, 0, this.width, this.height);
    for (const p of this.particles) this.drawParticle(p, p.baseAlpha);
  }

  drawParticle(p, alpha) {
    this.ctx.fillStyle = `rgba(${p.color.r}, ${p.color.g}, ${p.color.b}, ${alpha})`;
    if (this.type === "neon") {
      this.ctx.fillRect(p.x - p.radius, p.y - .6, p.radius * 2, 1.2);
      this.ctx.fillRect(p.x - .6, p.y - p.radius, 1.2, p.radius * 2);
      return;
    }
    this.ctx.beginPath();
    this.ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    this.ctx.fill();
    if (p.radius > 1.8 && this.type !== "chalk") {
      this.ctx.beginPath();
      this.ctx.arc(p.x, p.y, p.radius * 2.2, 0, Math.PI * 2);
      this.ctx.fillStyle = `rgba(${p.color.r}, ${p.color.g}, ${p.color.b}, ${alpha * 0.25})`;
      this.ctx.fill();
    }
  }

  animate() {
    if (!this.isRunning) return;

    this.ctx.clearRect(0, 0, this.width, this.height);

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];

      // Update positions
      p.x += p.vx;
      p.y += p.vy;

      // Wrap around screen
      if (p.x < 0) p.x = this.width;
      if (p.x > this.width) p.x = 0;
      if (p.y < 0) p.y = this.height;
      if (p.y > this.height) p.y = 0;

      // Twinkle with sine wave
      p.alphaPhase += p.twinkleSpeed;
      const currentAlpha = Math.max(0.1, p.baseAlpha + Math.sin(p.alphaPhase) * 0.3);

      this.drawParticle(p, currentAlpha);
    }

    this.animId = requestAnimationFrame(this.animate);
  }

  destroy() {
    this.stop();
    window.removeEventListener("resize", this.handleResize);
    document.removeEventListener("visibilitychange", this.handleVisibility);
  }
}
