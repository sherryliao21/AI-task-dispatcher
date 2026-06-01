# Trello AI SA Agent

本機版 MVP 1：把 Trello 當作 Kanban 主控台，這個小型 web app 讀取 board cards，讓你按 `Run AI` 產生 SA review 草稿，並把結果回寫到 Trello card comment。

目前 AI 使用 mock output，不需要 OpenAI API key 也可以先驗證流程。Trello key/token/board URL 填好後，就能讀取真實 board 並回寫 comment。

## 功能

- 讀取 Trello board lists/cards
- 依 list 顯示 card
- 選擇 card 後顯示 description、labels、Trello 連結
- 按 `Run AI` 產生 mock SA output 預覽
- 確認預覽內容後，再按 `Post to Trello` 才會回寫成 Trello comment
- 若尚未設定 Trello credentials，使用 demo board，方便先看操作流程

## 設定

複製 `.env.local.example` 成 `.env.local`，填入：

```env
TRELLO_API_KEY=你的 Trello API key
TRELLO_TOKEN=你的 Trello token
TRELLO_BOARD_URL=你的 Trello board URL
PORT=3000
```

`OPENAI_API_KEY` 目前可以先留空，因為這版先用 mock AI。

## 啟動

```bash
npm run dev
```

然後打開：

```text
http://localhost:3000
```

## MVP 1 範圍

這版先不做部署、不做 webhook、不做資料庫。目標是確認 Trello API 讀寫與你的 SA review 操作流程是否順手。

下一版可以把 mock AI service 換成真正 OpenAI API，並加入 Trello webhook：卡片移到 `Ready for AI` 後自動觸發，完成後移到 `Ready for Review`。

## 防呆機制

`Run AI` 只會產生預覽，不會直接寫回 Trello。只有在你按下 `Post to Trello`，並在確認視窗按確定後，app 才會把目前的 AI output 新增到該 Trello card 的留言區。
