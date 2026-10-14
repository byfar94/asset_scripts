// Interactive review of spelling/grammar suggestions for `audio:fix`.
// y = apply the fix, s = skip (you've seen it and it isn't an issue),
// c = cancel the whole run so you can address it yourself.
// A component's approved fixes are written only once all its suggestions are
// answered, so cancelling never leaves a half-edited file.

import fs from "node:fs";
import readline from "node:readline/promises";

let rl = null;
function prompt() {
  if (!rl) rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return rl;
}
export function closePrompt() {
  rl?.close();
  rl = null;
}

// Check line numbers count non-blank lines only (see splitLines), so map each
// to its index in the raw file before editing.
function nonBlankIndex(rawLines) {
  const map = [];
  rawLines.forEach((l, i) => {
    if (l.trim()) map.push(i);
  });
  return map;
}

/**
 * Ask about each issue. Returns { applied, skipped, failed, cancelled }.
 * Unless cancelled, `applied` fixes are saved to `filePath` when this returns.
 */
export async function reviewIssues({ rel, filePath, issues }) {
  const raw = fs.readFileSync(filePath, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const rawLines = raw.split(/\r\n|\n/);
  const idx = nonBlankIndex(rawLines);
  const result = { applied: [], skipped: [], failed: [], cancelled: false };

  console.log(`\n${rel}  (${issues.length} suggestion${issues.length === 1 ? "" : "s"})`);
  for (const issue of issues) {
    const at = idx[issue.line - 1];
    const line = at === undefined ? null : rawLines[at];
    console.log(`\n  line ${issue.line}: ${line ?? "(line not found)"}`);
    console.log(`  ${issue.reason}: "${issue.original}" → "${issue.suggestion}"`);
    if (line === null || !line.includes(issue.original)) {
      console.log("  Can't apply automatically (text not found on that line) — fix it by hand.");
      result.failed.push(issue);
      continue;
    }
    let answer = "";
    while (!["y", "s", "c"].includes(answer)) {
      answer = (await prompt().question("  [y] apply fix / [s] skip, not an issue / [c] cancel run: ")).trim().toLowerCase();
    }
    if (answer === "c") {
      result.cancelled = true;
      return result; // nothing written for this component
    }
    if (answer === "y") {
      rawLines[at] = line.replace(issue.original, issue.suggestion);
      result.applied.push(issue);
    } else {
      result.skipped.push(issue);
    }
  }
  if (result.applied.length > 0) {
    fs.writeFileSync(filePath, rawLines.join(eol));
    console.log(`  Saved ${result.applied.length} fix${result.applied.length === 1 ? "" : "es"} to ${filePath}`);
  }
  return result;
}
