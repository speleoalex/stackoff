// How every StackOff frontend reaches its backend, and how it tells the shell page about each call.
import { isBackend } from "./backends.js";

/** @typedef {import("./backends.js").Backend} Backend */

/**
 * @typedef {object} RequestReport
 * @property {"stackoff:request"} type
 * @property {string} method
 * @property {string} path
 * @property {number} status
 * @property {number} totalMs
 * @property {number | null} serverMs
 */

// The shell picks the backend with ?backend=<id>; opened on its own, a frontend uses TypeScript.
const requested = new URLSearchParams(location.search).get("backend");
/** @type {Backend} */
export const backend = isBackend(requested) ? requested : "ts";
export const apiBase = `/api/${backend}`;

// The browser measures the whole call, the backend reports its own time in Server-Timing:
// the shell shows both, so network time is the difference.
/**
 * @param {string} method
 * @param {string} path
 * @param {number} status
 * @param {number} startedAt performance.now() when the request started
 * @param {string | null} serverTiming
 */
export function reportRequest(method, path, status, startedAt, serverTiming) {
  if (window.parent === window) return;
  const match = serverTiming?.match(/(?:^|,)\s*app;dur=([0-9.]+)/);
  /** @type {RequestReport} */
  const report = {
    type: "stackoff:request",
    method,
    path,
    status,
    totalMs: performance.now() - startedAt,
    serverMs: match ? Number(match[1]) : null,
  };
  window.parent.postMessage(report, location.origin);
}

export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {unknown} body
   */
  constructor(status, body) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

// Writes need the password set on the server. The last one a backend accepted stays in this
// browser to prefill the form; every frontend and backend share it (same origin, same .env).
const passwordKey = "stackoff:write-password";

export function savedPassword() {
  return localStorage.getItem(passwordKey) ?? "";
}

// Keeps a password the backend accepted, forgets one it refused.
/**
 * @param {string} password
 * @param {number} status
 */
export function rememberPassword(password, status) {
  if (status === 401) localStorage.removeItem(passwordKey);
  else if (status >= 200 && status < 300) localStorage.setItem(passwordKey, password);
}

/** @param {string} password */
export const authorization = (password) => `Bearer ${password}`;

// Used by every frontend except Angular, which goes through HttpClient.
/**
 * @param {string} path
 * @param {{ body?: unknown, password?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<unknown>}
 */
export async function callApi(path, options = {}) {
  const { body, password, signal } = options;
  const method = body === undefined ? "GET" : "POST";
  /** @type {Record<string, string>} */
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (password !== undefined) headers.Authorization = authorization(password);
  const startedAt = performance.now();
  const response = await fetch(apiBase + path, {
    method,
    signal,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  reportRequest(method, path, response.status, startedAt, response.headers.get("Server-Timing"));
  if (password !== undefined) rememberPassword(password, response.status);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}

// Field names the backend rejected: those of a 400 "validation" answer, or the password on a 401.
/**
 * @param {number} status
 * @param {unknown} body
 * @returns {string[]}
 */
export function invalidFields(status, body) {
  if (status === 401) return ["password"];
  const fields = status === 400 ? /** @type {{ fields?: unknown } | null} */ (body)?.fields : null;
  return fields && typeof fields === "object" ? Object.keys(fields) : [];
}
