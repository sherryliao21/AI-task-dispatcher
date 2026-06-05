const { notifyDone, notifyRevisionDone, notifyError } = require("./notifier");
const {
  getBoardIdentifier,
  getListByName,
  getCard,
  getCardComments,
  getCardEnrichedData,
  moveCardToList,
  addComment,
  downloadAttachmentAsBase64
} = require("./trelloClient");
const {
  CLAUDE_PREFIX,
  isClaudeComment,
  isRevisionRequest,
  generateFirstMessage,
  generateReply
} = require("./conversation");

const AI_TASKS_LIST = "AI Tasks";
const AI_DONE_LIST = "AI Review";
const IMAGE_LIMIT = 5;
const SIZE_LIMIT = 5 * 1024 * 1024;

// Prevent double-processing the same card concurrently
const processingCards = new Set();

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

async function getAiDoneListId(boardId) {
  const list = await getListByName(boardId, AI_DONE_LIST);
  return list?.id || null;
}

/**
 * A card was just moved into AI Tasks — run first analysis.
 */
async function handleNewCard(card, boardId) {
  if (processingCards.has(card.id)) return;
  processingCards.add(card.id);

  try {
    console.log(`[Webhook] New card in AI Tasks: ${card.name}`);

    const enriched = await getCardEnrichedData(card.id);
    const imageBlocks = await downloadImages(enriched.attachments);

    const reply = await generateFirstMessage(card, enriched, imageBlocks);
    await addComment(card.id, `${CLAUDE_PREFIX} ${reply}`);

    const aiDoneId = await getAiDoneListId(boardId);
    if (aiDoneId) {
      await moveCardToList(card.id, aiDoneId);
      console.log(`[Webhook] Moved to AI Review: ${card.name}`);
      await notifyDone(card, reply);
    } else {
      console.warn(`[Webhook] List "${AI_DONE_LIST}" not found — card left in AI Tasks`);
      await notifyError(card, `找不到「${AI_DONE_LIST}」欄位，卡片留在 AI Tasks`);
    }
  } catch (err) {
    await notifyError(card, err.message).catch(() => {});
    throw err;
  } finally {
    processingCards.delete(card.id);
  }
}

/**
 * A revision comment was left on a card in AI Review — revise and move back.
 */
async function handleRevision(card, boardId) {
  if (processingCards.has(card.id)) return;
  processingCards.add(card.id);

  try {
    console.log(`[Webhook] Revision requested: ${card.name}`);

    // Move back to AI Tasks so the user sees it's being worked on
    const aiTasksId = (await getListByName(boardId, AI_TASKS_LIST))?.id;
    if (aiTasksId) await moveCardToList(card.id, aiTasksId);

    const comments = await getCardComments(card.id);
    const fullCard = await getCard(card.id);
    const reply = await generateReply(fullCard, comments);

    if (reply) {
      await addComment(card.id, `${CLAUDE_PREFIX} ${reply}`);
    }

    const aiDoneId = await getAiDoneListId(boardId);
    if (aiDoneId) {
      await moveCardToList(card.id, aiDoneId);
      console.log(`[Webhook] Revision done, moved back to AI Review: ${card.name}`);
      await notifyRevisionDone(card, reply);
    }
  } finally {
    processingCards.delete(card.id);
  }
}

/**
 * Entry point called from server.js for every incoming Trello webhook action.
 */
async function handleWebhookAction(action) {
  const boardId = getBoardIdentifier();

  console.log(`[Webhook] action.type=${action.type} listAfter=${action.data?.listAfter?.name ?? "-"} card=${action.data?.card?.name ?? "-"}`);

  // Card moved to "AI Tasks"
  if (
    action.type === "updateCard" &&
    action.data?.listAfter?.name === AI_TASKS_LIST
  ) {
    const cardData = action.data.card;
    const card = await getCard(cardData.id);
    await handleNewCard(card, boardId);
    return;
  }

  // New comment added to a card
  if (action.type === "commentCard") {
    const commentText = action.data?.text || "";
    const cardData = action.data?.card;
    if (!cardData) return;

    // Only act if it's a revision request (not from Claude itself)
    const authorUsername = action.memberCreator?.username || "";
    if (isClaudeComment({ text: commentText })) return;
    if (!isRevisionRequest(commentText)) return;

    // Confirm the card is currently in AI Review
    const card = await getCard(cardData.id);
    const aiDoneList = await getListByName(boardId, AI_DONE_LIST);
    if (!aiDoneList || card.idList !== aiDoneList.id) return;

    await handleRevision(card, boardId);
    return;
  }
}

module.exports = { handleWebhookAction };
