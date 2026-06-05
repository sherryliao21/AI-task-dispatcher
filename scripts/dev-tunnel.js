/**
 * Dev helper: start server + Cloudflare tunnel + register Trello webhook in one go.
 * Usage: npm run dev:tunnel
 * Requires: cloudflared installed (winget install Cloudflare.cloudflared)
 */

require("../src/config");
const { spawn } = require("child_process");
const { getBoardIdentifier } = require("../src/trelloClient");

const PORT = Number(process.env.PORT || 3000);
const KEY = process.env.TRELLO_API_KEY;
const TOKEN = process.env.TRELLO_TOKEN;
const TRELLO_API_BASE = "https://api.trello.com/1";

// ── 1. Start the server ──────────────────────────────────────────────────────

const server = spawn("node", ["src/server.js"], {
  stdio: "inherit",
  shell: false
});

server.on("error", (err) => {
  console.error("[dev-tunnel] Failed to start server:", err.message);
  process.exit(1);
});

// Give the server a moment to bind its port before opening the tunnel
setTimeout(() => startTunnel(), 1500);

// ── 2. Open Cloudflare tunnel ────────────────────────────────────────────────

function startTunnel() {
  console.log("[dev-tunnel] Opening Cloudflare tunnel...");

  // cloudflared may not be on PATH yet after winget install — use known fallback path
  const { execSync } = require("child_process");
  let CLOUDFLARED = "cloudflared";
  try {
    execSync("cloudflared --version", { stdio: "ignore" });
  } catch {
    CLOUDFLARED = "C:\\Users\\sherryliao\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Cloudflare.cloudflared_Microsoft.Winget.Source_8wekyb3d8bbwe\\cloudflared.exe";
    console.log("[dev-tunnel] cloudflared not on PATH, using full path");
  }

  const cf = spawn(
    CLOUDFLARED,
    ["tunnel", "--url", `http://localhost:${PORT}`, "--no-autoupdate"],
    { shell: false, stdio: ["ignore", "pipe", "pipe"] }
  );

  cf.on("error", (err) => {
    console.error("[dev-tunnel] cloudflared error:", err.message);
    console.error("Is cloudflared installed? Run: winget install Cloudflare.cloudflared");
    server.kill();
    process.exit(1);
  });

  // cloudflared prints the tunnel URL to stderr (sometimes stdout)
  let urlFound = false;

  async function handleOutput(chunk) {
    const text = chunk.toString();

    // Print cloudflared logs at debug level only
    if (process.env.DEBUG) process.stderr.write(text);

    if (!urlFound) {
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (match) {
        urlFound = true;
        const tunnelUrl = match[0];
        const callbackUrl = tunnelUrl + "/webhook/trello";

        console.log(`\n  Tunnel URL : ${tunnelUrl}`);
        console.log(`  Webhook    : ${callbackUrl}\n`);

        if (KEY && TOKEN) {
          // Wait 3s for the tunnel to stabilise before registering
          console.log("[dev-tunnel] Waiting for tunnel to stabilise...");
          await new Promise((r) => setTimeout(r, 3000));

          // Verify tunnel is reachable before registering
          try {
            const probe = await fetch(tunnelUrl + "/api/status");
            console.log(`[dev-tunnel] Tunnel probe: ${probe.status}`);
          } catch (err) {
            console.warn("[dev-tunnel] Tunnel probe failed:", err.message);
          }

          try {
            await registerWebhook(callbackUrl);
          } catch (err) {
            console.error("[dev-tunnel] Webhook registration failed:", err.message);
          }
        } else {
          console.warn("[dev-tunnel] TRELLO_API_KEY / TRELLO_TOKEN not set, skipping webhook registration");
        }

        console.log("[dev-tunnel] Ready. Ctrl+C to stop.\n");
      }
    }
  }

  cf.stderr.on("data", handleOutput);
  cf.stdout.on("data", handleOutput);

  cf.on("exit", (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[dev-tunnel] cloudflared exited with code ${code}`);
    }
  });

  // ── 3. Clean up on exit ──────────────────────────────────────────────────
  process.on("SIGINT", () => {
    console.log("\n[dev-tunnel] Shutting down...");
    cf.kill();
    server.kill();
    process.exit(0);
  });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

async function trelloFetch(path, options = {}) {
  const url = new URL(`${TRELLO_API_BASE}${path}`);
  url.searchParams.set("key", KEY);
  url.searchParams.set("token", TOKEN);

  const res = await fetch(url.toString(), {
    ...options,
    headers: { Accept: "application/json", ...(options.headers || {}) }
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Trello ${res.status}: ${text}`);
  }
  return res.status === 204 ? null : res.json();
}

async function resolveBoardId() {
  const shortId = getBoardIdentifier();
  const board = await trelloFetch(`/boards/${encodeURIComponent(shortId)}?fields=id`);
  return board.id;
}

async function registerWebhook(callbackUrl) {
  const boardId = await resolveBoardId();

  // Remove stale webhooks for this board
  const existing = await trelloFetch(`/tokens/${TOKEN}/webhooks`).catch(() => []);
  const stale = (existing || []).filter((wh) => wh.idModel === boardId);
  for (const wh of stale) {
    await trelloFetch(`/webhooks/${wh.id}`, { method: "DELETE" }).catch(() => {});
  }

  // Register new webhook
  const webhook = await trelloFetch("/webhooks", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      callbackURL: callbackUrl,
      idModel: boardId,
      description: "trello-ai-sa-agent"
    })
  });

  console.log(`[dev-tunnel] Webhook registered: ${webhook.id} | active: ${webhook.active} | callbackURL: ${webhook.callbackURL}`);
}
