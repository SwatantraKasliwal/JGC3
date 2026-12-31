import { AIR_MARGIN_ONE, CI_ONE_BODY, airMargin, airOf, supplyLine, fitsOnePage, gstinLine, marksLines, CI_BUYER_BANDS, CI_P1_BODY_BUYER, CI_P1_TOP, CI_P2_TOP, CI_PLAIN, CI_USD, CI_USDT, L, USD, addrLines, amountWords, buyerGoods, ciMarks, ciP2Body, dropBlankLinks, keepLines, ddmm, esc, fitSheet, formGrid, formLogo, invoiceBands, invoiceLayout, num, numOrText, packagesText, poHeaderList, sum, wrapTo } from "./common.js";
import { LOGO_SRC, imgTag } from "../logo.js";
import { colLetter } from "../xlsx.js";

/* 31 · Commercial invoice — the buyer's own invoice, in dollars.

   The same frame as the customs book (18), on the same eleven columns and the
   same paper, but this copy is the buyer's: there is no rupee half to it and no
   tax, so the description runs across the columns those took, and the goods are
   named the way the buyer's papers name them rather than the way customs wants
   them spelled out. It carries the buyer's own order numbers where the customs
   copy carries the exporter's, and it does not claim anything under RoDTEP. */

/* By air, one page whenever the goods fit (Docs/JG_Air_Docs/Commercial
   Invoice.xlsx): the frame runs to row 79, the total, the words and the
   declaration under it. Otherwise the two pages of the sea form. */
export function commercialLayout(ctx, bands) {
  const one = !!airOf(ctx) && fitsOnePage(invoiceLayout(bands, Infinity).p1.length, CI_ONE_BODY);
  return { one, room: CI_ONE_BODY, ...invoiceLayout(bands, one ? CI_ONE_BODY : CI_P1_BODY_BUYER) };
}

/* The packages and the goods over the two lines beside the marks. The air
   form runs them on as one sentence — "10 CARTONS (02 SKIDS) CONTAINING PP
   EXTRUDED PIPES" — where the sea form gives the goods a line of their own. */
const pkgLines = (ctx, rows, bands) => (airOf(ctx)
  ? wrapTo(`${packagesText(ctx, rows)} CONTAINING ${buyerGoods(bands)}`, 80, 3)
  : [`${packagesText(ctx, rows)} CONTAINING`, ...wrapTo(buyerGoods(bands), 80, 2)]);

export function commercialInvoiceSheets(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const rows = L(ctx);
  const bands = invoiceBands(ctx, CI_BUYER_BANDS, { pipeLen: true });
  const { p1, p2, one } = commercialLayout(ctx, bands);
  const marks = ciMarks(ctx, rows);
  const mk = marksLines(ctx, marks);
  const pk = pkgLines(ctx, rows, bands);
  /* By air (Docs/JG_Air_Docs/Commercial Invoice.xlsx): the waybill, the
     airline and its flights, and the terms it was sold on. Null by sea. */
  const air = airOf(ctx);
  const shippedPer = air ? air.shippedPer : s.vessel || "";
  const carrier = air ? air.airline : s.vessel || "";
  const priced = air ? air.terms : "FOB MUMBAI";
  const destPort = (air?.deliveryPlace || s.finalDest || s.pod || b.shipTo || "").toUpperCase();

  const F = { font: "ref9", border: false, valign: "center", shrink: true };
  const C = {
    txt: F,
    lbl: { ...F, font: "ref9b" },
    mer: { ...F, font: "ref9bu" },
    ttl: { ...F, font: "ref9b", align: "center" },
    brand: { ...F, font: "brandk", align: "right" },
    ctr: { ...F, align: "center" },
    rgt: { ...F, align: "right" },
    lblC: { ...F, font: "ref9b", align: "center" },
  };
  const rule = (t, b2, font = "ref9", extra = {}) =>
    ({ ...F, font, border: { l: "thin", r: "thin", t, b: b2 }, ...extra });
  const V = rule("", "");
  const G = {
    colA: V,
    head: rule("thin", "thin", "ref9"),
    cols: rule("thin", "thin", "ref9", { align: "center" }),
    code: rule("hair", "hair", "ref9", { align: "center" }),
    ctr: rule("hair", "hair", "ref9", { align: "center" }),
    num: rule("hair", "hair", "ref9", { align: "center" }),
    usd: rule("hair", "hair", "ref9", { align: "center", fmt: CI_USD }),
    usdL: rule("hair", "hair", "ref9", { fmt: CI_USD }),
    fill: V,
    totL: rule("", "thin", "ref9b", { align: "center" }),
    totV: rule("", "thin", "ref9"),
    sumU: { ...F, font: "ref9", border: { l: "thin", r: "thin", t: "thin", b: "double" }, fmt: CI_USDT },
  };
  const blank = (n, s2 = C.txt) => Array.from({ length: n }, () => [1, { v: "", s: s2 }]);

  const invRef = `${ctx.inv.invoiceNo || ""}${ctx.inv.date ? ` DT ${ddmm(ctx.inv.date)}` : ""}`;
  const dated = (no, d) => (no ? `${no}${d ? ` DT. ${ddmm(d)}` : ""}` : "");
  const desc3 = wrapTo(buyerGoods(bands), 42, 3);
  /* The buyer's own order numbers, broken over the four lines their form gives
     them — the customs copy prints the exporter's single reference instead. */
  /* By air their copy keeps a line for "Other Reference(s):" under the order
     numbers, filled or not (Docs/JG_Air_Docs/Commercial Invoice.xlsx). */
  const orders = airOf(ctx) ? [...wrapTo(poHeaderList(ctx), 44, 2), s.otherRef || "", ""] : wrapTo(poHeaderList(ctx), 44, 4);
  const otherLbl = airOf(ctx) ? "Other Reference(s):" : "";

  function headBlock(grid) {
    const { row } = grid;
    row([[1, { v: "MERCHANT", s: C.mer }], [10, { v: "INVOICE", s: { ...C.ttl, border: "b" } }]]);
    row([[5, { v: E.name, s: { ...C.brand, border: "lt" } }, 1],
      [1, { v: "Invoice No. ", s: { ...C.lbl, border: "lt" } }],
      [4, { v: invRef, s: { ...C.txt, border: "rt" } }],
      [1, { v: "Exporter's Ref.", s: { ...C.lbl, border: "lrt" } }]], 12.75);
    row([...blank(1, { ...C.txt, border: "l" }), ...blank(4),
      [1, { v: "Date:", s: { ...C.lbl, border: "lb" } }], [4, { v: "", s: { ...C.txt, border: "b" } }],
      [1, { v: E.iec ? `IEC ${E.iec}` : "", s: { ...C.lbl, border: "lrb" } }]], 12.75);
    row([[5, { v: E.sub || "", s: { ...C.rgt, border: "l" } }],
      [2, { v: "Buyers Order No: ", s: { ...C.lbl, border: "lt" } }],
      [4, { v: orders[0], s: { ...C.txt, border: "t" } }]]);
    const addr = addrLines(E);
    row([[5, { v: addr[0] || "", s: { ...C.rgt, border: "l" } }],
      [2, { v: "", s: { ...C.txt, border: "l" } }], [4, { v: orders[1], s: C.txt }]]);
    row([[5, { v: addr[1] || "", s: { ...C.rgt, border: "l" } }],
      [2, { v: otherLbl, s: { ...C.lbl, border: "l" } }], [4, { v: orders[2], s: C.txt }]]);
    row([[5, { v: [E.tel && `Tel: ${E.tel}`, E.email && `E-Mail: ${E.email}`].filter(Boolean).join(" "), s: { ...C.rgt, border: "lb" } }],
      [2, { v: "", s: { ...C.txt, border: "lb" } }], [4, { v: orders[3], s: { ...C.txt, border: "b" } }]]);
    /* Where the customs copy carries the e-invoice reference and its
       acknowledgement, this one carries the bill of lading, the ship and the
       shipping bill — what the buyer needs to trace the consignment. */
    row([[2, { v: "On Account & Risks of:", s: { ...C.lbl, border: "lt" } }],
      [3, { v: "", s: { ...C.txt, border: "t" } }],
      [1, { v: air ? "AWB No." : "BL. NO.", s: { ...C.lbl, border: "lt" } }],
      [5, { v: air ? air.awb : dated(s.blNo, s.blDate), s: { ...C.txt, border: "t" } }]], 12.75);
    row([[5, { v: b.name ? `Messrs ${b.name},` : "", s: { ...C.txt, border: "l" } }],
      [1, { v: "", s: { ...C.txt, border: "l" } }], [5, { v: "", s: C.txt }]], 12.75);
    row([[5, { v: b.brand ? `T/A ${b.brand}` : "", s: { ...C.txt, border: "l" } }],
      [1, { v: "Shipped Per", s: { ...C.lbl, border: "l" } }],
      [5, { v: shippedPer, s: C.txt }]], 12.75);
    const bAddr = addrLines({ addr: b.addr });
    row([[5, { v: bAddr[0] || "", s: { ...C.txt, border: "l" } }],
      [1, { v: "", s: { ...C.txt, border: "l" } }], [5, { v: "", s: C.txt }]], 12.75);
    row([[5, { v: [bAddr[1], b.country && `(${b.country})`].filter(Boolean).join(" "), s: { ...C.txt, border: "lb" } }],
      [1, { v: "S/B No:", s: { ...C.lbl, border: "lb" } }],
      [5, { v: dated(s.sbNo, s.sbDate), s: { ...C.txt, border: "b" } }]], 12.75);
    row([[1, { v: "Invoice of:", s: { ...C.lbl, border: "lt" } }],
      [4, { v: desc3[0], s: { ...C.txt, border: "t", align: "left" } }],
      [3, { v: "Country of Origin", s: { ...C.lbl, border: "lt", align: "center" } }],
      [3, { v: "Country of Final Destination", s: { ...C.lbl, border: "rt", align: "center" } }]]);
    row([[1, { v: "", s: { ...C.txt, border: "l" } }],
      [4, { v: desc3[1], s: { ...C.txt, align: "left" } }],
      [3, { v: E.origin || "INDIA", s: { ...C.lblC, border: "lb" } }],
      [3, { v: (s.finalDest || b.country || "").toUpperCase(), s: { ...C.lblC, border: "rb" } }]], 12.75);
    row([[1, { v: "", s: { ...C.txt, border: "lb" } }],
      [4, { v: desc3[2], s: { ...C.txt, border: "b", align: "left" } }],
      [2, { v: "", s: { ...C.txt, border: "l" } }], [4, { v: "", s: { ...C.txt, border: "r" } }]], 12.75);
    row([[2, { v: "Pre-Carraige by:", s: { ...C.lblC, border: "lt" } }],
      [3, { v: "Place of Receipt by Pre-Carraige", s: { ...C.lblC, border: "lrt" } }],
      [2, { v: "Terms of Delivery:", s: { ...C.lbl, border: "l" } }],
      [4, { v: (s.terms || "").toUpperCase(), s: { ...C.txt, border: "r" } }]]);
    row([[2, { v: s.preCarriage || "", s: { ...C.ctr, border: "lb" } }],
      [3, { v: s.receiptPlace || "", s: { ...C.ctr, border: "lrb" } }],
      [2, { v: "", s: { ...C.lbl, border: "l" } }], [4, { v: "", s: { ...C.txt, border: "r" } }]], 12.75);
    row([[2, { v: "Shipped per:", s: { ...C.lblC, border: "lt" } }],
      [3, { v: "Port of Loading:", s: { ...C.lblC, border: "lrt" } }],
      [2, { v: "Terms of Payment:", s: { ...C.lbl, border: "l" } }],
      [4, { v: s.payment || "D.P.SIGHT DRAFT", s: { ...C.txt, border: "r" } }]], 12.75);
    row([[2, { v: carrier, s: { ...C.ctr, border: "lb" } }],
      [3, { v: s.pol || "", s: { ...C.lblC, border: "lrb" } }],
      [2, { v: "", s: { ...C.lbl, border: "l" } }], [4, { v: "", s: { ...C.txt, border: "r" } }]], 12.75);
    row([[2, { v: "Port of Discharge:", s: { ...C.lblC, border: "lt" } }],
      [3, { v: "Port of destination", s: { ...C.lblC, border: "lrt" } }],
      [2, { v: "Through:", s: { ...C.lbl, border: "l" } }],
      [4, { v: s.bank || "", s: { ...C.lbl, border: "r" } }]], 12.75);
    row([[2, { v: (s.pod || b.shipTo || "").toUpperCase(), s: { ...C.ctr, border: "lb" } }],
      [3, { v: destPort, s: { ...C.ctr, border: "lrb" } }],
      [2, { v: "", s: { ...C.txt, border: "lb" } }],
      [4, { v: s.bankAddr || "", s: { ...C.lbl, border: "rb" } }]], 12.75);
  }

  /* The column header of the goods, and the marks and description beside it.
     Both pages carry them; Page 2 reads Page 1's cells rather than repeat. */
  function goodsHead(grid, mirror) {
    const { row } = grid;
    const H = (v) => ({ v, s: { ...C.lbl, border: "box", align: "center" } });
    row([[1, { v: "Marks & Nos.", s: { ...C.lbl, border: "box" } }],
      [7, H("No & Kinds of Pkgs   Description of Goods")],
      [1, H("Quantity")], [1, H("Rate")], [1, H("Amount")]]);
    const M = (v, r) => (mirror ? { f: `Page1!${r}`, s: { ...C.txt, border: "lr" } } : { v, s: { ...C.txt, border: "lr" } });
    row([[1, M(mk[0], "A23")],
      [7, mirror ? { f: "Page1!B23", s: { ...C.txt, border: "lr", align: "left" } }
        : { v: pk[0], s: { ...C.txt, border: "lr", align: "left" } }],
      [1, { v: "", s: { ...C.txt, border: "lr" } }],
      [2, { v: `${priced} IN US$`, s: { ...C.ctr, border: "lr" } }]]);
    row([[1, M(mk[1], "A24")],
      [7, mirror ? { f: "Page1!B24", s: { ...C.txt, border: "lr", align: "left" } }
        : { v: pk[1] || "", s: { ...C.txt, border: "lr", align: "left" } }],
      [1, { v: "", s: { ...C.txt, border: "lr" } }],
      [1, { v: "", s: { ...C.txt, border: "lr" } }],
      [1, { v: "", s: { ...C.txt, border: "lr" } }]], 12.75);
  }

  /* One line of the goods frame, whichever page it lands on. */
  function bodyLine(grid, line, at) {
    const { row } = grid;
    if (!line) { row([[1, { v: "", s: G.colA }], [10, { v: "", s: G.fill }]]); return; }
    if (line.kind === "head") {
      row([[1, { v: "", s: G.colA }], [7, { v: line.band.head, s: G.head }], ...blank(3, G.fill)]);
      return;
    }
    if (line.kind === "cols") {
      const B = line.band;
      const cells = [[1, { v: "", s: G.colA }], [1, { v: "CODE", s: G.cols }],
        [B.len ? 1 : 6, { v: B.size, s: G.cols }]];
      /* No length, and the size takes its column and the four the rupee half
         takes on the customs copy — no blank columns between. */
      /* The length in a column of its own, the four after it left open to the
         quantity — ruled across, not down — as their sheet sets it (V-7.13.0). */
      if (B.len) cells.push([1, { v: "LEN (MM)", s: { ...G.cols, border: { ...G.cols.border, r: "" } } }],
        [4, { v: "", s: { ...G.cols, border: { ...G.cols.border, l: "", r: "" } } }]);
      cells.push([1, { v: "PIECES", s: G.cols }],
        [1, { v: B.rate, s: G.cols }], [1, { v: "", s: G.fill }]);
      row(cells);
      return;
    }
    const { band, r } = line;
    const rate = band.per100 ? r.fobPc * 100 : r.fobPc;
    const cells = [[1, { v: "", s: G.colA }], [1, numOrText(r.it.code, G.code)],
      [band.len ? 1 : 6, { v: r.it.size || "", s: G.ctr }]];
    if (band.len) cells.push([1, { v: r.it.length || "", s: { ...G.ctr, border: { ...G.ctr.border, r: "" } } }],
      [4, { v: "", s: { ...G.ctr, border: { ...G.ctr.border, l: "", r: "" } } }]);
    cells.push(
      [1, { v: r.pieces, t: "n", s: G.num }],
      [1, { v: rate, t: "n", s: G.usd }],
      [1, { f: `I${at}*J${at}${band.per100 ? "/100" : ""}`, s: G.usdL }]);
    row(cells);
  }

  /* The declaration and the signature, at the foot of both pages. The buyer's
     copy claims nothing under RoDTEP — that line is the customs copy's. */
  function footBlock(grid) {
    const { row } = grid;
    const L7 = (v, edge) => [7, { v, s: { ...C.lbl, border: edge } }];
    const R4 = (v, edge, fmt) => [4, { v, s: { ...C.lbl, border: edge, align: "right", ...(fmt ? { fmt } : {}) } }];
    const P7 = (v, edge) => [7, { v, s: { ...C.txt, border: edge } }];
    row([L7(gstinLine(ctx), "lt"), R4(`FOR ${E.name}`.toUpperCase(), "rt", CI_PLAIN)], 13.5);
    row([L7(E.pan ? `PAN No: ${E.pan}` : "", "l"), R4("", "r")], 12.75);
    row([P7("Declaration:-", "l"), R4("", "r")], 12.75);
    row([P7("We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.", "l"), R4("", "r")], 12.75);
    // The air form signs a line under the declaration rather than beside it.
    if (air) {
      row([L7(supplyLine(ctx), "l"), R4("", "r")], 12.75);
      row([L7("", "lb"), R4(" PROPRIETOR", "rb", CI_PLAIN)], 12.75);
    } else {
      row([L7(supplyLine(ctx), "lb"), R4(" PROPRIETOR", "rb", CI_PLAIN)], 12.75);
    }
  }

  const SHEET = {
    widths: [13.83203125, 14.1640625, 11.83203125, 11.83203125, 11.83203125,
      13.33203125, 13.33203125, 13.33203125, 17, 13.33203125, 13.33203125],
    defaultRowHeight: 12,
    colStyle: F,
    page: {
      paper: 9, orientation: "portrait", scale: 72, fit: true, centered: true,
      margins: { left: 0.511811, right: 0.236220, top: 0.236220, bottom: 0.236220, header: 0, footer: 0 },
    },
  };

  /* The left margin states the container, the weights, the freight terms and
     the value — the only things on the form outside the grid. */
  const netWt = sum(rows, "netTotal");
  const grossWt = sum(rows, "grossTotal");
  const wt3 = { ...C.ctr, fmt: "0.000" };
  // The buyer's copy is in dollars only, so its margin carries no rupees.
  const AIR_ST = { lbl: C.lblC, txt: C.ctr, wt: wt3, usd: { ...C.ctr, fmt: USD }, inr: C.ctr };
  const margin = air
    ? Object.fromEntries(airMargin(ctx, rows, sum(rows, "fobTotal"), { inr: false, ...(one ? { at: AIR_MARGIN_ONE } : {}) })
      .map(([i, v, k]) => [i, [v, AIR_ST[k]]]))
    : {
      5: ["Container No.", C.lblC], 6: [s.container || "", C.ctr],
      15: ["Seal No.", C.lblC], 16: [s.seal || "", C.ctr],
      24: ["Nett Wt.", C.lblC], 25: [netWt, wt3], 26: ["KGS", C.ctr],
      33: ["Gross Wt", C.lblC], 34: [grossWt, wt3], 35: ["KGS", C.ctr],
      41: ["Freight", C.lblC], 42: ["Payable at", C.lblC], 43: ["Destination", C.lblC],
    };
  const setA = (g, r, cell, st) => {
    const was = g.rows[r - 1]?.[0];
    if (was) g.rows[r - 1][0] = { ...was, ...cell, s: { ...st, border: was.s?.border } };
  };
  /* The total, the value in words and the declaration, on the last page.
     The value is read out in international scale, which is what a buyer's
     invoice states. */
  function closeInvoice(g, first, last, lead) {
    g.row([[1, lead],
      [3, { v: air ? `Total ${air.terms} Value :` : "Total FOB Mumbai Value :", s: { ...G.totL, align: "left" } }],
      ...blank(6, G.totV), [1, { f: `SUM(K${first}:K${last})`, s: G.sumU }]], 12.75);
    g.row([[1, { v: "", s: { ...C.txt, border: "lb" } }],
      [10, { v: amountWords(sum(rows, "fobTotal"), "US DOLLARS", "CENTS"), s: { ...C.txt, border: "rb" } }]], 12.75);
    // The air form leaves a line clear between the words and the declaration.
    if (air) g.row([[1, { v: "", s: { ...C.txt, border: "l" } }], [10, { v: "", s: { ...C.txt, border: "r" } }]], 12.75);
    footBlock(g);
  }

  /* ---- Page 1 ------------------------------------------------------------ */
  const g1 = formGrid(11);
  headBlock(g1);
  goodsHead(g1, false);
  g1.row([[1, { v: mk[2], s: { ...C.txt, border: "lr" } }],
    [7, { v: pk[2] || "", s: { ...C.txt, border: "lr", align: "left" } }],
    ...blank(3, { ...C.txt, border: "lr" })], 12.75);
  const p1Body = one ? CI_ONE_BODY : CI_P1_BODY_BUYER;
  for (let i = 0; i < p1Body; i++) bodyLine(g1, p1[i], CI_P1_TOP + i);

  if (one) {
    /* ---- the one-page air invoice ---------------------------------------- */
    Object.entries(margin).forEach(([i, [v, st]]) => setA(g1, CI_P1_TOP + Number(i), { v }, st));
    closeInvoice(g1, CI_P1_TOP, CI_P1_TOP + p1Body - 1, { v: "", s: { ...C.txt, border: "lr" } });
    return [fitSheet({ name: "Page1", rows: g1.rows, merges: g1.merges, heights: g1.heights, image: formLogo(), ...SHEET }, { widen: false })];
  }

  const p1First = CI_P1_TOP + p1.findIndex((l) => l.kind === "item");
  const p1Last = CI_P1_TOP + CI_P1_BODY_BUYER - 1;
  const p1Has = p1.some((l) => l.kind === "item");
  const cf = p1Has ? `SUM(K${p1First}:K${p1Last})` : "0";
  g1.row([[1, { v: "", s: G.totV }], [3, { v: "Total C/F Page :2", s: G.totL }],
    ...blank(6, G.totV), [1, { f: cf, s: G.sumU }]], 12.75);
  footBlock(g1);

  /* ---- Page 2 — its head is Page 1's, cell for cell ---------------------- */
  const g2 = formGrid(11);
  const mirror = (r) => (g1.rows[r - 1] || []).map((c, i) => (c && (c.f || (c.v !== "" && c.v != null))
    ? { s: c.s, f: `Page1!${colLetter(i + 1)}${r}` } : c));
  for (let r = 1; r <= 21; r++) {
    const cells = mirror(r);
    if (r === 1) cells[10] = { v: "Page 2", s: { ...C.lbl, border: "b", align: "right" } };
    g2.rows.push(cells);
    g2.heights[r - 1] = g1.heights[r - 1];
  }
  g1.merges.filter((m) => /^[A-K](\d+):/.test(m) && Number(/^[A-K](\d+):/.exec(m)[1]) <= 21)
    .forEach((m) => g2.merges.push(m === "B1:K1" ? "B1:J1" : m));
  goodsHead(g2, true);
  /* The row Page 1 carries its total forward on — the head of the frame plus
     the lines it holds. Read off the grid it would be the foot of the page, so
     it is worked out rather than asked for. */
  const cfRow = CI_P1_TOP + CI_P1_BODY_BUYER;
  g2.row([[1, { f: "Page1!A25", s: { ...C.txt, border: "lr" } }],
    [7, { f: "Page1!B25", s: { ...C.txt, border: "lr", align: "left" } }],
    [1, { v: "", s: { ...C.txt, border: "lr" } }], [1, { v: "", s: { ...C.txt, border: "lr" } }],
    [1, { f: `Page1!K${cfRow}`, s: { ...C.txt, border: "lr", fmt: USD } }]], 12.75);
  const p2Body = ciP2Body(p2);
  for (let i = 0; i < p2Body; i++) bodyLine(g2, p2[i], CI_P2_TOP + i);
  Object.entries(margin).forEach(([i, [v, st]]) => setA(g2, CI_P2_TOP + Number(i), { v }, st));

  dropBlankLinks(g2, g1);

  const p2First = CI_P2_TOP - 1;                 // the brought-forward line
  const p2Last = CI_P2_TOP + p2Body - 1;
  const totRow = p2Last + 1;
  if (!air || air.fob) {
    setA(g2, totRow - 2, { v: "FOB VALUE" }, C.lblC);
    setA(g2, totRow - 1, { v: undefined, f: `K${totRow}` }, { ...C.lblC, fmt: USD });
  }
  closeInvoice(g2, p2First, p2Last, { v: "", s: { ...C.txt, border: "lr" } });

  return [
    fitSheet({ name: "Page1", rows: g1.rows, merges: g1.merges, heights: g1.heights, image: formLogo(), ...SHEET }, { widen: false }),
    fitSheet({ name: "Page2", rows: g2.rows, merges: g2.merges, heights: g2.heights, image: formLogo(), ...SHEET }, { widen: false }),
  ];
}

/* The same invoice on the page: the two sheets one after the other, so what is
   printed is what the workbook holds. It is laid out the way the customs book's
   page is (18) — the letterhead one block down the left of the form, the boxes
   on the right keeping their own rows beside it. */
export function commercialInvoiceHtml(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const rows = L(ctx);
  const bands = invoiceBands(ctx, CI_BUYER_BANDS, { pipeLen: true });
  const { p1, p2, one } = commercialLayout(ctx, bands);
  const marks = ciMarks(ctx, rows);
  const mk = marksLines(ctx, marks);
  const pk = pkgLines(ctx, rows, bands);
  /* By air (Docs/JG_Air_Docs/Commercial Invoice.xlsx): the waybill, the
     airline and its flights, and the terms it was sold on. Null by sea. */
  const air = airOf(ctx);
  const shippedPer = air ? air.shippedPer : s.vessel || "";
  const carrier = air ? air.airline : s.vessel || "";
  const priced = air ? air.terms : "FOB MUMBAI";
  const destPort = (air?.deliveryPlace || s.finalDest || s.pod || b.shipTo || "").toUpperCase();
  const addr = addrLines(E), bAddr = addrLines({ addr: b.addr });
  const desc3 = wrapTo(buyerGoods(bands), 42, 3);
  /* By air their copy keeps a line for "Other Reference(s):" under the order
     numbers, filled or not (Docs/JG_Air_Docs/Commercial Invoice.xlsx). */
  const orders = airOf(ctx) ? [...wrapTo(poHeaderList(ctx), 44, 2), s.otherRef || "", ""] : wrapTo(poHeaderList(ctx), 44, 4);
  const otherLbl = airOf(ctx) ? "Other Reference(s):" : "";
  const dated = (no, d) => (no ? `${no}${d ? ` DT. ${ddmm(d)}` : ""}` : "");
  const invRef = `${ctx.inv.invoiceNo || ""}${ctx.inv.date ? ` DT ${ddmm(ctx.inv.date)}` : ""}`;

  const td = (v, cls = "", span = 1) =>
    `<td${span > 1 ? ` colspan="${span}"` : ""}${cls ? ` class="${cls}"` : ""}>${v == null || v === "" ? "&nbsp;" : v}</td>`;
  // The form is typed in formats that carry no separators, as the sheet is.
  const ciUsd = (n) => `$${Number(n || 0).toFixed(2)}`;
  const ciInt = (n) => String(Math.round(Number(n) || 0));

  const letterhead = `<td class="lhead lt" rowspan="6" colspan="5">
    ${imgTag(LOGO_SRC, "pllogo")}
    <div class="brand">${esc(E.name)}</div>
    ${[E.sub, addr[0], addr[1], [E.tel && `Tel: ${E.tel}`, E.email && `E-Mail: ${E.email}`].filter(Boolean).join(" ")]
    .map((l) => `<div class="addr">${esc(l || "")}</div>`).join("")}</td>`;

  const head = (second) => `
    <tr class="nb"><td class="nb mer">MERCHANT</td>${second
    ? `${td("INVOICE", "nb ttl bb", 9)}${td("Page 2", "nb ttl bb r")}`
    : td("INVOICE", "nb ttl bb", 10)}</tr>
    <tr>${letterhead}
      ${td(esc("Invoice No. "), "k lt")}${td(esc(invRef), "rt", 4)}${td(esc("Exporter's Ref."), "k rt")}</tr>
    <tr>${td("Date:", "k lf bb")}${td("", "rt0 bb", 4)}${td(esc(E.iec ? `IEC ${E.iec}` : ""), "k rt0 bb")}</tr>
    <tr>${td(esc("Buyers Order No: "), "k lf", 2)}${td(esc(orders[0]), "rt0", 4)}</tr>
    ${orders.slice(1).map((o, i) => `<tr>${td(i === 1 ? esc(otherLbl) : "", i === 1 ? "k lf" : "lf", 2)}${td(esc(o), "rt0", 4)}</tr>`).join("")}
    <tr>${td("On Account &amp; Risks of:", "k lt", 2)}${td("", "lt0", 3)}${td(air ? "AWB No." : "BL. NO.", "k lt")}${td(esc(air ? air.awb : dated(s.blNo, s.blDate)), "rt", 5)}</tr>
    <tr>${td(esc(b.name ? `Messrs ${b.name},` : ""), "lf", 5)}${td("", "lf")}${td("", "rt0", 5)}</tr>
    <tr>${td(esc(b.brand ? `T/A ${b.brand}` : ""), "lf", 5)}${td("Shipped Per", "k lf")}${td(esc(shippedPer), "rt0", 5)}</tr>
    <tr>${td(esc(bAddr[0] || ""), "lf", 5)}${td("", "lf")}${td("", "rt0", 5)}</tr>
    <tr>${td(esc([bAddr[1], b.country && `(${b.country})`].filter(Boolean).join(" ")), "lf bb", 5)}
      ${td("S/B No:", "k lf")}${td(esc(dated(s.sbNo, s.sbDate)), "rt0", 5)}</tr>
    <tr>${td("Invoice of:", "k lt")}${td(esc(desc3[0]), "lt", 4)}
      ${td("Country of Origin", "k lt c", 3)}${td("Country of Final Destination", "k rt c", 3)}</tr>
    <tr>${td("", "lf")}${td(esc(desc3[1]), "", 4)}
      ${td(esc(E.origin || "INDIA"), "k lf bb c", 3)}${td(esc((s.finalDest || b.country || "").toUpperCase()), "k rt0 bb c", 3)}</tr>
    <tr>${td("", "lf bb")}${td(esc(desc3[2]), "bb", 4)}${td("", "lf", 2)}${td("", "rt0", 4)}</tr>
    <tr>${td("Pre-Carraige by:", "k lt c", 2)}${td("Place of Receipt by Pre-Carraige", "k lrt c", 3)}
      ${td("Terms of Delivery:", "k lt", 2)}${td(esc((s.terms || "").toUpperCase()), "rt", 4)}</tr>
    <tr>${td(esc(s.preCarriage || ""), "lf bb c", 2)}${td(esc(s.receiptPlace || ""), "lrb c", 3)}
      ${td("", "k lf", 2)}${td("", "rt0", 4)}</tr>
    <tr>${td("Shipped per:", "k lt c", 2)}${td("Port of Loading:", "k lrt c", 3)}
      ${td("Terms of Payment:", "k lf", 2)}${td(esc(s.payment || "D.P.SIGHT DRAFT"), "rt0", 4)}</tr>
    <tr>${td(esc(carrier), "lf bb c", 2)}${td(esc(s.pol || ""), "k lrb c", 3)}
      ${td("", "k lf", 2)}${td("", "rt0", 4)}</tr>
    <tr>${td("Port of Discharge:", "k lt c", 2)}${td("Port of destination", "k lrt c", 3)}
      ${td("Through:", "k lf", 2)}${td(esc(s.bank || ""), "k rt0", 4)}</tr>
    <tr>${td(esc((s.pod || b.shipTo || "").toUpperCase()), "lf bb c", 2)}${td(esc(destPort), "lrb c", 3)}
      ${td("", "lf bb", 2)}${td(esc(s.bankAddr || ""), "k rt0 bb", 4)}</tr>
    <tr>${td("Marks &amp; Nos.", "h l")}${td("No &amp; Kinds of Pkgs   Description of Goods", "h", 7)}
      ${["Quantity", "Rate", "Amount"].map((h) => td(h, "h")).join("")}</tr>
    <tr class="gd">${td(esc(mk[0]), "v")}${td(esc(pk[0]), "l v", 7)}
      ${td("", "v")}${td(esc(`${priced} IN US$`), "c v", 2)}</tr>
    <tr class="gd">${td(esc(mk[1]), "v")}${td(esc(pk[1] || ""), "l v", 7)}${td("", "v")}${td("", "v")}
      ${td(second ? ciUsd(cfUsd) : "", "r v")}</tr>
    <tr class="gd">${td(esc(mk[2]), "v")}${td(esc(pk[2] || ""), "l v", 7)}${td("", "v").repeat(3)}</tr>`;

  const line = (l) => {
    /* Quantity, Rate and Amount are ruled as their own columns on every line,
       so the three rules run unbroken from the heading to the total. */
    const qra = `${td("")}${td("")}${td("")}`;
    if (!l) return `<tr class="gd fl">${td("")}${td("", "", 7)}${qra}</tr>`;
    if (l.kind === "head") return `<tr class="gd">${td("", "v")}${td(esc(l.band.head), "bnd l", 7)}${qra}</tr>`;
    if (l.kind === "cols") {
      const B = l.band;
      /* No length, and the size takes its column and the four the rupee half
         takes on the customs copy — no blank columns between. */
      const cells = [td("CODE", "hd"), td(esc(B.size), "hd", B.len ? 1 : 6)];
      if (B.len) cells.push(td("LEN (MM)", "hd nr"), td("", "nl", 4));
      cells.push(td("PIECES", "hd"), td(esc(B.rate), "hd"), td(""));
      return `<tr class="gd">${td("", "v")}${cells.join("")}</tr>`;
    }
    const { band, r } = l;
    const rate = band.per100 ? r.fobPc * 100 : r.fobPc;
    const cells = [td(esc(r.it.code), "c"), td(esc(r.it.size), "c", band.len ? 1 : 6)];
    if (band.len) cells.push(td(esc(r.it.length), "c nr"), td("", "nl", 4));
    cells.push(
      `<td class="c" data-t="int" data-v="${r.pieces}">${ciInt(r.pieces)}</td>`,
      `<td class="c" data-t="usd" data-v="${rate}">${ciUsd(rate)}</td>`,
      `<td class="r" data-t="usd" data-v="${r.fobTotal}">${ciUsd(r.fobTotal)}</td>`);
    return `<tr class="ln">${td("", "v")}${cells.join("")}</tr>`;
  };

  /* The declaration at the foot of both pages. The buyer's copy claims nothing
     under RoDTEP — that line is the customs copy's. */
  const foot = () => `
    <tr>${td(esc(gstinLine(ctx)), "k lt", 7)}${td(esc(`FOR ${E.name}`.toUpperCase()), "k rt r", 4)}</tr>
    <tr>${td(esc(E.pan ? `PAN No: ${E.pan}` : ""), "k lf", 7)}${td("", "rt0", 4)}</tr>
    <tr>${td("Declaration:-", "lf", 7)}${td("", "rt0", 4)}</tr>
    <tr>${td("We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.", "lf", 7)}${td("", "rt0", 4)}</tr>
    ${air ? `<tr>${td(supplyLine(ctx), "k lf", 7)}${td("", "rt0", 4)}</tr>
    <tr>${td("", "lf bb", 7)}${td(" PROPRIETOR", "k rt0 bb r", 4)}</tr>`
    : `<tr>${td(supplyLine(ctx), "k lf bb", 7)}${td(" PROPRIETOR", "k rt0 bb r", 4)}</tr>`}`;

  const cfUsd = p1.reduce((n, l) => n + (l.kind === "item" ? l.r.fobTotal : 0), 0);
  const fobAll = sum(rows, "fobTotal");
  const colg = `<colgroup>${[12.6, 12.9, 10.8, 10.8, 10.8, 12.1, 12.1, 12.1, 15.5, 12.1, 12.1]
    .map((w) => `<col style="width:${(w / 133.9) * 100}%">`).join("")}</colgroup>`;

  /* The left margin carries the container, the weights, the freight terms
     and the value; the rest of it is the same frame continued. */
  const netWt = sum(rows, "netTotal");
  const grossWt = sum(rows, "grossTotal");
  const AIR_FMT = { lbl: (v) => v, txt: (v) => v, wt: (v) => Number(v || 0).toFixed(3), usd: (v) => ciUsd(v), inr: (v) => v };
  const margin = air
    ? Object.fromEntries(airMargin(ctx, rows, fobAll, { inr: false, ...(one ? { at: AIR_MARGIN_ONE } : {}) }).map(([i, v, k]) => [i, AIR_FMT[k](v)]))
    : {
      5: "Container No.", 6: s.container || "", 15: "Seal No.", 16: s.seal || "",
      24: "Nett Wt.", 25: Number(netWt || 0).toFixed(3), 26: "KGS",
      33: "Gross Wt", 34: Number(grossWt || 0).toFixed(3), 35: "KGS",
      41: "Freight", 42: "Payable at", 43: "Destination",
    };
  /* The FOB value closes the margin of the two-page form — its label, and the
     figure under it, on the last two lines, as the worksheet has it. */
  const fobRows = !one && (!air || air.fob);
  const framed = (lines, n) => Array.from({ length: n }, (_, i) => {
    const cell = fobRows && i >= n - 2 ? (i === n - 2 ? "FOB VALUE" : ciUsd(fobAll)) : margin[i];
    const out = keepLines(line(lines[i]));
    return cell == null ? out
      /* An empty line keeps its "fl": it stays ruled down and not across, as
         the customs copy's margin lines are. */
      : out.replace(/<td(?: class="v")?>&nbsp;<\/td>/, `<td class="c k v">${esc(String(cell))}</td>`);
  }).join("");
  // The FOB box beside the total is the sea copy's; a CFR air copy states its FOB in the margin.
  const closing = () => `
    <tr class="tt">${td(!fobRows && (!air || air.fob) ? ciUsd(fobAll) : "", "c k")}${td(esc(air ? `Total ${air.terms} Value :` : "Total FOB Mumbai Value :"), "k", 3)}${td("", "", 6)}
      ${td(ciUsd(fobAll), "r dbl")}</tr>
    <tr>${td("")}${td(esc(amountWords(fobAll, "US DOLLARS", "CENTS")), "l", 10)}</tr>
    ${air ? `<tr>${td("", "lf")}${td("", "rt0", 10)}</tr>` : ""}
    ${foot()}`;

  if (one) return `<table class="wb ci ci31">${colg}<tbody>${head(false)}${framed(p1, CI_ONE_BODY)}${closing()}</tbody></table>`;

  const page1 = `<table class="wb ci ci31">${colg}<tbody>${head(false)}
    ${Array.from({ length: CI_P1_BODY_BUYER }, (_, i) => line(p1[i])).join("")}
    <tr class="tt">${td("")}${td("Total C/F Page :2", "k c", 3)}${td("", "", 6)}
      ${td(ciUsd(cfUsd), "r dbl")}</tr>
    ${foot()}</tbody></table>`;
  const page2 = `<table class="wb ci ci31">${colg}<tbody>${head(true)}${framed(p2, ciP2Body(p2))}${closing()}</tbody></table>`;

  return `${page1}<div class="pgbrk"></div>${page2}`;
}

export const B_31 = (ctx) => ({
  name: "Commercial_Invoice",
  html: commercialInvoiceHtml(ctx),
  sheets: commercialInvoiceSheets(ctx),
  page: "portrait",
});
