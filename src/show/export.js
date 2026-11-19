/**
 * Printable standings, used by the operator panel's "Print standings (PDF)" button.
 * Zero dependencies: the operator hits Print in the opened page and saves as PDF.
 */

import { buildLeaderboard } from "./scoring.js";
import { escapeHtml } from "../util/html.js";

export function buildStandingsHtml(view) {
  const rows = buildLeaderboard(view?.revealedScores || {}, view?.entries || [], view?.eventTypes || []);
  if (!rows.length) return null;

  const festName = escapeHtml(view.config?.festName || "Standings");
  const occasion = escapeHtml(view.config?.occasion || "");

  const body = rows
    .map(
      (row, index) => `
        <tr>
          <td class="rank">${index + 1}</td>
          <td><strong>${escapeHtml(row.teamName)}</strong><div class="meta">${escapeHtml(row.eventTypeLabel)} · ${escapeHtml(row.college || "")}</div></td>
          <td class="score">${row.label}</td>
        </tr>`
    )
    .join("");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${festName} — Standings</title>
<style>
  body { font-family: Georgia, serif; margin: 40px; color: #111; }
  .print-btn { position: fixed; top: 18px; right: 18px; padding: 10px 18px; font-size: 14px; cursor: pointer; }
  h1 { margin: 0; font-size: 26px; letter-spacing: 0.04em; }
  .sub { margin: 4px 0 22px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.18em; color: #555; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 10px 8px; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: #666; }
  td.rank { width: 40px; font-weight: bold; }
  td.score { width: 90px; text-align: right; font-size: 20px; font-weight: bold; }
  .meta { font-size: 12px; color: #666; margin-top: 2px; }
  footer { margin-top: 28px; font-size: 11px; color: #777; border-top: 1px solid #ccc; padding-top: 10px; }
  @media print { body { margin: 18mm; } .print-btn { display: none; } }
</style>
</head>
<body>
  <button class="print-btn" type="button">Print / Save as PDF</button>
  <h1>${festName}</h1>
  <p class="sub">${occasion}${occasion ? " · " : ""}Standings</p>
  <table>
    <thead><tr><th>#</th><th>Team</th><th>Total score</th></tr></thead>
    <tbody>${body}</tbody>
  </table>
  <footer>Printed ${escapeHtml(new Date().toLocaleString())}</footer>
</body>
</html>`;
}
