const http = require("http");
const fs = require("fs");
const path = require("path");
const { config, hasTrelloConfig } = require("./config");
const { demoBoard } = require("./demoData");
const { buildSaOutput } = require("./mockAi");
const { addComment, getBoardWithCards, getCard, getCardEnrichedData, downloadAttachmentAsBase64, getListByName, getCardsInList, getBoardIdentifier, TrelloError } = require("./trelloClient");
const { startPoller } = require("./poller");
const { handleWebhookAction } = require("./webhookHandler");

const PUBLIC_DIR = path.join(process.cwd(), "public");

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, statusCode, text, contentType = "text/plain; charset=utf-8") {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(text)
  });
  res.end(text);
}

function safeJoinPublic(requestPath) {
  const normalizedPath = requestPath === "/" ? "/index.html" : requestPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, normalizedPath));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    return null;
  }

  return filePath;
}

function contentTypeFor(filePath) {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function collectRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body is too large."));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const body = await collectRequestBody(req);
  if (!body) return {};
  return JSON.parse(body);
}

function findDemoCard(cardId) {
  for (const list of demoBoard.lists) {
    const card = list.cards.find((item) => item.id === cardId);
    if (card) return card;
  }
  return null;
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/status") {
    sendJson(res, 200, {
      trelloConfigured: hasTrelloConfig(),
      openAiConfigured: Boolean(config.openAiApiKey),
      boardSource: hasTrelloConfig() ? "trello" : "demo",
      listFilter: config.trelloListFilter
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/board") {
    if (!hasTrelloConfig()) {
      sendJson(res, 200, demoBoard);
      return;
    }

    const board = await getBoardWithCards();
    sendJson(res, 200, board);
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/ai-tasks") {
    if (!hasTrelloConfig()) {
      sendJson(res, 200, { cards: [] });
      return;
    }

    const boardId = getBoardIdentifier();
    const aiList = await getListByName(boardId, "AI Tasks");
    if (!aiList) {
      sendJson(res, 200, { cards: [], listMissing: true });
      return;
    }

    const cards = await getCardsInList(aiList.id);
    sendJson(res, 200, { cards, listId: aiList.id });
    return;
  }

  const cardDetailsMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/details$/);
  if (req.method === "GET" && cardDetailsMatch) {
    const cardId = decodeURIComponent(cardDetailsMatch[1]);
    if (!hasTrelloConfig()) {
      sendJson(res, 404, { error: "Trello not configured." });
      return;
    }

    const [card, enriched] = await Promise.all([
      getCard(cardId),
      getCardEnrichedData(cardId)
    ]);

    sendJson(res, 200, { card, ...enriched });
    return;
  }

  const runAiMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/run-ai$/);
  if (req.method === "POST" && runAiMatch) {
    const cardId = decodeURIComponent(runAiMatch[1]);
    const requestBody = await readJsonBody(req);

    let card;
    let enriched = { comments: [], attachments: [], checklists: [] };

    if (hasTrelloConfig()) {
      [card, enriched] = await Promise.all([
        getCard(cardId),
        getCardEnrichedData(cardId)
      ]);
    } else {
      card = findDemoCard(cardId);
    }

    if (!card) {
      sendJson(res, 404, { error: "Card not found." });
      return;
    }

    // 下載圖片附件（最多 5 張、每張限 5MB）
    const IMAGE_LIMIT = 5;
    const SIZE_LIMIT = 5 * 1024 * 1024;
    const imageAttachments = (enriched.attachments || [])
      .filter((a) => (a.mimeType || "").startsWith("image/") && (a.bytes || 0) <= SIZE_LIMIT)
      .slice(0, IMAGE_LIMIT);

    const imageBlocks = [];
    for (const att of imageAttachments) {
      const b64 = await downloadAttachmentAsBase64(att.url).catch(() => null);
      if (b64) {
        imageBlocks.push({ name: att.name, mimeType: att.mimeType, data: b64 });
      }
    }

    const output = await buildSaOutput({
      ...card,
      desc: requestBody.descriptionOverride || card.desc,
      comments: enriched.comments || [],
      checklists: enriched.checklists || [],
      attachments: enriched.attachments || [],
      imageBlocks
    });

    sendJson(res, 200, {
      output,
      commentPosted: false,
      requiresConfirmation: hasTrelloConfig(),
      mode: hasTrelloConfig() ? "trello" : "demo"
    });
    return;
  }

  const commentMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/comment$/);
  if (req.method === "POST" && commentMatch) {
    const cardId = decodeURIComponent(commentMatch[1]);
    const requestBody = await readJsonBody(req);
    const text = String(requestBody.text || "").trim();

    if (!text) {
      sendJson(res, 400, { error: "Comment text is required." });
      return;
    }

    if (!hasTrelloConfig()) {
      sendJson(res, 200, {
        commentPosted: false,
        mode: "demo"
      });
      return;
    }

    await addComment(cardId, text);

    sendJson(res, 200, {
      commentPosted: true,
      mode: "trello"
    });
    return;
  }

  // Trello webhook — HEAD is the verification ping, POST carries events
  if (url.pathname === "/webhook/trello") {
    if (req.method === "HEAD") {
      res.writeHead(200);
      res.end();
      return;
    }

    if (req.method === "POST") {
      const body = await readJsonBody(req);
      // Fire-and-forget: respond immediately so Trello doesn't time out
      res.writeHead(200);
      res.end();
      if (hasTrelloConfig() && body?.action) {
        handleWebhookAction(body.action).catch((err) => {
          console.error("[Webhook] Handler error:", err.message);
        });
      }
      return;
    }
  }

  sendJson(res, 404, { error: "API route not found." });
}

function handleStatic(req, res, url) {
  const filePath = safeJoinPublic(url.pathname);

  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendText(res, 404, "Not found");
    return;
  }

  const content = fs.readFileSync(filePath);
  res.writeHead(200, {
    "Content-Type": contentTypeFor(filePath),
    "Cache-Control": "no-store",
    "Content-Length": content.length
  });
  res.end(content);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    handleStatic(req, res, url);
  } catch (error) {
    if (error instanceof TrelloError) {
      sendJson(res, error.status || 502, {
        error: error.message,
        details: error.details
      });
      return;
    }

    sendJson(res, 500, {
      error: error.message || "Unexpected server error."
    });
  }
});

server.listen(config.port, () => {
  console.log(`Trello AI SA Agent is running at http://localhost:${config.port}`);
  console.log(`Board source: ${hasTrelloConfig() ? "Trello" : "Demo data"}`);
  startPoller();
});
