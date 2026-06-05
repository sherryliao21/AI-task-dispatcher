/**
 * Register a Trello webhook pointing at your callback URL.
 *
 * Usage:
 *   node scripts/register-webhook.js <callbackUrl>
 *
 * Example (ngrok / localtunnel):
 *   node scripts/register-webhook.js https://trello-ai-test.loca.lt
 *
 * The script will:
 *   1. Resolve the board ID from your .env.local
 *   2. List existing webhooks and delete any stale ones for this board
 *   3. Register a new webhook for /webhook/trello
 */

require("../src/config"); // load .env.local into process.env
const { getBoardIdentifier } = require("../src/trelloClient");

const TRELLO_API_BASE = "https://api.trello.com/1";
const KEY = process.env.TRELLO_API_KEY;
const TOKEN = process.env.TRELLO_TOKEN;

if (!KEY || !TOKEN) {
  console.error("Error: TRELLO_API_KEY and TRELLO_TOKEN must be set in .env.local");
  process.exit(1);
}

const rawCallbackBase = process.argv[2];
if (!rawCallbackBase) {
  console.error("Usage: node scripts/register-webhook.js <callbackUrl>");
  console.error("Example: node scripts/register-webhook.js https://trello-ai-test.loca.lt");
  process.exit(1);
}

const callbackUrl = rawCallbackBase.replace(/\/$/, "") + "/webhook/trello";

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

async function main() {
  const boardId = (await trelloFetch(`/boards/${encodeURIComponent(getBoardIdentifier())}?fields=id`)).id;
  console.log(`Board ID  : ${boardId}`);
  console.log(`Callback  : ${callbackUrl}`);
  console.log("");

  // List existing webhooks and remove stale ones for this board
  const existing = await trelloFetch(`/tokens/${TOKEN}/webhooks`);
  const stale = (existing || []).filter((wh) => wh.idModel === boardId);

  if (stale.length > 0) {
    console.log(`Removing ${stale.length} existing webhook(s) for this board...`);
    for (const wh of stale) {
      await trelloFetch(`/webhooks/${wh.id}`, { method: "DELETE" });
      console.log(`  Deleted: ${wh.id}`);
    }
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

  console.log(`\nWebhook registered successfully!`);
  console.log(`  ID          : ${webhook.id}`);
  console.log(`  Callback URL: ${webhook.callbackURL}`);
  console.log(`  Active      : ${webhook.active}`);
}

main().catch((err) => {
  console.error("Failed:", err.message);
  process.exit(1);
});
