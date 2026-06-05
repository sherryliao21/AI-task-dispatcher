const fs = require("fs");
const path = require("path");

function loadDotEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");

  if (!fs.existsSync(envPath)) {
    return;
  }

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const equalsIndex = line.indexOf("=");
    if (equalsIndex === -1) continue;

    const key = line.slice(0, equalsIndex).trim();
    let value = line.slice(equalsIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

loadDotEnvLocal();

const config = {
  port: Number(process.env.PORT || 3000),
  trelloApiKey: process.env.TRELLO_API_KEY || "",
  trelloToken: process.env.TRELLO_TOKEN || "",
  trelloBoardUrl: process.env.TRELLO_BOARD_URL || "",
  trelloBoardId: process.env.TRELLO_BOARD_ID || "",
  trelloListFilter: (process.env.TRELLO_LIST_FILTER || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean),
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
  openAiApiKey: process.env.OPENAI_API_KEY || "",
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || ""
};

function hasTrelloConfig() {
  return Boolean(
    config.trelloApiKey &&
      config.trelloToken &&
      (config.trelloBoardUrl || config.trelloBoardId)
  );
}

module.exports = {
  config,
  hasTrelloConfig
};
