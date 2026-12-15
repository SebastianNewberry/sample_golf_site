import "server-only";

import { neon, Pool } from "@neondatabase/serverless";
import { drizzle as drizzleHttp } from "drizzle-orm/neon-http";
import { drizzle as drizzleServerless } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

const sql = neon(process.env.DATABASE_URL!);

// Stateless HTTP client for fast reads and single-statement writes
export const db = drizzleHttp(sql, { schema });

type ServerlessDb = ReturnType<typeof drizzleServerless<typeof schema>>;
export type DbTransaction = Parameters<
  Parameters<ServerlessDb["transaction"]>[0]
>[0];

/**
 * Execute an interactive PostgreSQL transaction over a short-lived Neon Pool
 * connection and guarantee the Pool is closed cleanly when finished.
 */
export async function withTransaction<T>(
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL! });
  try {
    const txDb = drizzleServerless(pool, { schema });
    return await txDb.transaction(fn);
  } finally {
    await pool.end();
  }
}
