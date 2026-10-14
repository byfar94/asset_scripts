// Per-component settings for these scripts only: an optional scripts.json in a
// component folder, next to meta.json. The seeder never reads it, so nothing
// here ends up in the database. Read-only.
//
//   { "video": false }   this component never gets a video
//   { "video": true }    this component needs one (non-exercise domains)
//
// No scripts.json, or no key, means the default below.

import fs from "node:fs";
import path from "node:path";

export const SCRIPTS_FILE = "scripts.json";

// Default when scripts.json has no "video": only exercises need a video.
const VIDEO_REQUIRED_BY_DOMAIN = { exercise: true, splint: false, education: false, soft_tissue: false };

const KNOWN_KEYS = { video: "boolean" };

/** { state: missing | ok | invalid, data, error } */
export function readScriptsConfig(leafDir) {
  const p = path.join(leafDir, SCRIPTS_FILE);
  if (!fs.existsSync(p)) return { state: "missing", data: {}, error: null };
  try {
    const data = JSON.parse(fs.readFileSync(p, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data))
      return { state: "invalid", data: {}, error: "not a JSON object" };
    return { state: "ok", data, error: null };
  } catch (err) {
    return { state: "invalid", data: {}, error: err.message };
  }
}

/** Problems worth flagging in `issues`; never blocking. */
export function scriptsConfigIssues(cfg) {
  if (cfg.state === "invalid") return [`${SCRIPTS_FILE} invalid (${cfg.error})`];
  const out = [];
  for (const [k, v] of Object.entries(cfg.data)) {
    if (!(k in KNOWN_KEYS)) out.push(`${SCRIPTS_FILE} unknown key "${k}"`);
    else if (typeof v !== KNOWN_KEYS[k]) out.push(`${SCRIPTS_FILE} "${k}" should be ${KNOWN_KEYS[k]}, got ${JSON.stringify(v)}`);
  }
  return out;
}

export function videoRequired(rec) {
  const v = rec.scripts.data.video;
  return typeof v === "boolean" ? v : (VIDEO_REQUIRED_BY_DOMAIN[rec.domain] ?? false);
}
