// Local stand-in for the production Caddy site: serves dist/www and forwards /api/<backend>/...
// to the backend's local port with the prefix stripped, as Caddy does.
// Usage: bun tools/dev-server.ts   (http://127.0.0.1:9100; start the backends with make run-<name>)
import { existsSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { backends } from "../frontends/common/backends.js";

const root = join(import.meta.dir, "..");
const www = resolve(root, "dist", "www");
const port = Number(process.env.PORT ?? 9100);
// Ports come from tools/backend.sh, the one place that defines them.
const ports = Object.fromEntries(
  backends.map((name) => [name, Bun.spawnSync([join(root, "tools", "backend.sh"), "port", name], { env: { PATH: process.env.PATH } }).stdout.toString().trim()]),
);

// The response headers of the Caddy site block (CSP, cross-origin isolation, ...), so a
// violation shows up here first. Lines starting with "-" remove a header: nothing to add.
const caddyHeaders = Object.fromEntries(
  (await Bun.file(join(root, "deploy", "Caddyfile")).text())
    .match(/\n\theader \{\n([\s\S]*?)\n\t\}/)![1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[A-Z]/.test(line))
    .map((line) => line.match(/^(\S+)\s+"?(.*?)"?$/)!.slice(1, 3)),
);

async function proxy(request: Request, url: URL): Promise<Response> {
  const [, , name, ...rest] = url.pathname.split("/");
  if (!(name in ports)) return Response.json({ error: "not_found" }, { status: 404 });
  const target = `http://127.0.0.1:${ports[name]}/${rest.join("/")}${url.search}`;
  try {
    return await fetch(target, {
      method: request.method,
      headers: request.headers,
      body: request.method === "GET" ? undefined : await request.arrayBuffer(),
    });
  } catch {
    return Response.json({ error: "internal" }, { status: 502 });
  }
}

function serveFile(pathname: string): Response {
  // Resolve, then make sure the result is still inside dist/www (no ../ escapes).
  let file = resolve(www, "." + decodeURIComponent(pathname));
  if (file !== www && !file.startsWith(www + sep)) return new Response("Not found", { status: 404 });
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) return new Response("Not found", { status: 404 });
  // Pages are revalidated so a rebuild shows up at once (their assets have hashed names).
  const headers: Record<string, string> = file.endsWith(".html") ? { ...caddyHeaders, "Cache-Control": "no-cache" } : caddyHeaders;
  return new Response(Bun.file(file), { headers });
}

Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch(request) {
    const url = new URL(request.url);
    return url.pathname.startsWith("/api/") ? proxy(request, url) : serveFile(url.pathname);
  },
});
console.log(`StackOff dev server on http://127.0.0.1:${port}, serving ${www}`);
