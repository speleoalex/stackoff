// UI dictionaries of the orders app: every visible string lives here, never in components.
const it = {
  appTitle: "Ordini",
  navOrders: "Ordini",
  navNew: "Nuovo ordine",
  navStats: "Clienti",
  search: "Cerca cliente",
  statusFilter: "Stato",
  allStatuses: "Tutti",
  loading: "Caricamento…",
  error: "Il backend non risponde",
  empty: "Nessun ordine",
  total: "Totale",
  switchLanguage: "English",
  pending: "In attesa",
  shipped: "Spedito",
  delivered: "Consegnato",
  number: "Numero",
  customer: "Cliente",
  amount: "Importo (€)",
  status: "Stato",
  createdBy: "Creato da",
  orders: "Ordini",
  create: "Crea ordine",
  saving: "Salvataggio…",
  customerInvalid: "Da 1 a 80 caratteri",
  totalCentsInvalid: "Un importo tra 0,01 e 1.000.000",
  statusInvalid: "Stato non valido",
  password: "Password di scrittura",
  passwordInvalid: "Password errata",
  notFound: "Ordine non trovato",
  backToList: "Torna agli ordini",
};

/** @type {Record<keyof typeof it, string>} */
const en = {
  appTitle: "Orders",
  navOrders: "Orders",
  navNew: "New order",
  navStats: "Customers",
  search: "Search customer",
  statusFilter: "Status",
  allStatuses: "All",
  loading: "Loading…",
  error: "The backend does not answer",
  empty: "No orders",
  total: "Total",
  switchLanguage: "Italiano",
  pending: "Pending",
  shipped: "Shipped",
  delivered: "Delivered",
  number: "Number",
  customer: "Customer",
  amount: "Amount (€)",
  status: "Status",
  createdBy: "Created by",
  orders: "Orders",
  create: "Create order",
  saving: "Saving…",
  customerInvalid: "1 to 80 characters",
  totalCentsInvalid: "An amount between 0.01 and 1,000,000",
  statusInvalid: "Invalid status",
  password: "Write password",
  passwordInvalid: "Wrong password",
  notFound: "Order not found",
  backToList: "Back to orders",
};

export const messages = { it, en };
/** @typedef {keyof typeof messages} Language */
/** @typedef {keyof typeof it} MessageKey */

// The shell passes ?lang=; opened on its own, the app follows the browser.
/** @returns {Language} */
export function detectLanguage() {
  const requested = new URLSearchParams(location.search).get("lang") ?? navigator.language;
  return requested.toLowerCase().startsWith("it") ? "it" : "en";
}

/**
 * @param {number} cents
 * @param {Language} language
 */
export function formatMoney(cents, language) {
  return new Intl.NumberFormat(language, { style: "currency", currency: "EUR" }).format(cents / 100);
}
