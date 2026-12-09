-- Initial data. The nightly reset runs this file again: one transaction, so no backend ever
-- sees an empty table.
BEGIN;
DELETE FROM orders;
INSERT INTO orders (id, number, customer, total_cents, status, created_by, seed) VALUES
    (1, '2026-001', 'Rossi Srl',      125050, 'delivered', 'seed', 1),
    (2, '2026-002', 'Bianchi SpA',     48000, 'shipped',   'seed', 1),
    (3, '2026-003', 'Verdi & Figli',    9990, 'pending',   'seed', 1),
    (4, '2026-004', 'Rossi Srl',       31275, 'pending',   'seed', 1),
    (5, '2026-005', 'Neri Impianti',  204000, 'shipped',   'seed', 1);
COMMIT;
