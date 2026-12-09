// StackOff backend in C#: ASP.NET Core minimal API and Microsoft.Data.Sqlite, compiled with Native AOT.
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

var host = Environment.GetEnvironmentVariable("HOST") ?? "127.0.0.1";
var port = Environment.GetEnvironmentVariable("PORT") ?? "9104";
var dbPath = Environment.GetEnvironmentVariable("DB_PATH") ?? "data/stackoff.db";
var writePassword = Environment.GetEnvironmentVariable("WRITE_PASSWORD") ?? "";
var startedAt = Stopwatch.GetTimestamp();

var db = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = dbPath }.ToString());
db.Open();
Query("PRAGMA busy_timeout = 5000", _ => 0); // six processes share the file: wait, don't fail

string[] statuses = ["pending", "shipped", "delivered"];
const string orderColumns = "id, number, customer, total_cents, status, created_by";

// One connection for every request, as in the TypeScript reference. Kestrel runs handlers on
// many threads and a SqliteConnection is not thread-safe, so access is serialized here.
List<T> Query<T>(string sql, Func<SqliteDataReader, T> map, params (string Name, object? Value)[] parameters)
{
    lock (db)
    {
        using var command = db.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        using var reader = command.ExecuteReader();
        var rows = new List<T>();
        while (reader.Read()) rows.Add(map(reader));
        return rows;
    }
}

static Order ToOrder(SqliteDataReader row) =>
    new(row.GetInt64(0), row.GetString(1), row.GetString(2), row.GetInt64(3), row.GetString(4), row.GetString(5));

static IResult Fail(int status, string error, Dictionary<string, string>? fields = null) =>
    Results.Json(new ErrorBody(error, fields), AppJson.Default.ErrorBody, statusCode: status);

// @snippet list-orders
IResult ListOrders(string? customer, string? status)
{
    if (status is not null && !statuses.Contains(status)) return Fail(400, "bad_request");

    var rows = Query(
        $"""
        SELECT {orderColumns} FROM orders
        WHERE instr(lower(customer), lower(:customer)) > 0
          AND (:status IS NULL OR status = :status)
        ORDER BY id
        """,
        ToOrder, (":customer", customer ?? ""), (":status", status));
    return Results.Ok(rows);
}
// @end

// @snippet get-order
IResult GetOrder(string id)
{
    if (!Regex.IsMatch(id, @"^[1-9][0-9]*\z")) return Fail(400, "bad_request");
    // An id beyond the 64-bit range cannot exist: not found, as in the other backends.
    var row = long.TryParse(id, out var value)
        ? Query($"SELECT {orderColumns} FROM orders WHERE id = :id", ToOrder, (":id", value)).FirstOrDefault()
        : null;
    return row is null ? Fail(404, "not_found") : Results.Ok(row);
}
// @end

// @snippet create-order
// Constant-time comparison. With no password configured every write is refused.
bool Authorized(HttpRequest request) =>
    writePassword != "" && CryptographicOperations.FixedTimeEquals(
        Encoding.UTF8.GetBytes(request.Headers.Authorization.ToString()),
        Encoding.UTF8.GetBytes($"Bearer {writePassword}"));

async Task<IResult> CreateOrder(HttpRequest request)
{
    if (!Authorized(request)) return Fail(401, "unauthorized");
    JsonDocument document;
    try
    {
        document = await JsonDocument.ParseAsync(request.Body);
    }
    catch (JsonException)
    {
        return Fail(400, "bad_request");
    }
    using var _ = document;
    var input = document.RootElement;
    if (input.ValueKind != JsonValueKind.Object) return Fail(400, "bad_request");

    var fields = new Dictionary<string, string>();
    var name = input.TryGetProperty("customer", out var customer) && customer.ValueKind == JsonValueKind.String
        ? customer.GetString()!.Trim()
        : "";
    if (name.Length is < 1 or > 80) fields["customer"] = "required, 1 to 80 characters";
    // JSON numbers are doubles, as in JavaScript: 100.0 is an integer, 10.5 is not.
    var totalCents = input.TryGetProperty("totalCents", out var total) && total.ValueKind == JsonValueKind.Number
        && total.TryGetDouble(out var number) ? number : 0;
    if (!double.IsInteger(totalCents) || totalCents is < 1 or > 100_000_000)
        fields["totalCents"] = "integer between 1 and 100000000";
    var status = "pending";
    if (input.TryGetProperty("status", out var given))
        status = given.ValueKind == JsonValueKind.String ? given.GetString()! : "";
    if (!statuses.Contains(status)) fields["status"] = "one of pending, shipped, delivered";
    foreach (var property in input.EnumerateObject())
        if (property.Name is not ("customer" or "totalCents" or "status")) fields[property.Name] = "unknown field";
    if (fields.Count > 0) return Fail(400, "validation", fields);

    var id = Query(
        """
        INSERT INTO orders (customer, total_cents, status, created_by)
        VALUES (:customer, :totalCents, :status, 'dotnet') RETURNING id
        """,
        row => row.GetInt64(0), (":customer", name), (":totalCents", (long)totalCents), (":status", status))[0];
    // Re-read: the order number is set by a database trigger after the insert.
    var order = Query($"SELECT {orderColumns} FROM orders WHERE id = :id", ToOrder, (":id", id))[0];
    return Results.Created($"/orders/{id}", order);
}
// @end

// @snippet customer-stats
IResult CustomerStats()
{
    var rows = Query(
        """
        SELECT customer, COUNT(*) AS orders, SUM(total_cents) AS totalCents
        FROM orders GROUP BY customer ORDER BY totalCents DESC, customer
        """,
        row => new CustomerTotal(row.GetString(0), row.GetInt64(1), row.GetInt64(2)));
    return Results.Ok(rows);
}
// @end

// @snippet memory
// Under systemd (stackoff-*.service) the cgroup counts every process of the service;
// anywhere else fall back to this process's resident memory. Both split it into anonymous
// memory (heap, stacks: freed only when the process ends) and file pages (binaries, libraries,
// the database file: the kernel drops them when memory runs short).
static Memory MemoryUsage()
{
    try
    {
        var cgroup = File.ReadAllText("/proc/self/cgroup").Trim().Split("::")[1];
        if (Regex.IsMatch(cgroup, @"/stackoff-[a-z]+\.service\z"))
        {
            string Read(string file) => File.ReadAllText($"/sys/fs/cgroup{cgroup}/{file}");
            var stat = Read("memory.stat");
            long Field(string key) =>
                long.Parse(Regex.Match(stat, $@"^{key} (\d+)$", RegexOptions.Multiline).Groups[1].Value);
            return new(long.Parse(Read("memory.current")), long.Parse(Read("memory.peak")),
                Field("anon"), Field("file"), "cgroup");
        }
    }
    catch
    {
        // Not Linux, or cgroup v1: use the process numbers below.
    }
    var status = File.ReadAllText("/proc/self/status");
    long Kib(string key) =>
        long.Parse(Regex.Match(status, $@"^{key}:\s+(\d+) kB", RegexOptions.Multiline).Groups[1].Value) * 1024;
    return new(Kib("VmRSS"), Kib("VmHWM"), Kib("RssAnon"), Kib("RssFile"), "process");
}
// @end

IResult Info() => Results.Ok(new RuntimeInfo(
    Backend: "dotnet",
    Language: "C# 14",
    Runtime: RuntimeInformation.FrameworkDescription + (RuntimeFeature.IsDynamicCodeCompiled ? "" : " Native AOT"),
    Framework: "ASP.NET Core minimal API",
    Server: "Kestrel",
    Pid: Environment.ProcessId,
    UptimeSeconds: Math.Round(Stopwatch.GetElapsedTime(startedAt).TotalSeconds, 2),
    Memory: MemoryUsage()));

// The content root defaults to the working directory, which ASP.NET watches for configuration
// changes: started from a home directory it hung, scanning it, at 300 MB. Use the binary's folder.
var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { Args = args, ContentRootPath = AppContext.BaseDirectory });
builder.WebHost.UseUrls($"http://{host}:{port}"); // HOST and PORT, as every backend, not ASPNETCORE_URLS
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning); // no log line per request
builder.Services.ConfigureHttpJsonOptions(options => options.SerializerOptions.TypeInfoResolverChain.Insert(0, AppJson.Default));
var app = builder.Build();

// @snippet server-timing
app.Use(async (context, next) =>
{
    var start = Stopwatch.GetTimestamp();
    // Headers are sent with the first byte of the body, so stamp the time at that moment.
    context.Response.OnStarting(() =>
    {
        context.Response.Headers["Server-Timing"] = $"app;dur={Stopwatch.GetElapsedTime(start).TotalMilliseconds:F3}";
        return Task.CompletedTask;
    });
    try
    {
        await next(context);
    }
    catch (Exception error) when (!context.Response.HasStarted)
    {
        app.Logger.LogError(error, "Request failed"); // details in the log, a generic message to the client
        await Fail(500, "internal").ExecuteAsync(context);
    }
});
// @end

app.MapGet("/health", () =>
{
    Query("SELECT 1", _ => 0);
    return Results.Ok(new Health("ok"));
});
app.MapGet("/orders", ListOrders);
app.MapPost("/orders", CreateOrder);
app.MapGet("/orders/{id}", GetOrder); // a plain string: "abc" must reach GetOrder and get a 400, not a 404
app.MapGet("/stats/customers", CustomerStats);
app.MapGet("/info", Info);
app.Map("{*path}", () => Fail(404, "not_found")); // any other path or method

Console.WriteLine($"stackoff-dotnet listening on http://{host}:{port}, database {dbPath}");
app.Run();

record Order(long Id, string Number, string Customer, long TotalCents, string Status, string CreatedBy);
record CustomerTotal(string Customer, long Orders, long TotalCents);
record ErrorBody(string Error, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Dictionary<string, string>? Fields);
record Health(string Status);
record Memory(long CurrentBytes, long PeakBytes, long AnonBytes, long FileBytes, string Source);
record RuntimeInfo(string Backend, string Language, string Runtime, string Framework, string Server, int Pid, double UptimeSeconds, Memory Memory);

[JsonSourceGenerationOptions(JsonSerializerDefaults.Web)]
[JsonSerializable(typeof(List<Order>))]
[JsonSerializable(typeof(List<CustomerTotal>))]
[JsonSerializable(typeof(ErrorBody))]
[JsonSerializable(typeof(Health))]
[JsonSerializable(typeof(RuntimeInfo))]
partial class AppJson : JsonSerializerContext;
