// Creates (or resets) the shared SQLite database: schema, then seed data.
// Usage: bun tools/init-db.ts [path]   (default data/stackoff.db)
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const path = process.argv[2] ?? "data/stackoff.db";
const dbDir = join(import.meta.dir, "..", "db");
mkdirSync(dirname(path), { recursive: true });

const db = new Database(path, { create: true });
db.exec(await Bun.file(join(dbDir, "schema.sql")).text());
db.exec(await Bun.file(join(dbDir, "seed.sql")).text());
const { count } = db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM orders").get()!;
db.close();
console.log(`${path}: schema applied, ${count} seed orders`);
