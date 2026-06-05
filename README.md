# AI Task Dispatcher

以 Trello 作為 Kanban 介面，透過 AI 自動處理指定任務並回寫結果，讓你專注在工作安排與成果審閱。

---

## 架構演進

### MVP 1 — 本機手動觸發
把 Trello 當作 Kanban 主控台，建立一個本機 web app 讀取 board cards。使用者手動按下 `Run AI` 產生 SA Review 草稿預覽，確認後再按 `Post to Trello` 回寫成留言。AI 採用 mock output，不需要 API key 也能驗證完整流程。

**技術：** Node.js HTTP server、Trello REST API、前端靜態頁面

---

### MVP 2 — 串接真實 AI
將 mock output 替換為真實的 Claude API（claude-opus-4），支援讀取卡片描述、Checklist、留言記錄與圖片附件，產出結構化的 SA Review。加入 Extended Thinking 讓 Claude 先推理再產出，提升分析品質。

**技術：** Anthropic SDK、claude-opus-4、multimodal（文字 + 圖片）、prompt caching

---

### MVP 3 — 對話式需求釐清
在正式產出前加入多輪對話階段。卡片移入 `AI Tasks` 後，Claude 先分析內容提出釐清問題，與使用者來回討論；使用者確認後才切換到產出模式，輸出完整 SA Spec。對話歷史透過 Trello 留言記錄保存，Claude 的留言以 `[Claude]` 前綴識別。

搭配 3 分鐘輪詢（poller）偵測 AI Tasks 欄位的新卡片與新留言。

**技術：** 多輪對話管理、Trello 留言作為對話記憶、背景 polling

---

### MVP 4 — Webhook 全自動觸發（當前版本）
以 Trello Webhook 取代主動輪詢，卡片一移入 `AI Tasks` 即時觸發 AI 工作，完成後自動移至 `AI Review`。使用者在 `AI Review` 留言後，AI 偵測到新留言並移回 `AI Tasks` 進行修正，完成後再移回 `AI Review`，形成完整的人機協作迴圈。

加入 Discord Webhook 通知，AI 完成或修正後即時推播摘要與 Trello 連結，不需要主動查看 board。

留言「結案」可終止迴圈，任務由使用者手動移至完成。

**技術：** Trello Webhook、Cloudflare Tunnel（本機測試）、Discord Webhook 通知、Railway（部署目標）

---

## 系統架構

```
使用者拖拉卡片至 [AI Tasks]
        │
        ▼
Trello Webhook → POST /webhook/trello
        │
        ▼
AI 讀取卡片描述、附件、留言
        │
        ▼
Claude 產出結果 → 回寫 Trello 留言
        │
        ▼
卡片自動移至 [AI Review]
        │
        ▼
Discord 推播通知（摘要 + Trello 連結）
        │
        ▼
使用者審閱，在 Trello 留言回饋
        │
   ┌────┴────┐
結案      繼續修正
  │           │
手動移至    AI 偵測新留言
 [完成]   → 移回 AI Tasks
          → 修正後移回 AI Review
          → Discord 再次通知
```

---

## 卡片格式

AI 依卡片描述中的 header 判斷任務類型與產出格式，詳見 [`docs/card-format.md`](docs/card-format.md)。

目前支援的任務類型：
- 報告書起草
- 報告書錯字檢查
- 整理會議紀錄
- 介面雛型設計
- 繪製流程圖

---

## 環境設定

複製 `.env.local.example` 為 `.env.local`，填入以下設定：

```env
TRELLO_API_KEY=        # Trello API key
TRELLO_TOKEN=          # Trello token
TRELLO_BOARD_URL=      # Board URL 或 shortlink
ANTHROPIC_API_KEY=     # Claude API key
DISCORD_WEBHOOK_URL=   # Discord 頻道 Webhook URL
PORT=3000
```

---

## 啟動

**本機開發（含 tunnel + 自動註冊 webhook）：**
```bash
npm run dev:tunnel
```

**單純啟動 server（不開 tunnel）：**
```bash
npm run dev
```

---

## Trello Board 欄位設定

需建立以下兩個 list：

| List 名稱 | 用途 |
|-----------|------|
| `AI Tasks` | 拖入後觸發 AI 自動處理 |
| `AI Review` | AI 完成後自動移入，等待人工審閱 |
