// Canva Connect API client for background removal.
//
// Needs CANVA_CLIENT_ID and CANVA_CLIENT_SECRET in .env, and a token file made
// once by `node canva_auth.js` (browser approval). Access tokens last a few
// hours; each refresh token works once, so every refresh is written straight
// back to the token file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileP = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));

export const TOKEN_FILE = path.join(HERE, "..", ".canva_tokens.json");
export const REDIRECT_URI = "http://127.0.0.1:3001/oauth/redirect";
export const SCOPES = "asset:read asset:write";
const API = "https://api.canva.com/rest/v1";
const TOKEN_URL = `${API}/oauth/token`;
const FLATTEN = path.join(HERE, "flatten_white.swift");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Thrown when retrying other photos cannot help (signed out, out of credits).
export class CanvaFatalError extends Error {}

function clientAuth() {
  const id = process.env.CANVA_CLIENT_ID;
  const secret = process.env.CANVA_CLIENT_SECRET;
  if (!id || !secret) {
    throw new CanvaFatalError("Missing CANVA_CLIENT_ID or CANVA_CLIENT_SECRET in .env");
  }
  return "Basic " + Buffer.from(`${id}:${secret}`).toString("base64");
}

export function saveTokens(j) {
  const data = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + (j.expires_in || 0) * 1000,
  };
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(data), { mode: 0o600 });
  return data;
}

export async function requestTokens(params) {
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: clientAuth(),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    throw new CanvaFatalError(
      `Canva sign-in failed (${r.status} ${j.code || j.error || ""}). Run: node canva_auth.js`,
    );
  }
  return saveTokens(j);
}

let tokens = null;

async function accessToken() {
  if (!tokens) {
    if (!fs.existsSync(TOKEN_FILE)) {
      throw new CanvaFatalError("Not signed in to Canva. Run: node canva_auth.js");
    }
    tokens = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8"));
  }
  if (Date.now() > tokens.expires_at - 5 * 60 * 1000) {
    tokens = await requestTokens({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
  }
  return tokens.access_token;
}

async function api(label, url, opts = {}) {
  const r = await fetch(url, {
    ...opts,
    headers: { ...opts.headers, Authorization: `Bearer ${await accessToken()}` },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = `${label}: ${r.status} ${j.code || ""} ${j.message || ""}`.trim();
    if (r.status === 401 || r.status === 402 || r.status === 403) throw new CanvaFatalError(msg);
    throw new Error(msg);
  }
  return j;
}

async function waitForJob(label, first, pollUrl, everyMs) {
  let job = first.job;
  const deadline = Date.now() + 5 * 60 * 1000;
  while (job.status === "in_progress") {
    if (Date.now() > deadline) throw new Error(`${label}: timed out`);
    await sleep(everyMs);
    job = (await api(label, `${pollUrl}/${job.id}`)).job;
  }
  if (job.status !== "success") {
    const code = job.error?.code || "failed";
    const msg = `${label}: ${code} ${job.error?.message || ""}`.trim();
    if (code === "quota_exceeded") throw new CanvaFatalError(msg);
    throw new Error(msg);
  }
  return job;
}

// Uploads one JPG, removes its background, and writes a white-background JPG to
// outputPath. Leaves the upload and the cutout in the Canva account's uploads.
export async function removeBackgroundToWhiteJpg(inputPath, outputPath) {
  const name = path.basename(inputPath);
  const upload = await waitForJob(
    "upload",
    await api("upload", `${API}/asset-uploads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Asset-Upload-Metadata": JSON.stringify({
          name_base64: Buffer.from(name).toString("base64"),
        }),
      },
      body: await fs.promises.readFile(inputPath),
    }),
    `${API}/asset-uploads`,
    2000,
  );

  const job = await waitForJob(
    "background removal",
    await api("background removal", `${API}/image-transformations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asset_id: upload.asset.id,
        idempotency_key: crypto.randomUUID(),
        transformations: [{ type: "background_removal" }],
      }),
    }),
    `${API}/image-transformations`,
    3000,
  );

  const url = job.result?.url;
  if (!url) throw new Error("background removal: no download link returned");
  const download = await fetch(url);
  if (!download.ok) throw new Error(`download: ${download.status}`);

  // Work in a temp folder so a half-written file never lands in bg_removed/.
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "canva-bg-"));
  const tmpPng = path.join(tmpDir, "cutout.png");
  const tmpJpg = path.join(tmpDir, "flat.jpg");
  try {
    await fs.promises.writeFile(tmpPng, Buffer.from(await download.arrayBuffer()));
    await execFileP("swift", [FLATTEN, tmpPng, tmpJpg]);
    await fs.promises.copyFile(tmpJpg, outputPath, fs.constants.COPYFILE_EXCL);
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
}
