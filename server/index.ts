import { journalRoot } from "./session/journal.js";
import { existsSync } from "node:fs";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import fastifyStatic from "@fastify/static";
import { assertAgentsConfigured, config } from "./config.js";
import { checkRoles } from "./agents/prompt-loader.js";
import { getVoiceProvider } from "./voice/provider.js";
import { authorized, handleConnection } from "./ws/handler.js";

import { listAvailableModels } from "./deepagents/runtime.js";

async function main(): Promise<void> {
  await journalRoot();
  assertAgentsConfigured();
  const credential = process.env.SESSION_TOKEN ?? "";
  if (!/^[\w-]{32,128}$/.test(credential)) {
    console.error("Set SESSION_TOKEN to 32–128 random letters, digits, underscores or hyphens.");
    throw new Error("Invalid session credential");
  }
  if (!["browser", "gemini", "openai"].includes(config.voice.provider)) throw new Error("Invalid voice provider");
  await checkRoles();
  await getVoiceProvider();

  const app = Fastify({ logger: false });
  await app.register(websocket, { options: { maxPayload: 8 * 1024 * 1024 } });
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("X-Frame-Options", "DENY").header("Cache-Control", "no-store");
    return payload;
  });

  app.get("/api/health", async () => ({
    ok: true,
    runtime: "deepagents-typescript",
    voiceProvider: config.voice.provider,
  }));
  app.get("/api/models", async () => ({ models: listAvailableModels(), voiceProvider: config.voice.provider }));


  await app.register(async (f) => {
    f.get("/ws", {
      websocket: true,
      preValidation: async (request, reply) => {
        if (!authorized(request.headers, config.port, credential)) return reply.code(403).send();
      },
    }, (socket) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void handleConnection(socket as any);
    });
  });

  if (existsSync(config.paths.webDist)) {
    await app.register(fastifyStatic, { root: config.paths.webDist, prefix: "/" });
  } else {
    app.get("/", async () => ({
      message:
        "Server running. In dev, open the Vite dev server (npm run dev → http://localhost:5173). " +
        "For production, build the frontend with `npm run build`.",
    }));
  }

  await app.listen({ port: config.port, host: "127.0.0.1" });
  app.log.info(`Voice provider: ${config.voice.provider}`);
}

main().catch(() => {
  console.error("Server configuration or startup failed.");

  process.exit(1);
});