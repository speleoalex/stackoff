// StackOff backend in Java: the JDK's built-in HttpServer and JDBC, no framework.
// Two libraries: sqlite-jdbc (the JDK ships no SQLite driver) and Gson, because the JDK has no
// JSON parser and a hand-written one would be the largest and least trustworthy part of this file.
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import com.google.gson.Strictness;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.io.StringReader;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;

public final class StackOff {
    static final String host = env("HOST", "127.0.0.1");
    static final int port = Integer.parseInt(env("PORT", "9103"));
    static final String dbPath = env("DB_PATH", "data/stackoff.db");
    static final String writePassword = env("WRITE_PASSWORD", "");
    static final long startedAt = System.nanoTime();
    static final int maxBodyBytes = 64 * 1024; // the heap is 48 MB: never buffer an unbounded body
    static final List<String> statuses = List.of("pending", "shipped", "delivered");
    static final List<String> orderFields = List.of("customer", "totalCents", "status");
    static final Pattern positiveId = Pattern.compile("^[1-9][0-9]*$");
    static final String orderColumns = "id, number, customer, total_cents, status, created_by";
    static final Gson gson = new GsonBuilder().disableHtmlEscaping().create();
    static Connection db;

    record Order(long id, String number, String customer, long totalCents, String status, String createdBy) {}
    record CustomerStats(String customer, long orders, long totalCents) {}
    record Memory(long currentBytes, long peakBytes, long anonBytes, long fileBytes, String source) {}
    record Info(String backend, String language, String runtime, String framework, String server,
                long pid, double uptimeSeconds, Memory memory) {}
    record Failure(String error, Map<String, String> fields) {} // Gson omits null fields
    record Reply(int status, Object body, Map<String, String> headers) {}
    interface RowReader<T> { T read(ResultSet row) throws SQLException; }

    static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isEmpty() ? fallback : value;
    }

    static Reply json(Object body) { return new Reply(200, body, Map.of()); }
    static Reply fail(int status, String error) { return fail(status, error, null); }
    static Reply fail(int status, String error, Map<String, String> fields) {
        return new Reply(status, new Failure(error, fields), Map.of());
    }

    // A SQLite connection must not be used by two threads at once. One shared connection behind
    // this lock is the simplest correct choice: queries take microseconds, and opening a
    // connection per request would cost more than waiting. Parameters bind by position; the
    // SQL keeps the reference's named parameters (SQLite numbers them in order of appearance).
    static synchronized <T> List<T> query(String sql, RowReader<T> reader, Object... parameters)
            throws SQLException {
        try (PreparedStatement statement = db.prepareStatement(sql)) {
            for (int i = 0; i < parameters.length; i++) statement.setObject(i + 1, parameters[i]);
            try (ResultSet rows = statement.executeQuery()) {
                List<T> result = new ArrayList<>();
                while (rows.next()) result.add(reader.read(rows));
                return result;
            }
        }
    }

    static Order toOrder(ResultSet row) throws SQLException {
        return new Order(row.getLong("id"), row.getString("number"), row.getString("customer"),
                row.getLong("total_cents"), row.getString("status"), row.getString("created_by"));
    }

    // Like URLSearchParams.get: '+' is a space and the first occurrence wins. URLDecoder cannot
    // fail here: HttpServer already answers 400 to a request URI with a malformed % escape.
    static Map<String, String> queryParameters(String rawQuery) {
        Map<String, String> parameters = new HashMap<>();
        if (rawQuery == null) return parameters;
        for (String pair : rawQuery.split("&")) {
            String[] keyValue = pair.split("=", 2);
            parameters.putIfAbsent(URLDecoder.decode(keyValue[0], UTF_8),
                    keyValue.length > 1 ? URLDecoder.decode(keyValue[1], UTF_8) : "");
        }
        return parameters;
    }

    // @snippet list-orders
    static Reply listOrders(URI uri) throws SQLException {
        Map<String, String> query = queryParameters(uri.getRawQuery());
        String customer = query.getOrDefault("customer", "");
        String status = query.get("status");
        if (status != null && !statuses.contains(status)) return fail(400, "bad_request");

        return json(query(
                "SELECT " + orderColumns + " FROM orders"
                + " WHERE instr(lower(customer), lower(:customer)) > 0"
                + "   AND (:status IS NULL OR status = :status)"
                + " ORDER BY id",
                StackOff::toOrder, customer, status));
    }
    // @end

    // @snippet get-order
    static Reply getOrder(String rawId) throws SQLException {
        if (!positiveId.matcher(rawId).matches()) return fail(400, "bad_request");
        List<Order> rows = query("SELECT " + orderColumns + " FROM orders WHERE id = :id",
                StackOff::toOrder, Long.parseLong(rawId));
        return rows.isEmpty() ? fail(404, "not_found") : json(rows.get(0));
    }
    // @end

    // @snippet create-order
    // Constant-time comparison. With no password configured every write is refused.
    static boolean authorized(HttpExchange exchange) {
        String given = exchange.getRequestHeaders().getFirst("Authorization");
        return !writePassword.isEmpty() && given != null
                && MessageDigest.isEqual(given.getBytes(UTF_8), ("Bearer " + writePassword).getBytes(UTF_8));
    }

    static Reply createOrder(HttpExchange exchange) throws IOException, SQLException {
        if (!authorized(exchange)) return fail(401, "unauthorized");
        byte[] body = exchange.getRequestBody().readNBytes(maxBodyBytes + 1);
        if (body.length > maxBodyBytes) return fail(400, "bad_request");
        JsonObject input;
        try {
            // Gson is lenient by default (single quotes, NaN, trailing data): ask for plain JSON.
            JsonReader reader = new JsonReader(new StringReader(new String(body, UTF_8)));
            reader.setStrictness(Strictness.STRICT);
            JsonElement value = JsonParser.parseReader(reader);
            if (!value.isJsonObject() || reader.peek() != JsonToken.END_DOCUMENT) return fail(400, "bad_request");
            input = value.getAsJsonObject();
        } catch (JsonParseException | IOException malformed) {
            return fail(400, "bad_request");
        }

        Map<String, String> fields = new LinkedHashMap<>();
        String customer = input.get("customer") instanceof JsonPrimitive p && p.isString()
                ? p.getAsString().strip() : "";
        if (customer.length() < 1 || customer.length() > 80) fields.put("customer", "required, 1 to 80 characters");
        // A JSON number is a double, as in JavaScript: 100.0 is an integer, 10.5 is not.
        double totalCents = input.get("totalCents") instanceof JsonPrimitive p && p.isNumber() ? p.getAsDouble() : 0;
        if (totalCents % 1 != 0 || totalCents < 1 || totalCents > 100_000_000)
            fields.put("totalCents", "integer between 1 and 100000000");
        JsonElement rawStatus = input.get("status");
        String status = rawStatus == null ? "pending"
                : rawStatus instanceof JsonPrimitive p && p.isString() ? p.getAsString() : "";
        if (!statuses.contains(status)) fields.put("status", "one of pending, shipped, delivered");
        for (String key : input.keySet()) if (!orderFields.contains(key)) fields.put(key, "unknown field");
        if (!fields.isEmpty()) return fail(400, "validation", fields);

        long id = query("INSERT INTO orders (customer, total_cents, status, created_by)"
                + " VALUES (:customer, :totalCents, :status, 'java') RETURNING id",
                row -> row.getLong("id"), customer, (long) totalCents, status).get(0);
        // Re-read: the order number is set by a database trigger after the insert.
        Order order = query("SELECT " + orderColumns + " FROM orders WHERE id = :id", StackOff::toOrder, id).get(0);
        return new Reply(201, order, Map.of("Location", "/orders/" + id));
    }
    // @end

    // @snippet customer-stats
    static Reply customerStats() throws SQLException {
        return json(query(
                "SELECT customer, COUNT(*) AS orders, SUM(total_cents) AS totalCents"
                + " FROM orders GROUP BY customer ORDER BY totalCents DESC, customer",
                row -> new CustomerStats(row.getString("customer"), row.getLong("orders"), row.getLong("totalCents"))));
    }
    // @end

    // @snippet memory
    // Under systemd (stackoff-*.service) the cgroup counts every process of the service;
    // anywhere else fall back to this process's resident memory. Both split it into anonymous
    // memory (heap, stacks: freed only when the process ends) and file pages (binaries, libraries,
    // the database file: the kernel drops them when memory runs short).
    static Memory memoryUsage() throws IOException {
        try {
            String cgroup = Files.readString(Path.of("/proc/self/cgroup")).trim().split("::")[1];
            if (Pattern.compile("/stackoff-[a-z]+\\.service$").matcher(cgroup).find()) {
                Path dir = Path.of("/sys/fs/cgroup" + cgroup);
                String stat = Files.readString(dir.resolve("memory.stat"));
                return new Memory(Long.parseLong(Files.readString(dir.resolve("memory.current")).trim()),
                        Long.parseLong(Files.readString(dir.resolve("memory.peak")).trim()),
                        number(stat, "^anon (\\d+)$"), number(stat, "^file (\\d+)$"), "cgroup");
            }
        } catch (IOException | RuntimeException notCgroupV2) {
            // Not Linux, or cgroup v1: use the process numbers below.
        }
        String status = Files.readString(Path.of("/proc/self/status"));
        return new Memory(kibibytes(status, "VmRSS"), kibibytes(status, "VmHWM"),
                kibibytes(status, "RssAnon"), kibibytes(status, "RssFile"), "process");
    }

    static long kibibytes(String status, String key) {
        return number(status, "^" + key + ":\\s+(\\d+) kB") * 1024;
    }

    // The first group of a line-anchored pattern, as a number.
    static long number(String text, String pattern) {
        Matcher match = Pattern.compile(pattern, Pattern.MULTILINE).matcher(text);
        if (!match.find()) throw new IllegalStateException("no match for " + pattern);
        return Long.parseLong(match.group(1));
    }
    // @end

    static Reply info() throws IOException {
        return json(new Info("java", "Java 17",
                System.getProperty("java.vm.name") + " " + Runtime.version(),
                "none",
                "JDK HttpServer",
                ProcessHandle.current().pid(),
                Math.round((System.nanoTime() - startedAt) / 1e7) / 100.0,
                memoryUsage()));
    }

    static Reply route(HttpExchange exchange) throws IOException, SQLException {
        URI uri = exchange.getRequestURI();
        String path = uri.getRawPath();
        String method = exchange.getRequestMethod();
        if (method.equals("GET") && path.equals("/health")) {
            query("SELECT 1", row -> row.getInt(1));
            return json(Map.of("status", "ok"));
        }
        if (method.equals("GET") && path.equals("/orders")) return listOrders(uri);
        if (method.equals("POST") && path.equals("/orders")) return createOrder(exchange);
        if (method.equals("GET") && path.startsWith("/orders/")) return getOrder(path.substring("/orders/".length()));
        if (method.equals("GET") && path.equals("/stats/customers")) return customerStats();
        if (method.equals("GET") && path.equals("/info")) return info();
        return fail(404, "not_found");
    }

    // @snippet server-timing
    static void handle(HttpExchange exchange) throws IOException {
        long start = System.nanoTime();
        Reply reply;
        try {
            reply = route(exchange);
        } catch (Exception error) {
            error.printStackTrace(); // details in the log, a generic message to the client
            reply = fail(500, "internal");
        }
        byte[] body = gson.toJson(reply.body()).getBytes(UTF_8);
        var headers = exchange.getResponseHeaders();
        headers.set("Content-Type", "application/json; charset=utf-8");
        reply.headers().forEach(headers::set);
        headers.set("Server-Timing", String.format(Locale.ROOT, "app;dur=%.3f", (System.nanoTime() - start) / 1e6));
        exchange.sendResponseHeaders(reply.status(), body.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(body);
        }
    }
    // @end

    public static void main(String[] args) throws Exception {
        db = DriverManager.getConnection("jdbc:sqlite:" + dbPath);
        try (var statement = db.createStatement()) {
            statement.execute("PRAGMA busy_timeout = 5000"); // six processes share the file: wait, don't fail
        }
        HttpServer server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.createContext("/", StackOff::handle);
        server.setExecutor(Executors.newFixedThreadPool(4)); // the database lock serializes queries anyway
        server.start();
        System.out.println("stackoff-java listening on http://" + host + ":" + port + ", database " + dbPath);
    }
}
