import { Worker, type Job } from "bullmq";
import { emitUserEvent } from "../api/sse.js";
import { pool } from "../db/client.js";
import {
  findSimilarMemories,
  insertMemory,
  logMemoryEvent,
  updateMemory,
} from "../db/memoryRepo.js";
import { embedText } from "../embeddings/minilm.js";
import {
  ConflictDecisionSchema,
  ExtractedFactsSchema,
  conflictResolutionPrompt,
  factExtractionPrompt,
  type ExtractedFact,
} from "../llm/prompts.js";
import { generateJSON } from "../llm/provider.js";
import type { MemoryAction } from "../types/memory.js";
import { createRedisConnection } from "./connection.js";
import type { IngestionJobData } from "./memoryQueue.js";
import { passesSimilarityGate, routeMemoryAction } from "./routing.js";
const connection = createRedisConnection("worker");

let worker: Worker<IngestionJobData> | null = null;

async function setJobStatus(
  jobId: string,
  status: "processing" | "completed" | "failed",
  extra: { extractedCount?: number; errorMessage?: string } = {},
): Promise<void> {
  if (status === "processing") {
    await pool.query(`UPDATE ingestion_jobs SET status = 'processing' WHERE id = $1`, [jobId]);
    return;
  }
  await pool.query(
    `UPDATE ingestion_jobs
     SET status = $2,
         extracted_count = COALESCE($3, extracted_count),
         error_message = $4,
         completed_at = now()
     WHERE id = $1`,
    [jobId, status, extra.extractedCount ?? null, extra.errorMessage ?? null],
  );
}

async function resolveFact(
  userId: string,
  fact: ExtractedFact,
): Promise<{ action: MemoryAction; memoryId: string | null; previousContent: string | null; newContent: string; reason: string }> {
  const embedding = await embedText(fact.content);
  const similar = await findSimilarMemories(userId, embedding, 3);
  const top = similar[0];
  if (!top || !passesSimilarityGate(top.similarity)) {
    const memory = await insertMemory(userId, fact.content, fact.category, embedding);
    return {
      action: "ADD",
      memoryId: memory.id,
      previousContent: null,
      newContent: memory.content,
      reason: "No existing memory was similar enough to merge",
    };
  }

  const prompt = conflictResolutionPrompt(fact, similar);
  const decision = await generateJSON(prompt.system, prompt.user, ConflictDecisionSchema);
  const target = similar.find((memory) => memory.id === decision.targetMemoryId) ?? top;

  const action = routeMemoryAction(top.similarity, decision.action);
  if (action === "NOOP") {
    return {
      action: "NOOP",
      memoryId: target.id,
      previousContent: null,
      newContent: fact.content,
      reason: decision.reason,
    };
  }

  if (action === "UPDATE") {
    const merged = decision.mergedContent?.trim() || fact.content;
    const mergedEmbedding = merged === fact.content ? embedding : await embedText(merged);
    const updated = await updateMemory(target.id, merged, mergedEmbedding);
    return {
      action: "UPDATE",
      memoryId: updated.id,
      previousContent: target.content,
      newContent: updated.content,
      reason: decision.reason,
    };
  }

  const memory = await insertMemory(userId, fact.content, fact.category, embedding);
  return {
    action: "ADD",
    memoryId: memory.id,
    previousContent: null,
    newContent: memory.content,
    reason: decision.reason,
  };
}

async function processIngestion(job: Job<IngestionJobData>): Promise<void> {
  const jobId = job.id;
  if (!jobId) {
    throw new Error("Ingestion job is missing an id");
  }
  const { userId, rawText } = job.data;
  await setJobStatus(jobId, "processing");
  emitUserEvent(userId, "job_status", { jobId, status: "processing" });

  const prompt = factExtractionPrompt(rawText);
  const extracted = await generateJSON(prompt.system, prompt.user, ExtractedFactsSchema);
  console.log("Extracted facts", { jobId, userId, count: extracted.facts.length });

  for (const fact of extracted.facts) {
    const outcome = await resolveFact(userId, fact);
    await logMemoryEvent({
      userId,
      memoryId: outcome.memoryId,
      action: outcome.action,
      previousContent: outcome.previousContent,
      newContent: outcome.newContent,
      reason: outcome.reason,
    });
    emitUserEvent(userId, "memory_event", {
      jobId,
      action: outcome.action,
      memoryId: outcome.memoryId,
      previousContent: outcome.previousContent,
      newContent: outcome.newContent,
      reason: outcome.reason,
    });
    console.log("Memory action", { jobId, userId, action: outcome.action, memoryId: outcome.memoryId });
  }

  await setJobStatus(jobId, "completed", { extractedCount: extracted.facts.length });
  emitUserEvent(userId, "job_status", {
    jobId,
    status: "completed",
    extractedCount: extracted.facts.length,
  });
}

export function startMemoryWorker(): Worker<IngestionJobData> {
  if (worker) {
    return worker;
  }
  worker = new Worker<IngestionJobData>("memory-ingestion", processIngestion, {
    connection,
    concurrency: 1,
  });

  worker.on("failed", (job, error) => {
    if (!job?.id) {
      return;
    }
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < maxAttempts) {
      console.error("Ingestion job will retry", { jobId: job.id, attemptsMade: job.attemptsMade, message: error.message });
      return;
    }
    void setJobStatus(job.id, "failed", { errorMessage: error.message })
      .then(() => {
        emitUserEvent(job.data.userId, "job_status", {
          jobId: job.id,
          status: "failed",
          errorMessage: error.message,
        });
      })
      .catch((updateError: unknown) => {
        console.error("Failed to mark ingestion job as failed", {
          jobId: job.id,
          message: updateError instanceof Error ? updateError.message : "unknown",
        });
      });
  });

  worker.on("ready", () => {
    console.log("BullMQ worker ready", { pid: process.pid, queue: "memory-ingestion" });
  });

  return worker;
}

export async function closeMemoryWorker(): Promise<void> {
  if (!worker) {
    connection.disconnect();
    return;
  }
  await worker.close();
  worker = null;
  connection.disconnect();
}
