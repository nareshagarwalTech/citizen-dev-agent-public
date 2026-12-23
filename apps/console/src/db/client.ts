import fs from "node:fs";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { getEnv } from "@/lib/env";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const globalForDb = globalThis as unknown as { cdaDb?: Promise<Db> };

/** Neon when DATABASE_URL is set; otherwise embedded PGlite persisted under PGLITE_DIR (local demo). */
export function getDb(): Promise<Db> {
  globalForDb.cdaDb ??= createDb().catch((error) => {
    globalForDb.cdaDb = undefined; // don't cache a failed start
    throw error;
  });
  return globalForDb.cdaDb;
}

async function createDb(): Promise<Db> {
  const env = getEnv();
  if (env.DATABASE_URL) {
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    return drizzle({ client: neon(env.DATABASE_URL), schema }) as unknown as Db;
  }
  return createPgliteDb(env.pgliteDir);
}

export async function createPgliteDb(dataDir: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dir = dataDir === "memory://" ? dataDir : path.resolve(process.cwd(), dataDir);
  if (dir !== "memory://") fs.mkdirSync(dir, { recursive: true });
  const db = drizzle({ client: new PGlite(dir), schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  return db as unknown as Db;
}
