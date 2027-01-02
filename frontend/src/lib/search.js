/* The search box (⌘K, V-7.18.6) — what it finds, apart from how it is drawn.

   It answers in the office's own headings: type a supplier and it lists their
   Setup record and settings, the purchase orders and invoices they are on, and
   the papers they appear in; type an order or invoice number — any part of it —
   and it offers the ones that fit, then the papers ready for the one meant.

   Words are matched without regard to case, spaces or punctuation, and every
   word typed has to be found, so "6015 oswin packing" is one paper. Only what
   the signed-in person may open is ever offered. */
import { DOC_GROUPS, docFullTitle, isPoDoc } from "./docs/index.js";
import { docForLut, docInMode, shipMode } from "./modes.js";
import { dmyNum } from "./format.js";

export const squash = (s) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const wordsOf = (s) => String(s ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/* What was typed, word by word: `t` bare, `raw` with its punctuation. */
export const tokensOf = (q) => String(q || "").trim().split(/\s+/).map((raw) => ({ raw, t: squash(raw) })).filter((x) => x.t);

const DIGIT = /\d/;
const KIND = /^(po|pos|purchase|orders?|inv|invoices?|no|number|docs?|documents?|papers?|reports?)$/;
/* One word against a name: the start of any of its words, or three letters and
   more anywhere in it ("moulded" finds "PP-Moulded", "os" not "glossary"). */
const inText = (t, ...fields) => fields.some((f) => wordsOf(f).some((w) => w.startsWith(t)) || (t.length >= 3 && squash(f).includes(t)));
/* …against an order or invoice number: any part of it. */
const inNumber = (t, no) => t.length >= 2 && squash(no).includes(t);
/* …against a date, only where a date was plainly typed: 21/12, 12/2026, 21.12.2026. */
const inDate = (x, date) => /^\d{1,2}[/.-]\d{1,4}([/.-]\d{2,4})?$/.test(x.raw) && dmyNum(date).replace(/\D/g, "").includes(x.t);
/* The number in full, or its last part: "6015" and "26-27/6015" are JG/26-27/6015. */
const isNumber = ({ t, raw }, no) => squash(no) === t || squash(String(no).split("/").pop()) === t
  || (raw.includes("/") && `/${String(no).toLowerCase()}`.endsWith(`/${raw.toLowerCase()}`));

/* One letter wrong, missing, extra or two swapped. */
export function oneOff(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1)
    || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

/* Setup's tabs and the cards of Additional settings, by what people call them. */
const SETUP = [
  ["items", "Items", "Item master · codes, packing, weights, prices", "setup.items", "item product gd code barcode hsn"],
  ["buyers", "Buyers", "Names, addresses, ports, signature and stamp", "setup.parties", "buyer customer"],
  ["suppliers", "Suppliers", "Codes, GST, commission, processing %, bundles", "setup.parties", "supplier factory vendor"],
  ["transports", "Transport", "Carriers and the suppliers they serve", "setup.parties", "transporter carrier vehicle"],
  ["users", "Users", "Accounts and what each may open", "admin", "user access permission password"],
  ["doccols", "Document columns", "Which columns each paper prints", "setup", ""],
  ["statutory", "Statutory details", "PAN, GSTIN, IEC, LUT, RCMC, MSME", "setup", "exporter"],
  ["additional", "Additional settings", "Groups & order, shipping details, payment terms, banks", "setup", ""],
  ["additional", "Groups & order", "The order items print in", "setup", "sequence sub-group sorting additional settings", "groups"],
  ["additional", "Shipping Details", "Terms of delivery, ports, packaging by length", "setup", "port loading packaging bundle additional settings", "shipping"],
  ["additional", "Terms of payment", "Offered on record packing", "setup", "additional settings", "payment"],
  ["additional", "Banks", "Accounts export proceeds are routed through", "setup", "bank account swift additional settings", "banks"],
  ["activity", "Activity log", "Sign-ins and what each person last worked on", "admin", "login history"],
];
const REPORTS = [
  ["balance", "Balance Order", "By supplier, item, buyer and volume", "reports.balance", "pending"],
  ["prices", "Price list", "Purchase prices and buyer FOB, dated", "reports.prices", "costing rate"],
  ["po", "By purchase order", "Balance, order by order", "reports.balance", "pending balance"],
];
const BY_SUP = ["PO", "SUP"];
const GROUP_PAGE = { PO: "/po-reports", SUP: "/supplier-reports", PRE: "/pre-shipment", POST: "/post-shipment", OTH: "/documents" };

const link = (path, params) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return s ? `${path}?${s}` : path;
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* `data`: { pos, invoices, suppliers, buyers, transports, items, options };
   `views`: the app's pages (lib/nav.js); `has`, `isAdmin`: who is asking.
   Returns { sections: [{ k, title, note?, docs?, rows }], near? } — a row goes
   somewhere (`to`) or completes what was typed (`fill`). */
export function search({ q, data = {}, views = [], has = () => true, isAdmin = false }) {
  const found = find({ q, data, views, has, isAdmin });
  if (found.sections.length || !tokensOf(q).length) return found;
  /* Nothing at all: a name one letter out ("oswing") is offered, and said so.
     Numbers are never guessed at — a near number is another order. */
  const names = new Set([
    ...(data.suppliers || []).flatMap((s) => [s.code, s.name]), ...(data.buyers || []).flatMap((b) => [b.name, b.brand]),
    ...(data.transports || []).map((t) => t.name), ...views.map((v) => v.label),
    ...SETUP.map((s) => s[1]), ...DOC_GROUPS.flatMap((g) => g.docs.map(docFullTitle)),
  ].flatMap(wordsOf).filter((w) => w.length >= 4 && !DIGIT.test(w)));
  const fixed = tokensOf(q).map(({ raw, t }) => {
    if (t.length < 4 || DIGIT.test(t) || [...names].some((w) => w.startsWith(t))) return raw;
    return [...names].find((w) => oneOff(t, w)) || raw;
  }).join(" ");
  if (fixed === tokensOf(q).map((x) => x.raw).join(" ")) return found;
  const near = find({ q: fixed, data, views, has, isAdmin });
  return near.sections.length ? { ...near, near: fixed } : found;
}

function find({ q, data, views, has, isAdmin }) {
  const { pos = [], invoices = [], suppliers = [], buyers = [], transports = [], items = [], options = {} } = data;
  const toks = tokensOf(q);
  const canSetup = has(["setup.items", "setup.parties"]);
  const may = (p) => (p === "admin" ? isAdmin : p === "setup" ? canSetup : has(p));
  const viewOf = (path) => views.find((v) => v.to === path);
  const canOpen = (path) => { const v = viewOf(path); return !!v && has(v.perm); };
  const supOf = Object.fromEntries(suppliers.map((s) => [s.id, s]));
  const buyerOf = Object.fromEntries(buyers.map((b) => [b.id, b]));
  const buyerName = (id) => buyerOf[id]?.brand || buyerOf[id]?.name || "";
  const invSups = (inv) => [...new Set((inv.lines || []).map((l) => l.supplier_id))].map((id) => supOf[id]).filter(Boolean);
  const poSups = (po) => (po.suppliers || []).map((id) => supOf[id]).filter(Boolean);
  const isSup = (t, s) => inText(t, s.code, s.name);
  const isBuyer = (t, id) => !!buyerOf[id] && inText(t, buyerOf[id].name, buyerOf[id].brand);
  const newest = (list) => [...list].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

  /* ---- rows ---- */
  const supBoxes = (list, id) => list.filter((l) => l.supplier_id === id).reduce((n, l) => n + (Number(l.boxes ?? l.ordered) || 0), 0);
  const fillFor = (no, sup) => (sup ? `${no} ${sup.code}` : String(no));
  const poRow = (p, sup) => {
    const owed = sup ? (p.detail || []).filter((d) => d.supplier_id === sup.id).reduce((n, d) => n + (Number(d.pending) || 0), 0) : p.pending;
    return {
      key: `po:${p.po}`, icon: "po", label: String(p.po), fill: fillFor(p.po, sup),
      sub: [dmyNum(p.date), buyerName(p.buyer_id), sup ? `${sup.code} ${plural(supBoxes(p.detail || [], sup.id), "box", "boxes")}` : plural(p.ordered || 0, "box", "boxes")].filter(Boolean).join(" · "),
      tag: owed > 0 ? `${owed} pending` : "Complete", tone: owed > 0 ? "amber" : "green",
    };
  };
  const invRow = (i, sup) => ({
    key: `inv:${i.id}`, icon: "inv", label: i.invoice_no, fill: fillFor(i.invoice_no, sup),
    sub: [dmyNum(i.date), buyerName(i.buyer_id), sup ? `${sup.code} ${plural(supBoxes(i.lines || [], sup.id), "box", "boxes")}` : invSups(i).map((s) => s.code).join(", ")].filter(Boolean).join(" · "),
    tag: i.status || "", tone: i.status === "Shipped" ? "green" : "",
  });

  /* ---- papers ---- */
  const canDocs = canOpen("/documents");
  const canDoc = (no) => canDocs && (no !== "35" || has("reports.costing"));
  const isDoc = (no, g, list) => list.every(({ t }) => inText(t, docFullTitle(no), g.t) || String(no).toLowerCase() === t);
  const docRow = (no, g, params) => ({
    key: `doc:${g.k}:${no}:${params.inv || params.po || ""}`, icon: "doc", label: docFullTitle(no),
    to: link(canOpen(GROUP_PAGE[g.k]) ? GROUP_PAGE[g.k] : "/documents", { doc: no, ...params }),
  });
  /* The papers ready for an invoice (or an order), head by head: its mode's,
     its LUT letters only under LUT, narrowed by any other words typed. One
     supplier's goods only on the order's and the suppliers' own papers: a VGM or
     a customs invoice speaks for the whole container, so it opens whole. */
  const papers = (keys, { inv, po, sup, words = [] }) => keys.map((k) => DOC_GROUPS.find((g) => g.k === k)).map((g) => ({
    k: `docs:${g.k}:${inv?.id || po?.po}`, docs: true, title: g.t, note: [inv ? inv.invoice_no : `PO ${po.po}`, sup && BY_SUP.includes(g.k) && `${sup.code}'s items`].filter(Boolean).join(" · "),
    rows: g.docs.filter((no) => canDoc(no) && (!inv || (docInMode(no, shipMode(inv.ship)) && docForLut(no, inv.ship))) && isDoc(no, g, words))
      .map((no) => docRow(no, g, { inv: inv?.id, po: po?.po, sup: BY_SUP.includes(g.k) ? sup?.id : undefined })),
  })).filter((s) => s.rows.length);
  const INV_HEADS = ["SUP", "PRE", "POST"];

  if (!toks.length) {
    return { sections: [
      { k: "pages", title: "Pages", rows: views.filter((v) => has(v.perm)).map(pageRow) },
      { k: "inv", title: "Latest invoices", rows: newest(invoices).slice(0, 3).map((i) => invRow(i)) },
      { k: "po", title: "Latest purchase orders", rows: newest(pos).slice(0, 3).map((p) => poRow(p)) },
    ].filter((s) => s.rows.length) };
  }

  const out = [];
  const shown = new Set();      // the orders and invoices already opened up above
  const numbers = toks.filter((x) => DIGIT.test(x.t));

  /* ---- an order or invoice, named by its number ---- */
  const meant = (list, noOf) => {
    if (!numbers.length) return null;
    const hits = list.filter((x) => numbers.every(({ t }) => inNumber(t, noOf(x))));
    const exact = hits.filter((x) => numbers.some((n) => isNumber(n, noOf(x))));
    if (exact.length === 1) return exact[0];
    return !exact.length && hits.length === 1 && numbers.some(({ t }) => t.length >= 3) ? hits[0] : null;
  };
  /* The words beside the number: a supplier on it narrows the papers to their
     goods; its buyer adds nothing; whatever is left names the paper. */
  const beside = (no, sups, buyerId) => {
    // "invoice 6015", "PO 2036486": what kind of number it is, not a paper's name.
    const first = toks.findIndex(({ t }) => DIGIT.test(t));
    let rest = toks.filter(({ t }, i) => !inNumber(t, no) && !(i < first && KIND.test(t)));
    const sup = sups.find((s) => rest.some(({ t }) => t.length >= 2 && isSup(t, s)));
    if (sup) rest = rest.filter(({ t }) => !isSup(t, sup));
    return { sup, words: rest.filter(({ t }) => !isBuyer(t, buyerId)) };
  };
  const inv = meant(invoices, (i) => i.invoice_no);
  if (inv) {
    const { sup, words } = beside(inv.invoice_no, invSups(inv), inv.buyer_id);
    const sets = papers(INV_HEADS, { inv, sup, words });
    if (sets.length || !words.length) {
      shown.add(`inv:${inv.id}`);
      const cleared = [...new Set(Object.values(inv.po_legs || {}).flat().map((l) => l?.po).filter(Boolean))];
      const rows = [
        ...(canOpen("/shipments") ? [{ ...invRow(inv, sup), key: `open:${inv.id}`, label: `Open ${inv.invoice_no}`, fill: undefined, to: link("/shipments", { inv: inv.id }) }] : []),
        ...(words.length ? [] : pos.filter((p) => cleared.includes(p.po)).map((p) => { shown.add(`po:${p.po}`); return { ...poRow(p, sup), label: `Order ${p.po}` }; })),
      ];
      if (rows.length) out.push({ k: "subject:inv", title: `Invoice ${inv.invoice_no}`, rows });
      out.push(...sets);
    }
  }
  const po = meant(pos, (p) => p.po);
  if (po) {
    const { sup, words } = beside(po.po, poSups(po), po.buyer_id);
    const linked = newest(invoices.filter((i) => Object.values(i.po_legs || {}).flat().some((l) => l?.po === po.po)));
    const latest = linked.find((i) => !sup || invSups(i).includes(sup));
    const sets = [...papers(["PO"], { po, sup, words }), ...(latest && latest !== inv ? papers(INV_HEADS, { inv: latest, sup, words }) : [])];
    if (sets.length || !words.length) {
      shown.add(`po:${po.po}`);
      const rows = [
        ...(canOpen("/orders") ? [{ ...poRow(po, sup), key: `open:${po.po}`, label: `Open order ${po.po}`, fill: undefined, to: link("/orders", { po: po.po }) }] : []),
        ...(words.length ? [] : linked.filter((i) => !shown.has(`inv:${i.id}`)).map((i) => { shown.add(`inv:${i.id}`); return { ...invRow(i, sup), label: `Invoice ${i.invoice_no}` }; })),
      ];
      if (rows.length) out.push({ k: "subject:po", title: `Purchase order ${po.po}`, rows });
      out.push(...sets);
    }
  }

  /* ---- a supplier or buyer, named by its code or the start of its name ---- */
  const named = (list, codeOf) => {
    const hits = list.filter((s) => toks.some(({ t }) => codeOf(s).some((c) => c && (squash(c) === t || (t.length >= 3 && squash(c).startsWith(t))))));
    const exact = hits.filter((s) => toks.some(({ t }) => codeOf(s).some((c) => squash(c) === t)));
    return hits.length === 1 ? hits[0] : exact.length === 1 ? exact[0] : null;
  };
  const party = out.length ? null : named(suppliers, (s) => [s.code, s.name]);
  const customer = out.length || party ? null : named(buyers, (b) => [b.brand, b.name]);

  /* ---- everything whose own words hold all that was typed ---- */
  const all = (test) => toks.every(test);
  const poHits = newest(pos.filter((p) => !shown.has(`po:${p.po}`)
    && all((x) => inNumber(x.t, p.po) || inDate(x, p.date) || (!DIGIT.test(x.t) && (isBuyer(x.t, p.buyer_id) || poSups(p).some((s) => isSup(x.t, s)))))));
  const invHits = newest(invoices.filter((i) => !shown.has(`inv:${i.id}`)
    && all((x) => inNumber(x.t, i.invoice_no) || inDate(x, i.date) || inNumber(x.t.length > 3 ? x.t : "", i.ship?.container) || inNumber(x.t.length > 3 ? x.t : "", i.ship?.blNo)
      || (!DIGIT.test(x.t) && (isBuyer(x.t, i.buyer_id) || inText(x.t, i.status, i.ship?.shipName) || invSups(i).some((s) => isSup(x.t, s)))))));

  const setup = [];
  const at = (tab, id, extra) => link("/setup", { tab, at: id, ...extra });
  if (has("setup.parties")) {
    suppliers.filter((s) => s === party || all(({ t }) => isSup(t, s) || inText(t, s.place) || (t.length >= 6 && squash(s.gstin).includes(t)))).forEach((s) => setup.push({
      key: `sup:${s.id}`, icon: "supplier", label: `Supplier: ${s.code}`, sub: [s.name, s.place].filter((x) => x && x !== s.code).join(" · "), tag: "Setup → Suppliers", to: at("suppliers", s.id) }));
    buyers.filter((b) => b === customer || all(({ t }) => inText(t, b.name, b.brand, b.country))).forEach((b) => setup.push({
      key: `buyer:${b.id}`, icon: "buyer", label: `Buyer: ${b.brand || b.name}`, sub: b.brand ? b.name : b.country || "", tag: "Setup → Buyers", to: at("buyers", b.id) }));
    transports.filter((t0) => all(({ t }) => inText(t, t0.name) || (t.length >= 6 && squash(t0.transport_id).includes(t)))
      || (party && (t0.supplier_ids?.length ? t0.supplier_ids : [t0.supplier_id]).includes(party.id))).forEach((t0) => setup.push({
      key: `tr:${t0.id}`, icon: "transport", label: `Transport: ${t0.name}`, sub: t0.transport_id || "", tag: "Setup → Transport", to: at("transports", t0.id) }));
  }
  if (party && has("setup.items")) {
    const n = items.filter((i) => i.supplier_id === party.id).length;
    if (n) setup.push({ key: "sup-items", icon: "item", label: `${party.code}'s items`, sub: plural(n, "item"), tag: "Setup → Items", to: link("/setup", { tab: "items", sup: party.id }) });
  }
  if (party && canSetup) {
    setup.push({ key: "sup-pack", icon: "setting", label: `${party.code}'s packaging by length`, sub: "Shipping Details", tag: "Additional settings", to: at("additional", "shipping") });
    setup.push({ key: "sup-order", icon: "setting", label: `${party.code}'s place in the item order`, sub: "Groups & order", tag: "Additional settings", to: at("additional", "groups") });
  }
  SETUP.filter(([, label, sub, perm, more]) => may(perm) && all(({ t }) => inText(t, label, more, "setup") || (t.length >= 3 && wordsOf(sub).some((w) => w.startsWith(t)))))
    .forEach(([tab, label, sub, , , id]) => setup.push({ key: `setup:${tab}:${label}`, icon: "setting", label, sub, tag: id ? "Additional settings" : "Setup", to: at(tab, id) }));
  if (canSetup) {
    [["terms_delivery", "Terms of delivery", "shipping"], ["ports_loading", "Port of loading", "shipping"], ["ports_ship_to", "Ship to port", "shipping"],
      ["packaging_types", "Packaging type", "shipping"], ["terms_payment", "Terms of payment", "payment"]].forEach(([key, what, id]) => (options[key] || [])
      .filter((v) => all(({ t }) => inText(t, v))).forEach((v) => setup.push({ key: `opt:${key}:${v}`, icon: "setting", label: v, sub: what, tag: "Additional settings", to: at("additional", id) })));
    (options.banks || []).filter((b) => all(({ t }) => inText(t, b.bank_name, b.branch))).forEach((b, i) => setup.push({
      key: `bank:${b.id || i}`, icon: "setting", label: b.bank_name, sub: "Bank", tag: "Additional settings", to: at("additional", "banks") }));
  }

  const pages = [
    ...views.filter((v) => has(v.perm) && all(({ t }) => inText(t, v.label, v.title) || (t.length >= 3 && wordsOf(v.desc).some((w) => w.startsWith(t))))).map(pageRow),
    ...REPORTS.filter(([, label, , perm, more]) => may(perm) && all(({ t }) => inText(t, label, more)))
      .map(([tab, label, sub]) => ({ key: `rep:${tab}`, icon: "page", label, sub, tag: "Other Reports", to: link("/reports", { tab }) })),
  ];

  /* Papers by their own name, on the latest invoice or order. A paper filed
     under two heads answers once, under the first. */
  const lastInv = newest(invoices)[0];
  const lastPo = newest(pos)[0];
  const byName = DOC_GROUPS.flatMap((g) => g.docs.filter((no) => canDoc(no) && isDoc(no, g, toks)).map((no) => {
    const src = g.k === "OTH" ? "" : isPoDoc(no) ? lastPo && `PO ${lastPo.po}` : lastInv && docInMode(no, shipMode(lastInv.ship)) && docForLut(no, lastInv.ship) && lastInv.invoice_no;
    return { ...docRow(no, g, {}), no, sub: src ? `Latest: ${src}` : "", tag: g.t };
  })).filter((r, i, a) => a.findIndex((x) => x.no === r.no) === i);

  const item = (i) => {
    const codes = [i.code, i.gd, i.oswin, i.gl];
    return all(({ t }) => codes.some((c) => t.length >= 2 && squash(c).includes(t)) || inText(t, i.description)
      || (t.length >= 6 && squash(i.barcode).includes(t)) || (t.length >= 4 && squash(i.hsn).startsWith(t)));
  };
  const starts = (i) => (toks.some(({ t }) => [i.code, i.gd, i.oswin].some((c) => squash(c).startsWith(t))) ? 0 : 1);
  const itemRows = has("setup.items") ? items.filter(item).sort((a, b) => starts(a) - starts(b)).map((i) => ({
    key: `item:${i.id}`, icon: "item", label: i.gd || i.code, sub: String(i.description || "").replace(/\s+/g, " "), tag: supOf[i.supplier_id]?.code || "",
    to: link("/setup", { tab: "items", q: i.gd || i.code }) })) : [];

  const S = {
    setup: { k: "setup", title: party || customer ? "Setup & additional settings" : "Setup", rows: setup },
    po: { k: "po", title: "Purchase orders", rows: poHits.map((p) => poRow(p, party)) },
    inv: { k: "inv", title: "Invoices", rows: invHits.map((i) => invRow(i, party)) },
    docs: { k: "docs", title: "Documents", rows: byName },
    items: { k: "items", title: "Items", rows: itemRows },
    pages: { k: "pages", title: "Pages", rows: pages },
  };
  if (party || customer) {
    /* Their papers: off the latest invoice and order they are on. Words beside
       the name pick among them — "oswin packing". */
    const words = toks.filter(({ t }) => !(party ? isSup(t, party) : isBuyer(t, customer.id)));
    const on = (list, sups) => newest(list).find((x) => (party ? sups(x).includes(party) : x.buyer_id === customer.id));
    const pInv = on(invoices, invSups);
    const pPo = on(pos, poSups);
    const sets = [...(pPo ? papers(["PO"], { po: pPo, sup: party, words }) : []), ...(pInv ? papers(INV_HEADS, { inv: pInv, sup: party, words }) : [])];
    if (words.length && !sets.length) S.setup.rows = setup.filter((r) => ![`sup:${party?.id}`, `buyer:${customer?.id}`, "sup-items", "sup-pack", "sup-order"].includes(r.key) && !r.key.startsWith("tr:"));
    out.push(...(words.length ? [...sets, S.setup, S.po, S.inv] : [S.setup, S.po, S.inv, ...sets]), S.docs, S.items, S.pages);
  } else if (numbers.length) {
    out.push(S.inv, S.po, S.items, S.docs, S.setup, S.pages);
  } else {
    out.push(S.pages, S.setup, S.docs, S.po, S.inv, S.items);
  }
  return { sections: out.filter((s) => s.rows.length) };
}

const pageRow = (v) => ({ key: `page:${v.to}`, icon: "page", view: v.id, label: v.label, sub: v.desc, to: v.to });
