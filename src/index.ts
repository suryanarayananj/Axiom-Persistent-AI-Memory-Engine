import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { pool } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { initEmbeddings } from "./embeddings/minilm.js";
import { redis } from "./queue/connection.js";
import { closeMemoryQueue } from "./queue/memoryQueue.js";
import { closeMemoryWorker, startMemoryWorker } from "./queue/memoryWorker.js";

const app = await createApp();

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  app.log.info({ signal }, "Shutting down");
  await closeMemoryWorker();
  await closeMemoryQueue();
  await app.close();
  await pool.end();
  redis.disconnect();
  process.exit(0);
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  await migrate();
  app.log.info("Migrations applied");
  void initEmbeddings()
    .then(() => {
      app.log.info("Embeddings ready");
    })
    .catch((error: unknown) => {
      app.log.error({ err: error }, "Embeddings failed to load");
    });
  startMemoryWorker();
  app.log.info({ pid: process.pid }, "BullMQ worker started in the API process");
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
} catch (error) {
  app.log.error({ err: error }, "Failed to start server");
  await closeMemoryWorker().catch((closeError: unknown) => {
    app.log.error({ err: closeError }, "Failed to close worker");
  });
  await closeMemoryQueue().catch((closeError: unknown) => {
    app.log.error({ err: closeError }, "Failed to close queue");
  });
  await pool.end().catch((closeError: unknown) => {
    app.log.error({ err: closeError }, "Failed to close Postgres pool");
  });
  redis.disconnect();
  process.exit(1);
}
