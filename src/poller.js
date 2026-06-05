const {
  getBoardIdentifier,
  getListByName,
  getCardsInList,
  getCard,
  getCardComments,
  getCardEnrichedData,
  downloadAttachmentAsBase64,
  addComment
} = require("./trelloClient");
const { config, hasTrelloConfig } = require("./config");
const { CLAUDE_PREFIX, isClaudeComment, generateFirstMessage, generateReply } = require("./conversation");

const AI_LIST_NAME = "AI Tasks";
const POLL_INTERVAL_MS = 30 * 60 * 1000; // 30 分鐘（webhook 為主，poller 補漏）
const IMAGE_LIMIT = 5;
const SIZE_LIMIT = 5 * 1024 * 1024;

// 記錄每張卡最後一則留言的時間，用來判斷有沒有新留言
const cardLastSeenCommentDate = new Map();

async function downloadImages(attachments) {
  const imageAttachments = (attachments || [])
    .filter((a) => (a.mimeType || "").startsWith("image/") && (a.bytes || 0) <= SIZE_LIMIT)
    .slice(0, IMAGE_LIMIT);

  const imageBlocks = [];
  for (const att of imageAttachments) {
    const b64 = await downloadAttachmentAsBase64(att.url).catch(() => null);
    if (b64) imageBlocks.push({ name: att.name, mimeType: att.mimeType, data: b64 });
  }
  return imageBlocks;
}

async function handleNewCard(card) {
  console.log(`[Poller] 新卡片進入 AI Tasks：${card.name}`);

  const [enriched] = await Promise.all([getCardEnrichedData(card.id)]);
  const imageBlocks = await downloadImages(enriched.attachments);

  const reply = await generateFirstMessage(card, enriched, imageBlocks);
  await addComment(card.id, `${CLAUDE_PREFIX} ${reply}`);

  // 記錄這張卡的初始狀態（沒有留言，Claude 的第一則是我們剛發的）
  cardLastSeenCommentDate.set(card.id, new Date().toISOString());
  console.log(`[Poller] 已發出第一則分析留言：${card.name}`);
}

async function handleExistingCard(card) {
  const comments = await getCardComments(card.id);

  if (comments.length === 0) return;

  // 最新一則留言（comments 是新到舊排列）
  const latestComment = comments[0];

  // 如果最新留言是 Claude 自己發的，不需要回覆
  if (isClaudeComment(latestComment)) return;

  // 如果這則留言我們已經處理過了，跳過
  const lastSeen = cardLastSeenCommentDate.get(card.id);
  if (lastSeen && latestComment.date <= lastSeen) return;

  console.log(`[Poller] 偵測到新留言：${card.name} — ${latestComment.author}: ${latestComment.text.slice(0, 50)}`);

  const fullCard = await getCard(card.id);
  const reply = await generateReply(fullCard, comments);

  if (reply) {
    await addComment(card.id, `${CLAUDE_PREFIX} ${reply}`);
    cardLastSeenCommentDate.set(card.id, new Date().toISOString());
    console.log(`[Poller] 已回覆：${card.name}`);
  }
}

async function poll() {
  if (!hasTrelloConfig()) return;
  if (!config.anthropicApiKey) {
    console.log("[Poller] 未設定 ANTHROPIC_API_KEY，跳過輪詢");
    return;
  }

  try {
    const boardId = getBoardIdentifier();
    const aiList = await getListByName(boardId, AI_LIST_NAME);

    if (!aiList) {
      console.log(`[Poller] 找不到「${AI_LIST_NAME}」欄位，跳過`);
      return;
    }

    const cards = await getCardsInList(aiList.id);
    console.log(`[Poller] AI Tasks 有 ${cards.length} 張卡片`);

    for (const card of cards) {
      try {
        const isNew = !cardLastSeenCommentDate.has(card.id);

        if (isNew) {
          // 確認這張卡真的沒有 Claude 留言（可能是 server 重啟後重新掃到的舊卡）
          const comments = await getCardComments(card.id);
          const hasClaudeComment = comments.some(isClaudeComment);

          if (!hasClaudeComment) {
            await handleNewCard(card);
          } else {
            // 舊卡：記錄最新留言時間，等下一輪再判斷
            cardLastSeenCommentDate.set(card.id, comments[0]?.date || new Date().toISOString());
            await handleExistingCard(card);
          }
        } else {
          await handleExistingCard(card);
        }
      } catch (err) {
        console.error(`[Poller] 處理卡片失敗（${card.name}）:`, err.message);
      }
    }
  } catch (err) {
    console.error("[Poller] 輪詢失敗:", err.message);
  }
}

function startPoller() {
  if (!hasTrelloConfig()) {
    console.log("[Poller] Trello 未設定，不啟動輪詢");
    return;
  }

  console.log(`[Poller] 啟動，每 ${POLL_INTERVAL_MS / 1000 / 60} 分鐘輪詢一次「${AI_LIST_NAME}」`);

  // 啟動時立即跑一次
  poll();
  setInterval(poll, POLL_INTERVAL_MS);
}

module.exports = { startPoller };
