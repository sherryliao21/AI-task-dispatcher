/**
 * Dev helper: start server + localtunnel + register Trello webhook in one go.
 * Usage: npm run dev:tunnel
 */

require("../src/config");
const { spawn } = require("child_process");
const localtunnel = require("localtunnel");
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

// Give the server a moment to bind its port
setTimeout(async () => {
  try {
    // ── 2. Open tunnel ─────────────────────────────────────────────────────
    console.log("[dev-tunnel] Opening localtunnel...");
    const tunnel = await localtunnel({ port: PORT });
    const callbackUrl = tunnel.url + "/webhook/trello";

    console.log(`\n  Tunnel URL : ${tunnel.url}`);
    console.log(`  Webhook    : ${callbackUrl}\n`);

    tunnel.on("error", (err) => {
      console.error("[dev-tunnel] Tunnel error:", err.message);
    });

    tunnel.on("close", () => {
      console.log("[dev-tunnel] Tunnel closed");
    });

    // ── 3. Register Trello webhook ─────────────────────────────────────────
    if (KEY && TOKEN) {
      await registerWebhook(callbackUrl);
    } else {
      console.warn("[dev-tunnel] TRELLO_API_KEY / TRELLO_TOKEN not set, skipping webhook registration");
    }

    console.log("\n[dev-tunnel] Ready. Ctrl+C to stop.\n");

    // ── 4. Clean up on exit ────────────────────────────────────────────────
    process.on("SIGINT", () => {
      console.log("\n[dev-tunnel] Shutting down...");
      tunnel.close();
      server.kill();
      process.exit(0);
    });

  } catch (err) {
    console.error("[dev-tunnel] Startup failed:", err.message);
    server.kill();
    process.exit(1);
  }
}, 1500);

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

  // Register new one
  const webhook = await trelloFetch("/webhooks", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      callbackURL: callbackUrl,
      idModel: boardId,
      description: "trello-ai-sa-agent"
    })
  });

  console.log(`[dev-tunnel] Webhook registered: ${webhook.id}`);
}
