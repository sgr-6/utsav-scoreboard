import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");

describe("offline browser constraints", () => {
  it("does not load anything from an external origin", () => {
    expect(html).not.toContain("http://");
    expect(html).not.toContain("https://");
    expect(css).not.toMatch(/url\(\s*['"]?https?:/i);
    expect(html).not.toContain("onclick=");
  });

  it("blocks external requests with a same-origin content security policy", () => {
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("default-src 'self'");
    expect(html).toContain("connect-src 'self'");
    expect(html).toContain("script-src 'self'");
    expect(html).not.toContain("unsafe-eval");
  });
});
