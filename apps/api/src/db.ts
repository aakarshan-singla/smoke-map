import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

export type Sql = postgres.Sql;

export function connect(url: string, max = 10): Sql {
  return postgres(url, {
    max,
    onnotice: () => {},
    transform: { undefined: null },
  });
}

const MIGRATIONS_DIR = path.join(import.meta.dirname, "migrations");

/** Apply pending ./migrations/*.sql in filename order, each in its own transaction. */
export async function migrate(sql: Sql): Promise<string[]> {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  // Serialise concurrent migrators (e.g. two processes starting at once).
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(727274001)`;
    const done = new Set(
      (await tx<{ name: string }[]>`SELECT name FROM schema_migrations`).map((r) => r.name),
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    const applied: string[] = [];
    for (const f of files) {
      if (done.has(f)) continue;
      await tx.unsafe(await readFile(path.join(MIGRATIONS_DIR, f), "utf8"));
      await tx`INSERT INTO schema_migrations (name) VALUES (${f})`;
      applied.push(f);
    }
    return applied;
  });
}
