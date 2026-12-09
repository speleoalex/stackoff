// StackOff frontend in plain TypeScript: no framework, the DOM is built by hand.
import { ApiError, callApi, invalidFields, savedPassword } from "../common/api";
import { detectLanguage, formatMoney, messages, type Language, type MessageKey } from "../common/messages";
import {
  ordersQuery, parseEuros, parseOrder, parseOrders, parseRoute, parseStats, routeHash, statuses, type Order,
} from "../common/orders";

let language: Language = detectLanguage();
const t = (key: MessageKey) => messages[language][key];
const money = (cents: number) => formatMoney(cents, language);
const view = document.querySelector<HTMLElement>("#view")!;
// Aborted when the view changes, so a late answer never paints over the next view.
let leaving = new AbortController();

// Text goes in through append(), never as HTML, so data from the server cannot inject markup.
function h(tag: string, attributes: Record<string, string> = {}, ...children: (Node | string)[]) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

function showError(error: unknown, target: HTMLElement) {
  if (error instanceof DOMException && error.name === "AbortError") return;
  console.error(error);
  target.replaceChildren(h("p", { class: "error", role: "alert" }, t("error")));
}

function statusSelect(withAll: boolean) {
  const options = statuses.map((status) => h("option", { value: status }, t(status)));
  if (withAll) options.unshift(h("option", { value: "" }, t("allStatuses")));
  return h("select", { name: "status" }, ...options) as HTMLSelectElement;
}

function orderItem(order: Order) {
  return h(
    "li",
    {},
    h("a", { href: `#/orders/${order.id}` },
      h("span", {}, h("strong", {}, order.number), ` ${order.customer}`, h("span", { class: "status" }, t(order.status))),
      h("span", {}, money(order.totalCents)),
    ),
  );
}

// @snippet list-orders
function ordersView(signal: AbortSignal) {
  const search = h("input", { type: "search", name: "customer", maxlength: "80" }) as HTMLInputElement;
  const status = statusSelect(true);
  const results = h("div", {}, h("p", {}, t("loading")));
  let request = new AbortController();

  async function load() {
    request.abort(); // only the latest filter counts: an earlier, slower answer must not win
    request = new AbortController();
    try {
      const data = await callApi(ordersQuery(search.value, status.value), {
        signal: AbortSignal.any([signal, request.signal]),
      });
      const orders = parseOrders(data);
      const total = orders.reduce((sum, order) => sum + order.totalCents, 0);
      results.replaceChildren(
        h("ul", {}, ...(orders.length > 0 ? orders.map(orderItem) : [h("li", {}, h("span", {}, t("empty")))])),
        h("p", { class: "total" }, `${t("total")}: ${money(total)}`),
      );
    } catch (error) {
      showError(error, results);
    }
  }

  const form = h("form", { class: "filters", role: "search" },
    h("label", {}, t("search"), search),
    h("label", {}, t("statusFilter"), status),
  );
  form.addEventListener("input", load);
  form.addEventListener("submit", (event) => event.preventDefault());
  view.replaceChildren(form, results);
  load();
}
// @end

// @snippet get-order
async function orderView(id: number, signal: AbortSignal) {
  view.replaceChildren(h("p", {}, t("loading")));
  const back = h("p", {}, h("a", { href: "#/orders" }, t("backToList")));
  try {
    const order = parseOrder(await callApi(`/orders/${id}`, { signal }));
    const rows: [MessageKey, string][] = [
      ["customer", order.customer],
      ["amount", money(order.totalCents)],
      ["status", t(order.status)],
      ["createdBy", order.createdBy],
    ];
    view.replaceChildren(
      h("h2", {}, `${t("number")} ${order.number}`),
      h("dl", {}, ...rows.flatMap(([label, value]) => [h("dt", {}, t(label)), h("dd", {}, value)])),
      back,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      view.replaceChildren(h("p", { role: "alert" }, t("notFound")), back);
    } else showError(error, view);
  }
}
// @end

// @snippet create-order
function newOrderView(signal: AbortSignal) {
  const inputs = {
    customer: h("input", { name: "customer", autocomplete: "off" }) as HTMLInputElement,
    totalCents: h("input", { name: "totalCents", inputmode: "decimal" }) as HTMLInputElement,
    status: statusSelect(false),
    password: h("input", { name: "password", type: "password", autocomplete: "off" }) as HTMLInputElement,
  };
  inputs.password.value = savedPassword();
  const labels = { customer: t("customer"), totalCents: t("amount"), status: t("status"), password: t("password") };
  const submit = h("button", { type: "submit" }, t("create")) as HTMLButtonElement;
  const message = h("div");
  // No browser validation on purpose: the backend validates, and that is the code on display.
  const form = h("form", { novalidate: "" });
  for (const [name, input] of Object.entries(inputs)) {
    input.id = `field-${name}`;
    form.append(h("label", {}, labels[name as keyof typeof labels], input), h("span", { class: "field-error", id: `${input.id}-error` }));
  }
  form.append(submit, message);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    submit.textContent = t("saving");
    const order = {
      customer: inputs.customer.value,
      totalCents: parseEuros(inputs.totalCents.value),
      status: inputs.status.value,
    };
    let invalid: string[] = [];
    try {
      const created = parseOrder(await callApi("/orders", { body: order, password: inputs.password.value, signal }));
      location.hash = `#/orders/${created.id}`;
      return;
    } catch (error) {
      invalid = error instanceof ApiError ? invalidFields(error.status, error.body) : [];
      if (invalid.length === 0) showError(error, message);
    }
    for (const [name, input] of Object.entries(inputs)) {
      const bad = invalid.includes(name);
      input.setAttribute("aria-invalid", String(bad));
      bad ? input.setAttribute("aria-describedby", `${input.id}-error`) : input.removeAttribute("aria-describedby");
      form.querySelector(`#${input.id}-error`)!.textContent = bad ? t(`${name}Invalid` as MessageKey) : "";
    }
    submit.disabled = false;
    submit.textContent = t("create");
  });
  view.replaceChildren(form);
}
// @end

// @snippet customer-stats
async function statsView(signal: AbortSignal) {
  view.replaceChildren(h("p", {}, t("loading")));
  try {
    const stats = parseStats(await callApi("/stats/customers", { signal }));
    view.replaceChildren(
      h("table", {},
        h("thead", {}, h("tr", {},
          h("th", { scope: "col" }, t("customer")),
          h("th", { scope: "col", class: "number" }, t("orders")),
          h("th", { scope: "col", class: "number" }, t("total")),
        )),
        h("tbody", {}, ...stats.map((row) => h("tr", {},
          h("td", {}, row.customer),
          h("td", { class: "number" }, String(row.orders)),
          h("td", { class: "number" }, money(row.totalCents)),
        ))),
      ),
    );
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
  document.title = `${t("appTitle")} · TypeScript`;
  for (const element of document.querySelectorAll<HTMLElement>("[data-text]")) {
    element.textContent = t(element.dataset.text as MessageKey);
  }
  for (const link of document.querySelectorAll<HTMLElement>("nav a")) {
    const current = link.dataset.view === route.view || (link.dataset.view === "orders" && route.view === "order");
    current ? link.setAttribute("aria-current", "page") : link.removeAttribute("aria-current");
  }

  if (route.view === "orders") ordersView(leaving.signal);
  else if (route.view === "order") orderView(route.id, leaving.signal);
  else if (route.view === "new") newOrderView(leaving.signal);
  else statsView(leaving.signal);
}

document.querySelector("#language")!.addEventListener("click", () => {
  language = language === "it" ? "en" : "it";
  render();
});
window.addEventListener("hashchange", render);
render();
