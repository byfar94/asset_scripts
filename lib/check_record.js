// The visible "reviewed" marker: audio/<name>_check_ok.txt.
//
// `audio:fix` writes it when you finish reviewing a component (every
// suggestion answered y or s, or nothing flagged). `audio:go` treats a matching
// marker as approval and skips the check, then deletes the marker once that
// component's mp3 is saved — so a marker you can see means "reviewed, not yet
// voiced". The marker stores a fingerprint of the text; editing the summary
// afterwards breaks the match and the text is checked again.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { splitLines } from "./speech.js";

export function markerPath(audioDir, name) {
  return path.join(audioDir, `${name}_check_ok.txt`);
}

export function textHash(text) {
  return crypto.createHash("sha256").update(splitLines(text).join("\n")).digest("hex");
}

export function isApproved(audioDir, name, text) {
  try {
    const m = fs.readFileSync(markerPath(audioDir, name), "utf8").match(/^fingerprint: ([0-9a-f]{64})$/m);
    return Boolean(m) && m[1] === textHash(text);
  } catch {
    return false;
  }
}

/** decisions: [{ issue, answer: "applied" | "skipped" }] */
export function writeMarker(audioDir, name, text, decisions) {
  fs.mkdirSync(audioDir, { recursive: true });
  const lines = [
    `Reviewed by audio:fix on ${new Date().toLocaleString()}.`,
    `Temporary: audio:go deletes this file after voicing ${name}.`,
    `Editing the text after review means it will be checked again.`,
    ``,
    ...(decisions.length === 0
      ? [`No issues found.`]
      : decisions.map(
          ({ issue, answer }) =>
            `line ${issue.line}: "${issue.original}" -> "${issue.suggestion}" (${issue.reason}) — ${answer}`,
        )),
    ``,
    `fingerprint: ${textHash(text)}`,
    ``,
  ];
  fs.writeFileSync(markerPath(audioDir, name), lines.join("\n"));
}

export function removeMarker(audioDir, name) {
  fs.rmSync(markerPath(audioDir, name), { force: true });
}
