import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

/** Gemeinsamer Typ für Postgres (Produktion) und PGlite (Tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export { schema };

export interface DbHandle {
  db: Db;
  migrate: (migrationsFolder: string) => Promise<void>;
  close: () => Promise<void>;
}

export async function connectPostgres(url: string): Promise<DbHandle> {
  const { default: postgres } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const sql = postgres(url, { max: 10, onnotice: () => {} });
  const db = drizzle(sql, { schema });
  return {
    db: db as unknown as Db,
    migrate: (folder) => migrate(db, { migrationsFolder: folder }),
    close: () => sql.end(),
  };
}
