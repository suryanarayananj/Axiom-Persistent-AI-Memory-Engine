import { Redis } from "ioredis";
import { env } from "../config/env.js";

function attachErrorLog(client: Redis, role: string): Redis {
  client.on("error", (error: Error) => {
    console.error("Redis error", { role, message: error.message });
  });
  return client;
}

export function createRedisConnection(role: string): Redis {
  return attachErrorLog(
    new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 10_000,
    }),
    role,
  );
}

export const redis = createRedisConnection("health");

export async function checkRedis(): Promise<void> {
  const pong = await redis.ping();
  if (pong !== "PONG") {
    throw new Error(`Unexpected Redis ping response: ${pong}`);
  }
}
