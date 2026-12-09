// StackOff backend in C++20: cpp-httplib, the SQLite C API and nlohmann/json, no framework.
#include <unistd.h>

#include <algorithm>
#include <array>
#include <charconv>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <format>
#include <fstream>
#include <iostream>
#include <memory>
#include <mutex>
#include <regex>
#include <string>
#include <variant>

#include "httplib.h"
#include "json.hpp"
#include "sqlite3.h"

using json = nlohmann::ordered_json; // keeps keys in insertion order, like the other backends
using Clock = std::chrono::steady_clock;
using httplib::Request, httplib::Response;

namespace {

const auto startedAt = Clock::now();
const std::string writePassword = [] {
  const char* value = std::getenv("WRITE_PASSWORD");
  return std::string(value ? value : "");
}();

// httplib answers on a thread pool. One connection behind a mutex is the simplest correct
// choice: SQLite runs one writer at a time anyway, and the queries take microseconds.
sqlite3* db = nullptr;
std::mutex dbMutex;

constexpr std::array<std::string_view, 3> statuses{"pending", "shipped", "delivered"};
bool isStatus(std::string_view value) { return std::ranges::find(statuses, value) != statuses.end(); }

using Param = std::variant<std::nullptr_t, sqlite3_int64, std::string>;

// Runs one statement and returns its rows as JSON objects keyed by column name.
json query(const std::string& sql, std::initializer_list<std::pair<const char*, Param>> params = {}) {
  std::lock_guard lock(dbMutex);
  sqlite3_stmt* raw = nullptr;
  if (sqlite3_prepare_v2(db, sql.c_str(), -1, &raw, nullptr) != SQLITE_OK)
    throw std::runtime_error(sqlite3_errmsg(db));
  std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement(raw, sqlite3_finalize);
  for (const auto& [name, value] : params) {
    int index = sqlite3_bind_parameter_index(raw, name);
    if (auto number = std::get_if<sqlite3_int64>(&value)) sqlite3_bind_int64(raw, index, *number);
    if (auto text = std::get_if<std::string>(&value))
      sqlite3_bind_text(raw, index, text->data(), int(text->size()), SQLITE_TRANSIENT);
    // nullptr: an unbound parameter is already NULL
  }
  json rows = json::array();
  int status;
  while ((status = sqlite3_step(raw)) == SQLITE_ROW) {
    json row = json::object();
    for (int i = 0; i < sqlite3_column_count(raw); ++i) {
      const char* column = sqlite3_column_name(raw, i);
      if (sqlite3_column_type(raw, i) == SQLITE_INTEGER) row[column] = sqlite3_column_int64(raw, i);
      else row[column] = reinterpret_cast<const char*>(sqlite3_column_text(raw, i));
    }
    rows.push_back(std::move(row));
  }
  if (status != SQLITE_DONE) throw std::runtime_error(sqlite3_errmsg(db));
  return rows;
}

const std::string orderColumns = "id, number, customer, total_cents, status, created_by";

json toOrder(const json& row) {
  return {{"id", row.at("id")},
          {"number", row.at("number")},
          {"customer", row.at("customer")},
          {"totalCents", row.at("total_cents")},
          {"status", row.at("status")},
          {"createdBy", row.at("created_by")}};
}

void send(Response& res, const json& body, int status = 200) {
  res.status = status;
  res.set_content(body.dump(), "application/json");
}

void fail(Response& res, int status, const char* error, const json& fields = nullptr) {
  send(res, fields.is_null() ? json{{"error", error}} : json{{"error", error}, {"fields", fields}}, status);
}

// @snippet list-orders
void listOrders(const Request& req, Response& res) {
  std::string customer = req.get_param_value("customer");
  Param status = nullptr;
  if (req.has_param("status")) {
    status = req.get_param_value("status");
    if (!isStatus(std::get<std::string>(status))) return fail(res, 400, "bad_request");
  }

  json rows = query("SELECT " + orderColumns + R"( FROM orders
       WHERE instr(lower(customer), lower(:customer)) > 0
         AND (:status IS NULL OR status = :status)
       ORDER BY id)",
                    {{":customer", customer}, {":status", status}});
  json orders = json::array();
  for (const json& row : rows) orders.push_back(toOrder(row));
  send(res, orders);
}
// @end

// @snippet get-order
void getOrder(const std::string& rawId, Response& res) {
  static const std::regex positiveInteger("[1-9][0-9]*");
  if (!std::regex_match(rawId, positiveInteger)) return fail(res, 400, "bad_request");
  sqlite3_int64 id;
  if (std::from_chars(rawId.data(), rawId.data() + rawId.size(), id).ec != std::errc())
    return fail(res, 404, "not_found"); // too large to be the id of any row
  json rows = query("SELECT " + orderColumns + " FROM orders WHERE id = :id", {{":id", id}});
  if (rows.empty()) return fail(res, 404, "not_found");
  send(res, toOrder(rows[0]));
}
// @end

// @snippet create-order
// Constant-time comparison: no early exit at the first different byte. With no password
// configured every write is refused.
bool authorized(const Request& req) {
  std::string given = req.get_header_value("Authorization"), expected = "Bearer " + writePassword;
  unsigned char difference = given.size() != expected.size();
  for (size_t i = 0; i < expected.size(); ++i) difference |= expected[i] ^ (i < given.size() ? given[i] : 0);
  return !writePassword.empty() && difference == 0;
}

void createOrder(const Request& req, Response& res) {
  if (!authorized(req)) return fail(res, 401, "unauthorized");
  json input = json::parse(req.body, nullptr, false); // malformed JSON gives a "discarded" value
  if (!input.is_object()) return fail(res, 400, "bad_request");

  json customer = input.value("customer", json()), totalCents = input.value("totalCents", json());
  json status = input.value("status", json("pending"));
  json fields = json::object();
  std::string name = customer.is_string() ? customer.get<std::string>() : "";
  const char* blank = " \t\n\v\f\r";
  name.erase(0, name.find_first_not_of(blank));
  name.erase(name.find_last_not_of(blank) + 1);
  // Characters, not bytes: count every UTF-8 byte that does not continue a sequence.
  auto length = std::ranges::count_if(name, [](unsigned char byte) { return (byte & 0xC0) != 0x80; });
  if (length < 1 || length > 80) fields["customer"] = "required, 1 to 80 characters";
  double cents = totalCents.is_number() ? totalCents.get<double>() : 0;
  if (std::trunc(cents) != cents || cents < 1 || cents > 100'000'000)
    fields["totalCents"] = "integer between 1 and 100000000";
  if (!status.is_string() || !isStatus(status.get<std::string>()))
    fields["status"] = "one of pending, shipped, delivered";
  for (const auto& item : input.items())
    if (item.key() != "customer" && item.key() != "totalCents" && item.key() != "status")
      fields[item.key()] = "unknown field";
  if (!fields.empty()) return fail(res, 400, "validation", fields);

  sqlite3_int64 id = query(R"(INSERT INTO orders (customer, total_cents, status, created_by)
       VALUES (:customer, :totalCents, :status, 'cpp') RETURNING id)",
                           {{":customer", name},
                            {":totalCents", sqlite3_int64(cents)},
                            {":status", status.get<std::string>()}})
                         .at(0)
                         .at("id")
                         .get<sqlite3_int64>();
  // Re-read: the order number is set by a database trigger after the insert.
  json row = query("SELECT " + orderColumns + " FROM orders WHERE id = :id", {{":id", id}}).at(0);
  res.set_header("Location", "/orders/" + std::to_string(id));
  send(res, toOrder(row), 201);
}
// @end

// @snippet customer-stats
void customerStats(Response& res) {
  send(res, query(R"(SELECT customer, COUNT(*) AS orders, SUM(total_cents) AS totalCents
       FROM orders GROUP BY customer ORDER BY totalCents DESC, customer)"));
}
// @end

std::string readFile(const std::string& path) {
  std::ifstream file(path);
  if (!file) throw std::runtime_error("cannot read " + path);
  return {std::istreambuf_iterator<char>(file), {}};
}

// @snippet memory
// Under systemd (stackoff-*.service) the cgroup counts every process of the service;
// anywhere else fall back to this process's resident memory. Both split it into anonymous
// memory (heap, stacks: freed only when the process ends) and file pages (binaries, libraries,
// the database file: the kernel drops them when memory runs short).
json memoryUsage() {
  try {
    std::string cgroup = readFile("/proc/self/cgroup");
    auto start = cgroup.find("::");
    cgroup = start == std::string::npos ? "" : cgroup.substr(start + 2, cgroup.find('\n', start) - start - 2);
    if (std::regex_search(cgroup, std::regex(R"(/stackoff-[a-z]+\.service$)"))) {
      auto read = [&](const char* file) { return readFile("/sys/fs/cgroup" + cgroup + "/" + file); };
      std::string stat = "\n" + read("memory.stat"); // every key then follows a newline
      auto field = [&](const std::string& key) { return std::stoll(stat.substr(stat.find("\n" + key + " ") + key.size() + 2)); };
      return {{"currentBytes", std::stoll(read("memory.current"))}, {"peakBytes", std::stoll(read("memory.peak"))},
              {"anonBytes", field("anon")}, {"fileBytes", field("file")}, {"source", "cgroup"}};
    }
  } catch (const std::exception&) {
    // Not Linux, or cgroup v1: use the process numbers below.
  }
  std::string status = readFile("/proc/self/status");
  auto kib = [&](const std::string& key) { return std::stoll(status.substr(status.find("\n" + key + ":") + key.size() + 2)) * 1024; };
  return {{"currentBytes", kib("VmRSS")}, {"peakBytes", kib("VmHWM")},
          {"anonBytes", kib("RssAnon")}, {"fileBytes", kib("RssFile")}, {"source", "process"}};
}
// @end

void info(Response& res) {
  double uptime = std::chrono::duration<double>(Clock::now() - startedAt).count();
  send(res, {{"backend", "cpp"},
             {"language", "C++20"},
             {"runtime", std::format("GCC {}.{}, static", __GNUC__, __GNUC_MINOR__)},
             {"framework", "none"},
             {"server", "cpp-httplib " CPPHTTPLIB_VERSION},
             {"pid", getpid()},
             {"uptimeSeconds", std::round(uptime * 100) / 100},
             {"memory", memoryUsage()}});
}

void route(const Request& req, Response& res) {
  const std::string &path = req.path, &method = req.method;
  if (method == "GET" && path == "/health") {
    query("SELECT 1");
    return send(res, {{"status", "ok"}});
  }
  if (method == "GET" && path == "/orders") return listOrders(req, res);
  if (method == "POST" && path == "/orders") return createOrder(req, res);
  if (method == "GET" && path.starts_with("/orders/")) return getOrder(path.substr(8), res);
  if (method == "GET" && path == "/stats/customers") return customerStats(res);
  if (method == "GET" && path == "/info") return info(res);
  fail(res, 404, "not_found");
}

// @snippet server-timing
void handle(const Request& req, Response& res) {
  auto start = Clock::now();
  try {
    route(req, res);
  } catch (const std::exception& error) {
    std::cerr << error.what() << std::endl; // details in the log, a generic message to the client
    fail(res, 500, "internal");
  }
  double elapsed = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
  res.set_header("Server-Timing", std::format("app;dur={:.3f}", elapsed));
}
// @end

std::string env(const char* name, const char* fallback) {
  const char* value = std::getenv(name);
  return value ? value : fallback;
}

} // namespace

int main() {
  std::string host = env("HOST", "127.0.0.1"), dbPath = env("DB_PATH", "data/stackoff.db");
  int port = std::stoi(env("PORT", "9105"));

  if (sqlite3_open(dbPath.c_str(), &db) != SQLITE_OK) {
    std::cerr << "cannot open " << dbPath << ": " << sqlite3_errmsg(db) << std::endl;
    return 1;
  }
  sqlite3_exec(db, "PRAGMA busy_timeout = 5000", nullptr, nullptr, nullptr); // six processes share the file: wait, don't fail

  httplib::Server server;
  server.set_payload_max_length(64 * 1024); // an order is a few bytes: refuse big bodies before reading them
  // httplib's default adds SO_REUSEPORT, which lets a second instance share the port silently.
  server.set_socket_options([](socket_t sock) {
    int yes = 1;
    setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes);
  });
  server.Get(".*", handle).Post(".*", handle);
  // Requests httplib answers itself (other methods, malformed or oversized requests) get the
  // same error shape; they never reach the application, so its time is zero.
  server.set_error_handler([](const Request&, Response& res) {
    if (!res.body.empty()) return; // already answered by handle()
    fail(res, res.status, res.status == 404 ? "not_found" : res.status >= 500 ? "internal" : "bad_request");
    res.set_header("Server-Timing", "app;dur=0");
  });

  // HOST must be a numeric address: a static binary cannot load the glibc resolver plugins.
  if (!server.bind_to_port(host, port)) {
    std::cerr << "cannot listen on " << host << ":" << port << std::endl;
    return 1;
  }
  std::cout << "stackoff-cpp listening on http://" << host << ":" << port << ", database " << dbPath << std::endl;
  server.listen_after_bind();
}
