import type { FastifyInstance } from "fastify";
import { ZodError, z } from "zod";
import { env } from "../config/env.js";
import { checkPostgres } from "../db/client.js";
import { listMemoryEvents } from "../db/memoryRepo.js";
import { isModelReady } from "../embeddings/minilm.js";
import { chatSystemPrompt } from "../llm/prompts.js";
import { generateChatReply } from "../llm/provider.js";
import { checkRedis } from "../queue/connection.js";
import { MemoryCategorySchema, type Memory, type MemoryEvent, type SearchResult } from "../types/memory.js";
import { deleteUserMemory, ingestText, listUserMemories, searchMemories } from "./memoryActions.js";
import { addClient, removeClient } from "./sse.js";

const ChatBodySchema = z.object({
  userId: z.string().trim().min(1),
  message: z.string().trim().min(1),
});

const IngestBodySchema = z.object({
  userId: z.string().trim().min(1),
  text: z.string().trim().min(1),
});

const UserIdSchema = z.object({
  userId: z.string().trim().min(1),
});

const ListQuerySchema = z.object({
  userId: z.string().trim().min(1),
  q: z.string().trim().optional(),
  category: MemoryCategorySchema.optional(),
});

const EventsQuerySchema = z.object({
  userId: z.string().trim().min(1),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const MemoryIdSchema = z.object({
  id: z.string().uuid(),
});

function validationBody(error: ZodError): { error: string; message: string; fields: Array<{ path: string; message: string }> } {
  return {
    error: "validation_error",
    message: "Request validation failed",
    fields: error.issues.map((issue) => ({
      path: issue.path.join(".") || "request",
      message: issue.message,
    })),
  };
}

function memoryJson(memory: Memory): {
  id: string;
  userId: string;
  content: string;
  category: string;
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
} {
  return {
    id: memory.id,
    userId: memory.userId,
    content: memory.content,
    category: memory.category,
    metadata: memory.metadata,
    isActive: memory.isActive,
    createdAt: memory.createdAt.toISOString(),
    updatedAt: memory.updatedAt.toISOString(),
  };
}

function searchJson(result: SearchResult): {
  id: string;
  content: string;
  category: string;
  rrfScore: number;
  updatedAt: string;
} {
  return {
    id: result.id,
    content: result.content,
    category: result.category,
    rrfScore: result.rrfScore,
    updatedAt: result.updatedAt.toISOString(),
  };
}

function eventJson(event: MemoryEvent): {
  id: string;
  userId: string;
  memoryId: string | null;
  action: string;
  previousContent: string | null;
  newContent: string | null;
  reason: string | null;
  createdAt: string;
} {
  return {
    id: event.id,
    userId: event.userId,
    memoryId: event.memoryId,
    action: event.action,
    previousContent: event.previousContent,
    newContent: event.newContent,
    reason: event.reason,
    createdAt: event.createdAt.toISOString(),
  };
}

export async function registerApiRoutes(app: FastifyInstance): Promise<void> {
  app.setErrorHandler((error: unknown, request, reply) => {
    request.log.error({ err: error }, "Request failed");
    if (reply.sent) {
      return;
    }
    const statusCode =
      typeof error === "object" && error !== null && "statusCode" in error && typeof error.statusCode === "number"
        ? error.statusCode
        : 500;
    const message = error instanceof Error ? error.message : "Request failed";
    if (statusCode >= 500) {
      return reply.code(500).send({ error: "internal_error", message: "Request failed" });
    }
    return reply.code(statusCode).send({ error: "request_failed", message });
  });

  app.get("/api/health", async (_request, reply) => {
    let postgres = "disconnected";
    let redisStatus = "disconnected";

    try {
      await checkPostgres();
      postgres = "connected";
    } catch (error) {
      app.log.error({ err: error }, "Postgres health check failed");
    }

    try {
      await checkRedis();
      redisStatus = "connected";
    } catch (error) {
      app.log.error({ err: error }, "Redis health check failed");
    }

    const ok = postgres === "connected" && redisStatus === "connected";
    return reply.code(ok ? 200 : 503).send({
      status: ok ? "ok" : "degraded",
      postgres,
      redis: redisStatus,
      embeddings: isModelReady() ? "ready" : "loading",
    });
  });

  app.post("/api/chat", async (request, reply) => {
    const parsed = ChatBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(validationBody(parsed.error));
    }
    const { userId, message } = parsed.data;
    const memories = await searchMemories(userId, message, 5);
    const replyText = await generateChatReply(chatSystemPrompt(memories), message);
    const job = await ingestText(userId, message);
    return reply.send({
      reply: replyText,
      memoriesUsed: memories.map(searchJson),
      jobId: job.jobId,
    });
  });

  app.post("/api/memories/ingest", async (request, reply) => {
    const parsed = IngestBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(validationBody(parsed.error));
    }
    const job = await ingestText(parsed.data.userId, parsed.data.text);
    return reply.code(202).send(job);
  });

  app.get("/api/memories", async (request, reply) => {
    const parsed = ListQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send(validationBody(parsed.error));
    }
    const { userId, q, category } = parsed.data;
    if (q) {
      const memories = await searchMemories(userId, q, 5);
      return reply.send({ memories: memories.map(searchJson) });
    }
    const memories = await listUserMemories(userId, category);
    return reply.send({ memories: memories.map(memoryJson) });
  });

  app.delete("/api/memories/:id", async (request, reply) => {
    const params = MemoryIdSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send(validationBody(params.error));
    }
    const queryUser = UserIdSchema.safeParse(request.query);
    const bodyUser = UserIdSchema.safeParse(request.body ?? {});
    let userId: string;
    if (queryUser.success) {
      userId = queryUser.data.userId;
    } else if (bodyUser.success) {
      userId = bodyUser.data.userId;
    } else {
      return reply.code(400).send(validationBody(queryUser.error));
    }
    const event = await deleteUserMemory(userId, params.data.id);
    if (!event) {
      return reply.code(404).send({
        error: "memory_not_found",
        message: "No active memory for this user",
      });
    }
    return reply.send({ deleted: true, event: eventJson(event) });
  });

  app.get("/api/events", async (request, reply) => {
    const parsed = EventsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send(validationBody(parsed.error));
    }
    const events = await listMemoryEvents(parsed.data.userId, parsed.data.limit ?? 50);
    return reply.send({ events: events.map(eventJson) });
  });

  app.get("/api/stream", async (request, reply) => {
    const parsed = UserIdSchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send(validationBody(parsed.error));
    }
    const { userId } = parsed.data;
    reply.hijack();
    request.raw.setTimeout(0);
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": env.CORS_ORIGIN,
    });
    addClient(userId, reply);
    reply.raw.write(`event: ping\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const heartbeat = setInterval(() => {
      reply.raw.write(`: heartbeat\n\n`);
    }, 25_000);

    const close = (): void => {
      clearInterval(heartbeat);
      removeClient(userId, reply);
    };
    request.raw.on("close", close);
    reply.raw.on("error", (error) => {
      request.log.error({ err: error, userId }, "SSE connection failed");
      close();
    });
  });
}
