/* Typed-ish endpoint helpers, grouped by resource. One place that knows the
   REST shape of the backend; components never build URLs themselves. */
import { apiGet, apiPost, apiPut, apiDelete, stepUpHeader } from "./client.js";

export const auth = {
  status: () => apiGet("/api/auth/status"),
  permissions: () => apiGet("/api/auth/permissions"),
  bootstrap: (b) => apiPost("/api/auth/bootstrap", b),
  // There is no register(): accounts are made by an admin under Setup → Users.
  // A public sign-up endpoint that says "that email is already registered" is
  // a free list of who works here, which is where a phishing run starts.
  //
  // Answers with the signed-in user (the session itself arrives as an httpOnly
  // cookie), or with { otp_required, challenge, … } when the address still has
  // to be proved by a mailed code.
  login: (b) => apiPost("/api/auth/login", b),
  verifyOtp: (b) => apiPost("/api/auth/verify-otp", b),
  resendOtp: (b) => apiPost("/api/auth/resend-otp", b),
  me: () => apiGet("/api/auth/me"),
  // Ends the session here *and* everywhere — the server bumps the account's
  // token version, so a token copied out of this browser dies too.
  logout: () => apiPost("/api/auth/logout"),
  // Locked out after too many wrong passwords: prove the mailbox, get back in
  // without waiting and without needing an admin.
  unlockStart: (b) => apiPost("/api/auth/unlock/start", b),
  unlockVerify: (b) => apiPost("/api/auth/unlock/verify", b),
  // Setting somebody's password needs a code answered minutes ago:
  // start → verify hands back a grant that rides on the call below.
  stepUpStart: () => apiPost("/api/auth/step-up/start"),
  stepUpVerify: (b) => apiPost("/api/auth/step-up/verify", b),
  changePassword: (b, grant) => apiPost("/api/auth/change-password", b, stepUpHeader(grant)),
  // Replacing an admin-set password at first sign-in. No step-up code: the
  // point is to retire that password within seconds of receiving it.
  changePasswordForced: (b) => apiPost("/api/auth/change-password/forced", b),
};

export const users = {
  list: () => apiGet("/api/users"),
  create: (b) => apiPost("/api/users", b),
  update: (id, b) => apiPut(`/api/users/${id}`, b),
  remove: (id) => apiDelete(`/api/users/${id}`),
  // No password(): a password cannot be read back. The reversible copy that
  // used to make that possible is gone, so a database dump is no longer a
  // plaintext credential dump. Setting a new one is the way to restore access.
  setPassword: (id, newPassword, confirmPassword, grant) =>
    apiPut(`/api/users/${id}/password`,
           { new_password: newPassword, confirm_password: confirmPassword },
           stepUpHeader(grant)),
  unlock: (id) => apiPost(`/api/users/${id}/unlock`),
  signOut: (id) => apiPost(`/api/users/${id}/sign-out`),
};

/* Who did what — admin only, and read-only by design. */
export const audit = {
  list: (params) => apiGet(`/api/audit${qs(params)}`),
  summary: (days) => apiGet(`/api/audit/summary${qs({ days })}`),
  // Setup → Activity log: one row per account (V-7.18.2).
  activity: (days) => apiGet(`/api/audit/activity${qs({ days })}`),
};

/* Post Shipment → Costing (V-7.11.0) and the price list's dashboard. The
   costing is worked out by the API — the screen asks, it never adds up. */
export const costing = {
  params: () => apiGet("/api/costing/params"),
  saveParams: (b) => apiPut("/api/costing/params", b),
  invoice: (iid) => apiGet(`/api/costing/invoice/${encodeURIComponent(iid)}`),
  // The costing at figures still being typed — nothing is saved.
  previewInvoice: (iid, b) => apiPost(`/api/costing/invoice/${encodeURIComponent(iid)}/preview`, b),
  saveInvoice: (iid, b) => apiPut(`/api/costing/invoice/${encodeURIComponent(iid)}`, b),
  invoiceFormulas: () => apiGet("/api/costing/invoice-formulas"),
};

export const suppliers = {
  list: () => apiGet("/api/suppliers"),
  create: (b) => apiPost("/api/suppliers", b),
  update: (id, b) => apiPut(`/api/suppliers/${id}`, b),
  remove: (id) => apiDelete(`/api/suppliers/${id}`),
};

export const buyers = {
  list: () => apiGet("/api/buyers"),
  create: (b) => apiPost("/api/buyers", b),
  update: (id, b) => apiPut(`/api/buyers/${id}`, b),
  remove: (id) => apiDelete(`/api/buyers/${id}`),
};

const qs = (params = {}) => {
  const s = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ).toString();
  return s ? `?${s}` : "";
};

export const items = {
  // params: { supplier_id, group, q } — filtered server-side so the whole
  // 285-row master never has to be sifted in the browser.
  list: (params) => apiGet(`/api/items${qs(params)}`),
  grouped: (params) => apiGet(`/api/items/grouped${qs(params)}`),
  groups: () => apiGet("/api/items/groups"),
  create: (b) => apiPost("/api/items", b),
  update: (id, b) => apiPut(`/api/items/${id}`, b),
  remove: (id) => apiDelete(`/api/items/${id}`),
};

/* The master workbook: what the bundled extract holds, loading it, and the
   2A / 7A derived figures for a set of ordered quantities. */
export const masters = {
  seed: () => apiGet("/api/masters/seed"),
  import: (overwrite = false) => apiPost(`/api/masters/import${qs({ overwrite })}`),
  derive: (rows) => apiPost("/api/masters/derive", rows),
  formulas: () => apiGet("/api/masters/formulas"),
  order: (po) => apiGet(`/api/masters/order/${encodeURIComponent(po)}`),
  supplier: (id, range) => apiGet(`/api/masters/supplier/${id}${qs(range)}`),
  orderLines: (range) => apiGet(`/api/masters/order-lines${qs(range)}`),
};

export const transports = {
  list: () => apiGet("/api/transports"),
  create: (b) => apiPost("/api/transports", b),
  update: (id, b) => apiPut(`/api/transports/${id}`, b),
  remove: (id) => apiDelete(`/api/transports/${id}`),
};

export const purchaseOrders = {
  list: () => apiGet("/api/purchase-orders"),
  lines: () => apiGet("/api/purchase-orders/lines"),
  // The "Your Ref" each supplier rate change carries (V-7.10.1).
  supplierRefs: () => apiGet("/api/purchase-orders/supplier-refs"),
  get: (po) => apiGet(`/api/purchase-orders/${encodeURIComponent(po)}`),
  create: (b) => apiPost("/api/purchase-orders", b),
  update: (po, b) => apiPut(`/api/purchase-orders/${encodeURIComponent(po)}`, b),
  remove: (po) => apiDelete(`/api/purchase-orders/${encodeURIComponent(po)}`),
  // Orders keep the price they were placed at; these report and clear the
  // difference after an item's price is edited in Setup.
  priceDrift: (params) => apiGet(`/api/purchase-orders/price-drift${qs(params)}`),
  applyPrices: (params) => apiPost(`/api/purchase-orders/apply-prices${qs(params)}`),
  pendingForItem: (id, since) => apiGet(`/api/purchase-orders/pending-for-item/${id}${qs(since ? { since } : {})}`),
};

export const invoices = {
  list: () => apiGet("/api/invoices"),
  get: (id) => apiGet(`/api/invoices/${id}`),
  serials: (id) => apiGet(`/api/invoices/${id}/serials`),
  // Which orders typed boxes would clear — the real ledger, dated as given.
  allocationPreview: (b) => apiPost("/api/invoices/allocation-preview", b),
  // The lines whose order price is not the price list's on the invoice date.
  priceCheck: (b) => apiPost("/api/invoices/price-check", b),
  // Custom PO: the orders still holding these items, oldest first.
  openOrders: (b) => apiPost("/api/invoices/open-orders", b),
  create: (b) => apiPost("/api/invoices", b),
  update: (id, b) => apiPut(`/api/invoices/${id}`, b),
  remove: (id) => apiDelete(`/api/invoices/${id}`),
};

export const dashboard = {
  matrix: () => apiGet("/api/dashboard/matrix"),
  badges: () => apiGet("/api/dashboard/badges"),
  // Filled orders cleared off the balance board. A view preference only —
  // the orders themselves stay in the PO summary and in every report.
  hiddenPos: () => apiGet("/api/dashboard/hidden-pos"),
  hidePos: (pos) => apiPost("/api/dashboard/hidden-pos", { pos }),
  restorePos: (pos) => apiDelete(`/api/dashboard/hidden-pos${pos ? "?" + pos.map((p) => `pos=${encodeURIComponent(p)}`).join("&") : ""}`),
};

/* Setup → Additional settings: the lists the shipment forms pick from (terms,
   packaging types, ports), the bank accounts, the item master's saved column
   layout and the item sequence every list is read in. */
export const options = {
  all: () => apiGet("/api/options"),
  // `modes` ({ entry: ["air", …] }) only for the lists that carry them; left
  // out, every entry keeps the modes it had.
  saveList: (key, values, renames, modes) => apiPut(`/api/options/list/${encodeURIComponent(key)}`,
    { values, renames: renames || {}, ...(modes ? { modes } : {}) }),
  addBank: (b) => apiPost("/api/options/banks", b),
  updateBank: (id, b) => apiPut(`/api/options/banks/${encodeURIComponent(id)}`, b),
  removeBank: (id) => apiDelete(`/api/options/banks/${encodeURIComponent(id)}`),
  itemColumns: () => apiGet("/api/options/item-columns"),
  saveItemColumns: (cols) => apiPut("/api/options/item-columns", { cols }),
  // Setup → Additional settings → Groups & order (V-7.12.3): the whole board.
  saveLayout: (groups, moves = {}) => apiPut("/api/options/group-layout", { groups, moves }),
  // Setup → Additional settings → Packaging by length: [{type, above_mm}] (V-7.10.2).
  savePackRules: (rules) => apiPut("/api/options/packaging-rules", { rules }),
  // Setup → Document columns: the columns each document hides or deletes.
  docColumns: () => apiGet("/api/options/doc-columns"),
  saveDocColumns: (rules) => apiPut("/api/options/doc-columns", { rules }),
  // The commission is the supplier's own since V-7.12.0 (Setup → Suppliers);
  // this board-wide save stays for anything that still sends one.
  saveCommission: (rows) => apiPut("/api/options/commission", { rows }),
  // Setup → Statutory details: PAN, GSTIN, IEC, LUT, RCMC, MSME (V-7.12.0).
  saveStatutory: (values) => apiPut("/api/options/statutory", { values }),
};

export const reports = {
  itemDetail: () => apiGet("/api/reports/item-detail"),
  balance: () => apiGet("/api/reports/balance"),
  // Doc 38 — supply details item wise / supplier wise.
  // params: { mode: "po" | "invoice", supplier_id, date_from, date_to }
  supplyDetails: (params) => apiGet(`/api/reports/supply-details${qs(params)}`),
  // Docs 36–39 — all four balance orders over every order and invoice (V-7.18.0).
  balanceOrders: () => apiGet("/api/reports/balance-orders"),
};

/* Other Reports → Price list (V-7.9.0): the supplier and buyer price lists,
   each save dated, and the history behind them. */
export const prices = {
  supplier: () => apiGet("/api/prices/supplier"),
  buyer: (bid, on) => apiGet(`/api/prices/buyer/${encodeURIComponent(bid)}${qs(on ? { on } : {})}`),
  saveSupplier: (b) => apiPost("/api/prices/supplier", b),
  saveBuyer: (bid, b) => apiPost(`/api/prices/buyer/${encodeURIComponent(bid)}`, b),
  // The unified price list (V-7.11.0): what each item is costed from, for one
  // buyer, and one save for purchase price, final FOB and margin.
  costing: (bid) => apiGet(`/api/prices/costing/${encodeURIComponent(bid)}`),
  itemBuyers: (iid) => apiGet(`/api/prices/item/${encodeURIComponent(iid)}/buyers`),
  saveUnified: (bid, b) => apiPost(`/api/prices/unified/${encodeURIComponent(bid)}`, b),
  // The open orders a change dated `effective` would restate (V-7.10.2).
  reach: (b) => apiPost("/api/prices/reach", b),
  history: (iid, params) => apiGet(`/api/prices/history/${encodeURIComponent(iid)}${qs(params)}`),
  revisions: (params) => apiGet(`/api/prices/revisions${qs(params)}`),
  withdraw: (rid) => apiPost(`/api/prices/revisions/${encodeURIComponent(rid)}/withdraw`),
  reinstate: (rid) => apiPost(`/api/prices/revisions/${encodeURIComponent(rid)}/reinstate`),
  restore: (vid) => apiPost(`/api/prices/versions/${encodeURIComponent(vid)}/restore`),
};

