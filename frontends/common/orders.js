// The data every frontend shows, and the views it can be on. Shared by all the frontends,
// so the only differences left between them are the ones the frameworks bring.

export const statuses = /** @type {const} */ (["pending", "shipped", "delivered"]);

/** @typedef {(typeof statuses)[number]} OrderStatus */

/**
 * @typedef {object} Order
 * @property {number} id
 * @property {string} number
 * @property {string} customer
 * @property {number} totalCents
 * @property {OrderStatus} status
 * @property {string} createdBy
 */

/**
 * @typedef {object} CustomerStats
 * @property {string} customer
 * @property {number} orders
 * @property {number} totalCents
 */

/** @param {unknown} value */
const isStatus = (value) => /** @type {readonly unknown[]} */ (statuses).includes(value);

// Responses are external input: check their shape before trusting the types.
/**
 * @param {unknown} data
 * @returns {Order}
 */
export function parseOrder(data) {
  const { id, number, customer, totalCents, status, createdBy } = /** @type {Record<string, unknown>} */ (data ?? {});
  if (
    !Number.isInteger(id) ||
    typeof number !== "string" ||
    typeof customer !== "string" ||
    !Number.isInteger(totalCents) ||
    !isStatus(status) ||
    typeof createdBy !== "string"
  ) {
    throw new Error("Invalid order");
  }
  return /** @type {Order} */ ({ id, number, customer, totalCents, status, createdBy });
}

/**
 * @param {unknown} data
 * @returns {Order[]}
 */
export function parseOrders(data) {
  if (!Array.isArray(data)) throw new Error("Orders: expected an array");
  return data.map(parseOrder);
}

/**
 * @param {unknown} data
 * @returns {CustomerStats[]}
 */
export function parseStats(data) {
  if (!Array.isArray(data)) throw new Error("Stats: expected an array");
  return data.map((item) => {
    const { customer, orders, totalCents } = /** @type {Record<string, unknown>} */ (item ?? {});
    if (typeof customer !== "string" || !Number.isInteger(orders) || !Number.isInteger(totalCents)) {
      throw new Error("Stats: invalid row");
    }
    return /** @type {CustomerStats} */ ({ customer, orders, totalCents });
  });
}

// Query string for GET /orders: only the filters that are set.
/**
 * @param {string} customer
 * @param {string} status
 */
export function ordersQuery(customer, status) {
  const params = new URLSearchParams();
  if (customer.trim()) params.set("customer", customer.trim());
  if (status) params.set("status", status);
  const query = params.toString();
  return query ? `/orders?${query}` : "/orders";
}

// Euros typed by a person ("12,50" or "12.50") to integer cents; NaN when it is not a number.
/** @param {string} text */
export function parseEuros(text) {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() === "" ? NaN : Math.round(value * 100);
}

// Each view has its own hash URL; anything else falls back to the order list.
/** @typedef {{ view: "orders" } | { view: "order", id: number } | { view: "new" } | { view: "stats" }} Route */

/**
 * @param {string} hash
 * @returns {Route}
 */
export function parseRoute(hash) {
  const path = hash.replace(/^#\/?/, "");
  const order = path.match(/^orders\/([1-9][0-9]{0,8})$/);
  if (order) return { view: "order", id: Number(order[1]) };
  if (path === "new") return { view: "new" };
  if (path === "stats") return { view: "stats" };
  return { view: "orders" };
}

// The canonical URL of a view: a frontend that lands on anything else replaces it with this.
/** @param {Route} route */
export function routeHash(route) {
  return route.view === "order" ? `#/orders/${route.id}` : `#/${route.view}`;
}
