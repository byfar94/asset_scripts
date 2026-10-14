// Settings for audio_generator.js. Everything that decides how the narration
// sounds lives here so a voice or model change is one edit, not a code hunt.

// "Sofia": a voice designed in our ElevenLabs account (not a library voice, so
// nobody else can remove it). Her saved default settings are used as-is; never
// lower `speed` to fix pacing (it audibly changes the voice) — redesign instead.
export const VOICE_ID = "qyQuhwqBhZuE9rBMGA4L";
export const TTS_MODEL = "eleven_multilingual_v2";
export const OUTPUT_FORMAT = "mp3_44100_128";

// Silence inserted between summary lines (each line is voiced separately).
export const LINE_PAUSE_SEC = 1.0;

// The account allows 3 concurrent ElevenLabs requests; leave one spare.
export const TTS_CONCURRENCY = 2;

// Spelling/grammar check. The model only reports; it never rewrites text.
export const CHECK_MODEL = "claude-opus-5-5";

// Applied to every spoken line, in order, after the check. The summary text in
// the app keeps its clinical shorthand; these only change what Sofia says.
// Add rules as mispronunciations turn up. `match` must be a global RegExp.
export const SPEECH_RULES = [
  { match: /\s*\/\s*/g, replace: " or ", note: "slash between alternatives" },
  { match: /\s*%/g, replace: " percent", note: "percent sign" },
  { match: /\s*°/g, replace: " degrees", note: "degree sign" },
  { match: /\s*\(([^)]*)\)/g, replace: ", $1,", note: "brackets become a spoken aside" },
  { match: /\bMCP\b/g, replace: "M C P", note: "spell joint abbreviations letter by letter" },
  { match: /\bPIP\b/g, replace: "P I P", note: "" },
  { match: /\bDIP\b/g, replace: "D I P", note: "" },
  { match: /\bCMC\b/g, replace: "C M C", note: "" },
  { match: /\bMP\b/g, replace: "M P", note: "" },
  { match: /\bIP\b/g, replace: "I P", note: "" },
];
