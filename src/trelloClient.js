const { config } = require("./config");

const TRELLO_API_BASE = "https://api.trello.com/1";

class TrelloError extends Error {
  constructor(message, status, details) {
    super(message);
    this.name = "TrelloError";
    this.status = status;
    this.details = details;
  }
}

function getBoardIdentifier() {
  if (config.trelloBoardId) {
    return config.trelloBoardId;
  }

  const url = config.trelloBoardUrl.trim();
  const match = url.match(/trello\.com\/b\/([^/]+)/i);
  if (match) {
    return match[1];
  }

  return url;
}

function withAuth(url) {
  const parsed = new URL(url);
  parsed.searchParams.set("key", config.trelloApiKey);
  parsed.searchParams.set("token", config.trelloToken);
  return parsed.toString();
}

async function trelloFetch(path, options = {}) {
  const url = withAuth(`${TRELLO_API_BASE}${path}`);
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers || {})
    }
  });

  if (!response.ok) {
    const details = await response.text();
    throw new TrelloError(
      `Trello API request failed: ${response.status} ${response.statusText}`,
      response.status,
      details
    );
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

function filterLists(lists) {
  if (!config.trelloListFilter.length) {
    return lists;
  }

  const allowed = new Set(
    config.trelloListFilter.map((item) => item.toLocaleLowerCase())
  );

  return lists.filter((list) => allowed.has(list.name.toLocaleLowerCase()));
}

async function getBoardWithCards() {
  const boardId = getBoardIdentifier();

  const board = await trelloFetch(
    `/boards/${encodeURIComponent(boardId)}?fields=name,url,shortUrl`
  );

  const lists = await trelloFetch(
    `/boards/${encodeURIComponent(
      board.id
    )}/lists?filter=open&fields=name,pos&cards=open&card_fields=name,desc,idList,shortUrl,url,dateLastActivity,labels`
  );

  return {
    mode: "trello",
    board,
    lists: filterLists(lists).map((list) => ({
      id: list.id,
      name: list.name,
      cards: (list.cards || []).map((card) => ({
        id: card.id,
        name: card.name,
        desc: card.desc || "",
        idList: card.idList,
        shortUrl: card.shortUrl || card.url,
        labels: card.labels || [],
        dateLastActivity: card.dateLastActivity
      }))
    }))
  };
}

async function getCard(cardId) {
  return trelloFetch(
    `/cards/${encodeURIComponent(
      cardId
    )}?fields=name,desc,idList,shortUrl,url,dateLastActivity,labels`
  );
}

async function getCardComments(cardId) {
  const actions = await trelloFetch(
    `/cards/${encodeURIComponent(cardId)}/actions?filter=commentCard&limit=50&fields=data,memberCreator,date`
  );
  return (actions || []).map((action) => ({
    author: action.memberCreator?.fullName || action.memberCreator?.username || "Unknown",
    username: action.memberCreator?.username || "",
    date: action.date,
    text: action.data?.text || ""
  }));
}

async function getListByName(boardId, listName) {
  const lists = await trelloFetch(
    `/boards/${encodeURIComponent(boardId)}/lists?filter=open&fields=id,name`
  );
  return (lists || []).find(
    (l) => l.name.toLowerCase() === listName.toLowerCase()
  ) || null;
}

async function getCardsInList(listId) {
  return trelloFetch(
    `/lists/${encodeURIComponent(listId)}/cards?fields=name,desc,idList,shortUrl,dateLastActivity,labels`
  );
}

async function moveCardToList(cardId, listId) {
  return trelloFetch(`/cards/${encodeURIComponent(cardId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ idList: listId })
  });
}

async function getCardAttachments(cardId) {
  return trelloFetch(
    `/cards/${encodeURIComponent(cardId)}/attachments?fields=name,url,mimeType,bytes`
  );
}

async function getCardChecklists(cardId) {
  const lists = await trelloFetch(
    `/cards/${encodeURIComponent(cardId)}/checklists?checkItems=all&checkItem_fields=name,state`
  );
  return (lists || []).map((list) => ({
    name: list.name,
    items: (list.checkItems || []).map((item) => ({
      name: item.name,
      checked: item.state === "complete"
    }))
  }));
}

async function downloadAttachmentAsBase64(url) {
  const authedUrl = withAuth(url);
  const response = await fetch(authedUrl);
  if (!response.ok) return null;
  const buffer = await response.arrayBuffer();
  return Buffer.from(buffer).toString("base64");
}

async function getCardEnrichedData(cardId) {
  const [comments, attachments, checklists] = await Promise.all([
    getCardComments(cardId),
    getCardAttachments(cardId),
    getCardChecklists(cardId)
  ]);
  return { comments, attachments, checklists };
}

async function addComment(cardId, text) {
  const body = new URLSearchParams();
  body.set("text", text);

  return trelloFetch(`/cards/${encodeURIComponent(cardId)}/actions/comments`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });
}

module.exports = {
  TrelloError,
  getBoardIdentifier,
  addComment,
  getBoardWithCards,
  getCard,
  getCardComments,
  getCardEnrichedData,
  downloadAttachmentAsBase64,
  getListByName,
  getCardsInList,
  moveCardToList
};
