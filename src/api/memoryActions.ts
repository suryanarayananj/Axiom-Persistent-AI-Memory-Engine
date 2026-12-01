import { getActiveMemory, hybridSearch, listMemories, logMemoryEvent, softDeleteMemory } from "../db/memoryRepo.js";
import { embedText } from "../embeddings/minilm.js";
import { enqueueIngestion } from "../queue/memoryQueue.js";
import type { Memory, MemoryCategory, MemoryEvent, SearchResult } from "../types/memory.js";
import { emitUserEvent } from "./sse.js";

export async function ingestText(userId: string, text: string): Promise<{ jobId: string; status: "queued" }> {
  return enqueueIngestion(userId, text);
}

export async function searchMemories(userId: string, query: string, limit = 5): Promise<SearchResult[]> {
  const embedding = await embedText(query);
  return hybridSearch(userId, query, embedding, limit);
}

export async function listUserMemories(userId: string, category?: MemoryCategory): Promise<Memory[]> {
  return listMemories(userId, category);
}

export async function deleteUserMemory(userId: string, memoryId: string): Promise<MemoryEvent | null> {
  const existing = await getActiveMemory(userId, memoryId);
  if (!existing) {
    return null;
  }
  const deleted = await softDeleteMemory(userId, memoryId);
  if (!deleted) {
    return null;
  }
  const event = await logMemoryEvent({
    userId,
    memoryId,
    action: "DELETE",
    previousContent: existing.content,
    newContent: null,
    reason: "Deleted by user",
  });
  emitUserEvent(userId, "memory_event", {
    action: event.action,
    memoryId: event.memoryId,
    previousContent: event.previousContent,
    newContent: event.newContent,
    reason: event.reason,
  });
  return event;
}
