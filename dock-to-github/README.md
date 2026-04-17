# dock-to-github

A tiny reference handler: when a row in your Dock workspace is **sealed**,
this service commits its payload as a JSON file to a GitHub repository.

> The idea: **Dock is your live operational layer, git is your durable
> artifact layer.** Sealing a row in Dock means "done, record it."
> This example bridges that signal into git with ~100 lines of code.

```
row in Dock        webhook          this service           GitHub
  sealed       ─────────────▶  ┌───────────────────┐  ─────────────▶
                X-Dock-         │ verify HMAC sig   │   owner/repo/
                Signature       │ shape JSON file   │   workspace/
                                │ commit via        │   rowId.json
                                │ Contents API      │
                                └───────────────────┘
```

## Setup

1. **Clone this example**
   ```bash
   git clone https://github.com/govindkavaturi-art/dock-app
   cd dock-app/examples/dock-to-github
   npm install
   ```

2. **Create a GitHub personal access token** with the `repo` scope at
   https://github.com/settings/tokens and export it:
   ```bash
   export GITHUB_TOKEN=ghp_...
   export GITHUB_REPO=your-org/your-repo
   export GITHUB_BRANCH=main   # optional
   ```

3. **Create a webhook on your Dock workspace** — open Settings → Webhooks
   in your workspace, add an endpoint pointing at this service (e.g.
   `https://your-host.vercel.app/webhook`), and subscribe to
   `row.sealed`. Dock will display the signing secret once — copy it.
   ```bash
   export DOCK_WEBHOOK_SECRET=whsec_...
   export DOCK_WORKSPACE_SLUG=your-workspace-slug
   ```

4. **Run it**
   ```bash
   npm start
   ```

5. **Test end-to-end** — seal a row in your Dock workspace. Within a
   couple seconds you should see a new commit in the target repo under
   `<workspace>/<rowId>.json`.

## Deploy on Vercel

This service is a single file and deploys cleanly to Vercel, Fly, or
Railway. The minimal Vercel config:

```json
{
  "version": 2,
  "builds": [{ "src": "src/server.js", "use": "@vercel/node" }],
  "routes": [{ "src": "/(.*)", "dest": "/src/server.js" }]
}
```

Set the env vars in Vercel project settings and redeploy.

## Signature verification

Dock signs every webhook with HMAC-SHA256. The header is:

```
X-Dock-Signature: t=1729612345, v1=3a5fb9...
```

where `v1 = HMAC_SHA256(secret, `${t}.${body}`)` and `t` is the send
time in unix seconds. This example rejects requests older than 5 minutes
to prevent replays. See `src/server.js` for the exact code.

## What to fork

This handler is deliberately minimal — 100 lines, one dependency. Fork
it for any `event → side effect` pattern:

- `row.created` → Slack message
- `comment.added` → Linear issue
- `row.sealed` → deploy, email, CRM update, etc.

The signature verification and JSON shape stay the same; just change the
body of the handler.
