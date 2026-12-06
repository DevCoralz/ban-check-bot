// Loaded first by src/bot.ts: project secrets live in .env.local, so it has to
// be read before any other module (chatStore, config) looks at process.env.
import { config as loadEnv } from "dotenv";

loadEnv({ path: [".env.local", ".env"] });
