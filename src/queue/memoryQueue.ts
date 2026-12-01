import { randomUUID } from "node:crypto";
import { Queue } from "bullmq";
import { pool } from "../db/client.js";
import { emitUserEvent } from "../api/sse.js";
import { createRedisConnection } from "./connection.js";

export type IngestionJobData = {
  userId: string;
  rawText: string;
};

const connection = createRedisConnection("queue");

export const memoryQueue = new Queue<IngestionJobData>("memory-ingestion", {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 200,
    removeOnFail: 50,
  },
});

export async function enqueueIngestion(userId: string, rawText: string): Promise<{ jobId: string; status: "queued" }> {
  const trimmedUserId = userId.trim();
  const trimmedText = rawText.trim();
  if (!trimmedUserId) {
    throw new Error("userId is required");
  }
  if (!trimmedText) {
    throw new Error("rawText is required");
  }

  const jobId = randomUUID();
  await pool.query(
    `INSERT INTO ingestion_jobs (id, user_id, raw_text, status)
     VALUES ($1, $2, $3, 'queued')`,
    [jobId, trimmedUserId, trimmedText],
  );

  try {
    await memoryQueue.add("ingest", { userId: trimmedUserId, rawText: trimmedText }, { jobId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to enqueue job";
    await pool.query(
      `UPDATE ingestion_jobs
       SET status = 'failed', error_message = $2, completed_at = now()
       WHERE id = $1`,
      [jobId, message],
    );
    throw error;
  }

  emitUserEvent(trimmedUserId, "job_status", { jobId, status: "queued" });
  return { jobId, status: "queued" };
}

export async function closeMemoryQueue(): Promise<void> {
  await memoryQueue.close();
  connection.disconnect();
}
