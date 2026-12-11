import { EBR_ACCOUNT, EBR_AD_CODE, EBR_DELAY_REASON, EBR_W, L, airOf, ebrClass, ebrStyle, esc, fitSheet, formGrid, sum } from "./common.js";
import { calibriLines } from "../calibri.js";

/* 40A · Request letter for export of goods (Post Shipment Reports, V-7.14.0)
   — the bank's own form for sending the export documents on collection and
   having the bill regularised, as the CA keeps it (Docs/Jaikvin Process/LUT/
   Request letter_Export of Goods_6012.xlsx). It stands beside the BRC
   submission letter (40), which it does not replace.

   Everything that changes from one invoice to the next is filled from it: the
   invoice and its date, the dollars, the buyer and his country, the shipping
   bill, the date it sailed (the BL's, or the AWB's by air) and the port it was
   cleared at. The bank's standing terms are printed as they stand. Laid out
   on eight even columns, on the paper and in the type of the regularisation
   letter (40), so the two print alike. */

const COLS = 8;
const TOTAL = EBR_W.reduce((a, b) => a + b, 0);
export const RQ_W = Array.from({ length: COLS }, () => Math.round((TOTAL / COLS) * 1e6) / 1e6);

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const isoOf = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || "").slice(0, 10));
// "2026-11-30" → "30-NOV-2026", the form's DD-MMM-YYYY.
const dMonY = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoOf(d));
  return m ? `${m[3]}-${MON[Number(m[2]) - 1]}-${m[1]}` : "";
};
// "2026-11-30" → "30-11-2026", as the place-and-date line has it.
const dmyDash = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoOf(d));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};

export const RQ_PURPOSE = "P0102 - REALISATION OF EXPORT BILLS SENT ON COLLECTION";
// The port the goods are cleared at: Nhava Sheva by sea, Mumbai air cargo by air.
export const RQ_PORT = { sea: "INNSA1", air: "INBOM4" };

export const RQ_PACKING_CREDIT = "We hereby confirm that we have not availed any Packing Credit against the related PO/ LC from any Bank and will not avail the same in future.\nWe authorize you to debit our account and recover the loan amount in case of non- realization of export bill.";

export const RQ_FEMA = "OFAC Declaration:\nI/We hereby declare that the above transaction does not involve and is not designed for the purpose of any contravention or evasion of the provision of the OFAC.\n\nFEMA DECLARATION-CUM-UNDERTAKING:\nWe are eligible to export the above mentioned goods under the extant Foreign Trade policy. I / We hereby declare that the above transaction does not involve, and is not designed for the purpose of any contravention or evasion of the provisions of the FEMA 1999 or of any rule, regulation, notification, direction or order made thereunder. I/ We also hereby agree and undertake to give such information/ documents as will reasonably satisfy you about this transaction in terms of the above declaration. I/ We also undertake that if I/ We refuse to comply with any such requirements or make only unsatisfactory compliance therewith, the bank shall refuse in writing to undertake the transaction and shall if it has reason to believe that any contravention /evasion is contemplated by me /us report the matter to Reserve Bank of India. *I / We further declare that the undersigned has/have the authority to give this declaration and undertaking on behalf of the firm/company.\nWe hereby confirm that we have not availed any Packing Credit Against the related PO/ LC from any Bank and will not avail the same in future.";

export const RQ_TERMS = "We further agree to the following terms and conditions:\n*  Upon negotiation / finance of clean documents by the Bank under a confirmed Letter of Credit or payment made by the bank on the due date under a confirmed DC, we will co-operate fully with the Bank and render the Bank all assistance it requires in collection of any outstanding and the enforcement of payment thereof, whether by legal proceedings or otherwise, including the provision of evidence and witnesses, and the execution of further documents required to perfect title to the debt.\n*  The Bank shall have the right of recourse to us under its confirmation in case non payment by the Letter of Credit issuing /confirming bank for any reason.";

export const RQ_DISCLAIMERS = "Disclaimers:\n•  The Bank handling this collection document shall not be held responsible for any act, commission, default suspension, insolvency of the Overseas Buyer and or that of Overseas Bank of the buyer.\n•  The bank handling this collection document shall not be held liable for any delay in receipt of payment, exchange loss, or any other matter with respect to handling of these documents.\n•  We are aware of the Crystallisation process of the Bank and we hereby agree to repay the Rupee Equivalent of the Foreign Currency Bill Amount so arrived at together with interest thereon as per record of the Bank.\n•  We are aware that Export Document backed by Letter of Credit is governed by the Provisions of UCPDC 600 / Non LC Export Document is governed by the Provisions of URC 522 (As applicable)..";

/* A paragraph of the bank's terms, typed in Calibri 11 to both margins: its
   row as deep as the lines it runs to across the form. */
const PARA_PT = 11;
const PARA_LINE = 14.25;
const paraWidth = TOTAL * 7 * 0.75 - 14;
const paraHeight = (text) => calibriLines(text, PARA_PT, paraWidth).length * PARA_LINE + 4;

export function rq40aRows(ctx, today = new Date()) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const rows = L(ctx);
  const air = airOf(ctx);
  const R = (...cells) => ({ cells });
  const H = (h, ...cells) => ({ cells, h });
  const GAP = { cells: [[COLS, "", "-"]] };
  const BOX = 15.75;
  const amount = sum(rows, "fobTotal");
  const shipped = air ? (s.awbDate || s.sbDate) : (s.blDate || s.sbDate);
  const [bankName, ...branch] = String(s.bank || "HDFC BANK LTD, GHATKOPAR EAST BRANCH").split(",").map((x) => x.trim()).filter(Boolean);
  const field = (k, v) => H(BOX, [3, k, "lrtb w"], [5, v, "lrtb b"]);
  const pair = (k1, v1, k2, v2) => H(BOX, [2, k1, "lrtb w"], [2, v1, "lrtb b"], [2, k2, "lrtb w"], [2, v2, "lrtb b"]);
  const para = (t, spec = "- j w") => H(paraHeight(t), [COLS, t, spec]);
  const NA = "NA";

  return [
    H(30, [COLS, "REQUEST LETTER FOR EXPORT OF GOODS (COLLECTION/DISCOUNTING & REGULARISATION)", "lrtb b c w"]),
    GAP,
    R([5, "To,", "-"], [1, "Date:", "- r"], [2, dMonY(today), "- b"]),
    R([COLS, (bankName || "").toUpperCase(), "- b"]),
    R([COLS, branch.join(", ").toUpperCase(), "- b"]),
    R([COLS, "MUMBAI", "- b"]),
    GAP,
    field("Account no to be credited.:", EBR_ACCOUNT),
    field("Purpose Code & Details:", RQ_PURPOSE),
    field("Exchange Rate/ Forward Contract details if any", NA),
    field("Date of Export/ Expected date of Service of Advance:", dMonY(shipped)),
    field("Country of Dispatch:", "INDIA"),
    field("Country of Destination:", String(b.country || "").toUpperCase()),
    H(BOX, [3, "Invoice No:", "lrtb"], [2, ctx.inv.invoiceNo || "", "lrtb b"], [1, "Dated", "lrtb"], [2, dMonY(ctx.inv.date), "lrtb b"]),
    field("Type of Export (Select from List)", "REGULAR"),
    field("Date of Export/ Sale (For Warehouse)/ Completion (For Project Export)", dMonY(shipped)),
    GAP,
    R([COLS, "Please find enclosed Export Documents under Collection / Letter of Credit:", "- b"]),
    pair("Letter of Credit No:", NA, "Dated:", NA),
    pair("Letter of Credit Amount:", NA, "Issuing Bank:", NA),
    pair("Currency and Amount:", `${b.curr || "USD"} ${amount.toFixed(2)}`, "Tenor:", String(s.payment || "D.P.SIGHT DRAFT").toUpperCase()),
    H(BOX, [2, "Drawee / Buyer:", "lrtb"], [6, `MESSRS ${String(b.name || "").toUpperCase()}`, "lrtb b"]),
    field("Documents to be delivered against", NA),
    GAP,
    R([COLS, "Please utilize the below Forward Contract for disbursal:", "- b"]),
    H(27, [2, "Forward Cover No & Date", "lrtb b c w"], [2, "Forward Cover Rate", "lrtb b c w"],
      [2, "Amount to be utilized for this transaction.", "lrtb b c w"], [2, "Due Date of the Contract", "lrtb b c w"]),
    H(BOX, [2, NA, "lrtb c"], [2, NA, "lrtb c"], [2, NA, "lrtb c"], [2, NA, "lrtb c"]),
    GAP,
    R([COLS, "Number of documents submitted in ONE set for Collection or as per LC Terms or Regularisation", "- b"]),
    H(38, ...["Documents", "Drafts", "Invoice", "Transport Doc. (B/L /AWB/ LR)", "Packing List", "Insurance", "Certificate of Origin", "Others"]
      .map((t) => [1, t, "lrtb b c w"])),
    H(BOX, [1, "Original", "lrtb b"], ...[NA, "1", "1", NA, NA, NA, "1"].map((t) => [1, t, "lrtb c"])),
    H(BOX, [1, "Duplicate", "lrtb b"], ...Array.from({ length: 7 }, () => [1, NA, "lrtb c"])),
    GAP,
    R([COLS, "We hereby request bank to discount the bill by way of Earmarking/Using Interchangeability of available Limit", "-"]),
    R([COLS, "NOT APPLICABLE", "- b"]),
    R([COLS, "We request you to send the documents on approval basis with discrepancies.", "-"]),
    R([COLS, "Please forward the documents in one lot by courier at our cost, risk and responsibility to below address", "-"]),
    R([COLS, "NOT APPLICABLE", "- b"]),
    R([2, "Bank Swift Code:", "-"], [2, "", "b"], [4, "(Mandatory in case the documents are being sent to a bank)", "-"]),
    GAP,
    H(27, [2, "GR / Shipping Bill / Softex No", "lrtb b c w"], [2, "Date", "lrtb b c w"], [1, "Port Code", "lrtb b c w"],
      [1, "AD Code", "lrtb b c w"], [2, "Shipment Date", "lrtb b c w"]),
    H(BOX, [2, s.sbNo || "", "lrtb c"], [2, dMonY(s.sbDate), "lrtb c"], [1, air ? RQ_PORT.air : RQ_PORT.sea, "lrtb c"],
      [1, EBR_AD_CODE, "lrtb c"], [2, dMonY(shipped), "lrtb c"]),
    GAP,
    H(BOX, [4, "Debit all processing charges from account no:", "-"], [4, EBR_ACCOUNT, "lrtb b c"]),
    GAP,
    R([COLS, `In case of any queries please contact us on Tel. No ${E.tel || ""} or email us at ${E.email || ""}`, "-"]),
    GAP,
    para(RQ_PACKING_CREDIT),
    GAP,
    H(27, [3, "PROCEEDS DISPOSAL INSTRUCTIONS:", "- b"], [5, "Upon realization of funds, please credit proceeds to (Please tick any one).", "- w"]),
    H(BOX, [1, "X", "lrtb b c"], [7, `100% to be converted and credited to Current account / CC Account : ${EBR_ACCOUNT}`, "-"]),
    H(27, [1, "", "lrtb"], [7, "______ % to be credited to EEFC account no. ______________ and balance to be converted and credited to Current account / CC Account no ______________", "- w"]),
    H(BOX, [1, "", "lrtb"], [7, "PCFC / EPC to be adjusted (PCFC/EPC no ______________ )", "-"]),
    GAP,
    para(RQ_FEMA),
    para(RQ_TERMS),
    R([COLS, "We are eligible to export the above mentioned goods under the current Foreign Trade policy in place,", "-"]),
    R([3, "Our Importer Exporter Code is:", "-"], [5, E.iec || "", "- b"]),
    GAP,
    para(RQ_DISCLAIMERS),
    H(27, [1, "Remark", "- b"],
      [7, `Please note the documents are submitted after 21 days from the GR/Shipping Bill date as ${EBR_DELAY_REASON} (reason for delay in submitting the documents).`, "- w"]),
    GAP, GAP, GAP,
    R([4, "_______________________________________", "-"]),
    R([4, "AUTHORISED SIGNATORY", "- b"]),
    R([4, "(Signature as per Bank record with company seal)", "-"]),
    R([4, "PLACE : MUMBAI", "-"]),
    R([4, `DATE   : ${dmyDash(today)}`, "-"]),
  ];
}

export function rq40aSheet(ctx, name = "Request Letter") {
  const G = formGrid(COLS);
  rq40aRows(ctx).forEach((r) => G.row(r.cells.map(([span, v, spec]) => [span, { v, s: ebrStyle(spec) }]), r.h));
  return fitSheet({
    name,
    rows: G.rows,
    merges: G.merges,
    heights: G.heights,
    widths: RQ_W,
    defaultRowHeight: 12.75,
    colStyle: { font: "ref", border: false },
    // A4 portrait, one page across, running on down as their form does.
    page: {
      paper: 9, orientation: "portrait", fit: true, fitW: 1, fitH: 0,
      margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0, footer: 0 },
    },
  }, { widen: false });
}

export function requestLetterHtml(ctx) {
  const colg = RQ_W.map((x) => `<col style="width:${((x / TOTAL) * 100).toFixed(3)}%">`).join("");
  const line = (r) => {
    const h = r.h ? ` style="height:calc(var(--ebrpt) * ${r.h})"` : "";
    return `<tr${h}>${r.cells.map(([span, v, spec]) => {
      const cls = ebrClass(spec);
      return `<td${cls ? ` class="${cls}"` : ""}${span > 1 ? ` colspan="${span}"` : ""}>${esc(v) || "&nbsp;"}</td>`;
    }).join("")}</tr>`;
  };
  // On the regularisation letter's page (.ebrpg / .ebr, download.js).
  return `<div class="ebrpg"><div class="ebr"><table><colgroup>${colg}</colgroup>${rq40aRows(ctx).map(line).join("")}</table></div></div>`;
}

export const B_40A = (ctx) => ({
  name: "Export_Request_Letter",
  html: requestLetterHtml(ctx),
  sheet: rq40aSheet(ctx),
  page: "portrait",
});
