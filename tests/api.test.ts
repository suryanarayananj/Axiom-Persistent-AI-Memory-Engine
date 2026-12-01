import request from "supertest";
import type { FastifyInstance } from "fastify";
import { createApp } from "../src/app.js";
import { pool } from "../src/db/client.js";
import { insertMemory, listMemories } from "../src/db/memoryRepo.js";
import { redis } from "../src/queue/connection.js";
import { closeMemoryQueue } from "../src/queue/memoryQueue.js";

const userId = "eval-phase6";

function embedding(): number[] {
  const values = Array.from({ length: 384 }, () => 0);
  values[0] = 1;
  return values;
}

describe("REST API", () => {
  let app: FastifyInstance;
  let baseUrl = "";

  beforeAll(async () => {
    app = await createApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string") {
      throw new Error("Test server did not bind a port");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
    await pool.query("DELETE FROM memory_events WHERE user_id = $1", [userId]);
    await pool.query("DELETE FROM memories WHERE user_id = $1", [userId]);
  }, 20_000);

  afterAll(async () => {
    await pool.query("DELETE FROM memory_events WHERE user_id = $1", [userId]);
    await pool.query("DELETE FROM memories WHERE user_id = $1", [userId]);
    await app.close();
    await closeMemoryQueue();
    await pool.end();
    redis.disconnect();
  }, 20_000);

  test("GET /api/health reports postgres and redis", async () => {
    const response = await request(baseUrl).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "ok",
      postgres: "connected",
      redis: "connected",
    });
  });

  test("POST /api/memories/ingest returns 202 queued", async () => {
    const response = await request(baseUrl).post("/api/memories/ingest").send({
      userId,
      text: "User keeps a phase 6 test note",
    });
    expect(response.status).toBe(202);
    expect(response.body.status).toBe("queued");
    expect(typeof response.body.jobId).toBe("string");
  });

  test("GET /api/memories lists an active memory and DELETE removes it", async () => {
    const created = await insertMemory(userId, "User prefers listed facts", "fact", embedding());
    const listed = await request(baseUrl).get("/api/memories").query({ userId });
    expect(listed.status).toBe(200);
    expect(listed.body.memories.some((memory: { id: string }) => memory.id === created.id)).toBe(true);

    const deleted = await request(baseUrl).delete(`/api/memories/${created.id}`).query({ userId });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);

    const remaining = await listMemories(userId);
    expect(remaining.some((memory) => memory.id === created.id)).toBe(false);
  });
});
