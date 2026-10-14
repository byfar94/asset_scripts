// Encode each component's master video into a web-ready copy (hthp issue 18).
//
// The master lives in <leaf>/final/ and is never modified. The web copy is
// written to <leaf>/web/<same stem>.mp4 — that folder holds videos only, and it
// is the only place the hthp seeder takes a video from. Settings live in
// lib/video_preset.js (libx264 slow, CRF 22, short side <= 720, yuv420p, AAC
// 96k or no audio when the source is silent, metadata stripped, +faststart).
//
//   node video_encoder.js --dry-run          list what would be encoded
//   node video_encoder.js                    encode every master with no web/ copy
//   node video_encoder.js --limit 3          encode the first 3 (spot-check)
//   node video_encoder.js --only <substr>    only paths containing <substr>
//   node video_encoder.js --crf 20           quality (default 22; lower = bigger)
//   node video_encoder.js --force            also re-encode stale and existing web/ copies
//   node video_encoder.js --folder <path>    assets root (test on a copy)
//
// Writes under the asset tree: only new files inside web/ folders (and the
// web/ folder itself). Never deletes. Without --force an existing web/ video is
// left alone even when it is older than its master — that case is reported as
// "stale" so you can decide.

import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DEFAULT_ROOT, parseArgs } from "./lib/args.js";
import { collectLeaves, findSubdir, listUsableFiles, extIn, VIDEO_EXTS } from "./lib/tree.js";
import { writeReportFile, section } from "./lib/report.js";
import { DOMAIN_CONFIGS } from "./lib/domains.js";
import { WEB_VIDEO_PRESET, ffmpegArgs, describePreset } from "./lib/video_preset.js";

const execFileAsync = promisify(execFile);

const WEB_DIR = "web";
const HDR_TRANSFERS = new Set(["arib-std-b67", "smpte2084"]);
const BIG = 64 * 1024 * 1024; // ffmpeg/ffprobe stderr can be long

const cli = parseArgs(process.argv.slice(2));
const ROOT_DIR = path.resolve(cli.value("--folder") ?? DEFAULT_ROOT);
const DRY_RUN = cli.has("--dry-run");
const FORCE = cli.has("--force");
const LIMIT = cli.value("--limit") ? Number(cli.value("--limit")) : Infinity;
const ONLY = cli.value("--only");
const CRF = cli.value("--crf") ? Number(cli.value("--crf")) : WEB_VIDEO_PRESET.crf;

const report = {
  encoded: [],
  planned: [],
  existing: [],
  stale: [],
  notes: [],
  errors: [],
};

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1);
const pct = (before, after) => `${Math.round((1 - after / before) * 100)}%`;

async function checkTools() {
  for (const tool of ["ffmpeg", "ffprobe"]) {
    try {
      await execFileAsync(tool, ["-version"]);
    } catch {
      throw new Error(`${tool} not found on PATH (brew install ffmpeg)`);
    }
  }
}

// One entry per master video in a final/ folder, with what web/ already holds.
function findVideos() {
  // Domain folders only (same walk as audio_generator.js): old_asset_storage/,
  // misc_assets/ etc. are never seeded, so there is nothing to gain there.
  const leaves = [];
  for (const domainKey of Object.keys(DOMAIN_CONFIGS)) {
    const domainDir = path.join(ROOT_DIR, domainKey);
    if (fs.existsSync(domainDir)) collectLeaves(domainDir, leaves);
  }
  const videos = [];
  for (const leaf of leaves.sort()) {
    const finalDir = findSubdir(leaf, "final");
    if (!finalDir) continue;
    const webDir = findSubdir(leaf, WEB_DIR) ?? path.join(leaf, WEB_DIR);
    const webVideos = listUsableFiles(webDir).filter((f) => extIn(f, VIDEO_EXTS));
    for (const name of listUsableFiles(finalDir).sort()) {
      if (!extIn(name, VIDEO_EXTS)) continue;
      const src = path.join(finalDir, name);
      const rel = path.relative(ROOT_DIR, src);
      if (ONLY && !rel.toLowerCase().includes(ONLY.toLowerCase())) continue;
      const relLeaf = path.relative(ROOT_DIR, leaf);
      videos.push({
        domain: relLeaf.split(path.sep)[0],
        src,
        rel,
        dest: path.join(webDir, `${path.parse(name).name}.${WEB_VIDEO_PRESET.container}`),
        destRel: path.relative(ROOT_DIR, path.join(webDir, `${path.parse(name).name}.${WEB_VIDEO_PRESET.container}`)),
        webVideos,
      });
    }
  }
  return videos;
}

async function probe(file) {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", file],
    { maxBuffer: BIG },
  );
  const info = JSON.parse(stdout);
  const v = info.streams.find((s) => s.codec_type === "video");
  const audio = info.streams.filter((s) => s.codec_type === "audio");
  return {
    width: v?.width,
    height: v?.height,
    codec: v?.codec_name,
    transfer: v?.color_transfer,
    hasAudio: audio.length > 0,
    duration: Number(info.format?.duration ?? 0),
  };
}

// Loudest sample of the first audio track in dB, or -Infinity when fully silent.
async function maxVolume(file) {
  const { stderr } = await execFileAsync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", file, "-map", "0:a:0", "-af", "volumedetect", "-f", "null", "-"],
    { maxBuffer: BIG },
  );
  const m = stderr.match(/max_volume:\s*(-?inf|-?[\d.]+) dB/);
  if (!m) return null;
  return m[1].endsWith("inf") ? -Infinity : Number(m[1]);
}

async function encode(item, keepAudio) {
  fs.mkdirSync(path.dirname(item.dest), { recursive: true });
  // Encode to a `__`-prefixed temp name (ignored by every script here and by
  // the seeder's listUsableFiles) and only rename into place once ffmpeg has
  // finished, so a crash or Ctrl-C never leaves a truncated video in web/.
  // Not a dot prefix: on this Mac something marks dot-files with the Finder
  // "hidden" flag asynchronously, and the flag survived the rename on most of
  // the first full run — the files were there but invisible in Finder. The
  // rename replaces an existing web/ copy only under --force, which is the
  // one overwrite this script ever does. Keeps the .mp4 extension so ffmpeg
  // can pick the muxer from the name.
  const tmp = path.join(path.dirname(item.dest), `__${path.parse(item.dest).name}.partial.${WEB_VIDEO_PRESET.container}`);
  const args = ffmpegArgs({ input: item.src, output: tmp, keepAudio, crf: CRF });
  try {
    await execFileAsync("ffmpeg", args, { maxBuffer: BIG });
    if (fs.existsSync(item.dest) && !FORCE) {
      throw new Error(`appeared during encode, left alone: ${item.destRel}`);
    }
    fs.renameSync(tmp, item.dest);
    // Belt and braces for the Finder flag described above: a hidden web/ video
    // is exactly what a therapist checking the folder would miss.
    await execFileAsync("chflags", ["nohidden", item.dest]);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// What web/ already holds for this master: "none", "current", "stale" (older
// than the master) or "multiple". Compared by mtime: a master re-exported after
// its web copy was made is newer, and that copy no longer represents it.
function webState(item) {
  if (item.webVideos.length > 1) return "multiple";
  if (!fs.existsSync(item.dest)) return item.webVideos.length === 0 ? "none" : "other";
  const masterMtime = fs.statSync(item.src).mtimeMs;
  const webMtime = fs.statSync(item.dest).mtimeMs;
  return webMtime >= masterMtime ? "current" : "stale";
}

async function processVideo(item, index, total) {
  const tag = `[${index + 1}/${total}] ${item.rel}`;
  const state = webState(item);

  if (state === "multiple") {
    report.errors.push({ ...item, reason: `${item.webVideos.length} videos in web/ (${item.webVideos.join(", ")}) — keep exactly one` });
    console.log(`${tag} — ${item.webVideos.length} videos in web/, skipping`);
    return false;
  }
  if (state === "other") {
    report.errors.push({ ...item, reason: `web/ holds ${item.webVideos[0]}, which is not this master's web copy (${path.basename(item.dest)})` });
    console.log(`${tag} — web/ holds a differently named video, skipping`);
    return false;
  }
  if (state === "current" && !FORCE) {
    console.log(`${tag} — already encoded, skipping`);
    report.existing.push(item);
    return false;
  }
  if (state === "stale" && !FORCE) {
    console.log(`${tag} — web/ copy is older than the master, skipping (use --force)`);
    report.stale.push(item);
    return false;
  }

  const before = fs.statSync(item.src).size;
  const info = await probe(item.src);
  const res = `${info.width}x${info.height} ${info.codec}`;
  if (info.transfer && HDR_TRANSFERS.has(info.transfer)) {
    report.notes.push({ ...item, reason: `HDR source (${info.transfer}); check colors after encode` });
  }

  let keepAudio = info.hasAudio;
  let audioNote = info.hasAudio ? "audio" : "no audio track";
  if (info.hasAudio) {
    const peak = await maxVolume(item.src);
    if (peak !== null && peak <= WEB_VIDEO_PRESET.silentMaxDb) {
      keepAudio = false;
      audioNote = `silent audio dropped (peak ${peak} dB)`;
    }
  }
  const why = state === "none" ? "" : ` (${state}, --force)`;

  if (DRY_RUN) {
    console.log(`${tag} — ${mb(before)} MB, ${res}, ${audioNote}${why} -> ${item.destRel}`);
    report.planned.push({ ...item, before, res, audioNote, why });
    return true;
  }

  console.log(`${tag} — encoding ${mb(before)} MB, ${res}, ${audioNote}${why}...`);
  const started = Date.now();
  await encode(item, keepAudio);
  const after = fs.statSync(item.dest).size;
  const secs = Math.round((Date.now() - started) / 1000);
  console.log(`    ${mb(before)} MB -> ${mb(after)} MB (${pct(before, after)} smaller, ${secs}s) -> ${item.destRel}`);
  if (after >= before) report.notes.push({ ...item, reason: "web copy is not smaller than the master" });
  report.encoded.push({ ...item, before, after, res, audioNote, why });
  return true;
}

function writeReport() {
  const totalBefore = report.encoded.reduce((n, e) => n + e.before, 0);
  const totalAfter = report.encoded.reduce((n, e) => n + e.after, 0);
  const fmtFile = (e) => `- [${e.domain}] ${e.rel}`;
  const lines = [
    `# Video Encode Report`,
    ``,
    `**Run:** ${new Date().toLocaleString()}`,
    `**Mode:** ${DRY_RUN ? "dry run (nothing encoded)" : FORCE ? "encode (--force: stale and existing re-encoded)" : "encode (new only)"}`,
    `**Assets root:** ${ROOT_DIR}`,
    `**Output:** <component>/${WEB_DIR}/<stem>.${WEB_VIDEO_PRESET.container} next to each master in final/`,
    `**Settings:** ${describePreset(CRF)}`,
    ``,
  ];
  if (report.encoded.length > 0) {
    lines.push(
      `**Total:** ${mb(totalBefore)} MB -> ${mb(totalAfter)} MB (${pct(totalBefore, totalAfter)} smaller)`,
      ``,
    );
  }
  lines.push(
    ...section(
      "Encoded",
      report.encoded.map(
        (e) => `${fmtFile(e)} — ${mb(e.before)} MB -> ${mb(e.after)} MB (${pct(e.before, e.after)}), ${e.res}, ${e.audioNote}${e.why}`,
      ),
      report.encoded.length > 0 ? ["Masters in final/ are untouched."] : [],
    ),
    ...(DRY_RUN
      ? section("Would encode", report.planned.map((e) => `${fmtFile(e)} — ${mb(e.before)} MB, ${e.res}, ${e.audioNote}${e.why}`))
      : []),
    ...section("Already encoded (skipped)", report.existing.map(fmtFile)),
    ...section(
      "Stale (web/ copy older than its master; re-run with --force)",
      report.stale.map(fmtFile),
    ),
    ...section("Check these", report.notes.map((e) => `${fmtFile(e)} — ${e.reason}`)),
    ...section("Errors", report.errors.map((e) => `${fmtFile(e)} — ${e.reason}`)),
  );
  writeReportFile(lines);
}

async function main() {
  if (!Number.isFinite(CRF) || CRF < 0 || CRF > 51) throw new Error(`--crf must be 0-51, got ${cli.value("--crf")}`);
  if (!(LIMIT > 0)) throw new Error(`--limit must be a positive number, got ${cli.value("--limit")}`);
  if (!fs.existsSync(ROOT_DIR)) throw new Error(`assets root not found: ${ROOT_DIR}`);
  await checkTools();

  const videos = findVideos();
  console.log(`Found ${videos.length} master video(s) in final/ folders under ${ROOT_DIR}`);
  console.log(`Output: <component>/${WEB_DIR}/${DRY_RUN ? " (dry run)" : FORCE ? " (--force)" : ""}`);
  console.log(`Settings: ${describePreset(CRF)}`);
  console.log("");

  let done = 0;
  for (let i = 0; i < videos.length && done < LIMIT; i++) {
    try {
      if (await processVideo(videos[i], i, videos.length)) done++;
    } catch (err) {
      const reason = (err.stderr || err.message || String(err)).trim().split("\n").slice(-3).join(" ");
      console.error(`    error: ${reason}`);
      report.errors.push({ ...videos[i], reason });
    }
  }

  console.log("");
  console.log("Summary:");
  if (DRY_RUN) console.log(`  Would encode:     ${report.planned.length}`);
  else console.log(`  Encoded:          ${report.encoded.length}`);
  console.log(`  Already encoded:  ${report.existing.length}`);
  console.log(`  Stale (--force):  ${report.stale.length}`);
  console.log(`  Check these:      ${report.notes.length}`);
  console.log(`  Errors:           ${report.errors.length}`);
  writeReport();
}

main().catch((err) => {
  console.error("Fatal error:", err.message ?? err);
  process.exit(1);
});
