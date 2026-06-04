const Anthropic = require("@anthropic-ai/sdk");
const { config } = require("./config");

const SYSTEM_PROMPT = `你是一位資深 System Analyst（SA），專門負責審查 Trello 卡片的需求內容，產出結構化的 SA Review。

你的任務是根據提供的 Trello 卡片資訊，產出一份清晰、實用的 SA Review，格式固定如下：

任務摘要
（根據卡片名稱與描述，用 1-2 句話說明這張卡的核心目標）

卡片目前描述
（直接引用或整理卡片的原始描述內容）

Scope
- （列出明確包含在此任務範圍內的項目）

Out of Scope
- （列出明確排除的項目）

Acceptance Criteria
- （列出可驗收的完成條件）

待釐清問題
- （列出尚未明確、需要業務/PM/工程/QA 確認的問題）

建議下一步
- （建議的行動項目）

請以繁體中文回答，語氣專業、簡潔，不要加入多餘的說明或前言。`;

function buildMockSaOutput(card) {
  const now = new Date().toISOString();
  const labels = (card.labels || [])
    .map((label) => label.name)
    .filter(Boolean)
    .join(", ");

  return [
    "[Mock Output — ANTHROPIC_API_KEY 尚未設定]",
    "",
    `產生時間: ${now}`,
    `Trello Card: ${card.name}`,
    labels ? `Labels: ${labels}` : "Labels: 無",
    "",
    "任務摘要",
    `根據 Trello 卡片「${card.name}」，此任務需要進一步釐清目標、背景、輸入資料與期望產出。`,
    "",
    "卡片目前描述",
    card.desc && card.desc.trim() ? card.desc.trim() : "目前卡片沒有提供描述。",
    "",
    "Scope",
    "- 整理目前卡片描述中的明確需求",
    "- 補齊 Scope / Out of Scope",
    "- 產出可供 SA review 的 acceptance criteria",
    "- 標示需要業務、PM、工程或 QA 釐清的問題",
    "",
    "Out of Scope",
    "- 不直接修改正式系統",
    "- 不替代人工核准或最終決策",
    "",
    "Acceptance Criteria",
    "- 已整理任務摘要",
    "- 已列出範圍與非範圍",
    "- 已列出待釐清問題",
    "",
    "待釐清問題",
    "- 這張卡的最終交付物是什麼？",
    "- 是否有相關文件、API 或系統畫面？",
    "- 是否有 deadline 或優先級？",
    "",
    "建議下一步",
    "- 請設定 ANTHROPIC_API_KEY 以啟用真實 AI 分析",
    "- 補上相關文件與系統連結",
    "- 明確標記 owner 與 reviewer"
  ].join("\n");
}

async function buildSaOutput(card) {
  if (!config.anthropicApiKey) {
    return buildMockSaOutput(card);
  }

  const client = new Anthropic.Anthropic({ apiKey: config.anthropicApiKey });

  const labels = (card.labels || [])
    .map((label) => label.name)
    .filter(Boolean)
    .join(", ");

  // 組裝文字部分
  const textParts = [
    `請針對以下 Trello 卡片產出 SA Review：`,
    ``,
    `卡片名稱：${card.name}`,
    labels ? `Labels：${labels}` : `Labels：無`,
    ``,
    `描述：`,
    card.desc && card.desc.trim() ? card.desc.trim() : "（無描述）"
  ];

  // Checklists
  if (card.checklists && card.checklists.length > 0) {
    textParts.push(``, `Checklists：`);
    for (const list of card.checklists) {
      textParts.push(`【${list.name}】`);
      for (const item of list.items) {
        textParts.push(`  ${item.checked ? "✅" : "⬜"} ${item.name}`);
      }
    }
  }

  // 留言
  if (card.comments && card.comments.length > 0) {
    textParts.push(``, `留言記錄（共 ${card.comments.length} 則）：`);
    for (const c of card.comments) {
      const date = c.date ? new Date(c.date).toLocaleString("zh-TW") : "";
      textParts.push(`[${c.author}${date ? " · " + date : ""}]`);
      textParts.push(c.text);
      textParts.push("");
    }
  }

  // 非圖片附件清單
  const nonImageAttachments = (card.attachments || []).filter(
    (a) => !(a.mimeType || "").startsWith("image/")
  );
  if (nonImageAttachments.length > 0) {
    textParts.push(``, `其他附件：`);
    for (const a of nonImageAttachments) {
      textParts.push(`- ${a.name}`);
    }
  }

  // 有圖片的話告知 Claude
  if (card.imageBlocks && card.imageBlocks.length > 0) {
    textParts.push(``, `附件截圖（共 ${card.imageBlocks.length} 張，已附於下方）：`);
    card.imageBlocks.forEach((img, i) => {
      textParts.push(`- 圖片 ${i + 1}：${img.name}`);
    });
  }

  // 組裝 content 陣列（文字 + 圖片）
  const userContent = [{ type: "text", text: textParts.join("\n") }];

  for (const img of (card.imageBlocks || [])) {
    userContent.push({
      type: "image",
      source: {
        type: "base64",
        media_type: img.mimeType,
        data: img.data
      }
    });
  }

  const stream = client.messages.stream({
    model: "claude-opus-4-8",
    max_tokens: 4096,
    thinking: { type: "adaptive" },
    system: [
      {
        type: "text",
        text: SYSTEM_PROMPT,
        cache_control: { type: "ephemeral" }
      }
    ],
    messages: [{ role: "user", content: userContent }]
  });

  const message = await stream.finalMessage();

  const now = new Date().toISOString();
  const commentCount = (card.comments || []).length;
  const imageCount = (card.imageBlocks || []).length;
  const checklistCount = (card.checklists || []).length;

  const header = [
    `[AI SA Review — claude-opus-4-8]`,
    ``,
    `產生時間: ${now}`,
    `Trello Card: ${card.name}`,
    labels ? `Labels: ${labels}` : `Labels: 無`,
    `讀取來源: 描述${checklistCount ? ` + ${checklistCount} 個 Checklist` : ""}${commentCount ? ` + ${commentCount} 則留言` : ""}${imageCount ? ` + ${imageCount} 張截圖` : ""}`,
    ``
  ].join("\n");

  const body = message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");

  return header + body;
}

module.exports = {
  buildSaOutput,
  buildMockSaOutput
};
