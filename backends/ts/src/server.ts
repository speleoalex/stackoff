// StackOff backend in TypeScript: Bun.serve and bun:sqlite, no framework, no dependencies.
import { Database } from "bun:sqlite";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

const port = Number(process.env.PORT ?? 9101);
const host = process.env.HOST ?? "127.0.0.1";
const dbPath = process.env.DB_PATH ?? "data/stackoff.db";
const writePassword = process.env.WRITE_PASSWORD ?? "";
const startedAt = performance.now();

const db = new Database(dbPath, { strict: true });
db.exec("PRAGMA busy_timeout = 5000"); // six processes share the file: wait, don't fail

const statuses = ["pending", "shipped", "delivered"] as const;
type Status = (typeof statuses)[number];

interface OrderRow {
  id: number;
  number: string;
  customer: string;
  total_cents: number;
  status: Status;
  created_by: string;
}

const orderColumns = "id, number, customer, total_cents, status, created_by";

function toOrder(row: OrderRow) {
  return {
    id: row.id,
    number: row.number,
    customer: row.customer,
    totalCents: row.total_cents,
    status: row.status,
    createdBy: row.created_by,
  };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers });
}

const fail = (status: number, error: string, fields?: Record<string, string>) =>
  json(fields ? { error, fields } : { error }, status);

// @snippet list-orders
function listOrders(url: URL): Response {
  const customer = url.searchParams.get("customer") ?? "";
  const status = url.searchParams.get("status");
  if (status !== null && !statuses.includes(status as Status)) return fail(400, "bad_request");

  const rows = db
    .query<OrderRow, { customer: string; status: string | null }>(
      `SELECT ${orderColumns} FROM orders
       WHERE instr(lower(customer), lower(:customer)) > 0
         AND (:status IS NULL OR status = :status)
       ORDER BY id`,
    )
    .all({ customer, status });
  return json(rows.map(toOrder));
}
// @end

// @snippet get-order
function getOrder(rawId: string): Response {
  if (!/^[1-9][0-9]*$/.test(rawId)) return fail(400, "bad_request");
  const row = db
    .query<OrderRow, { id: number }>(`SELECT ${orderColumns} FROM orders WHERE id = :id`)
    .get({ id: Number(rawId) });
  return row ? json(toOrder(row)) : fail(404, "not_found");
}
// @end

// @snippet create-order
// Constant-time comparison. With no password configured every write is refused.
function authorized(request: Request): boolean {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${writePassword}`);
  return writePassword !== "" && given.length === expected.length && timingSafeEqual(given, expected);
}

async function createOrder(request: Request): Promise<Response> {
  if (!authorized(request)) return fail(401, "unauthorized");
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return fail(400, "bad_request");
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) return fail(400, "bad_request");

  const { customer, totalCents, status = "pending", ...extra } = input as Record<string, unknown>;
  const fields: Record<string, string> = {};
  const name = typeof customer === "string" ? customer.trim() : "";
  if (name.length < 1 || name.length > 80) fields.customer = "required, 1 to 80 characters";
  if (!Number.isInteger(totalCents) || (totalCents as number) < 1 || (totalCents as number) > 100_000_000)
    fields.totalCents = "integer between 1 and 100000000";
  if (!statuses.includes(status as Status)) fields.status = "one of pending, shipped, delivered";
  for (const key of Object.keys(extra)) fields[key] = "unknown field";
  if (Object.keys(fields).length > 0) return fail(400, "validation", fields);

  const { id } = db
    .query<{ id: number }, Record<string, string | number>>(
      `INSERT INTO orders (customer, total_cents, status, created_by)
       VALUES (:customer, :totalCents, :status, 'ts') RETURNING id`,
    )
    .get({ customer: name, totalCents: totalCents as number, status: status as string })!;
  // Re-read: the order number is set by a database trigger after the insert.
  const row = db.query<OrderRow, { id: number }>(`SELECT ${orderColumns} FROM orders WHERE id = :id`).get({ id })!;
  return json(toOrder(row), 201, { Location: `/orders/${id}` });
}
// @end

// @snippet customer-stats
function customerStats(): Response {
  const rows = db
    .query<{ customer: string; orders: number; totalCents: number }, []>(
      `SELECT customer, COUNT(*) AS orders, SUM(total_cents) AS totalCents
       FROM orders GROUP BY customer ORDER BY totalCents DESC, customer`,
    )
    .all();
  return json(rows);
}
// @end

// @snippet memory
// Under systemd (stackoff-*.service) the cgroup counts every process of the service;
// anywhere else fall back to this process's resident memory. Both split it into anonymous
// memory (heap, stacks: freed only when the process ends) and file pages (binaries, libraries,
// the database file: the kernel drops them when memory runs short).
function memoryUsage() {
  try {
    const cgroup = readFileSync("/proc/self/cgroup", "utf8").trim().split("::")[1];
    if (/\/stackoff-[a-z]+\.service$/.test(cgroup)) {
      const read = (file: string) => readFileSync(`/sys/fs/cgroup${cgroup}/${file}`, "utf8");
      const stat = read("memory.stat");
      const field = (key: string) => Number(stat.match(new RegExp(`^${key} (\\d+)$`, "m"))![1]);
      return {
        currentBytes: Number(read("memory.current")),
        peakBytes: Number(read("memory.peak")),
        anonBytes: field("anon"),
        fileBytes: field("file"),
        source: "cgroup",
      };
    }
  } catch {
    // Not Linux, or cgroup v1: use the process numbers below.
  }
  const status = readFileSync("/proc/self/status", "utf8");
  const kib = (key: string) => Number(status.match(new RegExp(`^${key}:\\s+(\\d+) kB`, "m"))![1]) * 1024;
  return {
    currentBytes: kib("VmRSS"),
    peakBytes: kib("VmHWM"),
    anonBytes: kib("RssAnon"),
    fileBytes: kib("RssFile"),
    source: "process",
  };
}
// @end

function info(): Response {
  return json({
    backend: "ts",
    language: "TypeScript",
    runtime: `Bun ${Bun.version}`,
    framework: "none",
    server: "Bun.serve",
    pid: process.pid,
    uptimeSeconds: Math.round((performance.now() - startedAt) / 10) / 100,
    memory: memoryUsage(),
  });
}

// --- Measurements: speed and memory of every combination, sent by the shell page. Only this
// backend stores them; they are not part of the orders app. db/schema.sql keeps the latest 100
// values of each series. Anyone may send them, so every value is checked.

const frontendIds = ["js", "ts", "react", "angular"];
const backendIds = ["ts", "php", "java", "dotnet", "cpp", "python"];
// Metrics measured in the browser, per frontend and backend, and a backend's own memory.
const clientMetrics = ["totalMs", "serverMs", "networkMs", "paintMs", "loadMs", "assetBytes", "heapBytes"];
const backendMetrics = ["anonBytes", "fileBytes"];
const maxMs = 60_000;
const maxBytes = 2 ** 34; // 16 GiB

function validValue(metric: string, value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return false;
  return metric.endsWith("Ms") ? value <= maxMs : Number.isInteger(value) && value <= maxBytes;
}

async function addMeasurements(request: Request): Promise<Response> {
  const text = await request.text();
  if (text.length > 2048) return fail(400, "bad_request");
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return fail(400, "bad_request");
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) return fail(400, "bad_request");

  const { frontend = null, backend, values, ...extra } = input as Record<string, unknown>;
  const fields: Record<string, string> = {};
  if (frontend !== null && !frontendIds.includes(frontend as string)) fields.frontend = "a frontend id, or absent";
  if (!backendIds.includes(backend as string)) fields.backend = "a backend id";
  const metrics = frontend === null ? backendMetrics : clientMetrics;
  const entries = typeof values === "object" && values !== null && !Array.isArray(values) ? Object.entries(values) : [];
  if (entries.length === 0) fields.values = "an object of metric values";
  for (const [metric, value] of entries) {
    if (!metrics.includes(metric)) fields[metric] = `not a metric here: ${metrics.join(", ")}`;
    else if (!validValue(metric, value)) fields[metric] = metric.endsWith("Ms") ? `0 to ${maxMs} ms` : "whole bytes, 0 to 16 GiB";
  }
  for (const key of Object.keys(extra)) fields[key] = "unknown field";
  if (Object.keys(fields).length > 0) return fail(400, "validation", fields);

  const insert = db.query(`INSERT INTO measurements (frontend, backend, metric, value) VALUES (?, ?, ?, ?)`);
  db.transaction(() => {
    for (const [metric, value] of entries) insert.run(frontend as string | null, backend as string, metric, value as number);
  })();
  return new Response(null, { status: 204 });
}

interface Summary {
  metric: string;
  samples: number;
  median: number;
  p90: number;
}

// Median and 90th percentile of each series (nearest rank), grouped by the given columns.
function summarize(groupBy: "frontend, backend" | "frontend" | "backend", metrics: string[]) {
  const which = metrics.map(() => "?").join(", ");
  return db
    .query<Summary & Record<string, string>, string[]>(
      `WITH ranked AS (
         SELECT ${groupBy}, metric, value,
                ROW_NUMBER() OVER (PARTITION BY ${groupBy}, metric ORDER BY value) AS position,
                COUNT(*) OVER (PARTITION BY ${groupBy}, metric) AS samples
         FROM measurements WHERE metric IN (${which}))
       SELECT ${groupBy}, metric, samples,
              MIN(CASE WHEN position >= samples * 0.5 THEN value END) AS median,
              MIN(CASE WHEN position >= samples * 0.9 THEN value END) AS p90
       FROM ranked GROUP BY ${groupBy}, metric ORDER BY ${groupBy}, metric`,
    )
    .all(...metrics);
}

function measurementSummary(): Response {
  return json({
    requests: summarize("frontend, backend", ["totalMs", "serverMs", "networkMs"]),
    frontends: summarize("frontend", ["paintMs", "loadMs", "assetBytes", "heapBytes"]),
    backends: summarize("backend", backendMetrics),
  });
}

function route(request: Request): Response | Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (method === "GET" && path === "/health") {
    db.query("SELECT 1").get();
    return json({ status: "ok" });
  }
  if (method === "GET" && path === "/orders") return listOrders(url);
  if (method === "POST" && path === "/orders") return createOrder(request);
  if (method === "GET" && path.startsWith("/orders/")) return getOrder(path.slice("/orders/".length));
  if (method === "GET" && path === "/stats/customers") return customerStats();
  if (method === "GET" && path === "/info") return info();
  if (method === "POST" && path === "/measurements") return addMeasurements(request);
  if (method === "GET" && path === "/measurements") return measurementSummary();
  return fail(404, "not_found");
}

// @snippet server-timing
Bun.serve({
  hostname: host,
  port,
  async fetch(request) {
    const start = performance.now();
    let response: Response;
    try {
      response = await route(request);
    } catch (error) {
      console.error(error); // details in the log, a generic message to the client
      response = fail(500, "internal");
    }
    response.headers.set("Server-Timing", `app;dur=${(performance.now() - start).toFixed(3)}`);
    return response;
  },
});
// @end

console.log(`stackoff-ts listening on http://${host}:${port}, database ${dbPath}`);
