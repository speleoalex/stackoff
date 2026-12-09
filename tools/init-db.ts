// Creates the shared SQLite database or brings an existing one up to date: applies the schema
// (idempotent), then the seed orders only if there are no orders yet.
// Usage: bun tools/init-db.ts [path]   (default data/stackoff.db)
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const path = process.argv[2] ?? "data/stackoff.db";
const dbDir = join(import.meta.dir, "..", "db");
mkdirSync(dirname(path), { recursive: true });

const db = new Database(path, { create: true });
db.exec("PRAGMA busy_timeout = 5000"); // another backend may be applying the schema right now
db.exec(await Bun.file(join(dbDir, "schema.sql")).text());
const orders = () => db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM orders").get()!.count;
if (orders() === 0) db.exec(await Bun.file(join(dbDir, "seed.sql")).text());
console.log(`${path}: schema applied, ${orders()} orders`);
db.close();
