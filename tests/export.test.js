import { describe, it, expect } from "vitest";
import { buildStandingsHtml } from "../src/show/export.js";

const view = {
  config: { festName: "BGS UTSAV 2026", occasion: "Founders Day", footerBrand: "ISE · SJBIT" },
  entries: [
    { id: "e1", order: 1, teamName: "Team <A>", college: "BGS <A>", eventTypeId: "folk", department: "" },
    { id: "e2", order: 2, teamName: "Team B", college: "BGSCET", eventTypeId: "folk", department: "" },
    { id: "e3", order: 3, teamName: "Team C", college: "SJBIT", eventTypeId: "folk", department: "" },
  ],
  eventTypes: [{ id: "folk", label: "Folk Dance" }],
  revealedScores: {
    e1: { total: 246 },
    e3: { total: 270 },
  },
};

describe("printable standings", () => {
  it("returns null until at least one score is revealed", () => {
    expect(buildStandingsHtml({ ...view, revealedScores: {} })).toBeNull();
  });

  it("ranks revealed entries by total and skips unrevealed ones", () => {
    const html = buildStandingsHtml(view);

    expect(html).toContain("BGS UTSAV 2026");
    expect(html).toContain("Founders Day");
    expect(html).toContain("Folk Dance");
    expect(html).not.toContain("ISE · SJBIT");
    expect(html.indexOf("SJBIT")).toBeLessThan(html.indexOf("BGS &lt;A&gt;"));
    expect(html).toContain("<th>College</th>");
    expect(html).not.toMatch(/Team/);
    expect(html).toContain("Total score");
    expect(html).not.toContain("Department");
    expect(html).toContain(">270<");
    expect(html).toContain(">246<");
    expect(html).not.toContain("BGSCET");
  });

  it("escapes markup in college names", () => {
    const html = buildStandingsHtml(view);
    expect(html).toContain("<strong>BGS &lt;A&gt;</strong>");
    expect(html).not.toContain("<strong>BGS <A></strong>");
  });
});
