// Turning summary text into the lines Sofia speaks. Pure functions, no I/O.

import { SPEECH_RULES } from "./audio_config.js";

// One spoken line per non-blank line of the summary. Each line is voiced
// separately and joined with a fixed pause, so line breaks are the pauses.
export function splitLines(text) {
  return text
    .replace(/\r\n|\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

export function applySpeechRules(line, rules = SPEECH_RULES) {
  let out = line;
  for (const { match, replace } of rules) out = out.replace(match, replace);
  return out
    .replace(/,\s*([.,:;!?])/g, "$1") // ", ." left behind by a bracket rule
    .replace(/^,\s*/, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,:;!?])/g, "$1")
    .trim();
}

// ElevenLabs bills per character of text sent.
export function charCount(lines) {
  return lines.reduce((n, l) => n + l.length, 0);
}
