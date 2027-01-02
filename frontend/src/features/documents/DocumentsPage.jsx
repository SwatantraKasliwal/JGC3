import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import {
  FileText, Check, AlertTriangle, Search, ArrowRight, Layers, Ship, Truck,
  ClipboardList, Info as InfoIcon,
} from "lucide-react";
import {
  Card, CardHead, Btn, Field, Input, Select, Pill, Empty, Note, SearchInput, Info,
  Spinner, ErrorState,
} from "../../components/ui/index.jsx";
import DownloadMenu from "../../components/ui/DownloadMenu.jsx";
import {
  useInvoices, useItems, useBuyers, useSuppliers, useTransports, usePoLines, useSupplierRefs,
  useInvoiceMutations, usePoList, useOptions, useInvoiceCosting, useBalanceOrders,
} from "../../api/hooks.js";
import { useAuth } from "../../auth/AuthProvider.jsx";
import InvoiceCostingPanel from "../costing/InvoiceCostingPanel.jsx";
import { useHiddenFields, useDocColumnRules } from "../../lib/columnPrefs.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { useIsMobile } from "../../lib/useIsMobile.js";
import { docCtx, poCtx } from "../../lib/docCtx.js";
import {
  renderDocument, DOC_META, docTitle, docFullTitle, docMatches, DOC_GROUPS, PREVIEW_CSS, isPoDoc, PO_DOCS,
  supplierSplitDocs, downloadSupplierDoc, downloadDocumentExcel, downloadDocumentPDF, downloadDocumentWord,
  downloadStageExcel, downloadStagePDF, downloadStageWord,
} from "../../lib/docs.js";
import { safeHtml } from "../../lib/safeHtml.js";
import { fitCells } from "../../lib/fitCells.js";
import { dmy, dmyNum } from "../../lib/format.js";
import { INV_STATUS_TONE } from "../../lib/constants.js";
import ShipmentWizard from "../shipments/ShipmentWizard.jsx";
import { portsFor } from "../../lib/ports.js";
import { docForLut, docInMode, listFor, LUT_ONLY_DOCS, lutYes, modeLabel, shipComplete, shipMode, splitVessel, withRate, withVessel } from "../../lib/modes.js";
import { useTransportLoader } from "../../lib/loaderMode.js";

/* Documents — the export papers, generated live.

   Two sources, and which one a document reads is not a preference:

     PO Reports        are raised off the purchase order. They exist the
                       moment the buyer's order is entered and never wait on
                       a packing invoice.
     everything else   is raised off an invoice — the goods have to have been
                       packed before there is anything to declare.

   `group` (a DOC_GROUPS key) narrows the page to one menu head, which is how
   the PO / Suppliers' / Pre- / Post-Shipment Reports entries reuse it.

   Costing (35) closes the Post Shipment list (V-7.11.0). It is not a paper
   laid out in the browser but the container's costing, worked out by the API
   for the invoice picked above; opened, it takes the preview's place, and its
   download carries whatever the costing screen shows. Only those who hold
   Costing see it. */
const COSTING = "35";


/* Editable shipment details above the Pre-Shipment set. Saving writes to the
   invoice, so every document built from it changes with the same click. */
/* The first flight leg as two plain fields for the shipment-details card,
   and back (V-7.18.1). The other legs are left as they are. */
const firstLeg = (ship) => {
  const l = Array.isArray(ship?.flights) ? ship.flights[0] : null;
  return { flight1No: l?.no || "", flight1Date: l?.date || "" };
};
const withFirstLeg = (ship) => {
  const { flight1No, flight1Date, ...s } = ship || {};
  if (flight1No === undefined && flight1Date === undefined) return s;
  const legs = Array.isArray(s.flights) ? [...s.flights] : [];
  const no = String(flight1No || "").trim().toUpperCase();
  if (!no && !flight1Date && !legs.length) return s;   // never flown: nothing to write
  legs[0] = { ...(legs[0] || {}), no, date: flight1Date || "" };
  return { ...s, flights: legs };
};

function PreShipPanel({ inv, onWizard }) {
  const mobile = useIsMobile();
  const { update } = useInvoiceMutations();
  const toast = useToast();
  const opts = useOptions().data || {};
  const buyer = (useBuyers().data || []).find((b) => b.id === inv.buyer_id);
  /* Terms and the discharge port come off the lists in Setup → Additional
     settings, as they do on the shipment details. */
  const [f, setF] = useState(() => ({ ...withRate(inv.ship, inv.rbi), ...splitVessel(inv.ship), ...firstLeg(inv.ship) }));
  /* Offered for the shipment's own mode, as on the shipment details. */
  const mode = shipMode(f);
  const LISTED = {
    terms: listFor(opts, "terms_delivery", mode),
    pol: listFor(opts, "ports_loading", mode),
    pod: portsFor(buyer, { ports_ship_to: listFor(opts, "ports_ship_to", mode) }),
  };
  /* Follows the invoice, not just which invoice this is: details saved through
     the 3-step wizard, or a correction carried over from Setup, must show here —
     or the next Save writes the old values back over them. */
  const saved = JSON.stringify(withRate(inv.ship, inv.rbi));
  useEffect(() => { const x = JSON.parse(saved); setF({ ...x, ...splitVessel(x), ...firstLeg(x) }); }, [inv.id, saved]);

  /* In the office's order (V-7.18.1): Container No., Seal No., Tare wt, BL No.
     and date, Ship name, Voyage No., Ship to port, Terms of delivery, Exchange
     rate, Other reference(s). By air the waybill takes the BL's place and the
     first flight the vessel's — its number and date (`flight1No` /
     `flight1Date`, saved as the shipment's first leg; more legs, the airline,
     the port of loading, the skids and the freight are kept in the 3-step
     shipment).

     No weights, packages or mark here (V-7.12.0): the nett and gross weights
     are worked out from the packing list and the packages counted, so every
     paper states the same figures, and the mark is given on record packing. */
  const F = mode === "air" ? [
    ["awbNo", "AWB No.", "text"], ["awbDate", "AWB Date", "date"],
    ["flight1No", "Flight number", "text"], ["flight1Date", "Flight date", "date"],
    ["pod", "Ship to port (discharge)", "text"], ["terms", "Terms of delivery", "text"],
    ["exRate", "Exchange rate ₹/$", "number"], ["otherRef", "Other reference(s)", "text"],
  ] : [
    ["container", "Container No.", "text"], ["seal", "Seal No.", "text"], ["tareWt", "Tare wt (kg)", "number"],
    ["blNo", "BL No.", "text"], ["blDate", "BL Date", "date"],
    ["shipName", "Ship name", "text"], ["voyage", "Voyage No.", "text"], ["pod", "Ship to port (discharge)", "text"],
    ["terms", "Terms of delivery", "text"], ["exRate", "Exchange rate ₹/$", "number"],
    // Printed beside the buyer's orders on the custom invoice and the packing
    // lists — "Other Reference(s):" (V-7.13.0; before, only the 3-step shipment had it).
    ["otherRef", "Other reference(s)", "text"],
    /* Export under LUT (V-7.14.0) is no longer asked here: it is chosen on
       record packing and corrected on Edit invoice (V-7.16.0). Saving these
       fields keeps it — `f` starts from the invoice's whole shipment. */
  ];

  return (
    <Card pad>
      <div className="row wrap" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div className="row" style={{ gap: 10 }}>
          <span className="stat-i" style={{ width: 30, height: 30 }}><Ship size={15} /></span>
          <div>
            <div style={{ fontSize: 13, fontWeight: 650, color: "var(--ink)", display: "flex", alignItems: "center" }}>
              Shipment details · {inv.invoice_no} · {modeLabel(mode)}
              <Info>Editable here — changes reflect in the invoice and every document below.</Info>
            </div>
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Pill tone={INV_STATUS_TONE[inv.status] || ""}>{inv.status}</Pill>
          <Btn variant="ghost" size="sm" icon={Truck} onClick={onWizard} title="Change the mode, the flights and everything else">3-step shipment</Btn>
        </div>
      </div>
      {/* Twelve fields four-across is right on a desktop and unusable at 390px,
          where "No & kinds of pkgs" gets a box four characters wide. On a phone
          they run one per line and Save sits full-width under the last of them. */}
      <div className="ship-fields">
        {F.map(([k, label, type]) => (
          <Field key={k} label={label}>
            {LISTED[k] ? (
              <Select className="input-sm" value={f[k] ?? ""} aria-label={label} placeholder="— select —"
                onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))}>
                <option value="">— select —</option>
                {LISTED[k].map((o) => <option key={o} value={o}>{o}</option>)}
                {f[k] && !LISTED[k].includes(f[k]) && <option value={f[k]}>{f[k]} (not on the list)</option>}
              </Select>
            ) : (
              <Input className="input-sm" type={type} value={f[k] ?? ""} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} />
            )}
          </Field>
        ))}
      </div>
      <div className="ship-save">
        <Btn size={mobile ? "lg" : "sm"} icon={Check} disabled={update.isPending}
          onClick={() => update.mutate({ id: inv.id, body: { ship: withFirstLeg(withVessel(f)) } }, {
            onSuccess: () => toast(`Shipment details saved for ${inv.invoice_no}`),
          })}>
          Save shipment details
        </Btn>
      </div>
    </Card>
  );
}

export default function DocumentsPage({ group }) {
  const nav = useNavigate();
  const toast = useToast();
  const mobile = useIsMobile();
  const [params, setParams] = useSearchParams();
  const { has } = useAuth();
  const canCost = has("reports.costing");

  const invq = useInvoices();
  const poq = usePoList();
  const itemsQ = useItems();
  const buyersQ = useBuyers();
  const suppliersQ = useSuppliers();
  const transportsQ = useTransports();
  const poLinesQ = usePoLines();
  const supplierRefs = useSupplierRefs().data;
  const optionsQ = useOptions();
  /* The balance orders (36–39) read every order and invoice (V-7.18.0). Not
     waited for: the rest of the library builds without them. */
  const balanceOrders = useBalanceOrders().data || null;
  const items = itemsQ.data || [];
  const buyers = buyersQ.data || [];
  const suppliers = suppliersQ.data || [];
  const transports = transportsQ.data || [];
  const poLines = poLinesQ.data || [];
  const invoices = invq.data || [];
  const pos = poq.data || [];
  const layout = optionsQ.data?.group_layout;
  // Setup → Additional settings → Packaging by length (V-7.10.2).
  const packRule = optionsQ.data?.packaging_rules;
  // Setup → Statutory details (V-7.12.0): the exporter's numbers on every paper.
  const statutory = optionsQ.data?.statutory;
  /* A paper built before everything it reads has arrived would print with
     blanks where the items, the buyer or the sequence belong — so the page
     waits for all of it, and says which way it failed if one did not come. */
  const sources = [invq, poq, itemsQ, buyersQ, suppliersQ, transportsQ, poLinesQ, optionsQ];
  const sourceFailed = sources.find((x) => x.isError && x.data === undefined);
  const sourcesLoading = sources.some((x) => x.data === undefined && !x.isError);
  const hidden = useHiddenFields();
  const colRules = useDocColumnRules();
  /* One supplier's goods, or all of them in the item sequence. Every paper
     on the page — the preview, each download, the stage bundles — follows it. */
  const [supId, setSupId] = useState("");

  /* The costing is only for whoever holds Costing — for anybody else it is not
     on the list, in a bundle or behind a link. */
  const allowed = (no) => String(no) !== COSTING || canCost;
  const { groupMeta, catalogue } = useMemo(() => {
    const ok = (no) => String(no) !== COSTING || canCost;
    const g0 = group ? DOC_GROUPS.find((g) => g.k === group) : null;
    const meta = g0 ? { ...g0, docs: g0.docs.filter(ok) } : null;
    return {
      groupMeta: meta,
      catalogue: meta ? [meta] : DOC_GROUPS.map((g) => ({ ...g, docs: g.docs.filter(ok) })).filter((g) => g.docs.length),
    };
  }, [group, canCost]);
  const heading = groupMeta ? groupMeta.t : "Documents";
  /* Every document on this screen, once each — a paper filed under two menu
     heads (23) would otherwise be built twice in the whole-library bundle. */
  const allDocsAnyMode = [...new Set(catalogue.flatMap((g) => g.docs))];

  const [invId, setInvId] = useState("");
  const [poNo, setPoNo] = useState("");
  const [open, setOpen] = useState(groupMeta ? groupMeta.docs[0] : "18");
  const [q, setQ] = useState("");
  const [wizOpen, setWizOpen] = useState(false);
  /* The list stays on screen while a long paper scrolls (V-7.18.6), so a paper
     can be picked from half-way down another: the one picked then shows from
     its top, not from wherever the last was scrolled to. */
  const listRef = useRef(null);
  const pick = (no) => {
    setOpen(no);
    const split = listRef.current?.parentElement;
    if (!mobile && split && listRef.current.getBoundingClientRect().top > split.getBoundingClientRect().top + 1) {
      requestAnimationFrame(() => split.scrollIntoView({ block: "start" }));
    }
  };

  // The search box can deep-link straight to a document, its invoice or order
  // and one supplier's goods; the shipment checklist names the invoice too
  // (?doc=18&inv=…, ?doc=3&po=…&sup=…).
  const [jump, setJump] = useState(false);
  useEffect(() => {
    const doc = params.get("doc");
    const want = params.get("inv");
    const wantPo = params.get("po");
    if (!doc && !want && !wantPo) return;
    if (doc) {
      if (DOC_META[doc] && allowed(doc)) { setOpen(doc); setQ(""); setJump(true); }
      else toast("That document is not in the library — pick one from the list.", { tone: "error" });
    }
    if (want) setInvId(want);
    if (wantPo) setPoNo(wantPo);
    if (want || wantPo) setSupId(params.get("sup") || "");
    setParams({}, { replace: true });
  }, [params, setParams]); // eslint-disable-line react-hooks/exhaustive-deps

  /* A document asked for by name is shown, not left under the shipment card. */
  useEffect(() => {
    if (!jump || !listRef.current) return;
    setJump(false);
    const split = listRef.current.parentElement;
    requestAnimationFrame(() => split.scrollIntoView({ block: "start" }));
  }); // every render until the page has its data and the list is there

  /* The full library opens on an invoice-stage document. If there is no
     invoice yet but orders have been placed, land on the PO papers instead —
     they are ready, and a blank "no invoice" screen would hide that. */
  useEffect(() => {
    if (groupMeta || invq.isLoading || poq.isLoading) return;
    if (!invoices.length && pos.length && !isPoDoc(open)) setOpen(PO_DOCS[0]);
  }, [groupMeta, invq.isLoading, poq.isLoading, invoices.length, pos.length, open]);

  const inv = invoices.find((i) => i.id === invId) || invoices[0];
  const po = pos.find((p) => p.po === poNo) || pos[0];
  /* An invoice-stage paper is offered for the invoice's mode of transport only:
     no container papers by air, no AWB papers by sea (lib/modes.js). The PO
     papers come before any mode exists. */
  const invMode = shipMode(inv?.ship);
  /* …and the LUT's own letters only for an invoice packed under LUT
     (V-7.16.0, chosen on record packing). */
  const invLut = lutYes(inv?.ship?.lut);
  const inMode = (no) => isPoDoc(no) || (docInMode(no, invMode) && docForLut(no, inv?.ship));

  /* Which source this screen is reading. A PO-only menu head is always PO;
     the full library follows whichever document is open. */
  const poMode = groupMeta ? groupMeta.source === "po" : isPoDoc(open);
  /* The loading picture goes the way these goods go: the invoice's mode, or
     the order's (the mode most of its delivered boxes went by). */
  useTransportLoader(poMode ? po?.mode : invMode);

  const allDocs = allDocsAnyMode.filter(inMode);
  const groups = useMemo(() => {
    return catalogue.map((g) => ({ ...g, docs: g.docs.filter((no) => inMode(no) && docMatches(no, q)) })).filter((g) => g.docs.length);
  }, [q, catalogue, invMode, invLut]); // eslint-disable-line react-hooks/exhaustive-deps

  /* A paper this mode does not use (VGM by air, say) gives way to the first
     one it does, rather than previewing a container form for a flight. */
  useEffect(() => {
    // Not until the invoice is in: with none yet every invoice reads as sea,
    // and an air paper asked for by link (?doc=26A&inv=…) would be swapped out.
    if (!inv) return;
    if (open && !inMode(open)) {
      const first = groups.flatMap((g) => g.docs)[0];
      if (first) setOpen(first);
    }
  }, [open, invMode, groups, inv?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* The suppliers on whatever the page is reading — the invoice's lines, or
     the order's — so the filter never offers a supplier with nothing to show. */
  const itemSup = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i.supplier_id])), [items]);
  const supsHere = useMemo(() => {
    const ids = new Set(poMode
      ? poLines.filter((r) => r.po === po?.po).map((r) => itemSup[r.item_id])
      : (inv?.lines || []).map((l) => l.supplier_id));
    return suppliers.filter((s) => ids.has(s.id));
  }, [poMode, poLines, po, inv, itemSup, suppliers]);
  const sup = supsHere.some((s) => s.id === supId) ? supId : "";
  const supCodeOf = (id) => suppliers.find((s) => s.id === id)?.code || "";

  /* The costing the downloads print: what the Costing screen shows while it is
     open (typed figures included), else what is saved on the invoice. */
  const costingOn = canCost && allDocsAnyMode.includes(COSTING);
  const savedCosting = useInvoiceCosting(inv?.id, costingOn);
  const [liveCosting, setLiveCosting] = useState(null);
  const costing = (open === COSTING && liveCosting?.invoice_id === inv?.id ? liveCosting : null)
    || (savedCosting.data?.invoice_id === inv?.id ? savedCosting.data : null);
  const invCtx = useMemo(
    () => (inv ? {
      ...docCtx({
        invoice: inv, items, buyers, suppliers, poLines, transports, invoices,
        supplierId: sup, layout, hidden, colRules, packRule, statutory,
      }),
      costing: costingOn ? costing : null,
      balanceOrders,
    } : null),
    [inv, items, buyers, suppliers, poLines, transports, invoices, sup, layout, hidden, colRules, packRule, statutory, costingOn, costing, balanceOrders],
  );
  const orderCtx = useMemo(
    () => (po ? poCtx({
      po: po.po, items, buyers, suppliers, poLines, transports,
      supplierId: sup, layout, hidden, colRules, supplierRefs, packRule, statutory,
    }) : null),
    [po, items, buyers, suppliers, poLines, transports, sup, layout, hidden, colRules, supplierRefs, packRule, statutory],
  );
  const ctx = poMode ? orderCtx : invCtx;

  if (sourceFailed) {
    return <ErrorState error={sourceFailed.error} onRetry={() => sources.forEach((x) => x.isError && x.refetch())} />;
  }
  if (sourcesLoading) return <Spinner label="Loading the documents…" />;

  if (!ctx) {
    const needPo = poMode;
    return (
      <div className="stack">
        <Card>
          {needPo ? (
            <Empty icon={ClipboardList} title="No purchase order to build documents from"
              action={<Btn icon={ArrowRight} onClick={() => nav("/orders")}>Enter a buyer order</Btn>} />
          ) : (
            <Empty icon={FileText} title="No invoice to build documents from"
              action={<Btn icon={ArrowRight} onClick={() => nav("/packing")}>Record packing first</Btn>} />
          )}
        </Card>
      </div>
    );
  }

  const done = shipComplete(inv?.ship);
  const isCosting = !poMode && open === COSTING && canCost;
  const isPre = groupMeta?.k === "PRE";
  const split = supplierSplitDocs(open, ctx);
  const previewHtml = renderDocument(open, ctx);
  const supTag = sup ? `_${supCodeOf(sup).replace(/[^A-Za-z0-9]+/g, "")}` : "";
  const stamp = (poMode ? `PO_${po.po}` : (inv?.invoice_no || "").replace(/\//g, "-")) + supTag;

  const ctxFor = (no) => (isPoDoc(no) ? orderCtx : invCtx);
  /* What each paper, each supplier's copy and each stage offers behind its
     three dots: the same three formats, off the same source. */
  const docMenu = (no) => ({
    name: docFullTitle(no),
    onExcel: () => { if (downloadDocumentExcel(no, ctxFor(no))) toast(`${docFullTitle(no)} — Excel`); },
    // The menu itself says "PDF downloaded" with the file's name.
    onPDF: () => downloadDocumentPDF(no, ctxFor(no)),
    onWord: async () => { if (await downloadDocumentWord(no, ctxFor(no))) toast(`${docFullTitle(no)} — Word`); },
  });
  const supplierMenu = (d) => ({
    name: `${docFullTitle(open)} · ${d.code}`,
    onExcel: () => { if (downloadSupplierDoc(open, ctx, d.supplierId, "excel")) toast(`${docFullTitle(open)} · ${d.code} — Excel`); },
    onPDF: () => downloadSupplierDoc(open, ctx, d.supplierId, "pdf"),
    onWord: async () => { if (await downloadSupplierDoc(open, ctx, d.supplierId, "word")) toast(`${docFullTitle(open)} · ${d.code} — Word`); },
  });
  /* A stage downloads as one workbook (a sheet per document), one print job or
     one Word document, rather than a dozen separate files. Each paper is built
     from its own source, so a mixed set still comes out right. */
  const stageMenu = (title, all) => {
    // The costing goes into a bundle once it has been worked out.
    const nums = all.filter((no) => String(no) !== COSTING || invCtx?.costing);
    const file = `${title.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}_${stamp}`;
    const none = () => toast(`Nothing to build for ${title} yet`);
    const many = `${title} — ${nums.length} documents`;
    return {
      name: `all ${nums.length} — ${title}`,
      onExcel: () => (downloadStageExcel(file, nums, ctxFor) ? toast(`${many}, one workbook`) : none()),
      onPDF: async () => { const r = await downloadStagePDF(file, nums, ctxFor); if (!r) none(); return r; },
      onWord: async () => (await downloadStageWord(file, nums, ctxFor) ? toast(`${many}, one Word file`) : none()),
    };
  };

  /* The list of papers — beside the preview, or beside the costing's charges. */
  const docList = (
          <div className="doc-rail" ref={listRef}>
          <Card style={{ overflow: "hidden" }}>
            <div className="doc-rail-list">
              {groups.map((g) => (
                <div key={g.k}>
                  <div className="doc-group-head">
                    <span className="g">
                      <span className="doc-group-k">{g.k}</span>
                      <span className="doc-group-t">{g.t}</span>
                      <span className="doc-group-n">{g.docs.length}</span>
                    </span>
                    <DownloadMenu size="sm" {...stageMenu(g.t, g.docs)} />
                  </div>
                  {g.docs.map((no) => (
                    <div key={no} className={`doc-item${!mobile && open === no ? " on" : ""}`}>
                      <button type="button" className="doc-pick" onClick={() => pick(no)}
                        aria-current={!mobile && open === no ? "true" : undefined}>
                        <span className="doc-name">{docTitle(no)}</span>
                      </button>
                      <DownloadMenu size="sm" {...docMenu(no)} />
                    </div>
                  ))}
                </div>
              ))}
              {!groups.length && <Empty icon={Search} title={`Nothing matches “${q}”`}>Try a word like “packing”, “VGM”, “invoice”.</Empty>}
            </div>
          </Card>
          </div>
  );

  return (
    <div className="stack">
      <Card pad>
        <div className="row wrap doc-filters" style={{ gap: 14, alignItems: "flex-end" }}>
          {poMode ? (
            <Field label="Build documents from purchase order" style={{ minWidth: "min(340px, 100%)" }}>
              <Select value={po.po} onChange={(e) => setPoNo(e.target.value)}>
                {pos.map((p) => (
                  <option key={p.po} value={p.po}>
                    {p.po} ({dmyNum(p.date)}) — {buyers.find((b) => b.id === p.buyer_id)?.brand || "—"} — {p.ordered} boxes
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="Build documents from invoice" style={{ minWidth: "min(340px, 100%)" }}>
              <Select value={inv.id} onChange={(e) => setInvId(e.target.value)}>
                {invoices.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.invoice_no} — {dmy(x.date)} — {buyers.find((b) => b.id === x.buyer_id)?.brand || "—"}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Supplier" style={{ width: 280, maxWidth: "100%" }}>
            <Select value={sup} onChange={(e) => setSupId(e.target.value)} aria-label="Supplier">
              <option value="">All suppliers · in Groups & order</option>
              {supsHere.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
            </Select>
          </Field>
          {poMode
            ? <Pill tone="teal"><ClipboardList size={11} /> raised from the order — no invoice needed</Pill>
            : <>
              <Pill tone="teal">{modeLabel(invMode)}</Pill>
              {invLut && <Pill tone="teal">Export under LUT</Pill>}
              {done
                ? <Pill tone="green"><Check size={11} /> shipment details complete</Pill>
                : <Pill tone="amber"><AlertTriangle size={11} /> shipment details pending</Pill>}
            </>}
          <span className="grow" />
          <div style={{ minWidth: "min(240px, 100%)" }}><SearchInput value={q} onChange={setQ} placeholder="Find a document…" /></div>
        </div>
        {/* The LUT's letters are held back for an invoice not packed under
            LUT — say where that is chosen, rather than leave them missing. */}
        {!poMode && inv && !invLut && !q && catalogue.some((g) => g.docs.some((no) => LUT_ONLY_DOCS.includes(no))) && (
          <div style={{ marginTop: 12 }}>
            <Note tone="teal" icon={InfoIcon}>
              {inv.invoice_no} is not exported under LUT, so the purchase order, the GST declaration and the GST documents are not listed.
              Choose <b>Export under LUT</b> on Shipment → Record packing (or Edit invoice) to raise them.
            </Note>
          </div>
        )}
        {!poMode && !done && (
          <div style={{ marginTop: 12 }}>
            <Note tone="amber" icon={AlertTriangle}>
              Post-shipment fields ({invMode === "air" ? "AWB, airline, flights, S/B" : "BL, vessel, container, S/B"}) will print blank until you fill them.{" "}
              <button className="btn btn-quiet btn-sm" style={{ height: 22, padding: "0 6px" }} onClick={() => nav("/shipments")}>
                Add shipment details <ArrowRight size={12} />
              </button>
            </Note>
          </div>
        )}
      </Card>

      {isPre && inv && <PreShipPanel inv={inv} onWizard={() => setWizOpen(true)} />}

      {/* Costing (V-7.11.0): its charges stand beside the list, and the figures
          and the item-wise table take the page's whole width under both. */}
      {isCosting ? (
        <InvoiceCostingPanel inv={inv} supplierId={sup} supCode={supCodeOf} onResult={setLiveCosting}
          aside={docList}
          head={(
            <Card style={{ overflow: "hidden" }}>
              <CardHead icon={FileText} title={docFullTitle(open)}>
                <span style={{ fontSize: 11.5, color: "var(--faint)" }}>
                  {inv.invoice_no} · {dmy(inv.date)}{sup ? <> · {supCodeOf(sup)} only</> : null}
                </span>
                <DownloadMenu {...docMenu(open)} disabled={!invCtx?.costing} />
              </CardHead>
            </Card>
          )} />
      ) : (
      <div className="split-docs">
        {docList}
        {mobile ? (
          /* No preview on a phone: a document laid out for A4 is unreadable at
             390px, and what is actually wanted here is the file. The list
             beside this already downloads each one; this card carries the
             per-supplier split, which is the only download that lived inside
             the preview. */
          split.length > 0 && (
            <Card style={{ overflow: "hidden" }}>
              <CardHead icon={Truck} title={`${docFullTitle(open)} · supplier-wise`} />
              <div className="stack-sm" style={{ padding: "12px 14px" }}>
                {split.map((d) => (
                  <div key={d.supplierId} className="row wrap" style={{ gap: 8, justifyContent: "space-between" }}>
                    <span className="row" style={{ gap: 8 }}>
                      <Pill tone="teal">{d.code}</Pill>
                      <span style={{ fontSize: 12 }}>{d.name}</span>
                    </span>
                    <DownloadMenu size="sm" {...supplierMenu(d)} />
                  </div>
                ))}
              </div>
            </Card>
          )
        ) : (
        <Card style={{ overflow: "hidden" }}>
          <CardHead icon={FileText} title={docFullTitle(open)}>
            <span style={{ fontSize: 11.5, color: "var(--faint)" }}>
              {poMode ? <>PO {po.po} · {dmyNum(po.date)}</> : <>{inv.invoice_no} · {dmy(inv.date)}</>}
              {sup ? <> · {supCodeOf(sup)} only</> : null}
            </span>
            <DownloadMenu {...docMenu(open)} />
          </CardHead>
          <div className="docprev-shell">
            {split.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <Note tone="teal" icon={Truck}>
                  <b>Download supplier-wise</b> — one file per supplier.
                  <div className="stack-sm" style={{ marginTop: 8 }}>
                    {split.map((d) => (
                      <div key={d.supplierId} className="row wrap" style={{ gap: 8, justifyContent: "space-between" }}>
                        <span className="row" style={{ gap: 8 }}>
                          <Pill tone="teal">{d.code}</Pill>
                          <span style={{ fontSize: 12 }}>{d.name}</span>
                        </span>
                        <DownloadMenu size="sm" {...supplierMenu(d)} />
                      </div>
                    ))}
                  </div>
                </Note>
              </div>
            )}
            <style>{PREVIEW_CSS}</style>
            {/* The builders in lib/docs.js escape every value they interpolate,
                so this markup should already be safe. Sanitising it anyway is
                the point: that guarantee rests on ~3000 lines staying perfect
                forever, and one field added without esc() would be stored XSS
                on a page every admin opens. Buyer names, addresses and item
                descriptions all come from the database, which is to say from
                whatever somebody typed. */}
            <FitPaper html={safeHtml(previewHtml)} />
            <div className="row" style={{ marginTop: 12, gap: 7, fontSize: 11.5, color: "var(--teal-ink)" }}>
              <Check size={14} /> Live preview of the download — every figure pulled from{" "}
              {poMode ? `purchase order ${po.po}` : `invoice ${inv.invoice_no}`}
              {sup ? `, ${supCodeOf(sup)}'s items only` : ", every supplier, in Groups & order"}. The Excel keeps its formulas.
            </div>
          </div>
        </Card>
        )}
      </div>
      )}

      <Card pad>
        <div className="row wrap" style={{ gap: 12, justifyContent: "space-between" }}>
          <div className="row" style={{ gap: 10 }}>
            <span className="stat-i" style={{ width: 30, height: 30 }}><Layers size={15} /></span>
            <div>
              <div style={{ fontSize: 13, fontWeight: 650, color: "var(--ink)" }}>Download all {allDocs.length} documents</div>
            </div>
          </div>
          <DownloadMenu {...stageMenu(heading, allDocs)} />
        </div>
      </Card>

      {wizOpen && inv && <ShipmentWizard inv={inv} onClose={() => setWizOpen(false)} />}
    </div>
  );
}

/* The paper, shrunk to the width of the card. A wide sheet — the supplier
   packing list runs to eighteen columns — is laid out at its natural width
   and scaled down to fit, so every column stays on screen with no sideways
   scrolling; a narrow one — the portrait forms — is shown at its own size,
   centred, as a sheet of paper rather than a page-wide band of white. The box around it takes the
   scaled height, so the page scrolls rather than a box inside it. */
export function FitPaper({ html }) {
  const outer = useRef(null);
  const inner = useRef(null);
  const [fit, setFit] = useState({ scale: 1, height: undefined });

  useLayoutEffect(() => {
    const o = outer.current, i = inner.current;
    if (!o || !i) return undefined;
    const measure = () => {
      const natural = i.offsetWidth, avail = o.clientWidth;
      const scale = natural > avail && natural > 0 ? avail / natural : 1;
      setFit({ scale, height: Math.ceil(i.offsetHeight * scale) });
    };
    // Cells too narrow for their text are squeezed to fit, as Excel's
    // "shrink to fit" does, before the paper is measured.
    fitCells(i);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(o);
    ro.observe(i);
    return () => ro.disconnect();
  }, [html]);

  return (
    <div ref={outer} className="docprev-fit" style={{ height: fit.height }}>
      <div
        ref={inner}
        className="docprev docprev-paper"
        style={fit.scale < 1 ? { transform: `scale(${fit.scale})` } : undefined}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
