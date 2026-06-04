const CLAUDE_PREFIX = "[Claude]";
const REFRESH_INTERVAL_MS = 3 * 60 * 1000;

const el = {
  statusPill:      document.querySelector("#statusPill"),
  refreshButton:   document.querySelector("#refreshButton"),
  message:         document.querySelector("#message"),
  cardList:        document.querySelector("#cardList"),
  emptyState:      document.querySelector("#emptyState"),
  cardDetail:      document.querySelector("#cardDetail"),
  detailTitle:     document.querySelector("#detailTitle"),
  detailLink:      document.querySelector("#detailLink"),
  detailLabels:    document.querySelector("#detailLabels"),
  sectionDesc:     document.querySelector("#sectionDesc"),
  detailDesc:      document.querySelector("#detailDesc"),
  sectionChecklists: document.querySelector("#sectionChecklists"),
  detailChecklists:  document.querySelector("#detailChecklists"),
  sectionAttachments: document.querySelector("#sectionAttachments"),
  detailAttachments:  document.querySelector("#detailAttachments"),
  sectionComments:   document.querySelector("#sectionComments"),
  detailComments:    document.querySelector("#detailComments"),
  commentCount:      document.querySelector("#commentCount"),
};

let selectedCardId = null;
let cards = [];

// ── Helpers ──────────────────────────────────────────────

function showMessage(text) {
  if (!text) { el.message.classList.add("hidden"); return; }
  el.message.textContent = text;
  el.message.classList.remove("hidden");
}

function formatDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("zh-TW", {
    month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit"
  });
}

function attachmentIcon(mimeType = "") {
  if (mimeType.startsWith("image/")) return "🖼️";
  if (mimeType.includes("pdf")) return "📄";
  if (mimeType.includes("spreadsheet") || mimeType.includes("excel")) return "📊";
  if (mimeType.includes("word") || mimeType.includes("document")) return "📝";
  return "📎";
}

// ── Card status detection ─────────────────────────────────

function cardStatus(comments) {
  if (!comments || comments.length === 0) {
    return { key: "new", dot: "dot-new", label: "等待 Claude 分析" };
  }
  const latest = comments[0]; // 新到舊
  if (latest.text.startsWith(CLAUDE_PREFIX)) {
    return { key: "waiting-you", dot: "dot-waiting-you", label: "等你回覆" };
  }
  return { key: "waiting-claude", dot: "dot-waiting-claude", label: "等待 Claude 回覆" };
}

// ── Render sidebar card list ──────────────────────────────

function renderCardList(cardItems) {
  el.cardList.innerHTML = "";

  if (cardItems.length === 0) {
    el.cardList.innerHTML = `<div class="card-list-empty">
      AI Tasks 目前沒有卡片。<br>把 Trello 卡片拖到「AI Tasks」欄位就會出現在這裡。
    </div>`;
    return;
  }

  for (const card of cardItems) {
    const status = cardStatus(card._comments);

    const item = document.createElement("div");
    item.className = "card-item" + (card.id === selectedCardId ? " selected" : "");
    item.dataset.cardId = card.id;

    const labels = (card.labels || []).filter(l => l.name).map(l =>
      `<span class="label-chip">${l.name}</span>`
    ).join("");

    item.innerHTML = `
      <div class="card-item-name">${card.name}</div>
      <div class="card-item-status">
        <span class="dot ${status.dot}"></span>
        <span>${status.label}</span>
      </div>
      ${labels ? `<div class="card-item-labels">${labels}</div>` : ""}
    `;

    item.addEventListener("click", () => selectCard(card.id));
    el.cardList.appendChild(item);
  }
}

// ── Load AI Tasks cards ───────────────────────────────────

async function loadCards() {
  showMessage("");
  el.refreshButton.textContent = "↻";
  el.refreshButton.disabled = true;

  try {
    const [statusRes, tasksRes] = await Promise.all([
      fetch("/api/status").then(r => r.json()),
      fetch("/api/ai-tasks").then(r => r.json())
    ]);

    // 更新狀態 pill
    const isTrello = statusRes.boardSource === "trello";
    el.statusPill.textContent = isTrello ? "Trello" : "Demo";
    el.statusPill.className = "status-pill " + (isTrello ? "live" : "demo");

    if (tasksRes.listMissing) {
      showMessage("找不到「AI Tasks」欄位，請在 Trello board 建立此欄位。");
      el.cardList.innerHTML = "";
      return;
    }

    // 為每張卡撈留言（判斷狀態用），並行撈取
    const cardWithComments = await Promise.all(
      (tasksRes.cards || []).map(async (card) => {
        try {
          const details = await fetch(`/api/cards/${card.id}/details`).then(r => r.json());
          return { ...card, _comments: details.comments || [] };
        } catch {
          return { ...card, _comments: [] };
        }
      })
    );

    cards = cardWithComments;
    renderCardList(cards);

    // 如果有選取的卡片，重新載入詳情
    if (selectedCardId) {
      const still = cards.find(c => c.id === selectedCardId);
      if (still) renderDetail(selectedCardId, still._comments);
    }

  } catch (err) {
    showMessage("載入失敗：" + err.message);
  } finally {
    el.refreshButton.disabled = false;
    el.refreshButton.textContent = "↻";
  }
}

// ── Select & render card detail ───────────────────────────

async function selectCard(cardId) {
  selectedCardId = cardId;
  document.querySelectorAll(".card-item").forEach(el => {
    el.classList.toggle("selected", el.dataset.cardId === cardId);
  });

  el.emptyState.classList.add("hidden");
  el.cardDetail.classList.remove("hidden");
  el.detailTitle.textContent = "載入中...";

  try {
    const data = await fetch(`/api/cards/${cardId}/details`).then(r => r.json());
    renderDetail(cardId, data.comments, data.card, data.checklists, data.attachments);
  } catch (err) {
    el.detailTitle.textContent = "載入失敗";
  }
}

function renderDetail(cardId, comments, card, checklists, attachments) {
  const baseCard = cards.find(c => c.id === cardId) || {};
  const c = card || baseCard;

  // Header
  el.detailTitle.textContent = c.name || "";
  el.detailLink.href = c.shortUrl || "#";

  // Labels
  el.detailLabels.innerHTML = (c.labels || []).filter(l => l.name).map(l =>
    `<span class="label-chip">${l.name}</span>`
  ).join("");

  // Description
  if (c.desc && c.desc.trim()) {
    el.detailDesc.textContent = c.desc.trim();
    el.sectionDesc.classList.remove("hidden");
  } else {
    el.sectionDesc.classList.add("hidden");
  }

  // Checklists
  if (checklists && checklists.length > 0) {
    el.detailChecklists.innerHTML = checklists.map(list => `
      <div class="checklist-group">
        <div class="checklist-name">${list.name}</div>
        ${list.items.map(item => `
          <div class="checklist-item ${item.checked ? "done" : ""}">
            <input type="checkbox" ${item.checked ? "checked" : ""} disabled />
            <span>${item.name}</span>
          </div>
        `).join("")}
      </div>
    `).join("");
    el.sectionChecklists.classList.remove("hidden");
  } else {
    el.sectionChecklists.classList.add("hidden");
  }

  // Attachments
  if (attachments && attachments.length > 0) {
    el.detailAttachments.innerHTML = attachments.map(att => `
      <a class="attachment-item" href="${att.url}" target="_blank" rel="noreferrer">
        <span class="attachment-icon">${attachmentIcon(att.mimeType)}</span>
        <span class="attachment-name">${att.name}</span>
      </a>
    `).join("");
    el.sectionAttachments.classList.remove("hidden");
  } else {
    el.sectionAttachments.classList.add("hidden");
  }

  // Comments
  if (comments && comments.length > 0) {
    el.commentCount.textContent = comments.length;
    // comments 是新到舊，顯示時反轉成舊到新
    const sorted = [...comments].reverse();
    el.detailComments.innerHTML = sorted.map(comment => {
      const isClaude = comment.text.startsWith(CLAUDE_PREFIX);
      const text = isClaude ? comment.text.slice(CLAUDE_PREFIX.length).trim() : comment.text;
      return `
        <div class="comment-bubble ${isClaude ? "claude" : "user"}">
          <div class="comment-meta">
            <span class="comment-author">${isClaude ? "✦ Claude" : comment.author}</span>
            <span class="comment-date">${formatDate(comment.date)}</span>
          </div>
          <div class="comment-text">${escapeHtml(text)}</div>
        </div>
      `;
    }).join("");
    el.sectionComments.classList.remove("hidden");
  } else {
    el.sectionComments.classList.add("hidden");
  }
}

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── Init ─────────────────────────────────────────────────

el.refreshButton.addEventListener("click", loadCards);
loadCards();
setInterval(loadCards, REFRESH_INTERVAL_MS);
