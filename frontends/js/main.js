// StackOff frontend in plain HTML and JavaScript: no framework and no build step. The markup of
// every view is a <template> in index.html; this file clones it and fills in the data.
import { ApiError, callApi, invalidFields, savedPassword } from "../common/api.js";
import { detectLanguage, formatMoney, messages } from "../common/messages.js";
import {
  ordersQuery, parseEuros, parseOrder, parseOrders, parseRoute, parseStats, routeHash, statuses,
} from "../common/orders.js";

/** @typedef {import("../common/messages.js").MessageKey} MessageKey */
/** @typedef {import("../common/orders.js").Order} Order */

let language = detectLanguage();
/** @param {string} key */
const t = (key) => messages[language][/** @type {MessageKey} */ (key)];
/** @param {number} cents */
const money = (cents) => formatMoney(cents, language);
const view = /** @type {HTMLElement} */ (document.getElementById("view"));
// Aborted when the view changes, so a late answer never paints over the next view.
let leaving = new AbortController();

/** @param {ParentNode} root */
function translate(root) {
  for (const element of root.querySelectorAll("[data-text]")) element.textContent = t(element.getAttribute("data-text") ?? "");
}

// Data goes in through textContent, so text from the server is never parsed as HTML.
/**
 * @param {ParentNode} root
 * @param {Record<string, string>} fields
 */
function fill(root, fields) {
  for (const element of root.querySelectorAll("[data-field]")) element.textContent = fields[element.getAttribute("data-field") ?? ""] ?? "";
}

/**
 * A copy of a <template> of index.html, in the current language and with its data.
 * @param {string} id
 * @param {Record<string, string>} [fields]
 */
function clone(id, fields = {}) {
  const template = /** @type {HTMLTemplateElement} */ (document.getElementById(id));
  const copy = /** @type {DocumentFragment} */ (template.content.cloneNode(true));
  translate(copy);
  fill(copy, fields);
  return copy;
}

/** @param {ParentNode} root */
function addStatusOptions(root) {
  const select = /** @type {HTMLSelectElement} */ (root.querySelector('select[name="status"]'));
  for (const status of statuses) select.append(new Option(t(status), status));
}

/**
 * @param {unknown} error
 * @param {Element} target
 */
function showError(error, target) {
  if (error instanceof DOMException && error.name === "AbortError") return;
  console.error(error);
  target.replaceChildren(clone("error"));
}

/** @param {Order} order */
function orderRow(order) {
  const row = clone("order-row", { number: order.number, customer: order.customer, status: t(order.status), amount: money(order.totalCents) });
  row.querySelector("a")?.setAttribute("href", `#/orders/${order.id}`);
  return row;
}

// @snippet list-orders
/** @param {AbortSignal} signal */
function ordersView(signal) {
  const page = clone("orders-view");
  const form = /** @type {HTMLFormElement} */ (page.querySelector("form"));
  const results = /** @type {HTMLElement} */ (page.querySelector("[data-results]"));
  addStatusOptions(form);
  let request = new AbortController();

  async function load() {
    request.abort(); // only the latest filter counts: an earlier, slower answer must not win
    request = new AbortController();
    const filters = new FormData(form);
    try {
      const data = await callApi(ordersQuery(String(filters.get("customer") ?? ""), String(filters.get("status") ?? "")), {
        signal: AbortSignal.any([signal, request.signal]),
      });
      const orders = parseOrders(data);
      const list = document.createElement("ul");
      list.append(...(orders.length > 0 ? orders.map(orderRow) : [clone("empty-row")]));
      const total = orders.reduce((sum, order) => sum + order.totalCents, 0);
      results.replaceChildren(list, clone("total", { total: money(total) }));
    } catch (error) {
      showError(error, results);
    }
  }

  form.addEventListener("input", load);
  form.addEventListener("submit", (event) => event.preventDefault());
  view.replaceChildren(page);
  load();
}
// @end

// @snippet get-order
/**
 * @param {number} id
 * @param {AbortSignal} signal
 */
async function orderView(id, signal) {
  view.replaceChildren(clone("loading"));
  try {
    const order = parseOrder(await callApi(`/orders/${id}`, { signal }));
    view.replaceChildren(clone("order-view", {
      number: order.number,
      customer: order.customer,
      amount: money(order.totalCents),
      status: t(order.status),
      createdBy: order.createdBy,
    }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) view.replaceChildren(clone("not-found"));
    else showError(error, view);
  }
}
// @end

// @snippet create-order
/** @param {AbortSignal} signal */
function newOrderView(signal) {
  const page = clone("new-view");
  const form = /** @type {HTMLFormElement} */ (page.querySelector("form"));
  const submit = /** @type {HTMLButtonElement} */ (form.querySelector('button[type="submit"]'));
  const message = /** @type {HTMLElement} */ (form.querySelector("[data-message]"));
  addStatusOptions(form);
  /** @type {HTMLInputElement} */ (form.elements.namedItem("password")).value = savedPassword();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    submit.disabled = true;
    submit.textContent = t("saving");
    /** @type {string[]} */
    let invalid = [];
    try {
      const body = {
        customer: fields.get("customer"),
        totalCents: parseEuros(String(fields.get("totalCents") ?? "")),
        status: fields.get("status"),
      };
      const password = String(fields.get("password") ?? "");
      const created = parseOrder(await callApi("/orders", { body, password, signal }));
      location.hash = `#/orders/${created.id}`;
      return;
    } catch (error) {
      invalid = error instanceof ApiError ? invalidFields(error.status, error.body) : [];
      if (invalid.length === 0) showError(error, message);
    }
    for (const note of form.querySelectorAll("[data-error-for]")) {
      const name = note.getAttribute("data-error-for") ?? "";
      const bad = invalid.includes(name);
      form.querySelector(`[name="${name}"]`)?.setAttribute("aria-invalid", String(bad));
      note.textContent = bad ? t(`${name}Invalid`) : "";
    }
    submit.disabled = false;
    submit.textContent = t("create");
  });
  view.replaceChildren(page);
}
// @end

// @snippet customer-stats
/** @param {AbortSignal} signal */
async function statsView(signal) {
  view.replaceChildren(clone("loading"));
  try {
    const stats = parseStats(await callApi("/stats/customers", { signal }));
    const page = clone("stats-view");
    page.querySelector("tbody")?.append(
      ...stats.map((row) => clone("stats-row", { customer: row.customer, orders: String(row.orders), total: money(row.totalCents) })),
    );
    view.replaceChildren(page);
  } catch (error) {
    showError(error, view);
  }
}
// @end

function render() {
  const route = parseRoute(location.hash);
  const canonical = routeHash(route);
  // replace() fires hashchange without a new history entry, and render() runs again.
  if (location.hash !== canonical) return location.replace(canonical);

  leaving.abort();
  leaving = new AbortController();
  document.documentElement.lang = language;
  document.title = `${t("appTitle")} · HTML + JS`;
  translate(document);
  for (const link of document.querySelectorAll("nav a")) {
    const section = route.view === "order" ? "orders" : route.view;
    if (link.getAttribute("data-view") === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }

  if (route.view === "orders") ordersView(leaving.signal);
  else if (route.view === "order") orderView(route.id, leaving.signal);
  else if (route.view === "new") newOrderView(leaving.signal);
  else statsView(leaving.signal);
}

document.getElementById("language")?.addEventListener("click", () => {
  language = language === "it" ? "en" : "it";
  render();
});
window.addEventListener("hashchange", render);
render();
