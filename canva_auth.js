// One-time Canva sign-in for bg_removal.js.
//
// Opens Canva's approval page in the browser, waits on 127.0.0.1:3001 for the
// answer, and saves the tokens to .canva_tokens.json (ignored by git). Run it
// again if bg_removal.js says the sign-in has expired.
import http from "node:http";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import dotenv from "dotenv";
import { REDIRECT_URI, SCOPES, TOKEN_FILE, requestTokens } from "./lib/canva.js";
dotenv.config();

const clientId = process.env.CANVA_CLIENT_ID;
if (!clientId || !process.env.CANVA_CLIENT_SECRET) {
  console.error("Missing CANVA_CLIENT_ID or CANVA_CLIENT_SECRET in .env");
  process.exit(1);
}

const b64url = (b) =>
  b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const verifier = b64url(crypto.randomBytes(64));
const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
const state = b64url(crypto.randomBytes(16));

const authUrl = new URL("https://www.canva.com/api/oauth/authorize");
authUrl.search = new URLSearchParams({
  code_challenge: challenge,
  code_challenge_method: "S256",
  scope: SCOPES,
  response_type: "code",
  client_id: clientId,
  state,
  redirect_uri: REDIRECT_URI,
}).toString();

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, REDIRECT_URI);
  if (u.pathname !== new URL(REDIRECT_URI).pathname) {
    res.writeHead(404).end();
    return;
  }
  const finish = (ok, msg) => {
    res.writeHead(ok ? 200 : 400, { "Content-Type": "text/plain" }).end(msg);
    console.log(msg);
    server.close();
    process.exit(ok ? 0 : 1);
  };
  if (u.searchParams.get("state") !== state) return finish(false, "State mismatch, sign-in rejected.");
  const code = u.searchParams.get("code");
  if (!code) return finish(false, `Canva returned no code: ${u.searchParams.get("error") || "unknown error"}`);
  try {
    await requestTokens({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
    });
    finish(true, `Canva sign-in saved to ${TOKEN_FILE}. You can close this tab.`);
  } catch (e) {
    finish(false, e.message);
  }
});

server.listen(3001, "127.0.0.1", () => {
  console.log("Approve the request in the browser window that just opened...");
  execFile("open", [authUrl.toString()]);
});
setTimeout(() => {
  console.log("Timed out waiting for approval.");
  process.exit(2);
}, 10 * 60 * 1000);
