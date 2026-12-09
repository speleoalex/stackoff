// The measurements endpoint of the TypeScript backend: not part of the orders contract, so not
// in conformance/. It writes into the database it tests: run it through `make test-ts`, which
// uses a throwaway copy, never against the public site.
import { describe, expect, test } from "bun:test";

const baseUrl = process.env.BASE_URL?.replace(/\/$/, "");
if (!baseUrl) throw new Error("Set BASE_URL to the TypeScript backend root");

function send(payload: unknown) {
  return fetch(`${baseUrl}/measurements`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

async function summary() {
  const response = await fetch(`${baseUrl}/measurements`);
  expect(response.status).toBe(200);
  expect(response.headers.get("server-timing")).toMatch(/app;dur=/);
  return (await response.json()) as Record<"requests" | "frontends" | "backends", Record<string, string | number>[]>;
}

describe("measurements", () => {
  test("a request sample is stored and summarized", async () => {
    const response = await send({ frontend: "react", backend: "cpp", values: { totalMs: 12.5, serverMs: 0.4, networkMs: 12.1 } });
    expect(response.status).toBe(204);
    const { requests } = await summary();
    expect(requests).toContainEqual({ frontend: "react", backend: "cpp", metric: "serverMs", samples: 1, median: 0.4, p90: 0.4 });
  });

  test("median and 90th percentile by nearest rank, latest 100 values only", async () => {
    // 1..110 in shuffled order: the cap keeps the latest 100 sent, whatever their values.
    const values = Array.from({ length: 110 }, (_, index) => ((index * 37) % 110) + 1);
    for (const value of values) expect((await send({ frontend: "js", backend: "php", values: { loadMs: value } })).status).toBe(204);
    const kept = values.slice(-100).sort((a, b) => a - b);
    const { frontends } = await summary();
    expect(frontends).toContainEqual({ frontend: "js", metric: "loadMs", samples: 100, median: kept[49], p90: kept[89] });
  });

  test("a backend's own memory has no frontend", async () => {
    expect((await send({ backend: "java", values: { anonBytes: 33554432, fileBytes: 0 } })).status).toBe(204);
    const { backends } = await summary();
    expect(backends).toContainEqual({ backend: "java", metric: "anonBytes", samples: 1, median: 33554432, p90: 33554432 });
  });

  test.each([
    [{ frontend: "vue", backend: "ts", values: { totalMs: 1 } }, "frontend"],
    [{ frontend: "js", backend: "go", values: { totalMs: 1 } }, "backend"],
    [{ frontend: "js", backend: "ts", values: {} }, "values"],
    [{ frontend: "js", backend: "ts", values: { anonBytes: 1 } }, "anonBytes"],
    [{ backend: "ts", values: { totalMs: 1 } }, "totalMs"],
    [{ frontend: "js", backend: "ts", values: { totalMs: -1 } }, "totalMs"],
    [{ frontend: "js", backend: "ts", values: { totalMs: 60001 } }, "totalMs"],
    [{ frontend: "js", backend: "ts", values: { assetBytes: 1.5 } }, "assetBytes"],
    [{ frontend: "js", backend: "ts", values: { totalMs: "5" } }, "totalMs"],
    [{ frontend: "js", backend: "ts", values: { totalMs: 1 }, extra: 1 }, "extra"],
  ])("invalid %j names the field %p", async (payload, field) => {
    const response = await send(payload);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe("validation");
    expect(typeof body.fields?.[field]).toBe("string");
  });

  test.each(['{"backend": "ts"', "[1]", "x".repeat(3000)])("malformed body %#: 400 bad_request", async (body) => {
    const response = await send(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("bad_request");
  });
});
