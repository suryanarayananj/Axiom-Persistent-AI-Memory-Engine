import { pool } from "../src/db/client.js";
import { closeMemoryQueue, enqueueIngestion } from "../src/queue/memoryQueue.js";

const userId = "eval-phase3";

function pass(message: string): void {
  console.log(`PASS ${message}`);
}

function fail(message: string): never {
  console.error(`FAIL ${message}`);
  throw new Error(message);
}

type JobRow = {
  status: string;
  extracted_count: number;
  error_message: string | null;
};

async function waitForJob(jobId: string): Promise<JobRow> {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const result = await pool.query<JobRow>(
      `SELECT status, extracted_count, error_message FROM ingestion_jobs WHERE id = $1`,
      [jobId],
    );
    const row = result.rows[0];
    if (row && (row.status === "completed" || row.status === "failed")) {
      return row;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(`job ${jobId} did not finish within 90s`);
}

async function activeCount(): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM memories WHERE user_id = $1 AND is_active = true`,
    [userId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

try {
  await pool.query(`DELETE FROM memory_events WHERE user_id = $1`, [userId]);
  await pool.query(`DELETE FROM memories WHERE user_id = $1`, [userId]);
  await pool.query(`DELETE FROM ingestion_jobs WHERE user_id = $1`, [userId]);

  const first = await enqueueIngestion(userId, "I am building Axiom using Fastify and I love dark mode.");
  const firstJob = await waitForJob(first.jobId);
  if (firstJob.status !== "completed") {
    fail(`ADD job failed: ${firstJob.error_message ?? firstJob.status}`);
  }
  if (firstJob.extracted_count < 2) {
    fail(`expected at least 2 extracted facts, got ${firstJob.extracted_count}`);
  }
  const memories = await pool.query<{ content: string; category: string }>(
    `SELECT content, category FROM memories WHERE user_id = $1 AND is_active = true`,
    [userId],
  );
  const adds = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM memory_events WHERE user_id = $1 AND action = 'ADD'`,
    [userId],
  );
  if (memories.rows.length < 2 || Number(adds.rows[0]?.count ?? 0) < 2) {
    fail(`expected ADD memories, got ${memories.rows.map((row) => row.content).join(" | ")}`);
  }
  pass(`ADD completed with ${firstJob.extracted_count} facts`);

  const beforeUpdate = await activeCount();
  const second = await enqueueIngestion(userId, "Actually I switched to light mode now.");
  const secondJob = await waitForJob(second.jobId);
  if (secondJob.status !== "completed") {
    fail(`UPDATE job failed: ${secondJob.error_message ?? secondJob.status}`);
  }
  const updates = await pool.query<{ previous_content: string | null; new_content: string | null }>(
    `SELECT previous_content, new_content FROM memory_events
     WHERE user_id = $1 AND action = 'UPDATE'
     ORDER BY created_at DESC LIMIT 1`,
    [userId],
  );
  const update = updates.rows[0];
  if (!update?.previous_content || !/light/i.test(update.new_content ?? "")) {
    fail(`expected an UPDATE into light mode, got ${JSON.stringify(update ?? null)}`);
  }
  const preferences = await pool.query<{ content: string }>(
    `SELECT content FROM memories WHERE user_id = $1 AND is_active = true AND category = 'preference'`,
    [userId],
  );
  if (preferences.rows.length !== 1 || !/light/i.test(preferences.rows[0]?.content ?? "")) {
    fail(`expected one light-mode preference, got ${preferences.rows.map((row) => row.content).join(" | ")}`);
  }
  pass(`UPDATE replaced "${update.previous_content}" with "${update.new_content}"`);

  const beforeNoop = await activeCount();
  if (beforeNoop !== beforeUpdate) {
    console.log(`Active memory count changed on update from ${beforeUpdate} to ${beforeNoop}`);
  }
  const third = await enqueueIngestion(userId, "I use light mode.");
  const thirdJob = await waitForJob(third.jobId);
  if (thirdJob.status !== "completed") {
    fail(`NOOP job failed: ${thirdJob.error_message ?? thirdJob.status}`);
  }
  const noops = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM memory_events WHERE user_id = $1 AND action = 'NOOP'`,
    [userId],
  );
  const afterNoop = await activeCount();
  if (Number(noops.rows[0]?.count ?? 0) < 1 || afterNoop !== beforeNoop) {
    fail(`expected NOOP without a new row, count ${beforeNoop} -> ${afterNoop}, noop events ${noops.rows[0]?.count}`);
  }
  pass("NOOP kept the memory count unchanged");

  const beforeSmallTalk = await activeCount();
  const thanks = await enqueueIngestion(userId, "thanks");
  const thanksJob = await waitForJob(thanks.jobId);
  if (thanksJob.status !== "completed" || thanksJob.extracted_count !== 0) {
    fail(`small talk expected 0 facts, got ${thanksJob.extracted_count} (${thanksJob.status})`);
  }
  if ((await activeCount()) !== beforeSmallTalk) {
    fail("small talk created a memory");
  }
  pass("small talk completed with zero facts");
} finally {
  await closeMemoryQueue();
  await pool.end();
}
