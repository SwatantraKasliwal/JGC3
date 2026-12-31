import { AlertTriangle, RefreshCw } from "lucide-react";
import { Btn, Mono, Note, XScroll } from "../../components/ui/index.jsx";
import { dmyNum } from "../../lib/format.js";
import { basisLabel, sameFig } from "../../lib/prices.js";

/* An invoice takes the price of the orders its boxes clear. When the price
   list in force on its date says something else — a list changed after the
   order was placed — the lines are shown here, old against new, so neither
   price is ever printed unseen (V-7.18.5). */
const fig = (sign, v, mode) => `${sign}${(Number(v) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${basisLabel(mode)}`;

function Move({ sign, a, b, k, m }) {
  const same = sameFig(a[k], b[k]) && a[m] === b[m];
  return same ? <span style={{ color: "var(--faint)" }}>{fig(sign, a[k], a[m])}</span>
    : <span>{fig(sign, a[k], a[m])} → <b style={{ color: "var(--ink)" }}>{fig(sign, b[k], b[m])}</b></span>;
}

export function PriceMoves({ rows, from }) {
  return (
    <XScroll className="tbl-wrap" deps={[rows.length]}>
      <table className="tbl price-moves">
        <thead><tr><th>Item</th><th className="r">Boxes</th><th className="r">Purchase ₹: {from} → price list</th><th className="r">FOB $: {from} → price list</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.item_id}>
              <td><Mono>{r.gd}</Mono></td><td className="r">{r.boxes}</td>
              <td className="r"><Move sign="₹" a={r.order} b={r.list} k="unit_value" m="value_mode" /></td>
              <td className="r"><Move sign="$" a={r.order} b={r.list} k="unit_fob100" m="fob_mode" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </XScroll>
  );
}

/* Record packing: the choice has to be made; nothing is assumed. */
export default function PriceChoice({ query, date, value, onChange }) {
  if (query.isError) {
    return (
      <Note tone="amber" icon={AlertTriangle}>
        Could not check these prices against the price list.{" "}
        <Btn size="sm" variant="ghost" onClick={() => query.refetch()}>Try again</Btn>
      </Note>
    );
  }
  const rows = query.data?.rows || [];
  if (!rows.length) return null;
  const opt = (v, title, text) => (
    <label className="row" style={{ gap: 9, flexWrap: "nowrap", alignItems: "flex-start", cursor: "pointer", marginTop: 8 }}>
      <input type="radio" name="price-basis" checked={value === v} onChange={() => onChange(v)}
        style={{ width: 15, height: 15, accentColor: "var(--teal)", marginTop: 2, flexShrink: 0 }} />
      <span><b>{title}</b> <span style={{ color: "var(--muted)" }}>{text}</span></span>
    </label>
  );
  return (
    <div className="stack-sm">
      <Note tone="amber" icon={value ? RefreshCw : AlertTriangle}>
        <b>{rows.length} item{rows.length === 1 ? " is" : "s are"} priced differently on the price list in force on {dmyNum(date)}.</b>{" "}
        The orders were placed at the earlier price. Choose the price this invoice takes.
        {opt("list", `Price list in force on ${dmyNum(date)}`, "— every line on this invoice takes it.")}
        {opt("order", "Price on the purchase orders", "— as agreed when each order was placed.")}
      </Note>
      <PriceMoves rows={rows} from="order" />
    </div>
  );
}
