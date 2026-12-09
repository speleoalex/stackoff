<?php
// StackOff backend in PHP: plain PHP and PDO SQLite, no framework, no dependencies.
// Runs under PHP-FPM in production and under `php -S` locally; every request starts from scratch.
declare(strict_types=1);
ini_set('serialize_precision', '-1'); // shortest float in JSON, whatever php.ini says

const STATUSES = ['pending', 'shipped', 'delivered'];
const ORDER_COLUMNS = 'id, number, customer, total_cents, status, created_by';

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $pdo = new PDO('sqlite:' . (getenv('DB_PATH') ?: 'data/stackoff.db'));
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        $pdo->exec('PRAGMA busy_timeout = 5000'); // six processes share the file: wait, don't fail
    }
    return $pdo;
}

function toOrder(array $row): array
{
    return [
        'id' => $row['id'],
        'number' => $row['number'],
        'customer' => $row['customer'],
        'totalCents' => $row['total_cents'],
        'status' => $row['status'],
        'createdBy' => $row['created_by'],
    ];
}

// A response is [status, body, headers]; the wrapper at the bottom sends it.
function json(mixed $body, int $status = 200, array $headers = []): array
{
    return [$status, $body, $headers];
}

function fail(int $status, string $error, ?array $fields = null): array
{
    // (object) keeps {"0": ...} an object even when every key is numeric.
    return json($fields ? ['error' => $error, 'fields' => (object) $fields] : ['error' => $error], $status);
}

function findOrder(int $id): ?array
{
    $query = db()->prepare('SELECT ' . ORDER_COLUMNS . ' FROM orders WHERE id = :id');
    $query->execute(['id' => $id]);
    $row = $query->fetch();
    return $row ? toOrder($row) : null;
}

// @snippet list-orders
function listOrders(): array
{
    $customer = $_GET['customer'] ?? '';
    $status = $_GET['status'] ?? null;
    if (!is_string($customer) || ($status !== null && !in_array($status, STATUSES, true))) {
        return fail(400, 'bad_request');
    }

    $query = db()->prepare(
        'SELECT ' . ORDER_COLUMNS . ' FROM orders
         WHERE instr(lower(customer), lower(:customer)) > 0
           AND (:status IS NULL OR status = :status)
         ORDER BY id'
    );
    $query->execute(['customer' => $customer, 'status' => $status]);
    return json(array_map('toOrder', $query->fetchAll()));
}
// @end

// @snippet get-order
function getOrder(string $rawId): array
{
    if (!preg_match('/^[1-9][0-9]*$/D', $rawId)) {
        return fail(400, 'bad_request');
    }
    $order = findOrder((int) $rawId);
    return $order ? json($order) : fail(404, 'not_found');
}
// @end

// @snippet create-order
// Constant-time comparison. With no password configured every write is refused.
function authorized(): bool
{
    $password = getenv('WRITE_PASSWORD') ?: '';
    return $password !== '' && hash_equals("Bearer $password", $_SERVER['HTTP_AUTHORIZATION'] ?? '');
}

function createOrder(): array
{
    if (!authorized()) {
        return fail(401, 'unauthorized');
    }
    // Decode to objects, not arrays: otherwise {} and [] would look the same.
    try {
        $input = json_decode(file_get_contents('php://input'), false, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        return fail(400, 'bad_request');
    }
    if (!$input instanceof stdClass) {
        return fail(400, 'bad_request');
    }

    $extra = get_object_vars($input);
    $customer = $extra['customer'] ?? null;
    $totalCents = $extra['totalCents'] ?? null;
    $status = array_key_exists('status', $extra) ? $extra['status'] : 'pending';
    unset($extra['customer'], $extra['totalCents'], $extra['status']);

    $fields = [];
    // trim() knows only ASCII whitespace; this matches JavaScript's trim(), Unicode spaces included.
    $name = is_string($customer) ? preg_replace('/^[\s\p{Z}\x{FEFF}]+|[\s\p{Z}\x{FEFF}]+$/u', '', $customer) : '';
    // Length in characters, not bytes, without needing the mbstring extension.
    if (!preg_match('/^.{1,80}$/Dsu', $name)) $fields['customer'] = 'required, 1 to 80 characters';
    // is_int rejects 10.5 and also 100.0: JSON numbers with a fraction or exponent decode as float.
    if (!is_int($totalCents) || $totalCents < 1 || $totalCents > 100_000_000) {
        $fields['totalCents'] = 'integer between 1 and 100000000';
    }
    if (!in_array($status, STATUSES, true)) $fields['status'] = 'one of pending, shipped, delivered';
    foreach (array_keys($extra) as $key) $fields[$key] = 'unknown field';
    if ($fields) {
        return fail(400, 'validation', $fields);
    }

    $query = db()->prepare(
        "INSERT INTO orders (customer, total_cents, status, created_by)
         VALUES (:customer, :totalCents, :status, 'php') RETURNING id"
    );
    $query->execute(['customer' => $name, 'totalCents' => $totalCents, 'status' => $status]);
    $id = (int) $query->fetchColumn();
    // Re-read: the order number is set by a database trigger after the insert.
    return json(findOrder($id), 201, ['Location' => "/orders/$id"]);
}
// @end

// @snippet customer-stats
function customerStats(): array
{
    $rows = db()->query(
        'SELECT customer, COUNT(*) AS orders, SUM(total_cents) AS totalCents
         FROM orders GROUP BY customer ORDER BY totalCents DESC, customer'
    )->fetchAll();
    return json($rows);
}
// @end

// @snippet memory
// Under systemd (stackoff-*.service) the cgroup counts every process of the service, all the
// PHP-FPM workers included; anywhere else fall back to this process's resident memory. Both
// split it into anonymous memory (heap, stacks: freed only when the process ends) and file pages
// (binaries, libraries, the database file: the kernel drops them when memory runs short).
function memoryUsage(): array
{
    $cgroup = explode('::', trim((string) @file_get_contents('/proc/self/cgroup')))[1] ?? '';
    if (preg_match('/\/stackoff-[a-z]+\.service$/D', $cgroup)) {
        $read = fn(string $file) => (string) file_get_contents("/sys/fs/cgroup$cgroup/$file");
        $stat = $read('memory.stat');
        $field = fn(string $key) => preg_match("/^$key (\\d+)$/m", $stat, $match) ? (int) $match[1] : 0;
        return [
            'currentBytes' => (int) $read('memory.current'),
            'peakBytes' => (int) $read('memory.peak'),
            'anonBytes' => $field('anon'),
            'fileBytes' => $field('file'),
            'source' => 'cgroup',
        ];
    }
    $status = file_get_contents('/proc/self/status');
    $kib = fn(string $key) => preg_match("/^$key:\\s+(\\d+) kB/m", $status, $match) ? (int) $match[1] * 1024 : 0;
    return [
        'currentBytes' => $kib('VmRSS'),
        'peakBytes' => $kib('VmHWM'),
        'anonBytes' => $kib('RssAnon'),
        'fileBytes' => $kib('RssFile'),
        'source' => 'process',
    ];
}
// @end

// PHP keeps nothing between requests, so ask the kernel when this worker process started.
// /proc reports times in USER_HZ, which Linux fixes at 100 for user space.
function workerUptimeSeconds(): float
{
    $stat = file_get_contents('/proc/self/stat');
    $startTicks = (int) explode(' ', substr($stat, strrpos($stat, ')') + 2))[19]; // field 22, starttime
    $systemUptime = (float) explode(' ', file_get_contents('/proc/uptime'))[0];
    return round(max(0, $systemUptime - $startTicks / 100), 2);
}

function info(): array
{
    return json([
        'backend' => 'php',
        'language' => 'PHP ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION,
        'runtime' => 'PHP ' . PHP_VERSION,
        'framework' => 'none',
        'server' => match (PHP_SAPI) {
            'fpm-fcgi' => 'PHP-FPM',
            'cli-server' => 'PHP built-in server',
            default => PHP_SAPI,
        },
        'pid' => getmypid(),
        'uptimeSeconds' => workerUptimeSeconds(),
        'memory' => memoryUsage(),
    ]);
}

function route(): array
{
    // PHP-FPM behind Caddy passes the backend path as PATH_INFO; `php -S` only has the URI.
    $path = $_SERVER['PATH_INFO'] ?? explode('?', $_SERVER['REQUEST_URI'], 2)[0];
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method === 'GET' && $path === '/health') {
        db()->query('SELECT 1');
        return json(['status' => 'ok']);
    }
    if ($method === 'GET' && $path === '/orders') return listOrders();
    if ($method === 'POST' && $path === '/orders') return createOrder();
    if ($method === 'GET' && str_starts_with($path, '/orders/')) return getOrder(substr($path, strlen('/orders/')));
    if ($method === 'GET' && $path === '/stats/customers') return customerStats();
    if ($method === 'GET' && $path === '/info') return info();
    return fail(404, 'not_found');
}

// @snippet server-timing
$start = hrtime(true);
try {
    [$status, $body, $headers] = route();
} catch (Throwable $error) {
    error_log((string) $error); // details in the log, a generic message to the client
    [$status, $body, $headers] = fail(500, 'internal');
}
$json = json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
http_response_code($status);
header('Content-Type: application/json');
foreach ($headers as $name => $value) header("$name: $value");
header(sprintf('Server-Timing: app;dur=%.3f', (hrtime(true) - $start) / 1e6));
echo $json;
// @end
