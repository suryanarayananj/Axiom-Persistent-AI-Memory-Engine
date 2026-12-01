import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MemoryCategorySchema } from "../types/memory.js";
import { deleteUserMemory, ingestText, listUserMemories, searchMemories } from "../api/memoryActions.js";

function textResult(payload: unknown, isError = false): {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
} {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function createAxiomMcpServer(): McpServer {
  const server = new McpServer({ name: "axiom", version: "0.1.0" });

  server.registerTool(
    "add_memory",
    {
      description: "Queue raw text for durable memory extraction.",
      inputSchema: {
        user_id: z.string().trim().min(1),
        text: z.string().trim().min(1),
      },
    },
    async ({ user_id, text }) => {
      const job = await ingestText(user_id, text);
      return textResult({ jobId: job.jobId, status: job.status });
    },
  );

  server.registerTool(
    "search_memory",
    {
      description: "Search active memories with hybrid vector and keyword retrieval.",
      inputSchema: {
        user_id: z.string().trim().min(1),
        query: z.string().trim().min(1),
        limit: z.number().int().min(1).max(20).optional(),
      },
    },
    async ({ user_id, query, limit }) => {
      const memories = await searchMemories(user_id, query, limit ?? 5);
      return textResult({
        memories: memories.map((memory) => ({
          id: memory.id,
          content: memory.content,
          category: memory.category,
          rrf_score: memory.rrfScore,
          updated_at: memory.updatedAt.toISOString(),
        })),
      });
    },
  );

  server.registerTool(
    "list_memories",
    {
      description: "List active memories for a user, optionally filtered by category.",
      inputSchema: {
        user_id: z.string().trim().min(1),
        category: MemoryCategorySchema.optional(),
      },
    },
    async ({ user_id, category }) => {
      const memories = await listUserMemories(user_id, category);
      return textResult({
        memories: memories.map((memory) => ({
          id: memory.id,
          user_id: memory.userId,
          content: memory.content,
          category: memory.category,
          is_active: memory.isActive,
          created_at: memory.createdAt.toISOString(),
          updated_at: memory.updatedAt.toISOString(),
        })),
      });
    },
  );

  server.registerTool(
    "delete_memory",
    {
      description: "Soft-delete one active memory owned by the user.",
      inputSchema: {
        user_id: z.string().trim().min(1),
        memory_id: z.string().uuid(),
      },
    },
    async ({ user_id, memory_id }) => {
      const event = await deleteUserMemory(user_id, memory_id);
      if (!event) {
        return textResult({ error: "memory_not_found", message: "No active memory for this user" }, true);
      }
      return textResult({
        deleted: true,
        memory_id: event.memoryId,
        action: event.action,
      });
    },
  );

  return server;
}

export function registerMcp(app: FastifyInstance): void {
  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/mcp",
    handler: async (request, reply) => {
      reply.hijack();
      const server = createAxiomMcpServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      try {
        await server.connect(transport);
        const body = request.body === undefined ? undefined : request.body;
        await transport.handleRequest(request.raw, reply.raw, body);
      } catch (error) {
        request.log.error({ err: error }, "MCP request failed");
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { "Content-Type": "application/json" });
          reply.raw.end(JSON.stringify({ error: "internal_error", message: "MCP request failed" }));
        } else {
          reply.raw.end();
        }
      } finally {
        await transport.close().catch((closeError: unknown) => {
          request.log.error({ err: closeError }, "Failed to close MCP transport");
        });
        await server.close().catch((closeError: unknown) => {
          request.log.error({ err: closeError }, "Failed to close MCP server");
        });
      }
    },
  });
}
