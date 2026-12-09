// Conformance suite: the same checks for every backend.
// Usage: BASE_URL=http://127.0.0.1:9101 WRITE_PASSWORD=<the backend's> bun test conformance/
import { describe, expect, test } from "bun:test";

const baseUrl = process.env.BASE_URL?.replace(/\/$/, "");
if (!baseUrl) throw new Error("Set BASE_URL to the backend root, e.g. http://127.0.0.1:9101");
const writePassword = process.env.WRITE_PASSWORD;
if (!writePassword) throw new Error("Set WRITE_PASSWORD to the backend's write password");

const statuses = ["pending", "shipped", "delivered"];
const backends = ["ts", "php", "java", "dotnet", "cpp", "python"];

async function call(path: string, init?: RequestInit) {
  const response = await fetch(baseUrl + path, init);
  const text = await response.text();
  let body: unknown = undefined;
  try {
    body = JSON.parse(text);
  } catch {
    // Left undefined: the JSON checks below fail with a clear message.
  }
  return { response, body: body as any, text };
}

function postOrder(payload: unknown, password: string | null = writePassword!) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (password !== null) headers.Authorization = `Bearer ${password}`;
  return call("/orders", {
    method: "POST",
    headers,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

function expectOrder(order: any) {
  expect(Number.isInteger(order.id) && order.id >= 1).toBe(true);
  expect(order.number).toMatch(/^[0-9]{4}-[0-9]{3,}$/);
  expect(typeof order.customer).toBe("string");
  expect(Number.isInteger(order.totalCents)).toBe(true);
  expect(statuses).toContain(order.status);
  expect(typeof order.createdBy).toBe("string");
}

function expectJson(response: Response) {
  expect(response.headers.get("content-type") ?? "").toContain("application/json");
}

function expectServerTiming(response: Response) {
  const header = response.headers.get("server-timing") ?? "";
  const match = header.match(/(?:^|,)\s*app;dur=([0-9.]+)/);
  expect(match, `Server-Timing header missing or malformed: "${header}"`).not.toBeNull();
  expect(Number(match![1])).toBeGreaterThanOrEqual(0);
}

describe("health and info", () => {
  test("GET /health", async () => {
    const { response, body } = await call("/health");
    expect(response.status).toBe(200);
    expectJson(response);
    expectServerTiming(response);
    expect(body).toEqual({ status: "ok" });
  });

  test("GET /info reports runtime and memory", async () => {
    const { response, body } = await call("/info");
    expect(response.status).toBe(200);
    expectServerTiming(response);
    expect(backends).toContain(body.backend);
    for (const key of ["language", "runtime", "framework", "server"]) expect(body[key].length).toBeGreaterThan(0);
    expect(Number.isInteger(body.pid)).toBe(true);
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(body.memory.currentBytes).toBeGreaterThan(0);
    expect(body.memory.peakBytes).toBeGreaterThanOrEqual(body.memory.currentBytes);
    expect(Number.isInteger(body.memory.anonBytes) && body.memory.anonBytes > 0).toBe(true);
    expect(Number.isInteger(body.memory.fileBytes) && body.memory.fileBytes >= 0).toBe(true);
    // Read a moment apart, so only roughly: the two parts cannot exceed the whole by much.
    expect(body.memory.anonBytes + body.memory.fileBytes).toBeLessThan(body.memory.currentBytes * 1.5);
    expect(["cgroup", "process"]).toContain(body.memory.source);
  });
});

describe("GET /orders", () => {
  test("lists valid orders, oldest first, seed included", async () => {
    const { response, body } = await call("/orders");
    expect(response.status).toBe(200);
    expectJson(response);
    expectServerTiming(response);
    expect(Array.isArray(body)).toBe(true);
    body.forEach(expectOrder);
    const ids = body.map((o: any) => o.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(body.find((o: any) => o.id === 1)).toMatchObject({
      number: "2026-001", customer: "Rossi Srl", totalCents: 125050, status: "delivered", createdBy: "seed",
    });
  });

  test("filters by customer, case-insensitive substring", async () => {
    const { body } = await call("/orders?customer=" + encodeURIComponent("rOsSi"));
    expect(body.length).toBeGreaterThanOrEqual(2);
    for (const order of body) expect(order.customer.toLowerCase()).toContain("rossi");
  });

  test("customer filter is data, not SQL", async () => {
    const { response, body } = await call("/orders?customer=" + encodeURIComponent("' OR 1=1 --"));
    expect(response.status).toBe(200);
    expect(body).toEqual([]);
  });

  test("filters by status, combined with customer", async () => {
    const { body } = await call("/orders?status=pending&customer=rossi");
    expect(body.length).toBeGreaterThanOrEqual(1);
    for (const order of body) {
      expect(order.status).toBe("pending");
      expect(order.customer.toLowerCase()).toContain("rossi");
    }
  });

  test("unknown status is a 400", async () => {
    const { response, body } = await call("/orders?status=lost");
    expect(response.status).toBe(400);
    expectServerTiming(response);
    expect(body.error).toBe("bad_request");
  });
});

describe("GET /orders/{id}", () => {
  test("returns one order", async () => {
    const { response, body } = await call("/orders/3");
    expect(response.status).toBe(200);
    expectServerTiming(response);
    expectOrder(body);
    expect(body).toMatchObject({ id: 3, customer: "Verdi & Figli", totalCents: 9990 });
  });

  test("unknown id is a 404", async () => {
    const { response, body } = await call("/orders/999999999");
    expect(response.status).toBe(404);
    expectServerTiming(response);
    expect(body.error).toBe("not_found");
  });

  test.each(["abc", "0", "-1", "1.5"])("id %p is a 400", async (id) => {
    const { response, body } = await call("/orders/" + id);
    expect(response.status).toBe(400);
    expect(body.error).toBe("bad_request");
  });
});

describe("POST /orders", () => {
  test("creates an order with a generated number", async () => {
    const customer = `Conformance ${Date.now()}`;
    const { response, body } = await postOrder({ customer: `  ${customer}  `, totalCents: 1999, status: "shipped" });
    expect(response.status).toBe(201);
    expectJson(response);
    expectServerTiming(response);
    expectOrder(body);
    expect(body).toMatchObject({ customer, totalCents: 1999, status: "shipped" });
    expect(backends).toContain(body.createdBy);
    expect(response.headers.get("location")).toBe(`/orders/${body.id}`);

    const again = await call(`/orders/${body.id}`);
    expect(again.body).toEqual(body);
  });

  test("status defaults to pending", async () => {
    const { response, body } = await postOrder({ customer: "Default status", totalCents: 1 });
    expect(response.status).toBe(201);
    expect(body.status).toBe("pending");
  });

  test.each([
    ["missing", null],
    ["wrong", writePassword + "x"],
  ])("a %s password is a 401, checked before the body", async (_, password) => {
    const { response, body } = await postOrder('{"customer": "Rossi"', password);
    expect(response.status).toBe(401);
    expectJson(response);
    expectServerTiming(response);
    expect(body.error).toBe("unauthorized");
  });

  test("malformed JSON is a 400", async () => {
    const { response, body } = await postOrder('{"customer": "Rossi"');
    expect(response.status).toBe(400);
    expectServerTiming(response);
    expect(body.error).toBe("bad_request");
  });

  test("a JSON value that is not an object is a 400", async () => {
    const { response, body } = await postOrder("[1, 2]");
    expect(response.status).toBe(400);
    expect(body.error).toBe("bad_request");
  });

  test.each([
    [{ totalCents: 100 }, "customer"],
    [{ customer: "   ", totalCents: 100 }, "customer"],
    [{ customer: "x".repeat(81), totalCents: 100 }, "customer"],
    [{ customer: 42, totalCents: 100 }, "customer"],
    [{ customer: "Rossi" }, "totalCents"],
    [{ customer: "Rossi", totalCents: 0 }, "totalCents"],
    [{ customer: "Rossi", totalCents: 10.5 }, "totalCents"],
    [{ customer: "Rossi", totalCents: "100" }, "totalCents"],
    [{ customer: "Rossi", totalCents: 100000001 }, "totalCents"],
    [{ customer: "Rossi", totalCents: 100, status: "lost" }, "status"],
    [{ customer: "Rossi", totalCents: 100, extra: true }, "extra"],
  ])("invalid %j names the field %p", async (payload, field) => {
    const { response, body } = await postOrder(payload);
    expect(response.status).toBe(400);
    expect(body.error).toBe("validation");
    expect(typeof body.fields?.[field]).toBe("string");
  });
});

describe("GET /stats/customers", () => {
  test("totals match the order list, highest first", async () => {
    const [{ response, body: stats }, { body: orders }] = await Promise.all([
      call("/stats/customers"),
      call("/orders"),
    ]);
    expect(response.status).toBe(200);
    expectServerTiming(response);
    const rossiOrders = orders.filter((o: any) => o.customer === "Rossi Srl");
    expect(stats.find((s: any) => s.customer === "Rossi Srl")).toEqual({
      customer: "Rossi Srl",
      orders: rossiOrders.length,
      totalCents: rossiOrders.reduce((sum: number, o: any) => sum + o.totalCents, 0),
    });
    const totals = stats.map((s: any) => s.totalCents);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
  });
});

describe("routing", () => {
  test("unknown path is a 404 with the error schema", async () => {
    const { response, body } = await call("/nope");
    expect(response.status).toBe(404);
    expect(body.error).toBe("not_found");
  });
});
