import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { registerApiRoutes } from "./api/routes.js";
import { env } from "./config/env.js";
import { registerMcp } from "./mcp/server.js";

export async function createApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });
  await app.register(cors, {
    origin: env.CORS_ORIGIN,
    methods: ["GET", "HEAD", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Accept", "mcp-session-id", "mcp-protocol-version", "Last-Event-ID"],
    exposedHeaders: ["mcp-session-id", "mcp-protocol-version"],
  });
  await registerApiRoutes(app);
  registerMcp(app);
  return app;
}
