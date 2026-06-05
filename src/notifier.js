const { config } = require("./config");

const PREVIEW_LENGTH = 300;

function preview(text) {
  if (!text) return "";
  const trimmed = text.trim();
  if (trimmed.length <= PREVIEW_LENGTH) return trimmed;
  return trimmed.slice(0, PREVIEW_LENGTH - 5) + trimmed.slice(trimmed.length - 5) + ".....";
}

async function sendDiscord(message) {
  if (!config.discordWebhookUrl) return;

  await fetch(config.discordWebhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: message })
  }).catch((err) => {
    console.error("[Notifier] Discord send failed:", err.message);
  });
}

/**
 * AI 完成任務，產出已寫入 Trello 留言
 */
const DIVIDER = "___________________________________________________________";

async function notifyDone(card, reply) {
  await sendDiscord(
    `✅ **AI 完成任務，請審核** 🫡\n\n【${card.name}】\n${DIVIDER}\n\n${preview(reply)}\n\n${card.shortUrl}`
  );
}

/**
 * AI 修正完成
 */
async function notifyRevisionDone(card, reply) {
  await sendDiscord(
    `🔄 **AI 修正完成，請審核** 🫡\n\n【${card.name}】\n${DIVIDER}\n\n${preview(reply)}\n\n${card.shortUrl}`
  );
}

/**
 * 發生錯誤
 */
async function notifyError(card, errorMessage) {
  await sendDiscord(
    `❌ **AI 處理失敗**\n**${card.name}**\n${errorMessage}\n${card.shortUrl}`
  );
}

module.exports = { notifyDone, notifyRevisionDone, notifyError };
