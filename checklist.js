// checklist.js — a printable shoot list: components that still need images or
// a video taken.
//
//   npm run checklist     write checklist.html and open it (print / save as PDF)
//
//   --folder <root>   assets root (default: the real Component_assets tree)
//   --out <dir>       output folder (default: <root>/../component_status)
//   --no-open         write the page but don't open it
//
// A component is listed when:
//   images — nothing in original/, bg_removed/ or final/ yet
//   video  — it needs a video (lib/scripts_config.js: exercises yes, others no,
//            overridden by "video" in the folder's scripts.json) and there is no
//            video in original/, bg_removed/ or final/ yet
// Shot-but-unfinished work (bg removal, editing, captions, audio) is left off:
// this is the sheet for the camera, `npm run status` covers the rest.
//
// The Notes column is editable in the browser. Notes are kept in that
// browser's localStorage (keyed by component path) so closing the tab doesn't
// lose them; "Clear notes" empties them. They are never written to disk.
//
// Safety: the only write is checklist.html in --out. Nothing under the asset
// root is ever written.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

import { DEFAULT_ROOT, parseArgs } from "./lib/args.js";
import { scanTree } from "./lib/status.js";
import { folderNameToLabel } from "./lib/domains.js";
import { videoRequired } from "./lib/scripts_config.js";

const args = parseArgs(process.argv.slice(2));
const ROOT_DIR = path.resolve(args.value("--folder") ?? DEFAULT_ROOT);
const OUT_DIR = args.value("--out") ?? path.join(path.dirname(ROOT_DIR), "component_status");
const NO_OPEN = args.has("--no-open");

if (!fs.existsSync(ROOT_DIR) || !fs.statSync(ROOT_DIR).isDirectory()) {
  console.error(`Assets root not found: ${ROOT_DIR}`);
  process.exit(1);
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const count = (sub, kind) => sub?.[kind].length ?? 0;
const label = (v) => String(v).replace(/_/g, " ");

const DOMAIN_ORDER = ["exercise", "splint", "education", "soft_tissue"];
const DOMAIN_TITLES = { exercise: "Exercise", splint: "Splint", education: "Education", soft_tissue: "Soft tissue" };

const data = scanTree(ROOT_DIR);

const items = [];
for (const { rec } of data.rows) {
  const s = rec.subdirs;
  const images = count(s.original, "images") + count(s.bgRemoved, "images") + count(s.final, "images") === 0;
  const video =
    videoRequired(rec) && count(s.original, "videos") + count(s.bgRemoved, "videos") + count(s.final, "videos") === 0;
  if (!images && !video) continue;
  const title = String(rec.meta.data?.title_hpc ?? "").trim() || folderNameToLabel(rec.name);
  const group = Object.values(rec.levels).filter((v) => v !== null && v !== undefined).map(label).join(" · ");
  items.push({ rec, title, group, images, video });
}

items.sort(
  (a, b) =>
    DOMAIN_ORDER.indexOf(a.rec.domain) - DOMAIN_ORDER.indexOf(b.rec.domain) ||
    a.group.localeCompare(b.group) ||
    a.title.localeCompare(b.title),
);

const totals = { images: items.filter((i) => i.images).length, video: items.filter((i) => i.video).length };

function renderGroups() {
  if (items.length === 0) return `<p class="empty">Nothing left to shoot.</p>`;
  const out = [];
  let domain = null;
  let group = null;
  const close = () => group !== null && out.push("</tbody></table></section>");
  for (const i of items) {
    if (i.rec.domain !== domain) {
      close();
      group = null;
      domain = i.rec.domain;
      out.push(`<h2>${esc(DOMAIN_TITLES[domain] ?? domain)}</h2>`);
    }
    if (i.group !== group) {
      close();
      group = i.group;
      out.push(
        `<section><h3>${esc(group || "—")}</h3><table><thead><tr><th class="name">Component</th>` +
          `<th class="box">Images</th><th class="box">Video</th><th class="notes">Notes</th></tr></thead><tbody>`,
      );
    }
    const box = (needed) => (needed ? `<span class="check"></span>` : `<span class="na">—</span>`);
    out.push(
      `<tr><td class="name">${esc(i.title)}</td><td class="box">${box(i.images)}</td>` +
        `<td class="box">${box(i.video)}</td>` +
        `<td class="notes" contenteditable="plaintext-only" data-key="${esc(i.rec.rel)}"></td></tr>`,
    );
  }
  close();
  return out.join("\n");
}

const date = data.scannedAt.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Shoot checklist</title>
<style>
  @page { size: letter; margin: 0.5in; }
  * { box-sizing: border-box; }
  body { margin: 0 auto; max-width: 8in; padding: 24px 16px; background: #fff; color: #111;
         font: 12px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
  header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap;
           border-bottom: 2px solid #111; padding-bottom: 6px; }
  h1 { font-size: 20px; margin: 0; }
  .meta { color: #555; }
  button { font: inherit; padding: 4px 12px; border: 1px solid #999; border-radius: 6px; background: #f4f4f4; cursor: pointer; }
  h2 { font-size: 16px; margin: 22px 0 4px; break-after: avoid; }
  h3 { font-size: 13px; margin: 12px 0 4px; color: #333; text-transform: capitalize; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th { text-align: left; font-weight: 600; font-size: 11px; color: #555; border-bottom: 1px solid #999; padding: 3px 6px; }
  td { border-bottom: 1px solid #ccc; padding: 8px 6px; vertical-align: middle; }
  tr { break-inside: avoid; }
  .name { width: 38%; }
  .box { width: 12%; text-align: center; }
  .notes { width: 38%; }
  td.name { text-transform: capitalize; }
  .check { display: inline-block; width: 14px; height: 14px; border: 1.5px solid #111; border-radius: 2px; }
  .na { color: #aaa; }
  .empty { margin-top: 24px; font-size: 14px; }
  td.notes { white-space: pre-wrap; overflow-wrap: anywhere; cursor: text; }
  td.notes:focus { outline: 2px solid #2563eb; outline-offset: -2px; background: #f5f8ff; }
  .tools { display: flex; gap: 8px; }
  @media print { body { padding: 0; max-width: none; } .noprint { display: none; } td.notes:focus { outline: none; background: none; } }
</style>
</head>
<body>
<header>
  <h1>Shoot checklist</h1>
  <span class="meta">${esc(date)} · ${items.length} components · ${totals.images} need images · ${totals.video} need video</span>
  <span class="tools noprint">
    <button onclick="window.print()">Print / Save as PDF</button>
    <button id="clear">Clear notes</button>
  </span>
</header>
${renderGroups()}
<script>
  // Notes are for this printout only: kept in this browser's localStorage so a
  // closed tab doesn't lose them, never written anywhere else.
  const PREFIX = "checklist-notes:";
  const store = {
    get(k) { try { return localStorage.getItem(PREFIX + k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(PREFIX + k, v); } catch {} },
  };
  const cells = document.querySelectorAll("td.notes[data-key]");
  for (const td of cells) {
    // Text written into the page is the starting point; what you typed wins.
    const saved = store.get(td.dataset.key);
    if (saved !== null) td.textContent = saved;
    td.addEventListener("input", () => store.set(td.dataset.key, td.textContent));
  }
  document.getElementById("clear").addEventListener("click", () => {
    if (!confirm("Clear all notes on this checklist?")) return;
    for (const td of cells) { td.textContent = ""; store.set(td.dataset.key, ""); }
  });
</script>
</body>
</html>
`;

fs.mkdirSync(OUT_DIR, { recursive: true });
const outFile = path.join(OUT_DIR, "checklist.html");
fs.writeFileSync(outFile, html);
console.log(`Wrote ${outFile}`);
console.log(`${items.length} components: ${totals.images} need images, ${totals.video} need video`);
for (const r of data.rows) for (const i of r.issues) if (i.startsWith("scripts.json")) console.warn(`  ${r.rec.rel}: ${i}`);
if (!NO_OPEN) spawn("open", [outFile], { stdio: "ignore", detached: true }).unref();
