const Anthropic = require("@anthropic-ai/sdk");
const { config } = require("./config");

const CLAUDE_PREFIX = "[Claude]";

const SYSTEM_PROMPT = `你是一位資深 System Analyst（SA），正在透過 Trello 卡片的留言區跟用戶討論一張 ticket 的需求。

你的工作流程分兩個階段：

【分析與討論階段】
- 仔細閱讀卡片的所有資訊（描述、checklist、留言、截圖）
- 找出不清楚、有歧義、或缺少的資訊
- 用條列式提出具體問題，每次最多問 3 個最重要的問題
- 回答用戶的疑問，協助釐清需求
- 語氣友善、專業，像同事討論一樣自然

【產出階段】
當用戶說「可以了」、「沒問題」、「開始吧」、「go」、「proceed」等確認詞時，切換到產出模式，根據討論結果直接產出完整的 SA Spec，格式如下：

## SA Spec：[卡片名稱]

### 背景與目標
（說明這個需求的來龍去脈和要達成的目標）

### Scope
- （包含的項目）

### Out of Scope
- （不包含的項目）

### 功能需求
（詳細說明需要實作的功能）

### Acceptance Criteria
- [ ] （可驗收的條件）

### 技術考量
（如果有的話）

### 待確認事項
（如果還有未解決的問題）

請以繁體中文回答。留言開頭不要加 [Claude] 標記，那是系統自動加的。`;

// 觸發詞：使用者說這些代表「可以開始產出了」
const PROCEED_TRIGGERS = [
  "可以了", "沒問題", "開始吧", "go", "proceed",
  "ok", "好了", "可以", "沒有問題", "確認", "開始"
];

function isProceedSignal(text) {
  const normalized = text.trim().toLowerCase();
  return PROCEED_TRIGGERS.some((trigger) =>
    normalized === trigger || normalized === trigger + "。" || normalized === trigger + "!"
  );
}

function isClaudeComment(comment) {
  return comment.text.startsWith(CLAUDE_PREFIX);
}

/**
 * 把 Trello comments 轉成 Claude messages 格式
 * Claude 的留言 → assistant
 * 其他人的留言 → user
 * comments 是從新到舊排列（Trello API 預設），需要反轉
 */
function buildConversationHistory(comments) {
  const sorted = [...comments].reverse(); // 舊到新

  const messages = [];
  for (const comment of sorted) {
    if (isClaudeComment(comment)) {
      // 去掉 [Claude] 前綴再送給 Claude
      const text = comment.text.slice(CLAUDE_PREFIX.length).trim();
      messages.push({ role: "assistant", content: text });
    } else {
      messages.push({ role: "user", content: comment.text });
    }
  }

  // Claude messages 必須以 user 開頭，而且不能有連續相同 role
  // 合併相鄰同 role 的訊息
  const merged = [];
  for (const msg of messages) {
    if (merged.length > 0 && merged[merged.length - 1].role === msg.role) {
      merged[merged.length - 1].content += "\n\n" + msg.content;
    } else {
      merged.push({ ...msg });
    }
  }

  // 確保第一則是 user
  if (merged.length > 0 && merged[0].role === "assistant") {
    merged.shift();
  }

  return merged;
}

/**
 * 卡片第一次進入 AI Tasks，Claude 發第一則分析留言
 */
async function generateFirstMessage(card, enriched, imageBlocks) {
  const client = new Anthropic.Anthropic({ apiKey: config.anthropicApiKey });

  const labels = (card.labels || [])
    .map((l) => l.name).filter(Boolean).join(", ");

  const textParts = [
    `這是一張剛移入 AI Tasks 的 Trello 卡片，請分析內容並提出釐清問題。`,
    ``,
    `卡片名稱：${card.name}`,
    labels ? `Labels：${labels}` : `Labels：無`,
    ``,
    `描述：`,
    card.desc && card.desc.trim() ? card.desc.trim() : "（無描述）"
  ];

  if (enriched.checklists && enriched.checklists.length > 0) {
    textParts.push(``, `Checklists：`);
    for (const list of enriched.checklists) {
      textParts.push(`【${list.name}】`);
      for (const item of list.items) {
        textParts.push(`  ${item.checked ? "✅" : "⬜"} ${item.name}`);
      }
    }
  }

  if (imageBlocks && imageBlocks.length > 0) {
    textParts.push(``, `附件截圖（共 ${imageBlocks.length} 張，已附於下方）`);
  }

  const userContent = [{ type: "text", text: textParts.join("\n") }];
  for (const img of (imageBlocks || [])) {
    userContent.push({
      type: "image",
      source: { type: "base64", media_type: img.mimeType, data: img.data }
    });
  }

  const stream = client.messages.stream({
    model: "claude-opus-4-8",
    max_tokens: 2048,
    thinking: { type: "adaptive" },
    system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: userContent }]
  });

  const message = await stream.finalMessage();
  return message.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
}

/**
 * 使用者回覆後，Claude 繼續對話或切換到產出模式
 */
async function generateReply(card, comments) {
  const client = new Anthropic.Anthropic({ apiKey: config.anthropicApiKey });

  const history = buildConversationHistory(comments);
  if (history.length === 0) return null;

  // 檢查最新一則用戶留言是否是觸發詞
  const lastUserMsg = [...history].reverse().find((m) => m.role === "user");
  const shouldProceed = lastUserMsg && isProceedSignal(lastUserMsg.content);

  // 如果是觸發詞，在最後加一個 system reminder
  const messages = [...history];
  if (shouldProceed) {
    const last = messages[messages.length - 1];
    if (last.role === "user") {
      messages[messages.length - 1] = {
        role: "user",
        content: last.content + "\n\n（請切換到產出模式，產出完整的 SA Spec）"
      };
    }
  }

  const labels = (card.labels || []).map((l) => l.name).filter(Boolean).join(", ");
  const systemWithContext = `${SYSTEM_PROMPT}\n\n---\n卡片名稱：${card.name}${labels ? `\nLabels：${labels}` : ""}\n描述：${card.desc && card.desc.trim() ? card.desc.trim() : "（無描述）"}`;

  const stream = client.messages.stream({
    model: "claude-opus-4-8",
    max_tokens: shouldProceed ? 4096 : 2048,
    thinking: { type: "adaptive" },
    system: [{ type: "text", text: systemWithContext, cache_control: { type: "ephemeral" } }],
    messages
  });

  const message = await stream.finalMessage();
  return message.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
}

const REVISION_PREFIX = "請參照以下意見修正：";

function isRevisionRequest(text) {
  return text.trimStart().startsWith(REVISION_PREFIX);
}

module.exports = {
  CLAUDE_PREFIX,
  REVISION_PREFIX,
  isClaudeComment,
  isRevisionRequest,
  generateFirstMessage,
  generateReply
};
