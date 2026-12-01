import { pool } from "../src/db/client.js";
import {
  findSimilarMemories,
  hybridSearch,
  insertMemory,
  listMemories,
  softDeleteMemory,
} from "../src/db/memoryRepo.js";
import { embedText, initEmbeddings, isModelReady } from "../src/embeddings/minilm.js";
import type { MemoryCategory } from "../src/types/memory.js";

const userId = "eval-phase2";

function pass(message: string): void {
  console.log(`PASS ${message}`);
}

function fail(message: string): never {
  console.error(`FAIL ${message}`);
  throw new Error(message);
}

const seeds: Array<{ content: string; category: MemoryCategory }> = [
  { content: "User prefers dark mode", category: "preference" },
  { content: "User builds backends with Fastify and Postgres", category: "project" },
  { content: "User lives in Chennai", category: "fact" },
];

try {
  await initEmbeddings();
  await initEmbeddings();
  if (!isModelReady()) {
    fail("embedding model did not become ready");
  }
  pass("singleton init is ready");

  const hello = await embedText("hello");
  if (hello.length !== 384 || !hello.every((value) => Number.isFinite(value))) {
    fail(`expected 384 finite floats, got ${hello.length}`);
  }
  pass("embedText returns 384 finite floats");

  await pool.query("DELETE FROM memory_events WHERE user_id = $1", [userId]);
  await pool.query("DELETE FROM memories WHERE user_id = $1", [userId]);

  for (const seed of seeds) {
    const embedding = await embedText(seed.content);
    await insertMemory(userId, seed.content, seed.category, embedding);
  }

  const listed = await listMemories(userId);
  if (listed.length !== 3) {
    fail(`expected 3 memories, got ${listed.length}`);
  }
  pass("inserted 3 active memories");

  const semanticEmbedding = await embedText("database stack");
  const semantic = await hybridSearch(userId, "database stack", semanticEmbedding, 5);
  const semanticTop = semantic[0]?.content ?? "";
  if (!/fastify|postgres/i.test(semanticTop)) {
    fail(`semantic #1 was "${semanticTop}"`);
  }
  pass(`semantic #1 is "${semanticTop}"`);

  const keywordEmbedding = await embedText("Chennai");
  const keyword = await hybridSearch(userId, "Chennai", keywordEmbedding, 5);
  const keywordTop = keyword[0]?.content ?? "";
  if (!keywordTop.includes("Chennai")) {
    fail(`keyword #1 was "${keywordTop}"`);
  }
  pass(`keyword #1 is "${keywordTop}"`);

  const chennai = listed.find((memory) => memory.content.includes("Chennai"));
  if (!chennai) {
    fail("Chennai memory missing before delete");
  }
  const deleted = await softDeleteMemory(userId, chennai.id);
  if (!deleted) {
    fail("soft delete did not update a row");
  }
  const afterDelete = await hybridSearch(userId, "Chennai", keywordEmbedding, 5);
  if (afterDelete.some((result) => result.content.includes("Chennai"))) {
    fail("soft-deleted memory still appeared in search");
  }
  pass("soft-deleted memory is excluded from search");

  const paraphrase = await embedText("The user likes a dark color theme");
  const similar = await findSimilarMemories(userId, paraphrase, 3);
  const topSimilar = similar[0];
  if (!topSimilar || !topSimilar.content.includes("dark mode") || topSimilar.similarity <= 0 || topSimilar.similarity > 1) {
    fail(`similar top was ${topSimilar ? `${topSimilar.content} (${topSimilar.similarity})` : "empty"}`);
  }
  pass(`nearest memory is "${topSimilar.content}" (${topSimilar.similarity.toFixed(3)})`);

  const empty = await hybridSearch("eval-empty", "Chennai", keywordEmbedding, 5);
  if (empty.length !== 0) {
    fail("empty user returned rows");
  }
  pass("unknown user search returns no rows");
} finally {
  await pool.end();
}
