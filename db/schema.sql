-- StackOff shared database. Every backend reads and writes this same file.
-- Rules that must hold for all languages live here, once, instead of six times in code.
-- Safe to run again on an existing database: install.sh and tools/init-db.ts do so.

PRAGMA journal_mode = WAL;

-- One transaction, taking the write lock at once: backends started together may apply this
-- file at the same moment, and none of them must see the schema half done.
BEGIN IMMEDIATE;

CREATE TABLE IF NOT EXISTS orders (
    id          INTEGER PRIMARY KEY,
    number      TEXT    NOT NULL DEFAULT '',
    customer    TEXT    NOT NULL CHECK (length(customer) BETWEEN 1 AND 80),
    -- Money as integer cents: five languages, zero floating point rounding differences.
    total_cents INTEGER NOT NULL CHECK (total_cents BETWEEN 1 AND 100000000),
    status      TEXT    NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'shipped', 'delivered')),
    created_by  TEXT    NOT NULL DEFAULT 'seed',
    seed        INTEGER NOT NULL DEFAULT 0
);

-- Order number "YYYY-NNN" assigned by the database, so no backend can format it differently.
CREATE TRIGGER IF NOT EXISTS orders_number AFTER INSERT ON orders
WHEN NEW.number = ''
BEGIN
    UPDATE orders SET number = strftime('%Y', 'now') || '-' || printf('%03d', NEW.id)
    WHERE id = NEW.id;
END;

-- The demo is public: keep only the latest 200 orders created by visitors.
CREATE TRIGGER IF NOT EXISTS orders_cap AFTER INSERT ON orders
WHEN NEW.seed = 0
BEGIN
    DELETE FROM orders
    WHERE seed = 0
      AND id NOT IN (SELECT id FROM orders WHERE seed = 0 ORDER BY id DESC LIMIT 200);
END;

-- Measurements sent by the shell page (speed and memory of every frontend and backend
-- combination), summarized by the TypeScript backend. frontend is NULL for a backend's own
-- memory. Not part of the orders app.
CREATE TABLE IF NOT EXISTS measurements (
    id       INTEGER PRIMARY KEY,
    frontend TEXT,
    backend  TEXT NOT NULL,
    metric   TEXT NOT NULL,
    value    REAL NOT NULL CHECK (value >= 0)
);
CREATE INDEX IF NOT EXISTS measurements_series ON measurements (backend, metric, frontend, id);

-- Keep only the latest 100 values of each series, so the table never grows.
CREATE TRIGGER IF NOT EXISTS measurements_cap AFTER INSERT ON measurements
BEGIN
    DELETE FROM measurements
    WHERE backend = NEW.backend AND metric = NEW.metric AND frontend IS NEW.frontend
      AND id NOT IN (SELECT id FROM measurements
                     WHERE backend = NEW.backend AND metric = NEW.metric AND frontend IS NEW.frontend
                     ORDER BY id DESC LIMIT 100);
END;

COMMIT;
