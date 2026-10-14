// Voice each component's summary with ElevenLabs ("Sofia") into
// audio/<name>_audio.mp3. Create-only: a component that already has an mp3 in
// audio/ is skipped, and the output is written with a fail-if-exists copy.
//
//   npm run audio:dry   scan + spelling/grammar check + preview; changes nothing
//   npm run audio:fix   go through each suggestion: y apply / s skip (not an issue) / c cancel the run
//   npm run audio:go    scan + check; if anything is flagged, list it and cancel; otherwise voice
//
//   <name>              one component folder, e.g. npm run audio:go bicep_curl
//   --only <name>       same, long form
//   --folder <root>     assets root override

import "dotenv/config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DEFAULT_ROOT, parseArgs } from "./lib/args.js";
import { DOMAIN_CONFIGS } from "./lib/domains.js";
import { isStatusLeaf } from "./lib/leaf.js";
import { collectLeaves, findSubdir, listUsableFiles, extIn, VIDEO_EXTS, AUDIO_EXTS } from "./lib/tree.js";
import { writeReportFile, section } from "./lib/report.js";
import { splitLines, applySpeechRules, charCount } from "./lib/speech.js";
import { checkLines } from "./lib/text_check.js";
import { reviewIssues, closePrompt } from "./lib/fix_prompt.js";
import { isApproved, writeMarker, removeMarker } from "./lib/check_record.js";
import { VOICE_ID, TTS_MODEL, OUTPUT_FORMAT, LINE_PAUSE_SEC, TTS_CONCURRENCY } from "./lib/audio_config.js";

const cli = parseArgs(process.argv.slice(2));
const MODES = ["--dry", "--fix", "--go"].filter((m) => cli.has(m));
if (MODES.length !== 1) {
  console.error("Choose one mode: npm run audio:dry | audio:fix | audio:go");
  process.exit(1);
}
const MODE = MODES[0].slice(2); // dry | fix | go
const ROOT = cli.value("--folder") ?? DEFAULT_ROOT;
// A component folder name can be given bare (`npm run audio:go bicep_curl`) or
// as `--only <name>`. Bare is easier: npm keeps any `--flag` for itself unless
// it comes after a lone `--`.
const VALUE_FLAGS = new Set(["--only", "--folder"]);
const BARE = cli.args.filter((a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(cli.args[i - 1]));
if (BARE.length > 1) {
  console.error(`One component at a time (got: ${BARE.join(", ")})`);
  process.exit(1);
}
const ONLY = cli.value("--only") ?? BARE[0];
const FFMPEG = "ffmpeg";

if (!process.env.ASSET_SCRIPTS_CLAUDE_API) {
  console.error("Missing ASSET_SCRIPTS_CLAUDE_API in .env (needed for the spelling/grammar check)");
  process.exit(1);
}
if (MODE === "go" && !process.env.ELEVENLABS_API_KEY) {
  console.error("Missing ELEVENLABS_API_KEY in .env");
  process.exit(1);
}
if (MODE === "fix" && !process.stdin.isTTY) {
  console.error("audio:fix asks y/n questions; run it in a terminal");
  process.exit(1);
}

const report = { ready: [], voiced: [], flagged: [], reviewed: [], skipped: [], errors: [] };
const fmtIssue = (x) => `  - line ${x.line}: "${x.original}" → "${x.suggestion}" (${x.reason})`;

// ---------- discovery ----------

function hasVideo(leaf) {
  for (const sub of ["original", "final"]) {
    const dir = findSubdir(leaf, sub);
    if (dir && listUsableFiles(dir).some((f) => extIn(f, VIDEO_EXTS))) return true;
  }
  return false;
}

// Same rule as the seeder: the first root-level .txt is the summary.
function readSummary(leaf) {
  const txt = listUsableFiles(leaf).find((f) => f.endsWith(".txt"));
  if (!txt) return null;
  return fs.readFileSync(path.join(leaf, txt), "utf8").trim();
}

function plan(leaf) {
  const name = path.basename(leaf);
  const rel = path.relative(ROOT, leaf);
  const summary = readSummary(leaf);
  if (!summary) return { skip: summary === null ? "no summary .txt" : "summary is blank", rel };
  if (!hasVideo(leaf)) return { skip: "no video in original/ or final/ (no audio needed)", rel };

  const audioDir = findSubdir(leaf, "audio");
  if (audioDir && listUsableFiles(audioDir).some((f) => extIn(f, AUDIO_EXTS))) {
    return { skip: "audio/ already has an mp3 (move it out of audio/ to re-voice)", rel };
  }

  const voiceoverPath = audioDir ? path.join(audioDir, `${name}_voiceover.txt`) : null;
  const useVoiceover = voiceoverPath && fs.existsSync(voiceoverPath);
  const sourcePath = useVoiceover
    ? voiceoverPath
    : path.join(leaf, listUsableFiles(leaf).find((f) => f.endsWith(".txt")));
  const text = fs.readFileSync(sourcePath, "utf8").trim();
  if (!text) return { skip: `${name}_voiceover.txt is blank`, rel };

  return {
    name,
    rel,
    leaf,
    audioDir: audioDir ?? path.join(leaf, "audio"),
    source: useVoiceover ? `audio/${name}_voiceover.txt` : "summary",
    sourcePath,
    lines: splitLines(text),
  };
}

// ---------- generation ----------

async function tts(text, outFile) {
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=${OUTPUT_FORMAT}`;
  // No voice_settings: Sofia's saved defaults apply.
  const body = JSON.stringify({ text, model_id: TTS_MODEL });
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
      body,
    });
    if (res.ok) {
      fs.writeFileSync(outFile, Buffer.from(await res.arrayBuffer()));
      return;
    }
    const detail = (await res.text()).slice(0, 300);
    if (res.status === 429 && attempt < 4) {
      await new Promise((r) => setTimeout(r, 2000 * attempt));
      continue;
    }
    throw new Error(`ElevenLabs ${res.status}: ${detail}`);
  }
}

async function voiceLines(lines, tmpDir) {
  const files = lines.map((_, i) => path.join(tmpDir, `line_${String(i).padStart(3, "0")}.mp3`));
  let next = 0;
  const worker = async () => {
    while (next < lines.length) {
      const i = next++;
      await tts(lines[i], files[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(TTS_CONCURRENCY, lines.length) }, worker));
  return files;
}

// clip, silence, clip, silence, ... clip → one mp3.
function joinWithPauses(files, outFile) {
  if (files.length === 1) {
    fs.copyFileSync(files[0], outFile);
    return;
  }
  const args = ["-loglevel", "error", "-y"];
  for (const f of files) args.push("-i", f);
  args.push("-f", "lavfi", "-t", String(LINE_PAUSE_SEC), "-i", "anullsrc=r=44100:cl=mono");
  const silence = files.length;
  const parts = [];
  files.forEach((_, i) => {
    parts.push(`[${i}:a]aformat=sample_rates=44100:channel_layouts=mono[a${i}]`);
  });
  const gaps = files.length - 1;
  parts.push(`[${silence}:a]asplit=${gaps}${Array.from({ length: gaps }, (_, i) => `[s${i}]`).join("")}`);
  const seq = files.map((_, i) => (i === 0 ? `[a0]` : `[s${i - 1}][a${i}]`)).join("");
  const n = files.length * 2 - 1;
  parts.push(`${seq}concat=n=${n}:v=0:a=1[out]`);
  args.push("-filter_complex", parts.join(";"), "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "128k", outFile);
  execFileSync(FFMPEG, args);
}

async function generate(p) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "audio_gen_"));
  try {
    const files = await voiceLines(p.spoken, tmpDir);
    const joined = path.join(tmpDir, "joined.mp3");
    joinWithPauses(files, joined);
    fs.mkdirSync(p.audioDir, { recursive: true });
    const outFile = path.join(p.audioDir, `${p.name}_audio.mp3`);
    fs.copyFileSync(joined, outFile, fs.constants.COPYFILE_EXCL); // never overwrite
    return outFile;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ---------- main ----------

function findTargets() {
  const leaves = [];
  for (const domainKey of Object.keys(DOMAIN_CONFIGS)) {
    const domainDir = path.join(ROOT, domainKey);
    if (fs.existsSync(domainDir)) collectLeaves(domainDir, leaves, isStatusLeaf);
  }
  if (!ONLY) return leaves;
  const hits = leaves.filter((l) => path.basename(l) === ONLY);
  if (hits.length !== 1) {
    console.error(
      hits.length === 0
        ? `No component folder named "${ONLY}" under ${ROOT}`
        : `"${ONLY}" matches ${hits.length} folders:\n${hits.map((t) => `  ${t}`).join("\n")}`,
    );
    process.exit(1);
  }
  return hits;
}

// Returns "ok" (ready to voice), "flagged", "error" or "cancel".
async function checkComponent(p) {
  const text = p.lines.join("\n");
  if (MODE === "go" && isApproved(p.audioDir, p.name, text)) return "ok"; // reviewed in audio:fix, unchanged since

  let issues;
  try {
    ({ issues } = await checkLines(p.lines));
  } catch (err) {
    report.errors.push(`- **${p.rel}** — check failed: ${err.message}`);
    return "error";
  }
  if (MODE !== "fix") {
    if (issues.length === 0) return "ok";
    report.flagged.push([`- **${p.rel}** (${p.source})`, ...issues.map(fmtIssue)].join("\n"));
    console.log(`Flagged: ${p.rel}`);
    return "flagged";
  }

  // fix mode
  if (issues.length === 0) {
    writeMarker(p.audioDir, p.name, text, []);
    return "ok";
  }
  const r = await reviewIssues({ rel: p.rel, filePath: p.sourcePath, issues });
  if (r.cancelled) return "cancel";
  report.reviewed.push(
    [
      `- **${p.rel}** (${p.source})`,
      ...r.applied.map((x) => `${fmtIssue(x)} — applied`),
      ...r.skipped.map((x) => `${fmtIssue(x)} — skipped, not an issue`),
      ...r.failed.map((x) => `${fmtIssue(x)} — couldn't apply, fix by hand`),
    ].join("\n"),
  );
  if (r.failed.length > 0) return "flagged";
  p.lines = splitLines(fs.readFileSync(p.sourcePath, "utf8"));
  writeMarker(p.audioDir, p.name, p.lines.join("\n"), [
    ...r.applied.map((issue) => ({ issue, answer: "applied" })),
    ...r.skipped.map((issue) => ({ issue, answer: "skipped" })),
  ]);
  return "ok";
}

async function main() {
  const ready = [];
  let cancelled = false;

  // Phase 1: scan and check everything before anything is generated.
  for (const leaf of findTargets()) {
    const p = plan(leaf);
    if (p.skip) {
      report.skipped.push(`- **${p.rel}** — ${p.skip}`);
      if (ONLY) console.log(`Skipped ${p.rel}: ${p.skip}`);
      continue;
    }
    const status = await checkComponent(p);
    if (status === "cancel") {
      cancelled = true;
      break;
    }
    if (status !== "ok") continue;
    p.spoken = p.lines.map((l) => applySpeechRules(l));
    p.chars = charCount(p.spoken);
    ready.push(p);
    report.ready.push(
      [`- **${p.rel}** (${p.source}, ${p.chars} chars)`, ...p.spoken.map((l) => `  - ${l}`)].join("\n"),
    );
  }
  closePrompt();

  const totalChars = ready.reduce((n, p) => n + p.chars, 0);
  const blocked = report.flagged.length > 0 || report.errors.length > 0;
  let outcome;
  if (cancelled) outcome = "Cancelled during review. Fixes saved for components finished before the cancel; nothing voiced.";
  else if (MODE === "dry") outcome = `Dry run: nothing generated. ${ready.length} ready (${totalChars} characters).`;
  else if (MODE === "fix") outcome = `Review finished: ${report.reviewed.length} reviewed, ${ready.length} ready. Nothing voiced — run audio:go.`;
  else if (blocked) outcome = "Cancelled: fix the flagged text (audio:fix) and run audio:go again. Nothing voiced.";
  else outcome = null;

  // Phase 2 (go only, and only if nothing was flagged).
  if (MODE === "go" && !blocked) {
    for (const p of ready) {
      try {
        const out = await generate(p);
        removeMarker(p.audioDir, p.name); // reviewed + voiced: the temp marker has done its job
        report.voiced.push(`- **${p.rel}** (${p.chars} chars)`);
        console.log(`Saved: ${out}`);
      } catch (err) {
        report.errors.push(`- **${p.rel}** — ${err.message}`);
        console.error(`Failed: ${p.rel} — ${err.message}`);
      }
    }
    outcome = `Voiced ${report.voiced.length} of ${ready.length}; ${totalChars} characters.`;
  }

  const lines = [
    `# Audio Generation Report (${MODE})`,
    ``,
    `**Run:** ${new Date().toLocaleString()}`,
    `**Root:** ${ROOT}`,
    `**Voice:** ${VOICE_ID} · ${TTS_MODEL} · ${LINE_PAUSE_SEC}s between lines`,
    `**Result:** ${outcome}`,
    ``,
    ...section("Flagged by the check", report.flagged, ["Run `npm run audio:fix` to go through these (y / s / c)."]),
    ...(MODE === "fix" ? section("Reviewed", report.reviewed) : []),
    ...(MODE === "go" && !blocked ? section("Voiced", report.voiced) : section("Ready to voice", report.ready)),
    ...section("Errors", report.errors),
    ...section("Skipped", report.skipped),
  ];
  writeReportFile(lines);
  if (report.flagged.length) console.log(`\n${report.flagged.length} component(s) flagged — see the report.`);
  console.log(outcome);
  if (MODE === "go" && blocked) process.exitCode = 1;
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
