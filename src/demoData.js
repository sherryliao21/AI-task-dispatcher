const demoBoard = {
  mode: "demo",
  board: {
    id: "demo-board",
    name: "Demo SA Kanban",
    url: "https://trello.com/"
  },
  lists: [
    {
      id: "demo-inbox",
      name: "Inbox",
      cards: [
        {
          id: "demo-card-1",
          name: "確認會員系統 API 欄位異動影響",
          desc:
            "PM 提到會員 API 可能會新增 companyId 與 accountType，需要確認對現有後台、報表與同步流程的影響。",
          idList: "demo-inbox",
          shortUrl: "https://trello.com/c/demo1",
          labels: [{ name: "SA", color: "blue" }],
          dateLastActivity: "2026-06-01T06:30:00.000Z"
        }
      ]
    },
    {
      id: "demo-ready",
      name: "Ready for AI",
      cards: [
        {
          id: "demo-card-2",
          name: "整理付款失敗通知流程需求",
          desc:
            "需要把付款失敗後的通知流程整理成給工程看的規格，包含 email、站內通知、重試規則與例外情境。",
          idList: "demo-ready",
          shortUrl: "https://trello.com/c/demo2",
          labels: [{ name: "Ready for AI", color: "green" }],
          dateLastActivity: "2026-06-01T07:20:00.000Z"
        }
      ]
    },
    {
      id: "demo-review",
      name: "Ready for Review",
      cards: []
    }
  ]
};

module.exports = {
  demoBoard
};
