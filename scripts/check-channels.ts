import { config as loadEnv } from "dotenv";
import { Bot } from "grammy";
import { loadConfig } from "../src/config.js";

loadEnv({ path: [".env.local", ".env"] });

const config = loadConfig();
const bot = new Bot(config.botToken);

const me = await bot.api.getMe();
console.log(`bot: @${me.username} (id ${me.id})`);

for (const channel of config.channels) {
  try {
    const chat = await bot.api.getChat(channel.chatId);
    const title = "title" in chat ? chat.title : channel.chatId;
    let membership = "unknown";
    try {
      const member = await bot.api.getChatMember(channel.chatId, me.id);
      membership = member.status;
    } catch (error) {
      membership = `error: ${error instanceof Error ? error.message : String(error)}`;
    }
    console.log(`✔ ${channel.chatId} — "${title}" — bot status: ${membership}`);
  } catch (error) {
    console.log(
      `✖ ${channel.chatId} — ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
