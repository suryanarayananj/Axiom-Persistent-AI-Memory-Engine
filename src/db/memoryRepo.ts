import { toSql } from "pgvector";
import { RRF_K } from "./rrf.js";
import type { QueryResultRow } from "pg";
import { pool } from "./client.js";
import {
  MemoryActionSchema,
  MemoryCategorySchema,
  type Memory,
  type MemoryAction,
  type MemoryCategory,
  type MemoryEvent,
  type SearchResult,
  type SimilarMemory,
} from "../types/memory.js";

type MemoryRow = QueryResultRow & {
  id: string;
  user_id: string;
  content: string;
  category: string;
  metadata: Record<string, unknown> | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
};

type EventRow = QueryResultRow & {
  id: string;
  user_id: string;
  memory_id: string | null;
  action: string;
  previous_content: string | null;
  new_content: string | null;
  reason: string | null;
  created_at: Date;
};

function vectorParam(embedding: number[]): string {
  const sql = toSql(embedding);
  if (!sql) {
    throw new Error("Cannot encode an empty embedding");
  }
  return sql;
}

function mapMemory(row: MemoryRow): Memory {
  return {
    id: row.id,
    userId: row.user_id,
    content: row.content,
    category: MemoryCategorySchema.parse(row.category),
    metadata: row.metadata ?? {},
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEvent(row: EventRow): MemoryEvent {
  return {
    id: row.id,
    userId: row.user_id,
    memoryId: row.memory_id,
    action: MemoryActionSchema.parse(row.action),
    previousContent: row.previous_content,
    newContent: row.new_content,
    reason: row.reason,
    createdAt: row.created_at,
  };
}

export async function insertMemory(
  userId: string,
  content: string,
  category: MemoryCategory,
  embedding: number[],
  metadata: Record<string, unknown> = {},
): Promise<Memory> {
  const result = await pool.query<MemoryRow>(
    `INSERT INTO memories (user_id, content, category, embedding, metadata)
     VALUES ($1, $2, $3, $4::vector, $5::jsonb)
     RETURNING id, user_id, content, category, metadata, is_active, created_at, updated_at`,
    [userId, content, category, vectorParam(embedding), JSON.stringify(metadata)],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("Insert did not return a memory");
  }
  return mapMemory(row);
}

export async function updateMemory(memoryId: string, newContent: string, newEmbedding: number[]): Promise<Memory> {
  const result = await pool.query<MemoryRow>(
    `UPDATE memories
     SET content = $2, embedding = $3::vector, updated_at = now()
     WHERE id = $1 AND is_active = true
     RETURNING id, user_id, content, category, metadata, is_active, created_at, updated_at`,
    [memoryId, newContent, vectorParam(newEmbedding)],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("No active memory to update");
  }
  return mapMemory(row);
}

export async function getActiveMemory(userId: string, memoryId: string): Promise<Memory | null> {
  const result = await pool.query<MemoryRow>(
    `SELECT id, user_id, content, category, metadata, is_active, created_at, updated_at
     FROM memories
     WHERE id = $1 AND user_id = $2 AND is_active = true`,
    [memoryId, userId],
  );
  const row = result.rows[0];
  return row ? mapMemory(row) : null;
}

export async function softDeleteMemory(userId: string, memoryId: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE memories
     SET is_active = false, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND is_active = true`,
    [memoryId, userId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function listMemories(userId: string, category?: MemoryCategory): Promise<Memory[]> {
  const result = category
    ? await pool.query<MemoryRow>(
        `SELECT id, user_id, content, category, metadata, is_active, created_at, updated_at
         FROM memories
         WHERE user_id = $1 AND is_active = true AND category = $2
         ORDER BY updated_at DESC`,
        [userId, category],
      )
    : await pool.query<MemoryRow>(
        `SELECT id, user_id, content, category, metadata, is_active, created_at, updated_at
         FROM memories
         WHERE user_id = $1 AND is_active = true
         ORDER BY updated_at DESC`,
        [userId],
      );
  return result.rows.map(mapMemory);
}

export async function findSimilarMemories(userId: string, embedding: number[], limit = 3): Promise<SimilarMemory[]> {
  const result = await pool.query<MemoryRow & { similarity: number }>(
    `SELECT id, content, category, 1 - (embedding <=> $1::vector) AS similarity
     FROM memories
     WHERE user_id = $2 AND is_active = true
     ORDER BY embedding <=> $1::vector
     LIMIT $3`,
    [vectorParam(embedding), userId, limit],
  );
  return result.rows.map((row) => ({
    id: row.id,
    content: row.content,
    category: MemoryCategorySchema.parse(row.category),
    similarity: Number(row.similarity),
  }));
}

export async function hybridSearch(
  userId: string,
  query: string,
  queryEmbedding: number[],
  limit = 5,
): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error("Search query is empty");
  }

  const result = await pool.query<QueryResultRow & SearchResult>(
    `WITH vector_hits AS (
       SELECT id, content, category, updated_at,
              ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector) AS vector_rank
       FROM memories
       WHERE user_id = $2 AND is_active = true
       ORDER BY embedding <=> $1::vector
       LIMIT 20
     ),
     text_hits AS (
       SELECT id, content, category, updated_at,
              ROW_NUMBER() OVER (
                ORDER BY ts_rank(search_vector, plainto_tsquery('english', $3)) DESC
              ) AS text_rank
       FROM memories
       WHERE user_id = $2
         AND is_active = true
         AND search_vector @@ plainto_tsquery('english', $3)
       ORDER BY ts_rank(search_vector, plainto_tsquery('english', $3)) DESC
       LIMIT 20
     )
     SELECT
       COALESCE(v.id, t.id) AS id,
       COALESCE(v.content, t.content) AS content,
       COALESCE(v.category, t.category) AS category,
       COALESCE(v.updated_at, t.updated_at) AS "updatedAt",
       (
         COALESCE(1.0 / ($5 + v.vector_rank), 0)
         + COALESCE(1.0 / ($5 + t.text_rank), 0)
       ) AS "rrfScore"
     FROM vector_hits v
     FULL OUTER JOIN text_hits t ON v.id = t.id
     ORDER BY "rrfScore" DESC
     LIMIT $4`,
    [vectorParam(queryEmbedding), userId, trimmed, limit, RRF_K],
  );

  return result.rows.map((row) => ({
    id: String(row.id),
    content: String(row.content),
    category: MemoryCategorySchema.parse(row.category),
    rrfScore: Number(row.rrfScore),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt : new Date(String(row.updatedAt)),
  }));
}

export async function logMemoryEvent(input: {
  userId: string;
  memoryId: string | null;
  action: MemoryAction;
  previousContent?: string | null;
  newContent?: string | null;
  reason?: string | null;
}): Promise<MemoryEvent> {
  const result = await pool.query<EventRow>(
    `INSERT INTO memory_events (user_id, memory_id, action, previous_content, new_content, reason)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, user_id, memory_id, action, previous_content, new_content, reason, created_at`,
    [
      input.userId,
      input.memoryId,
      input.action,
      input.previousContent ?? null,
      input.newContent ?? null,
      input.reason ?? null,
    ],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("Insert did not return a memory event");
  }
  return mapEvent(row);
}

export async function listMemoryEvents(userId: string, limit = 50): Promise<MemoryEvent[]> {
  const result = await pool.query<EventRow>(
    `SELECT id, user_id, memory_id, action, previous_content, new_content, reason, created_at
     FROM memory_events
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [userId, limit],
  );
  return result.rows.map(mapEvent);
}
