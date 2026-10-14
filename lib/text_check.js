// Spelling/grammar check for narration text. Reports problems only; it never
// changes the text — the user fixes the summary (or voiceover file) and re-runs.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { CHECK_MODEL } from "./audio_config.js";

const CheckResult = z.object({
  issues: z.array(
    z.object({
      line: z.number().describe("1-based line number"),
      original: z.string().describe("the exact problem text from that line"),
      suggestion: z.string().describe("the corrected text"),
      reason: z.string().describe("short reason, e.g. 'spelling' or 'missing verb'"),
    }),
  ),
});

const SYSTEM = `You proofread patient-facing hand therapy home exercise instructions before they are read aloud by a text-to-speech voice.

Report only clear errors: misspellings, grammatical mistakes, missing or doubled words, and words that are plainly wrong in context. Do not suggest changes of style, tone, wording preference, or length. Leave clinical terms and joint abbreviations (MCP, PIP, DIP, IP, CMC, MP, AROM, PROM) as written, and accept common therapy phrasing such as "Repeat as advised" or "Hold as directed". If the text has no clear errors, return an empty issues list.`;

let client = null;
function getClient() {
  if (!client) client = new Anthropic({ apiKey: process.env.ASSET_SCRIPTS_CLAUDE_API });
  return client;
}

/**
 * Check numbered lines. Resolves to { issues: [...] }.
 * Throws on API errors or if the model declines (stop_reason "refusal").
 */
export async function checkLines(lines) {
  const numbered = lines.map((l, i) => `${i + 1}. ${l}`).join("\n");
  const response = await getClient().beta.messages.parse({
    model: CHECK_MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM,
    output_config: { effort: "low", format: betaZodOutputFormat(CheckResult) },
    messages: [{ role: "user", content: `Instructions (one per line):\n${numbered}` }],
  });
  if (response.stop_reason === "refusal") {
    throw new Error(`check declined by model (${response.stop_details?.category ?? "no category"})`);
  }
  if (!response.parsed_output) {
    throw new Error(`check returned no parseable result (stop_reason: ${response.stop_reason})`);
  }
  return response.parsed_output;
}
