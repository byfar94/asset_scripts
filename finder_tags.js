// finder_tags.js — colour component folders in Finder from component_status's
// own check, so "done" can be seen at a glance.
//
//   npm run tags:dry   show what would change, write nothing
//   npm run tags       apply the changes
//
// Rules (only Green and Yellow are ever managed):
//   Green   added to a component whose seed status is `complete`,
//           removed from one that is not complete.
//           Never added to a folder tagged Red: Red is set by hand and means
//           "needs redo"; this script never adds or removes Red.
//   Yellow  added to every `.skip` file or folder (parked items). Never removed.
//   Every other tag is kept as it is.
//
//   --folder <root>   assets root (default: the real Component_assets tree)
//
// Safety: the only change under the asset root is the Finder tag list of the
// folders/files named in the report (an extended attribute). File contents and
// file dates are untouched, but macOS bumps a tagged FOLDER's own modified date.
// Writes report-<ts>.md into the cwd.

import fs from "node:fs";
import path from "node:path";

import { DEFAULT_ROOT, parseArgs } from "./lib/args.js";
import { writeReportFile, section } from "./lib/report.js";
import { scanTree, cellState } from "./lib/status.js";
import { readTags, writeTags } from "./lib/finder_tags.js";

const args = parseArgs(process.argv.slice(2));
const ROOT_DIR = args.value("--folder") ?? DEFAULT_ROOT;
const DRY_RUN = args.has("--dry-run");

if (!fs.existsSync(ROOT_DIR) || !fs.statSync(ROOT_DIR).isDirectory()) {
  console.error(`Assets root not found: ${ROOT_DIR}`);
  process.exit(1);
}

const data = scanTree(ROOT_DIR);
const components = data.rows.map((r) => ({ abs: r.rec.dir, rel: r.rec.rel, state: cellState(r.seed), seed: r.seed }));
const skipped = data.notes.skipped.map((rel) => ({ abs: path.join(ROOT_DIR, rel), rel }));

const current = readTags([...components.map((c) => c.abs), ...skipped.map((s) => s.abs)]);

const changes = []; // { abs, rel, before, after, why }
const redHeld = [];
for (const c of components) {
  const before = current[c.abs] ?? [];
  let after = before.slice();
  const hasGreen = before.includes("Green");
  const hasRed = before.includes("Red");
  if (c.state === "complete" && !hasGreen) {
    if (hasRed) redHeld.push(`- ${c.rel}`);
    else {
      after.push("Green");
      changes.push({ ...c, before, after, why: "+Green (complete)" });
    }
  } else if (c.state !== "complete" && hasGreen) {
    after = after.filter((t) => t !== "Green");
    changes.push({ ...c, before, after, why: `−Green (${c.seed})` });
  }
}
for (const s of skipped) {
  const before = current[s.abs] ?? [];
  if (!before.includes("Yellow")) changes.push({ ...s, before, after: [...before, "Yellow"], why: "+Yellow (.skip)" });
}

const fmt = (t) => (t.length ? t.join(", ") : "none");
const lines = changes.map((c) => `- ${c.rel} — ${c.why}  [${fmt(c.before)} → ${fmt(c.after)}]`);

let failed = [];
if (!DRY_RUN && changes.length) {
  const res = writeTags(changes.map((c) => ({ path: c.abs, tags: c.after })));
  failed = changes.filter((c) => res[c.abs] !== true).map((c) => `- ${c.rel}`);
}

const counts = { complete: components.filter((c) => c.state === "complete").length, total: components.length };
console.log(`Finder tags${DRY_RUN ? "  (dry run — nothing changed)" : ""}`);
console.log(`Root: ${ROOT_DIR}`);
console.log(`Components complete: ${counts.complete} of ${counts.total}; .skip items: ${skipped.length}`);
console.log("");
console.log(`${DRY_RUN ? "Would change" : "Changed"} (${changes.length - failed.length}):`);
for (const l of lines) console.log(`  ${l.slice(2)}`);
if (redHeld.length) {
  console.log("");
  console.log(`Complete but tagged Red, left as is (${redHeld.length}):`);
  for (const l of redHeld) console.log(`  ${l.slice(2)}`);
}
if (failed.length) {
  console.log("");
  console.log(`Failed to write (${failed.length}):`);
  for (const l of failed) console.log(`  ${l.slice(2)}`);
}

writeReportFile([
  `# Finder tags${DRY_RUN ? " (dry run)" : ""}`,
  ``,
  `**Root:** ${ROOT_DIR}`,
  `**Components complete:** ${counts.complete} of ${counts.total} · **.skip items:** ${skipped.length}`,
  ``,
  ...section(DRY_RUN ? "Would change" : "Changed", lines),
  ...section("Complete but tagged Red (left as is)", redHeld),
  ...section("Failed to write", failed),
]);
if (failed.length) process.exitCode = 1;
