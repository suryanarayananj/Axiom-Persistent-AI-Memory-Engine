import pg from "pg";
import { env } from "../config/env.js";

const { Pool } = pg;

function sslOption(databaseUrl: string): pg.PoolConfig["ssl"] {
  if (databaseUrl.includes("sslmode=require") || databaseUrl.includes("sslmode=verify-full")) {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  ssl: sslOption(env.DATABASE_URL),
});

export async function checkPostgres(): Promise<void> {
  await pool.query("SELECT 1");
}
