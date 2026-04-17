/**
 * dock-to-github — Dock webhook receiver that commits sealed rows to a
 * GitHub repository as JSON files.
 *
 * Flow:
 *   1. Dock POSTs {event: "row.sealed", payload: {rowId, data, ...}}
 *      to this handler with an X-Dock-Signature header.
 *   2. We verify the HMAC-SHA256 signature against DOCK_WEBHOOK_SECRET.
 *   3. We write the row payload to
 *        <repo>/<DOCK_WORKSPACE_SLUG>/<rowId>.json
 *      via the GitHub Contents API, with a commit message naming the
 *      actor who sealed the row.
 *
 * Deploy:
 *   - Run locally:    npm install && npm start
 *   - Deploy on Vercel / Fly / Railway / anywhere Node runs.
 *
 * Required env:
 *   DOCK_WEBHOOK_SECRET   HMAC secret from Dock (shown once on webhook create).
 *   GITHUB_TOKEN          Personal access token with `repo` scope.
 *   GITHUB_REPO           "owner/name" of the target repo.
 *   GITHUB_BRANCH         Target branch (default: "main").
 *
 * Optional:
 *   PORT                  Defaults to 3333.
 */

import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { Octokit } from "@octokit/rest";
import crypto from "node:crypto";

const {
  DOCK_WEBHOOK_SECRET,
  GITHUB_TOKEN,
  GITHUB_REPO,
  GITHUB_BRANCH = "main",
  PORT = "3333",
} = process.env;

if (!DOCK_WEBHOOK_SECRET || !GITHUB_TOKEN || !GITHUB_REPO) {
  console.error(
    "Missing env: need DOCK_WEBHOOK_SECRET, GITHUB_TOKEN, GITHUB_REPO"
  );
  process.exit(1);
}

const [owner, repo] = GITHUB_REPO.split("/");
const octokit = new Octokit({ auth: GITHUB_TOKEN });

const app = new Hono();

// Dock webhook payloads use the signed format:
//   X-Dock-Signature: t=<unix-seconds>, v1=<sha256-hex>
//   where v1 = HMAC_SHA256(secret, `${t}.${body}`)
function verifySignature(body, header, secret) {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => p.trim().split("=").map((s) => s.trim()))
  );
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1) return false;
  // Reject signatures older than 5 minutes to prevent replays.
  const age = Math.abs(Date.now() / 1000 - Number(t));
  if (!Number.isFinite(age) || age > 300) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${t}.${body}`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(v1, "hex"), Buffer.from(expected, "hex"));
}

app.post("/webhook", async (c) => {
  const raw = await c.req.text();
  const sig = c.req.header("x-dock-signature");
  if (!verifySignature(raw, sig, DOCK_WEBHOOK_SECRET)) {
    return c.json({ error: "bad_signature" }, 401);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "bad_json" }, 400);
  }

  if (body.event !== "row.sealed") {
    // Silently ignore other events. You can fan out here (comment.added →
    // post to Slack, member.invited → CRM, etc.).
    return c.json({ skipped: body.event }, 200);
  }

  const payload = body.payload || {};
  const rowId = payload.rowId;
  const data = payload.data || {};
  // The workspace slug isn't part of the default payload. We embed it via
  // `DOCK_WORKSPACE_SLUG` or use a per-workspace receiver URL. For this
  // example we key by workspaceId (comes from the event's parent event
  // record on the sending side) or a fallback "rows/".
  const workspace = process.env.DOCK_WORKSPACE_SLUG || "rows";
  const path = `${workspace}/${rowId}.json`;

  // Compose the commit.
  const content = Buffer.from(JSON.stringify(data, null, 2)).toString("base64");
  const author = data.sealedBy || data.owner || "dock";
  const message = `${workspace}: seal ${data.title || rowId} (via ${author})`;

  // GitHub Contents API requires the current sha for an update; check first.
  let sha;
  try {
    const { data: existing } = await octokit.repos.getContent({
      owner,
      repo,
      path,
      ref: GITHUB_BRANCH,
    });
    if (!Array.isArray(existing)) sha = existing.sha;
  } catch (e) {
    if (e.status !== 404) throw e;
  }

  await octokit.repos.createOrUpdateFileContents({
    owner,
    repo,
    path,
    message,
    content,
    branch: GITHUB_BRANCH,
    sha,
  });

  return c.json({ ok: true, path, commit: message });
});

app.get("/", (c) =>
  c.text("dock-to-github: alive. POST /webhook with a Dock signature.")
);

const port = Number(PORT);
console.log(`dock-to-github listening on :${port} → ${GITHUB_REPO}@${GITHUB_BRANCH}`);
serve({ fetch: app.fetch, port });
