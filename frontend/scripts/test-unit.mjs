/* Unit tests for the browser's own figures — no server, no browser.

     npm run test:unit
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chosenFor, eligiblePos, fillOldest, forget, fromLines, leftAfter, pickForAll, placeRow, placement, toPins, togglePick, typeCell,
} from "../src/lib/poAlloc.js";
import { portsFor } from "../src/lib/ports.js";

const leg = (po, date, open) => ({ po, date, buyer_id: "b", open });
/* The brief: PO1 and PO2 hold what was entered; PO3 and PO4 do not. */
const OPEN = {
  i1: [leg("PO1", "2026-01-10", 20), leg("PO2", "2026-02-10", 30)],
  i2: [leg("PO1", "2026-01-10", 20), leg("PO2", "2026-02-10", 30)],
  i3: [leg("PO1", "2026-01-10", 20)],
  i4: [leg("PO2", "2026-02-10", 30)],
  i5: [],
};
const rows = (o) => Object.entries(o).map(([item_id, boxes]) => ({ item_id, boxes }));

test("only the orders holding an entered item are offered", () => {
  const pos = eligiblePos(rows({ i1: 5, i3: 2 }), OPEN);
  assert.deepEqual(pos.map((p) => p.po), ["PO1", "PO2"]);
  assert.equal(pos[0].items, 2);
  assert.equal(pos[0].boxes, 40);
  assert.equal(pos[1].items, 1);
});

test("an order holding only items not entered is not offered", () => {
  assert.deepEqual(eligiblePos(rows({ i3: 2 }), OPEN).map((p) => p.po), ["PO1"]);
  assert.deepEqual(eligiblePos(rows({ i5: 2 }), OPEN), []);
  assert.deepEqual(eligiblePos(rows({ i1: 2 }), undefined), []);
});

test("offered oldest first, whichever item came first", () => {
  assert.deepEqual(eligiblePos(rows({ i4: 1, i3: 1 }), OPEN).map((p) => p.po), ["PO1", "PO2"]);
});

/* An item three orders hold, the numbers as they really are — all digits. */
const THREE = [leg("2036048", "2026-01-10", 20), leg("2035525", "2026-02-10", 30), leg("2036486", "2026-03-10", 50)];
const NONE = { picks: {}, manual: {} };

test("the brief: i1 is on p1, p2 and p3; choosing p2 takes it off p2 and nothing else", () => {
  const open = { i1: [leg("p1", "2026-01-10", 20), leg("p2", "2026-02-10", 30), leg("p3", "2026-03-10", 40)], i2: [leg("p1", "2026-01-10", 9), leg("p3", "2026-03-10", 9)] };
  const c = togglePick(NONE, "i1", "p2");
  const p = placement(rows({ i1: 25 }), open, c.picks, c.manual);
  assert.deepEqual(toPins(p.byItem.i1), [{ po: "p2", boxes: 25 }]);
  assert.equal(p.ok, true);
  assert.deepEqual(leftAfter(open.i1, p.byItem.i1).map((o) => [o.po, o.left]), [["p1", 20], ["p2", 5], ["p3", 40]]);
});

test("each item's choice is its own: one item's order never moves another's", () => {
  let c = togglePick(NONE, "i1", "PO2");
  c = togglePick(c, "i2", "PO1");
  const p = placement(rows({ i1: 5, i2: 6 }), OPEN, c.picks, c.manual);
  assert.deepEqual(toPins(p.byItem.i1), [{ po: "PO2", boxes: 5 }]);
  assert.deepEqual(toPins(p.byItem.i2), [{ po: "PO1", boxes: 6 }]);
  const off = togglePick(c, "i1", "PO2");
  assert.deepEqual(off.picks.i2, ["PO1"]);
  assert.equal(placement(rows({ i1: 5, i2: 6 }), OPEN, off.picks, off.manual).short, 5);
});

test("orders fill in the order they are chosen, not by age or by number", () => {
  const p = placeRow({ boxes: 60 }, THREE, ["2036486", "2036048", "2035525"]);
  assert.deepEqual(p.legs, [{ po: "2036486", boxes: 50 }, { po: "2036048", boxes: 10 }]);
  assert.equal(p.cells["2035525"], 0);                       // chosen, not reached
  assert.equal(p.short, 0);
  assert.deepEqual(toPins(p), [{ po: "2036486", boxes: 50 }, { po: "2036048", boxes: 10 }]);
});

test("choosing a second order leaves what the first already took", () => {
  const one = placeRow({ boxes: 35 }, THREE, ["2035525"]);
  assert.deepEqual([one.cells["2035525"], one.short], [30, 5]);
  const two = placeRow({ boxes: 35 }, THREE, ["2035525", "2036048"]);   // the older order, chosen second
  assert.deepEqual([two.cells["2035525"], two.cells["2036048"], two.short], [30, 5, 0]);
});

test("an order not chosen takes nothing", () => {
  assert.deepEqual(placeRow({ boxes: 25 }, OPEN.i1, ["PO2"]).cells, { PO2: 25 });
  assert.equal(placeRow({ boxes: 25 }, OPEN.i1, []).short, 25);
  assert.equal(placeRow({ boxes: 25 }, OPEN.i1, undefined).short, 25);
});

test("an order that does not hold the item, or is named twice, is ignored", () => {
  assert.deepEqual(chosenFor(OPEN.i1, ["PO9", "PO2", "PO2"]), ["PO2"]);
  assert.equal(placeRow({ boxes: 5 }, OPEN.i1, ["PO9"]).short, 5);
});

test("an item one order holds needs no choosing, and cannot be split", () => {
  const p = placeRow({ boxes: 7 }, OPEN.i3, []);
  assert.deepEqual(p.legs, [{ po: "PO1", boxes: 7 }]);
  assert.equal(p.short, 0);
  assert.deepEqual(placeRow({ boxes: 7 }, OPEN.i3, [], { PO1: 2 }).legs, [{ po: "PO1", boxes: 7 }]);
  const over = placeRow({ boxes: 27 }, OPEN.i3, []);
  assert.deepEqual([over.placed, over.spare, over.short], [20, 7, 0]);
});

test("the chosen orders running out leaves boxes short", () => {
  const p = placeRow({ boxes: 25 }, OPEN.i1, ["PO1"]);
  assert.deepEqual(p.cells, { PO1: 20 });
  assert.equal(p.short, 5);
});

test("boxes beyond every order are spare, not short", () => {
  const p = placeRow({ boxes: 60 }, OPEN.i1, ["PO1", "PO2"]);
  assert.equal(p.required, 50);
  assert.equal(p.spare, 10);
  assert.equal(p.short, 0);
  const none = placeRow({ boxes: 4 }, OPEN.i5, []);
  assert.equal(none.spare, 4);
  assert.equal(none.short, 0);
});

test("a hand split is kept, capped at what the order holds", () => {
  const p = placeRow({ boxes: 25 }, OPEN.i1, ["PO1", "PO2"], { PO1: 99, PO2: 5 });
  assert.deepEqual(p.cells, { PO1: 20, PO2: 5 });
  const q = placeRow({ boxes: 25 }, OPEN.i1, ["PO1", "PO2"], { PO1: 5, PO2: 5 });
  assert.equal(q.short, 15);
});

test("a hand split overshooting reads as negative short", () => {
  assert.equal(placeRow({ boxes: 10 }, OPEN.i1, ["PO1", "PO2"], { PO1: 8, PO2: 8 }).short, -6);
});

test("a hand split on an order not chosen does not count", () => {
  assert.deepEqual(placeRow({ boxes: 5 }, OPEN.i1, ["PO2"], { PO1: 5 }).legs, []);
});

test("retyping one figure keeps the others as they read, capped at what is open", () => {
  let c = { picks: { i1: ["PO1", "PO2"] }, manual: {} };
  const placed = placeRow({ boxes: 25 }, OPEN.i1, c.picks.i1);
  c = typeCell(c, "i1", placed, "PO1", "12", 20);
  assert.deepEqual(c.manual.i1, { PO1: 12, PO2: 5 });
  c = typeCell(c, "i1", placeRow({ boxes: 25 }, OPEN.i1, c.picks.i1, c.manual.i1), "PO2", "9999", 30);
  assert.deepEqual(c.manual.i1, { PO1: 12, PO2: 30 });
  c = typeCell(c, "i1", placeRow({ boxes: 25 }, OPEN.i1, c.picks.i1, c.manual.i1), "PO2", "", 30);
  assert.equal(c.manual.i1.PO2, 0);
});

test("choosing or letting go of an order fills that item afresh, and only that item", () => {
  const c = { picks: { i1: ["PO1", "PO2"], i2: ["PO1"] }, manual: { i1: { PO1: 1, PO2: 2 }, i2: { PO1: 3 } } };
  const t = togglePick(c, "i1", "PO2");
  assert.deepEqual(t.picks.i1, ["PO1"]);
  assert.equal(t.manual.i1, undefined);
  assert.deepEqual(t.manual.i2, { PO1: 3 });
  assert.deepEqual(c.picks.i1, ["PO1", "PO2"], "the state it was given is not changed under it");
});

test("the rest, oldest first, follows what was chosen", () => {
  const open = { x: THREE };
  let c = togglePick(NONE, "x", "2036486");
  c = fillOldest(c, "x", open.x, 75);
  assert.deepEqual(toPins(placeRow({ boxes: 75 }, THREE, c.picks.x, c.manual.x)),
    [{ po: "2036486", boxes: 50 }, { po: "2036048", boxes: 20 }, { po: "2035525", boxes: 5 }]);
  const fresh = fillOldest(NONE, "x", open.x, 75);
  assert.deepEqual(toPins(placeRow({ boxes: 75 }, THREE, fresh.picks.x, fresh.manual.x)),
    [{ po: "2036048", boxes: 20 }, { po: "2035525", boxes: 30 }, { po: "2036486", boxes: 25 }]);
  // Enough already: nothing is added.
  assert.deepEqual(fillOldest({ picks: { x: ["2036486"] }, manual: {} }, "x", open.x, 10).picks.x, ["2036486"]);
});

test("the rest, oldest first, keeps what was typed by hand", () => {
  const c = fillOldest({ picks: { x: ["2036486"] }, manual: { x: { "2036486": 7 } } }, "x", THREE, 30);
  const p = placeRow({ boxes: 30 }, THREE, c.picks.x, c.manual.x);
  assert.deepEqual(p.cells, { "2036486": 7, "2036048": 20, "2035525": 3 });
  assert.equal(p.short, 0);
});

test("filling never asks an order for more than it holds, nor places more than was packed", () => {
  for (let boxes = 0; boxes <= 130; boxes += 7) {
    for (const start of [[], ["2036486"], ["2035525", "2036048"]]) {
      for (const hand of [undefined, { "2036486": 3 }, { "2035525": 99, "2036048": 1 }]) {
        const c = fillOldest({ picks: { x: start }, manual: hand ? { x: hand } : {} }, "x", THREE, boxes);
        const p = placeRow({ boxes }, THREE, c.picks.x, c.manual.x);
        assert.equal(p.placed, Math.min(boxes, 100), `${boxes} ${start} ${JSON.stringify(hand)}`);
        p.legs.forEach((l) => assert.ok(l.boxes <= THREE.find((o) => o.po === l.po).open));
      }
    }
  }
});

test("filling with nothing known, or nothing open, changes nothing that matters", () => {
  assert.deepEqual(fillOldest(NONE, "x", undefined, 10).picks.x, []);
  assert.deepEqual(fillOldest(NONE, "x", [], 10).picks.x, []);
});

test("one order for every item it holds; the others keep theirs", () => {
  const r = rows({ i1: 5, i3: 2, i4: 3 });
  const c = pickForAll({ picks: { i1: ["PO1"], i3: ["PO1"] }, manual: { i1: { PO1: 2 }, i3: { PO1: 1 } } }, r, OPEN, "PO2");
  assert.deepEqual(c.picks, { i1: ["PO2"], i3: ["PO1"], i4: ["PO2"] });
  assert.deepEqual(c.manual, { i3: { PO1: 1 } });
  assert.equal(placement(r, OPEN, c.picks, {}).ok, true);
});

test("new boxes drop the split but keep the orders; an item taken off drops both", () => {
  const c = { picks: { i1: ["PO2"], i2: ["PO1"] }, manual: { i1: { PO2: 4 }, i2: { PO1: 1 } } };
  assert.deepEqual(forget(c, ["i1"]), { picks: c.picks, manual: { i2: { PO1: 1 } } });
  assert.deepEqual(forget(c, ["i1"], true), { picks: { i2: ["PO1"] }, manual: { i2: { PO1: 1 } } });
});

test("nonsense in a box reads as nothing", () => {
  assert.deepEqual(placeRow({ boxes: "x" }, OPEN.i1, ["PO1"]).legs, []);
  assert.deepEqual(placeRow({ boxes: 5 }, OPEN.i1, ["PO1"], { PO1: "x" }).legs, []);
  assert.deepEqual(placeRow({ boxes: -5 }, OPEN.i1, ["PO1"]).legs, []);
  assert.deepEqual(placeRow({ boxes: 2.9 }, OPEN.i1, ["PO1"]).legs, [{ po: "PO1", boxes: 2 }]);
  assert.deepEqual(placeRow({ boxes: 5 }, [leg("A", "d", "x"), leg("B", "d", 3)], ["A", "B"]).legs, [{ po: "B", boxes: 3 }]);
});

test("placement is ok only when everything sits on an order", () => {
  const r = rows({ i1: 25, i2: 2 });
  assert.equal(placement(r, OPEN, {}, {}).ok, false);
  assert.equal(placement(r, OPEN, {}, {}).short, 27);
  assert.equal(placement(r, OPEN, { i1: ["PO2"] }, {}).short, 2);
  assert.equal(placement(r, OPEN, { i1: ["PO1", "PO2"], i2: ["PO2"] }, {}).ok, true);
});

test("placement is not ok until the orders are known", () => {
  assert.equal(placement(rows({ i1: 5 }), undefined, { i1: ["PO1"] }, {}).ok, false);
  assert.equal(placement(rows({ unasked: 5 }), OPEN, { unasked: ["PO1"] }, {}).ok, false);
  assert.equal(placement(rows({ unasked: 5 }), OPEN, {}, {}).known, false);
});

test("an item not answered for yet is not called beyond what is on order", () => {
  const p = placeRow({ boxes: 5 }, undefined, ["PO1"]);
  assert.equal(p.spare, 0);
  assert.equal(p.known, false);
});

test("an item no order holds does not block the save", () => {
  const p = placement(rows({ i5: 5 }), OPEN, {}, {});
  assert.equal(p.ok, true);
  assert.equal(p.spare, 5);
});

test("overshoot blocks the save", () => {
  const p = placement(rows({ i1: 5 }), OPEN, { i1: ["PO1"] }, { i1: { PO1: 9 } });
  assert.equal(p.over, 4);
  assert.equal(p.ok, false);
});

test("what is stored drops the empties", () => {
  assert.deepEqual(toPins(placeRow({ boxes: 5 }, OPEN.i1, ["PO1", "PO2"])), [{ po: "PO1", boxes: 5 }]);
  assert.deepEqual(toPins(undefined), []);
});

test("a saved invoice opens as it was saved, orders in the order they were chosen", () => {
  const { picks, manual } = fromLines([
    { item_id: "i1", po_alloc: [{ po: "PO2", boxes: 5 }, { po: "PO1", boxes: 1 }] },
    { item_id: "i2", po_alloc: null },
    { item_id: "i3", po_alloc: [{ po: "PO1", boxes: 4 }] },
  ]);
  assert.deepEqual(picks, { i1: ["PO2", "PO1"], i3: ["PO1"] });
  assert.deepEqual(manual, { i1: { PO2: 5, PO1: 1 }, i3: { PO1: 4 } });
  assert.deepEqual(toPins(placeRow({ boxes: 6 }, OPEN.i1, picks.i1, manual.i1)), [{ po: "PO2", boxes: 5 }, { po: "PO1", boxes: 1 }]);
  assert.deepEqual(fromLines(undefined), { picks: {}, manual: {} });
});

test("editing a saved line: new boxes follow the orders it was on, in the same order", () => {
  let c = fromLines([{ item_id: "x", po_alloc: [{ po: "2036486", boxes: 4 }, { po: "2036048", boxes: 6 }] }]);
  c = forget(c, ["x"]);
  assert.deepEqual(toPins(placeRow({ boxes: 55 }, THREE, c.picks.x, c.manual.x)), [{ po: "2036486", boxes: 50 }, { po: "2036048", boxes: 5 }]);
});

test("every port on the list is offered, the buyer's own first", () => {
  const list = { ports_ship_to: ["A", "B", "NEW"] };
  assert.deepEqual(portsFor({ ports: ["B"] }, list), ["B", "A", "NEW"]);   // the reported bug: NEW was hidden
});

test("no buyer, or a buyer with no ports, is offered the whole list", () => {
  const list = { ports_ship_to: ["A", "B"] };
  assert.deepEqual(portsFor(undefined, list), ["A", "B"]);
  assert.deepEqual(portsFor({ ports: [] }, list), ["A", "B"]);
  assert.deepEqual(portsFor({ ports: ["A"] }, undefined), []);
});

test("a port removed from the list is not offered, even if a buyer holds it", () => {
  assert.deepEqual(portsFor({ ports: ["GONE", "A"] }, { ports_ship_to: ["A"] }), ["A"]);
});

/* ---- mode of transport (V-7.5.0) ------------------------------------------ */
import {
  shipMode, entryModes, listFor, unconfirmed, containerDone, shipStepDone, shipComplete,
  docsForMode, docInMode, carriageRef, flightLegs, MODE_CHECKLIST, SEA_ONLY_DOCS, AIR_ONLY_DOCS,
  docForLut, LUT_ONLY_DOCS, lutYes,
} from "../src/lib/modes.js";

const OPTS = {
  ports_loading: ["NHAVA SHEVA", "SAHAR AIR CARGO", "PETRAPOLE", "OLD PORT"],
  ports_ship_to: ["FREMANTLE", "PERTH"],
  terms_delivery: ["FOB MUMBAI", "CFR PERTH"],
  terms_payment: ["D.P.SIGHT DRAFT"],
  modes: {
    ports_loading: { "NHAVA SHEVA": ["water"], "SAHAR AIR CARGO": ["air"], PETRAPOLE: ["land"] },
    ports_ship_to: { FREMANTLE: ["water"], PERTH: ["water", "air"] },
    terms_delivery: { "FOB MUMBAI": ["water", "air"], "CFR PERTH": ["air"] },
  },
};

test("an invoice with no mode, or a stray one, is a sea shipment", () => {
  assert.equal(shipMode(undefined), "water");
  assert.equal(shipMode({}), "water");
  assert.equal(shipMode({ mode: "AIR" }), "air");
  assert.equal(shipMode({ mode: "rocket" }), "water");
  assert.equal(shipMode({ mode: "land" }), "land");
});

test("each mode is offered only the ports ticked for it", () => {
  assert.deepEqual(listFor(OPTS, "ports_loading", "air"), ["SAHAR AIR CARGO"]);
  assert.deepEqual(listFor(OPTS, "ports_loading", "land"), ["PETRAPOLE"]);
  assert.deepEqual(listFor(OPTS, "ports_ship_to", "air"), ["PERTH"]);
  assert.deepEqual(listFor(OPTS, "terms_delivery", "air"), ["FOB MUMBAI", "CFR PERTH"]);
});

test("an entry saved before modes existed counts as sea, and is flagged", () => {
  assert.deepEqual(entryModes(OPTS, "ports_loading", "OLD PORT"), ["water"]);
  assert.ok(listFor(OPTS, "ports_loading", "water").includes("OLD PORT"));
  assert.ok(!listFor(OPTS, "ports_loading", "air").includes("OLD PORT"));
  assert.deepEqual(unconfirmed(OPTS, "ports_loading"), ["OLD PORT"]);
  assert.deepEqual(unconfirmed(OPTS, "terms_payment"), []);
});

test("a list without modes is offered whole whatever the mode", () => {
  assert.deepEqual(listFor(OPTS, "terms_payment", "air"), ["D.P.SIGHT DRAFT"]);
  assert.deepEqual(listFor({}, "ports_loading", "air"), []);
});

test("sea step 2 needs container and seal; air step 2 needs both airports", () => {
  assert.equal(containerDone({ container: "C", seal: "S" }), true);
  assert.equal(containerDone({ container: "C" }), false);
  assert.equal(containerDone({ mode: "air", container: "C", seal: "S" }), false);
  assert.equal(containerDone({ mode: "air", pol: "SAHAR", pod: "PERTH" }), true);
  assert.equal(containerDone({ mode: "air", pol: "SAHAR" }), false);
  assert.equal(containerDone({}, { container: true }), true);
});

test("sea step 3 needs the BL; air step 3 needs the AWB, airline and a flight", () => {
  assert.equal(shipStepDone({ blNo: "B", blDate: "2026-01-01", vessel: "V" }), true);
  const air = { mode: "air", awbNo: "232-1", awbDate: "2026-11-09", airline: "MH" };
  assert.equal(shipStepDone(air), false);
  assert.equal(shipStepDone({ ...air, flights: [{ no: " ", date: "" }] }), false);
  assert.equal(shipStepDone({ ...air, flights: [{ no: "MH195", date: "" }] }), true);
  assert.equal(shipStepDone({ mode: "air", blNo: "B", blDate: "2026-01-01", vessel: "V" }), false);
  assert.equal(shipStepDone({}, { ship: true }), true);
});

test("the land rules are the sea rules", () => {
  assert.equal(containerDone({ mode: "land", container: "C", seal: "S" }), true);
  assert.equal(shipStepDone({ mode: "land", blNo: "B", blDate: "d", vessel: "V" }), true);
});

test("complete shipment details follow the mode", () => {
  assert.equal(shipComplete({ blNo: "B", vessel: "V", container: "C", pod: "P" }), true);
  assert.equal(shipComplete({ mode: "air", awbNo: "1", airline: "MH", flights: [{ no: "MH1" }], pod: "PERTH" }), true);
  assert.equal(shipComplete({ mode: "air", awbNo: "1", airline: "MH", pod: "PERTH" }), false);
});

test("the papers offered follow the mode", () => {
  const all = ["14", "16", "16A", "18", "24", "26", "26A", "27", "34"];
  // By air only the client's air set (Docs/JG_Air_Docs) — no RoDTEP (16), no container papers.
  assert.deepEqual(docsForMode(all, "air"), ["14", "16A", "18", "26A"]);
  // The costing (35) is no paper that travels with the goods — every mode has it (V-7.11.0).
  assert.deepEqual(docsForMode(["7", "8", "20", "22", "29", "32", "35"], "air"), ["35"]);
  assert.equal(docInMode("35", "water"), true);
  MODE_CHECKLIST.air.generated.forEach((no) => assert.equal(docInMode(no, "air"), true, no));
  assert.deepEqual(docsForMode(all, "water"), ["14", "16", "18", "24", "26", "27", "34"]);
  assert.deepEqual(docsForMode(all, "land"), docsForMode(all, "water"));
  SEA_ONLY_DOCS.forEach((no) => assert.equal(docInMode(no, "air"), false));
  AIR_ONLY_DOCS.forEach((no) => assert.equal(docInMode(no, "water"), false));
});

test("the LUT's own letters are offered only for an invoice under LUT (V-7.16.0)", () => {
  assert.deepEqual(LUT_ONLY_DOCS, ["8A", "8B", "8C", "30A"]);
  LUT_ONLY_DOCS.forEach((no) => {
    assert.equal(docForLut(no, { lut: true }), true, no);
    assert.equal(docForLut(no, { lut: "Yes" }), true, no);
    assert.equal(docForLut(no, { lut: false }), false, no);
    assert.equal(docForLut(no, {}), false, no);
    assert.equal(docForLut(no, undefined), false, no);
  });
  // The purchase order, the bank's letter and the rest go either way.
  ["40A", "8", "18", "12"].forEach((no) => assert.equal(docForLut(no, {}), true, no));
  assert.equal(lutYes(true), true);
  assert.equal(lutYes(false), false);
});

test("the air checklist lists no container paper and every air-only paper", () => {
  const g = MODE_CHECKLIST.air.generated;
  SEA_ONLY_DOCS.forEach((no) => assert.ok(!g.includes(no), no));
  AIR_ONLY_DOCS.forEach((no) => assert.ok(g.includes(no), no));
  AIR_ONLY_DOCS.forEach((no) => assert.ok(!MODE_CHECKLIST.water.generated.includes(no), no));
});

test("the consignment is named by its container by sea, its AWB by air", () => {
  assert.equal(carriageRef({ container: "OOCU1" }), "OOCU1");
  assert.equal(carriageRef({ mode: "air", awbNo: "232-1", container: "OOCU1" }), "AWB 232-1");
  assert.equal(carriageRef({ mode: "air" }), "");
  assert.deepEqual(flightLegs({ flights: [{ no: "" }, null, { no: "MH1" }] }), [{ no: "MH1" }]);
  assert.deepEqual(flightLegs({ flights: "junk" }), []);
});

/* ---- the Word copies ------------------------------------------------------ */
import { readZip, xmlErrors } from "./docx-check.mjs";
import { buildDOCX, buildDOCXPacked } from "../src/lib/docx.js";
import { zipBlob, zipBlobPacked, X } from "../src/lib/zip.js";
import { faceOf, gridLines, halfPoints, hexOf, lineOf, perLine, winner } from "../src/lib/htmlDocx.js";
import { wordBlob } from "../src/lib/download.js";

const open = async (blob) => readZip(Buffer.from(await blob.arrayBuffer()));
const bodyOf = async (blob) => (await open(blob))["word/document.xml"].toString("utf8");
const sound = async (blob) => {
  const files = await open(blob);
  const bad = Object.entries(files).filter(([n]) => /\.(xml|rels)$/.test(n)).flatMap(([n, d]) => xmlErrors(d.toString("utf8"), n));
  assert.deepEqual(bad, []);
  return files;
};
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
const edge = { val: "single", sz: 6, color: "000000" };

test("colours: solid, tinted over white, and none", () => {
  assert.equal(hexOf("rgb(11, 44, 77)"), "0B2C4D");
  assert.equal(hexOf("rgba(0, 0, 0, 0)"), "");
  assert.equal(hexOf("rgba(0, 0, 0, 0.5)"), "808080");
  assert.equal(hexOf("rgb(11 44 77 / 50%)"), "8596A6");
  assert.equal(hexOf("transparent"), "");
  assert.equal(hexOf(undefined), "");
});

test("faces: the first a list asks for, generics by a name Word knows", () => {
  assert.equal(faceOf('"Times New Roman", Times, serif'), "Times New Roman");
  assert.equal(faceOf("Centaur, Georgia, serif"), "Centaur");
  assert.equal(faceOf("sans-serif"), "Arial");
  assert.equal(faceOf(""), "Calibri");
});

test("type is measured to the half point and never rounded up past its cell", () => {
  assert.equal(halfPoints(13.3333), 10);      // 10pt
  assert.equal(halfPoints(8.66667), 6.5);     // 6.5pt
  assert.equal(halfPoints(9.2), 6.5);         // 6.9pt
  assert.equal(halfPoints(0.1), 1);
});

test("line heights are said against the face's own single line", () => {
  assert.equal(lineOf("normal", 14, "Calibri"), 240);
  assert.equal(lineOf("17.0898px", 14, "Calibri"), 240);
  assert.ok(lineOf("28px", 14, "Arial") > 400);
  assert.equal(lineOf("2px", 14, "Arial"), 200);     // never so tight the type is cut
  assert.equal(lineOf("500px", 14, "Arial"), 600);
});

test("of two rules on one edge: the wider, then the stronger, then the first", () => {
  const thin = { style: "solid", px: 1, color: "D9D9D9" }, thick = { style: "solid", px: 2, color: "000000" };
  const dbl = { style: "double", px: 1, color: "000000" }, other = { ...thin, color: "000000" };
  assert.equal(winner(thin, thick), thick);
  assert.equal(winner(thin, dbl), dbl);
  assert.equal(winner(thin, other), thin);
  assert.equal(winner(null, other), other);
  assert.equal(winner(null, null), null);
});

test("edges a hair apart are one column line", () => {
  assert.deepEqual(gridLines([0, 100.2, 100, 50, 50.4, 100]), [0, 50, 100]);
  assert.deepEqual(gridLines([]), []);
});

test("a justified paragraph is split at its typed breaks, and only a justified one", () => {
  const p = { kind: "p", align: "both", before: 100, runs: [{ text: "a\nb", bold: true }, { text: "c\n\nd" }] };
  const out = perLine(p);
  assert.deepEqual(out.map((q) => q.runs.map((r) => r.text).join("")), ["a", "bc", "", "d"]);
  assert.deepEqual(out.map((q) => q.before), [100, undefined, undefined, undefined]);
  assert.ok(out[1].runs[0].bold);
  assert.equal(perLine({ align: "", runs: [{ text: "a\nb" }] }).length, 1);
  assert.equal(perLine({ align: "both", runs: [{ image: {} }, { text: "a" }] }).length, 1);
});

test("a document of every kind of block is a sound package", async () => {
  const doc = {
    modern: true,
    sections: [
      { page: { w: 16838, h: 11906, top: 500, bottom: 300, left: 500, right: 500, landscape: true }, font: { name: "Arial", size: 9 }, blocks: [
        { kind: "p", runs: [{ text: "Tab", bold: true, italic: true, underline: true, color: "#8B0000", spacing: 20, scale: 92, vert: "super" }, { tab: true }, { text: "to\nhere" }], tabs: [900, 300, 300], align: "both", before: 100, after: 40, indent: { left: 200 }, keepNext: true, rule: edge },
        { kind: "tbl", grid: [1000, 2000, 500], indent: -20, borders: "none", rows: [
          { header: true, whole: true, height: 300, cells: [{ text: "A", vmerge: "start", edges: { top: edge, right: edge }, shade: "C0C0C0", margins: { left: 30 }, valign: "center" }, ["B", 2]] },
          { fixed: true, height: 80, cells: [{ vmerge: "on", blocks: [] }, { span: 2, blocks: [{ kind: "tbl", grid: [2500], rows: [[["nested"]]] }] }] },
        ] },
        { kind: "tbl", grid: [3500], rows: [[["a second table straight after"]]] },
      ] },
      { page: {}, blocks: [{ kind: "p", text: "closing" }, { kind: "p", runs: [{ image: { data: PNG, cx: 9525, cy: 9525 } }, { image: { data: PNG, cx: 9525, cy: 9525, crop: 0.01, float: { x: 10, y: -10 } } }] }] },
      { page: {}, blocks: [] },
    ],
  };
  const files = await sound(buildDOCX(doc));
  const xml = files["word/document.xml"].toString("utf8");
  assert.equal((xml.match(/<w:sectPr>/g) || []).length, 3);
  assert.match(xml, /w:orient="landscape"/);
  assert.equal(Object.keys(files).filter((n) => n.startsWith("word/media/")).length, 1, "one picture, used twice, is carried once");
  assert.match(files["word/settings.xml"].toString("utf8"), /compatibilityMode/);
  // Compressed, it says the same.
  const packed = await sound(await buildDOCXPacked(doc));
  assert.equal(packed["word/document.xml"].toString("utf8"), xml);
});

test("what is typed cannot break the file", async () => {
  const nasty = 'A&B <b>"x"</b> ]]> \u0000\u0007￾￿ 😀 ₹ “q” \uD800';
  const files = await sound(buildDOCX({ blocks: [{ kind: "p", text: nasty }, { kind: "tbl", grid: [900], rows: [[{ text: nasty, shade: '"><x' }]] }], font: { name: 'Ari"al<' } }));
  assert.match(files["word/document.xml"].toString("utf8"), /A&amp;B &lt;b&gt;/);
  assert.equal(X("a\u0000b￿c"), "abc");
});

test("an empty document and one ending on a table still open", async () => {
  await sound(buildDOCX({}));
  await sound(buildDOCX({ blocks: [{ kind: "tbl", grid: [100], rows: [[["x"]]] }] }));
});

test("a zip survives compression, and stores what cannot be made smaller", async () => {
  const files = [
    { name: "a.xml", data: new TextEncoder().encode("<x>".repeat(5000)) },
    { name: "é₹.txt", data: new TextEncoder().encode("short") },
    { name: "n.bin", data: Uint8Array.from({ length: 4000 }, (_, i) => (i * 7919 * (i ^ 91)) & 255) },
    { name: "empty", data: new Uint8Array(0) },
  ];
  const plain = await open(zipBlob(files, "x/y"));
  const packed = await zipBlobPacked(files, "x/y");
  const back = await open(packed);
  files.forEach((f) => { assert.deepEqual([...back[f.name]], [...f.data]); assert.deepEqual([...plain[f.name]], [...f.data]); });
  assert.ok(packed.size < zipBlob(files, "x/y").size / 2);
});

test("without the browser's compressor the file is stored, not lost", async () => {
  const keep = globalThis.CompressionStream;
  try {
    globalThis.CompressionStream = undefined;
    const back = await open(await zipBlobPacked([{ name: "a", data: new TextEncoder().encode("z".repeat(2000)) }], "x/y"));
    assert.equal(back.a.toString(), "z".repeat(2000));
    globalThis.CompressionStream = class { constructor() { throw new Error("refused"); } };
    assert.equal((await open(await zipBlobPacked([{ name: "a", data: new TextEncoder().encode("z".repeat(2000)) }], "x/y"))).a.length, 2000);
  } finally { globalThis.CompressionStream = keep; }
});

test("nothing to write is nothing, and a typed document needs no layout", async () => {
  assert.equal(await wordBlob([]), null);
  assert.equal(await wordBlob([null, {}]), null);
  const xml = await bodyOf(await wordBlob([{ docx: { blocks: [{ kind: "p", text: "typed" }] }, html: "<p>not this</p>" }]));
  assert.match(xml, /typed/);
  assert.doesNotMatch(xml, /not this/);
});

test("the release notes and every version string agree", async () => {
  const fs = await import("node:fs");
  const { APP_VERSION, RELEASES } = await import("../src/lib/releases.js");
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
  assert.equal(JSON.parse(read("../package.json")).version, APP_VERSION);
  const lock = JSON.parse(read("../package-lock.json"));
  assert.equal(lock.version, APP_VERSION);
  assert.equal(lock.packages[""].version, APP_VERSION);
  assert.ok(read("../../backend/app/main.py").includes(`version="${APP_VERSION}"`));
  assert.equal(RELEASES[0].version, APP_VERSION);
  assert.deepEqual(RELEASES.map((r) => r.version), [...new Set(RELEASES.map((r) => r.version))]);
});

/* ---- what the page is served with ------------------------------------------ */
test("every nginx location that sets a header carries the security headers too", async () => {
  const fs = await import("node:fs");
  const conf = fs.readFileSync(new URL("../nginx.conf", import.meta.url), "utf8").replace(/#.*$/gm, "");
  const inc = "include /etc/nginx/security-headers.conf;";
  const locations = [...conf.matchAll(/location\s+([^{]+)\{([^}]*)\}/g)];
  assert.ok(locations.length >= 4);
  locations.forEach(([, where, body]) => {
    if (/add_header/.test(body)) assert.ok(body.includes(inc), `location ${where.trim()} drops them`);
  });
  assert.ok(conf.slice(0, conf.indexOf("location")).includes(inc), "the server itself");
  assert.match(fs.readFileSync(new URL("../Dockerfile", import.meta.url), "utf8"), /COPY security-headers\.conf \/etc\/nginx\/security-headers\.conf/);
  // The two hosts send the same policy.
  const sent = Object.fromEntries([...fs.readFileSync(new URL("../security-headers.conf", import.meta.url), "utf8").replace(/^#.*$/gm, "")
    .matchAll(/add_header (\S+) "([^"]+)" always;/g)].map((m) => [m[1], m[2]]));
  const vercel = Object.fromEntries(JSON.parse(fs.readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).headers[0].headers.map((h) => [h.key, h.value]));
  ["Content-Security-Policy", "X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy", "Cross-Origin-Opener-Policy"].forEach((k) => assert.equal(sent[k], vercel[k], k));
  assert.match(sent["Content-Security-Policy"], /script-src 'self';/);
});

/* ---- the item sequence: a plain pipe, then its PH twin --------------------- */
const { sortBySequence, pipeLength } = await import("../src/lib/sequence.js");
const seedItems = async () => {
  const fs = await import("node:fs");
  const { items } = JSON.parse(fs.readFileSync(new URL("../../backend/app/data/masters_seed.json", import.meta.url), "utf8"));
  return items.map((x) => ({ ...x, supplier_id: x.supplier_code }));
};
const shuffle = (list) => { let n = 11; return list.map((x) => [(n = (n * 1103515245 + 12345) % 2147483648), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x); };
const suppliersOf = (items) => [...new Set(items.map((x) => x.supplier_code))].map((c) => ({ id: c, code: c, name: c }));

test("25 MM as photographed: the plain pipe leads, its PH pipe follows", () => {
  const want = [["PE2524", "610"], ["PE2524PH", "600"], ["PE2530", "760"], ["PE2530PH", "750"], ["PE2536", "915"], ["PE2536PH", "900"],
    ["PE2548", "1220"], ["PE2548PH", "1200"], ["PE2572", "1800"], ["PE2572PH", "1800"]];
  const items = want.map(([gd, length]) => ({ gd, code: gd, size: "25", length, group: '25 MM (1")', source_sheet: "Oswin" }));
  assert.deepEqual(sortBySequence(shuffle(items)).map((x) => x.gd), want.map((w) => w[0]));
});

test("every bore reads as the client's own sheet does", async () => {
  const items = await seedItems();
  const groups = {};
  sortBySequence(shuffle(items), { suppliers: suppliersOf(items) }).filter((x) => x.source_sheet === "Oswin")
    .forEach((x) => (groups[x.group] ||= []).push(x.source_row));
  assert.equal(Object.keys(groups).length, 10);
  Object.entries(groups).forEach(([g, at]) => assert.deepEqual(at, [...at].sort((a, b) => a - b), g));
});

test("a code that is not a bore and inches goes by the master's length", () => {
  assert.deepEqual(pipeLength({ gd: "PFH-1905", length: "5" }), [5, "PFH1905", 0]);
  assert.deepEqual(pipeLength({ gd: "PEL-153", length: "3000" }), [3000, "PEL-153", 0]);
  assert.equal(pipeLength({ gd: "PE2524", length: "1500" })[0], 1500);
  assert.equal(pipeLength({ gd: "PE2536", length: "" })[0], 900);
  assert.deepEqual(pipeLength({ gd: "pe 2524-ph", length: "600" }), [600, "PE2524", 1]);
  ["nan", "Infinity", "1,220", null, undefined].forEach((length) => assert.ok(Number.isFinite(pipeLength({ gd: "X", length })[0])));
});

test("codes are compared letter by letter, as the server does", () => {
  const items = ["b1", "A-2", "A1", "B1"].map((gd) => ({ gd, code: gd, source_sheet: "Kiran" }));
  assert.deepEqual(sortBySequence(items).map((x) => x.gd), ["A-2", "A1", "B1", "b1"]);
});

/* ---- Groups & order (V-7.12.3) --------------------------------------------- */
const SEQ = await import("../src/lib/sequence.js");
const PGS = await import("../src/lib/productGroups.js");

test("Groups & order: the standard board is the server's", async () => {
  const fs = await import("node:fs");
  const py = fs.readFileSync(new URL("../../backend/app/calc.py", import.meta.url), "utf8");
  const block = py.slice(py.indexOf("DEFAULT_LAYOUT = {"), py.indexOf("MAX_PARTS = 12"));
  Object.values(SEQ.DEFAULT_LAYOUT).forEach((g) => {
    assert.ok(block.includes(`"sort": SORT_${g.sort.toUpperCase()}, "suppliers": ${JSON.stringify(g.suppliers).replace(/,/g, ", ")}`), JSON.stringify(g.suppliers));
    g.parts.forEach((p) => {
      assert.ok(block.includes(`"name": ${JSON.stringify(p.name)}`), p.name);
      if (!p.rest) assert.ok(block.includes(`"words": ${JSON.stringify(p.words).replace(/,/g, ", ")}`), p.words.join());
    });
  });
});

test("Groups & order: the client's master reads pipes BST → M/F, tubes, PP Kiran → Hansa → VP, nylon Hansa → VP", async () => {
  const items = (await seedItems()).map((x) => ({ ...x, product_group: "" }));
  const sups = [{ id: "Oswin", code: "Oswin", name: "Oswin Plastic" }, { id: "hansa", code: "hansa", name: "HANSA PLASTIC" },
    { id: "Kiran", code: "Kiran", name: "Kiran Plastics" }, { id: "VPPlastics", code: "VPPlastics", name: "VP Plastics" }];
  const sorted = SEQ.sortBySequence(shuffle(items), { suppliers: sups });
  const supOf = Object.fromEntries(sups.map((x) => [x.id, x]));
  const kind = sorted.map((x) => SEQ.itemGroup(x, supOf[x.supplier_id]));
  const runs = (list) => list.filter((g, i) => i === 0 || list[i - 1] !== g);
  assert.deepEqual(runs(kind), [PGS.PG_PIPES, PGS.PG_HYDRO, PGS.PG_PP, PGS.PG_NYLON]);
  const pipes = sorted.filter((_, i) => kind[i] === PGS.PG_PIPES);
  const mf = pipes.map((x) => x.gd.startsWith("PMF"));
  assert.deepEqual(mf, [...mf].sort());
  assert.deepEqual(runs(sorted.filter((_, i) => kind[i] === PGS.PG_PP).map((x) => x.supplier_id)), ["Kiran", "hansa", "VPPlastics"]);
  assert.deepEqual(runs(sorted.filter((_, i) => kind[i] === PGS.PG_NYLON).map((x) => x.supplier_id)), ["hansa", "VPPlastics"]);
  const kiran = sorted.filter((x, i) => kind[i] === PGS.PG_PP && x.supplier_id === "Kiran").map((x) => x.gd);
  assert.deepEqual(kiran, [...kiran].sort());
  // Headings: the group, and its sub-group where it has more than one.
  const heads = SEQ.blockHeads(sorted, SEQ.blockOf({ suppliers: sups })).filter(Boolean);
  assert.deepEqual(heads, [`${PGS.PG_PIPES} · BST`, `${PGS.PG_PIPES} · M/F`, PGS.PG_HYDRO, PGS.PG_PP, PGS.PG_NYLON]);
});

test("Groups & order: labels, then boxes (Hansa before Pushpam), then tapes", () => {
  const sups = [{ id: "h", code: "hansa", name: "HANSA" }, { id: "p", code: "PH", name: "Pushpam Industries" }, { id: "z", code: "ZZ", name: "Tapes Co" }];
  const it = (code, description, supplier_id) => ({ code, gd: code, description, supplier_id, product_group: PGS.PG_PACKING });
  const got = SEQ.sortBySequence([it("T1", "SELF ADHESIVE TAPE", "z"), it("GD3", "CORRUGATED BOX", "p"), it("GD1", "CORRUGATED BOX", "h"),
    it("L1", "Printed paper label", "h")], { suppliers: sups }).map((x) => x.code);
  assert.deepEqual(got, ["L1", "GD1", "GD3", "T1"]);
});

test("Groups & order: a saved board wins — groups, suppliers and sort as set", () => {
  const sups = [{ id: "k", code: "Kiran", name: "Kiran" }, { id: "h", code: "Hansa", name: "Hansa" }];
  const items = [{ code: "B2", gd: "B2", supplier_id: "k", product_group: "Mine" }, { code: "A1", gd: "A1", supplier_id: "h", product_group: "Mine" },
    { code: "C1", gd: "C1", supplier_id: "k", product_group: "Other" }, { code: "X1", gd: "X1", supplier_id: "k", product_group: "Gone" }];
  const layout = SEQ.resolveLayout(["Other", "Mine"], { Mine: { sort: "code", suppliers: ["k", "h"] } }, sups);
  assert.deepEqual(SEQ.sortBySequence(items, { suppliers: sups, layout }).map((x) => x.code), ["C1", "B2", "A1", "X1"]);
  assert.equal(SEQ.itemBlock(items[3], sups[0], layout).label, "Gone");
});

test("Groups & order: sub-groups are cleaned as the server cleans them", () => {
  assert.deepEqual(SEQ.cleanParts([{ name: " M/F ", words: [" pmf ", "PMF", ""] }, { name: "Empty", words: [" "] }]),
    [{ id: "p0", name: "M/F", rest: false, words: ["PMF"] }, { id: "rest", name: "", rest: true, words: [] }]);
  assert.deepEqual(SEQ.resolveSuppliers(["vp", "nobody", "x1"], [{ id: "x1", code: "Kiran" }, { id: "x2", code: "VPPlastics", name: "VP Plastics" }]), ["x2", "x1"]);
});

/* ---- the documents carry names, not numbers -------------------------------- */
const docsLib = await import("../src/lib/docs.js");
const { docSheets } = await import("../src/lib/download.js");

test("PO Reports no longer holds the Buyers Order", () => {
  const { DOC_GROUPS, DOC_META, PO_DOCS, hasBuilder, isPoDoc } = docsLib;
  // Boxes & volume of the order opens the set (V-7.12.0).
  assert.deepEqual(PO_DOCS, ["12P", "2", "3", "4", "5", "6"]);
  assert.ok(!DOC_GROUPS.some((g) => g.docs.includes("1")));
  assert.ok(!DOC_META["1"] && !hasBuilder("1") && !isPoDoc("1"));
  DOC_GROUPS.flatMap((g) => g.docs).forEach((no) => { assert.ok(DOC_META[no], no); assert.ok(hasBuilder(no), no); });
});

test("a paper's own name tells it apart from every other", () => {
  const { DOC_GROUPS, docFullTitle, docTitle } = docsLib;
  const nos = [...new Set(DOC_GROUPS.flatMap((g) => g.docs))];
  const names = nos.map(docFullTitle);
  assert.deepEqual(names.length, new Set(names).size);
  names.forEach((n) => assert.doesNotMatch(n, /\d/));
  // Under one menu head the short name is enough.
  DOC_GROUPS.forEach((g) => assert.equal(new Set(g.docs.map(docTitle)).size, g.docs.length, g.t));
});

test("a search finds a paper by its name, or by its old number typed whole", () => {
  const { docMatches } = docsLib;
  assert.ok(docMatches("18", "custom") && docMatches("18", "18") && docMatches("16A", "16a") && docMatches("27", " vgm "));
  assert.ok(!docMatches("18", "8") && !docMatches("18", "1") && docMatches("18", "") && docMatches("7", "supplier"));
});

test("no screen, file name or title prints a document number", async () => {
  const fs = await import("node:fs");
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(`${e.name}/`, d)) : [new URL(e.name, d)]));
  const files = walk(new URL("../src/", import.meta.url)).filter((f) => /\.jsx?$/.test(f.pathname) && !f.pathname.endsWith("releases.js"));
  const bad = [];
  files.forEach((f) => {
    // Comments may still speak of the papers by number; what is printed may not.
    const code = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
    [/["'`>](\d{1,2}A?) · [A-Z]/, /\$\{(no|open)\} · /, /Document \$\{(no|open)\}/, /Report 3\d/, /Doc_\$\{/, /document \d{1,2}\b/i,
      /name: "[A-Za-z_]+_\d{1,2}A?"/, /[a-z] \((\d{2}A?|[1-9])\)[."<]/, /className="doc-no"/].forEach((re) => {
      const m = re.exec(code);
      if (m) bad.push(`${f.pathname.split("/src/")[1]}: ${m[0]}`);
    });
  });
  assert.deepEqual(bad, []);
});

test("gathered tabs keep Excel's limits, and the formulas between them follow", () => {
  const book = (cell) => [{ name: "Page1", rows: [[{ v: 1 }]] }, { name: "Page2", rows: [[{ f: cell }]] }];
  const long = "A paper with a very long name indeed";
  const tabs = docSheets([{ name: long, sheets: book("Page1!A1") }, { name: long, sheets: book("Page1!A1*2") }, { name: "Packing", sheet: { name: "x", rows: [] } },
    { name: "Packing", sheet: { name: "x", rows: [] } }]);
  const names = tabs.map((t) => t.name);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length);
  names.forEach((n) => assert.ok(n.length <= 31 && !/[\\/?*[\]:]/.test(n), n));
  assert.equal(tabs[1].rows[0][0].f, `'${names[0]}'!A1`);
  assert.equal(tabs[3].rows[0][0].f, `'${names[2]}'!A1*2`);
  // On its own a paper keeps the tab names its source file uses.
  assert.deepEqual(docSheets([{ name: long, sheets: book("Page1!A1") }]).map((t) => t.name), ["Page1", "Page2"]);
});

/* ---- "new update available" ------------------------------------------------ */
const { latestBuild, runningBuild, watchForUpdate, CHECK_GAP, VERSION_URL } = await import("../src/lib/appUpdate.js");
const target = () => {
  const on = {};
  return { on, addEventListener: (k, f) => { (on[k] ||= new Set()).add(f); }, removeEventListener: (k, f) => on[k]?.delete(f), fire: async (k) => { for (const f of on[k] || []) await f(); } };
};
function bench(build, answers) {
  const win = target(), doc = { ...target(), visibilityState: "visible" };
  let clock = 0, tick = null, calls = 0;
  win.setInterval = (f) => { tick = f; return 1; };
  win.clearInterval = () => { tick = null; };
  const seen = [];
  const fetchFn = async (url, opt) => {
    calls += 1;
    assert.equal(url, VERSION_URL);
    assert.equal(opt.cache, "no-store");
    const a = answers[Math.min(calls, answers.length) - 1];
    if (a instanceof Error) throw a;
    return { ok: a.ok ?? true, json: async () => { if (a.html) throw new SyntaxError("<!doctype"); return a.body; } };
  };
  const stop = watchForUpdate({ build, onChange: (x) => seen.push(x), fetchFn, win, doc, now: () => clock });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { win, doc, seen, stop, settle, get calls() { return calls; }, get ticking() { return !!tick; },
    later: async (ms, how = "tick") => { clock += ms; if (how === "tick") await tick?.(); else if (how === "visible") await doc.fire("visibilitychange"); else await win.fire(how); await settle(); } };
}
const V = (build, version = "9.9.9") => ({ body: { build, version } });

test("a tab on the latest build says nothing; a newer one is announced with its version", async () => {
  const b = bench("aaa", [V("aaa"), V("bbb")]);
  await b.settle();
  assert.deepEqual(b.seen, [null]);
  await b.later(CHECK_GAP);
  assert.deepEqual(b.seen[1], { build: "bbb", version: "9.9.9" });
  b.stop();
});

test("a deploy taken back takes the notice back too", async () => {
  const b = bench("aaa", [V("bbb"), V("aaa")]);
  await b.settle();
  await b.later(CHECK_GAP);
  assert.deepEqual(b.seen, [{ build: "bbb", version: "9.9.9" }, null]);
  b.stop();
});

test("coming back to the tab checks, but not more often than the gap", async () => {
  const b = bench("aaa", [V("aaa")]);
  await b.settle();
  await b.later(10, "visible");
  await b.later(10, "focus");
  assert.equal(b.calls, 1);
  await b.later(CHECK_GAP, "focus");
  assert.equal(b.calls, 2);
  await b.later(CHECK_GAP, "online");
  assert.equal(b.calls, 3);
  b.doc.visibilityState = "hidden";
  await b.later(CHECK_GAP);
  assert.equal(b.calls, 3, "a tab nobody is looking at does not ask");
  b.stop();
});

test("a check that fails says nothing, and the next one still works", async () => {
  const b = bench("aaa", [new TypeError("offline"), { ok: false, body: {} }, { html: true }, { body: null }, { body: { build: "" } }, { body: { build: 5 } }, V("bbb")]);
  await b.settle();
  for (let i = 0; i < 6; i++) await b.later(CHECK_GAP);
  assert.deepEqual(b.seen, [{ build: "bbb", version: "9.9.9" }]);
  b.stop();
});

test("once stopped nothing is listened to, and development never asks", async () => {
  const b = bench("aaa", [V("bbb")]);
  b.stop();
  await b.settle();
  assert.deepEqual(b.seen, [], "an answer that lands after it was stopped is dropped");
  assert.equal(b.ticking, false);
  [...Object.values(b.win.on), ...Object.values(b.doc.on)].forEach((s) => assert.equal(s.size, 0));
  const dev = bench("", [V("bbb")]);
  await dev.settle();
  assert.equal(dev.calls, 0);
  assert.equal(runningBuild({ querySelector: () => null }), "");
  assert.equal(await latestBuild(async () => { throw new Error("x"); }), null);
});

test("the build stamps the page and version.json alike, and only when something changed", async () => {
  const { buildStamp } = await import("../vite.config.js");
  const run = (files, html = "<html><head><title>x</title></head><body></body></html>") => {
    const bundle = { "index.html": { source: html }, ...Object.fromEntries(files.map((f) => [f, {}])) };
    const out = {};
    buildStamp().generateBundle.call({ emitFile: (f) => { out[f.fileName] = f.source; } }, {}, bundle);
    const json = JSON.parse(out["version.json"]);
    assert.match(bundle["index.html"].source, new RegExp(`<meta name="app-build" content="${json.build}" />\\s*</head>`));
    return json;
  };
  const { APP_VERSION } = await import("../src/lib/releases.js");
  const a = run(["assets/index-1.js", "assets/index-1.css"]);
  assert.equal(a.version, APP_VERSION);
  assert.equal(run(["assets/index-1.css", "assets/index-1.js"]).build, a.build);
  assert.notEqual(run(["assets/index-2.js", "assets/index-1.css"]).build, a.build);
  assert.notEqual(run(["assets/index-1.js", "assets/index-2.css"]).build, a.build);
  assert.throws(() => run([], ""), /index\.html/);
});

test("version.json is never cached, on either host", async () => {
  const fs = await import("node:fs");
  const conf = fs.readFileSync(new URL("../nginx.conf", import.meta.url), "utf8");
  assert.match(conf, /location = \/version\.json \{[^}]*no-store[^}]*\}/);
  const v = JSON.parse(fs.readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.match(JSON.stringify(v.headers.find((h) => h.source === "/version.json")), /no-store/);
});

/* ---- Price list (V-7.9.0) ------------------------------------------------- */
test("a margin is worked out as the API works it: half up, ₹ to the paisa, $ to four places", async () => {
  const { roundTo, markedUp, marginOf, figure, sameFig } = await import("../src/lib/prices.js");
  assert.equal(roundTo(5.175, 2), 5.18);
  assert.equal(roundTo(1.005, 2), 1.01);
  assert.equal(roundTo(0.00005, 4), 0.0001);
  // The brief: ₹100 and $1 at 50% are ₹150 and $1.50.
  assert.deepEqual(markedUp({ unit_value: 100, value_mode: "piece", unit_fob100: 1, fob_mode: "piece" }, 50),
    { unit_value: 150, value_mode: "piece", unit_fob100: 1.5, fob_mode: "piece" });
  assert.deepEqual(markedUp({ unit_value: 3.45, value_mode: "piece", unit_fob100: 3.6, fob_mode: "100" }, 50),
    { unit_value: 5.18, value_mode: "piece", unit_fob100: 5.4, fob_mode: "100" });
  assert.equal(marginOf(150, 100), 50);
  assert.equal(marginOf(1, 0), null);
  assert.equal(figure(""), null);
  assert.equal(figure("1."), 1);
  assert.equal(figure("-2"), null);
  assert.ok(sameFig(0.1 + 0.2, 0.3));
});

test("leaving a screen with unsaved work asks it first, and goes on once it agrees", async () => {
  const { guardedLeave, setLeaveGuard, clearLeaveGuard, hasLeaveGuard } = await import("../src/lib/leaveGuard.js");
  let went = 0;
  guardedLeave(() => { went += 1; });
  assert.equal(went, 1);
  let asked = null;
  const guard = { ask: (proceed) => { asked = proceed; } };
  setLeaveGuard(guard);
  assert.ok(hasLeaveGuard());
  guardedLeave(() => { went += 1; });
  assert.equal(went, 1);              // held until the screen answers
  asked();
  assert.equal(went, 2);
  clearLeaveGuard({ ask: () => {} });  // somebody else's guard does not clear this one
  assert.ok(hasLeaveGuard());
  clearLeaveGuard(guard);
  assert.ok(!hasLeaveGuard());
});

/* ---- Packaging: line → orders → length → item → box family (V-7.10.2) ---- */
import { cleanRules, fromOrders, itemPack, lengthMm, legsFromPlaced, linePack, packKind, rulePack } from "../src/lib/packaging.js";
import { bundled, inBundles, isBundle } from "../src/lib/docs/common.js";

const pipe = (length, packaging_type = "Cartons", extra = {}) => ({ code: "PP1512", gd: "PP1512", group: "15 MM", length, packaging_type, ...extra });
const TYPES = ["Cartons", "Bundle", "Demo pack"];
const RULES = [{ type: "Bundle", above_mm: 1000 }, { type: "Demo pack", above_mm: 3000 }];

test("lengths read as millimetres, whatever is typed round them", () => {
  assert.equal(lengthMm("1800"), 1800);
  assert.equal(lengthMm("1,800 mm"), 1800);
  assert.equal(lengthMm("457.5MM"), 457.5);
  assert.equal(lengthMm(""), null);
  assert.equal(lengthMm(undefined), null);
  assert.equal(lengthMm("N/A"), null);
});

test("lengths per packaging type: one each, on the list, longest first", () => {
  assert.deepEqual(cleanRules(RULES), [{ type: "Demo pack", above_mm: 3000 }, { type: "Bundle", above_mm: 1000 }]);
  assert.deepEqual(cleanRules({ rules: RULES }), cleanRules(RULES));
  assert.deepEqual(cleanRules({ type: "Bundle", above_mm: "900" }), [{ type: "Bundle", above_mm: 900 }]);
  assert.deepEqual(cleanRules([{ type: "Bundle", above_mm: 0 }, { type: "", above_mm: 5 }, null]), []);
  assert.deepEqual(cleanRules([{ type: "bundle", above_mm: 1000 }, { type: "Crate", above_mm: 9 }], TYPES), [{ type: "Bundle", above_mm: 1000 }]);
  assert.deepEqual(cleanRules(null), []);
});

test("an item goes in the type of the longest length it passes, else its own", () => {
  assert.equal(rulePack(pipe("1800"), RULES), "Bundle");
  assert.equal(rulePack(pipe("3500"), RULES), "Demo pack");          // past both: the longer wins
  assert.equal(rulePack(pipe("1000"), RULES), null);                 // not above
  assert.equal(rulePack(pipe(""), RULES), null);                     // no length
  assert.equal(itemPack(pipe("600", "Bundles"), RULES), "Bundles");  // the item's own
  assert.equal(itemPack(pipe("600", "Demo pack"), RULES), "Demo pack");
  assert.equal(itemPack(pipe("1800"), null), "Cartons");              // no rule: as before
  assert.equal(itemPack({ packagingType: "Bundles", length: "300" }, null), "Bundles"); // document item
  assert.equal(packKind("Bundle"), "bundle");
  assert.equal(packKind("HDP BDL"), "bundle");
  assert.equal(packKind("Demo pack"), "carton");
  assert.equal(packKind(""), null);
});

test("a line's own choice wins, then its orders', then the lengths, the item, the boxes", () => {
  const k = (...a) => { const x = linePack(...a); return [x.kind, x.source, x.bundle]; };
  assert.deepEqual(k(pipe("1800"), RULES, "Cartons"), ["Cartons", "line", false]);
  assert.deepEqual(k(pipe("300"), RULES, "Demo pack"), ["Demo pack", "line", false]);
  assert.deepEqual(k(pipe("300"), RULES, null, [{ po: "A", boxes: 3, packaging: "Bundle" }]), ["Bundle", "order", true]);
  assert.deepEqual(k(pipe("1800"), RULES, null, []), ["Bundle", "rule", true]);
  assert.deepEqual(k(pipe("300", "Bundles"), RULES), ["Bundles", "item", true]);
  assert.deepEqual(k(pipe("300", "Demo pack"), RULES), ["Demo pack", "item", false]);
  assert.deepEqual(k({ code: "GD3", group: "CORRUGATED BOXES", length: "" }, RULES, null, null, TYPES), ["Bundle", "box", true]);
  assert.deepEqual(k(pipe("300"), RULES), ["Cartons", "default", false]);
});

test("orders count only when every one the line clears agrees", () => {
  assert.equal(fromOrders([{ po: "A", boxes: 2, packaging: "Bundle" }, { po: "B", boxes: 1, packaging: "bundle" }]), "Bundle");
  assert.equal(fromOrders([{ po: "A", boxes: 2, packaging: "Bundle" }, { po: "B", boxes: 1 }]), null);
  assert.equal(fromOrders([{ po: "A", boxes: 2, packaging: "Bundle" }, { po: "B", boxes: 1, packaging: "Cartons" }]), null);
  assert.equal(fromOrders([]), null);
  assert.equal(fromOrders(null), null);
  assert.deepEqual(legsFromPlaced({ cells: { A: 2, B: 0 } }, [{ po: "A", packaging: "Bundle" }, { po: "B", packaging: "Cartons" }]),
    [{ po: "A", boxes: 2, packaging: "Bundle" }]);
});

test("the papers: (BUNDLES) beside the length, and the HDP bundle count", () => {
  const plain = { packagingType: "Cartons", code: "PP1512", group: "15 MM" };
  assert.equal(inBundles(plain), false);
  assert.equal(inBundles({ ...plain, packagingType: "Bundles" }), true);       // no `pack`: read as before
  assert.equal(inBundles({ ...plain, pack: "bundle" }), true);                 // the rule
  assert.equal(inBundles({ ...plain, packagingType: "Bundles", pack: "carton" }), false);
  assert.equal(bundled("1800", { ...plain, pack: "bundle" }), "1800 (BUNDLES)");
  assert.equal(bundled("1800", { ...plain, pack: "carton" }), "1800");
  const box = { code: "GD3", group: "CORRUGATED BOXES", packagingType: "Cartons", pack: "carton" };
  assert.equal(isBundle(box), true);                                          // boxes travel in HDP bundles
  assert.equal(inBundles(box), false);                                        // without "(BUNDLES)" by their size
  assert.equal(isBundle({ ...box, pack: "carton", packSet: true }), false);   // unless a line says cartons
  assert.equal(isBundle({ ...plain, pack: "bundle", packSet: true }), true);
});


/* ---- V-7.11.0: the unified price list's arithmetic, and Costing's place ---- */
import { pieceCost, priceEstimate, perPiece, inBasis, pctChange, suspect, twoPlaces } from "../src/lib/priceCosting.js";
import { DOC_GROUPS as GROUPS_711 } from "../src/lib/docs/index.js";
import { B_35 } from "../src/lib/docs/doc35.js";

/* The same case backend/tests/test_v7110.py works through calc.price_estimate. */
const PARAMS = { barcode_sheet: 20, carton_price: 56, transport_fcl: 25000, other_fcl: 50000, ex_rate: 91, real_rate: 88 };
const ROW = { packing: 100, boxes_per_container: 500, sheets_per_box: 0.8, commission_pct: 3 };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} ≠ ${b}`);

test("a piece is costed as the API costs it", () => {
  const e = priceEstimate(0.8, ROW, PARAMS, { margin: 10, finalFobPc: 0.01 });
  near(e.barcode, 0.16, "barcode");
  near(e.carton, 0.56, "carton");
  assert.equal(e.container_pcs, 50000);
  near(e.transport, 0.5, "transport");
  near(e.other, 1.0, "other");
  near(e.commission, 0.024, "commission");
  near(e.cost, 3.044, "cost");
  near(e.fob_calc, (3.044 * 1.1) / 91, "calculated FOB");
  near(e.actual_pct, ((0.01 * 88 - 3.044) * 100) / 3.044, "actual profit");
});

test("no container, no commission, no FOB: nothing divided by nothing", () => {
  const e = priceEstimate(2, { packing: 10, boxes_per_container: 0, sheets_per_box: 0 }, PARAMS);
  assert.equal(e.transport, 0);
  assert.equal(e.other, 0);
  assert.equal(e.commission, 0);
  assert.equal(e.actual_pct, null);
  assert.equal(pieceCost(1, { packing: 0 }, PARAMS).carton, 0);
  assert.equal(priceEstimate(1, ROW, { ...PARAMS, ex_rate: 0 }).fob_calc, 0);
});

test("the margin is added on top of the cost, at the quoted rate", () => {
  const at0 = priceEstimate(0.8, ROW, PARAMS, { margin: 0 }).fob_calc;
  near(priceEstimate(0.8, ROW, PARAMS, { margin: 5 }).fob_calc, at0 * 1.05, "5 %");
  near(priceEstimate(0.8, ROW, { ...PARAMS, ex_rate: 92 }, { margin: 0 }).fob_calc, at0 * 91 / 92, "quoted rate");
});

test("bases, differences and two places", () => {
  assert.equal(perPiece(1.13, "100"), 0.0113);
  assert.equal(perPiece(0.85, "piece"), 0.85);
  near(inBasis(0.0113, "100"), 1.13, "per 100");
  assert.equal(pctChange(0, 5), null);
  near(pctChange(0.8, 1.0), 25, "rise");
  assert.equal(suspect(25), true);
  assert.equal(suspect(-30), true);
  assert.equal(suspect(10), false);
  assert.equal(suspect(null), false);
  assert.equal(twoPlaces(0.0113), 0.01);
  assert.equal(twoPlaces(0.015), 0.02);
});

test("Costing closes the Post Shipment list and has left Other Reports", () => {
  const post = GROUPS_711.find((g) => g.k === "POST").docs;
  // The bank's request letter (40A, V-7.14.0) follows the regularisation letter.
  assert.deepEqual(post.slice(-3), ["40", "40A", "35"]);
  assert.equal(GROUPS_711.find((g) => g.k === "OTH").docs.includes("35"), false);
});

test("the costing paper prints the API's figures, a total row, and only what it is given", () => {
  const inv = { id: "inv1", invoiceNo: "6011", date: "2026-11-01" };
  const row = (id, sup, v) => ({ line_id: id, item_id: id, supplier_id: sup, supplier: sup.toUpperCase(), supplier_code: sup, gd: id.toUpperCase(),
    code: id, pieces: v.pcs, boxes: v.box, sheets: 2, purchase_rate: 2, purchase: v.pcs * 2, usd: v.usd, barcode: 40, carton: v.box * 56,
    transport: 10, other: 20, bank: 1, insurance: 1, coo: 1, commission: v.com || 0, commission_pct: v.com ? 3 : 0,
    total_cost: v.pcs * 2 + 40 + v.box * 56 + 33 + (v.com || 0), sales: v.usd * 92, profit: v.usd * 92 - (v.pcs * 2 + 40 + v.box * 56 + 33 + (v.com || 0)), profit_pct: 1 });
  const costing = { invoice_id: "inv1", container: { pieces: 300 },
    inputs: { barcode_sheet: 20, carton_price: 56, transport: 20, other: 40, bank: 2, insurance: 2, coo: 2, realization_rate: 92, realization_set: true },
    rows: [row("a", "kiran", { pcs: 100, box: 10, usd: 50 }), row("b", "hansa", { pcs: 200, box: 20, usd: 80, com: 12 })] };
  const out = B_35({ inv, costing, supplierId: "" });
  assert.match(out.html, /TOTAL/);
  assert.match(out.html, /Realisation @ ₹92\.00/);
  assert.match(out.html, /data-f="\{box\}\*56"/);                 // the carton cost is a live formula
  assert.match(out.html, /data-f="IF\(\{pur\}=0,0,\{pft\}\*100\/\{pur\}\)"/); // profit % on the purchase value
  assert.doesNotMatch(out.html, /NaN|undefined/);
  const one = B_35({ inv, costing, supplierId: "hansa" });
  assert.doesNotMatch(one.html, />A</);
  assert.match(one.html, />B</);
  // Another invoice's costing is never printed against this one.
  assert.doesNotMatch(B_35({ inv: { ...inv, id: "other" }, costing, supplierId: "" }).html, /TOTAL/);
});

/* ---------------------------------------------------------------- V-7.11.1 */
import { gridToHtml } from "../src/lib/sheet.js";
import { transportInfo } from "../src/lib/docs/common.js";
import { PREVIEW_CSS as PREVIEW_CSS_712 } from "../src/lib/docs/index.js";

test("PO summary PDF / Word: Delivered % is worked out where the browser forbids eval", () => {
  // The app's CSP has no 'unsafe-eval': a formula handed to Function throws there.
  const real = globalThis.Function;
  globalThis.Function = function () { throw new EvalError("unsafe-eval"); };
  try {
    const cols = [
      { h: "Boxes ordered", key: "ordered", t: "int", v: (p) => p.ordered, sum: true },
      { h: "Boxes received", key: "recd", t: "int", v: (p) => p.completed, sum: true },
      { h: "Delivered %", key: "pct", t: "num1", fml: "IF({ordered}=0,0,{recd}*100/{ordered})" },
      { h: "x", key: "x", t: "num1", fml: "ROUNDUP({ordered}/7,0)*-0.5+2^3-(-1)" },
      { h: "not ours", key: "bad", t: "num1", fml: "alert(1)" },
    ];
    const cells = (html) => [...html.matchAll(/<tr><td[^>]*>[^<]*<\/td><td[^>]*>[^<]*<\/td><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td>/g)]
      .map((m) => m.slice(1));
    const out = cells(gridToHtml(cols, [{ ordered: 200, completed: 80 }, { ordered: 0, completed: 0 }, { ordered: 942, completed: 940 }]));
    assert.deepEqual(out, [["40.0", "-5.5", ""], ["0.0", "9.0", ""], ["99.8", "-58.5", ""]]);
  } finally { globalThis.Function = real; }
});

test("letter to CHA → Through: Setup's transporter for the supplier until the shipment's is saved", () => {
  const transports = [
    { id: "t1", name: "SHREE ROADWAYS", transportId: "27A", supplierIds: ["osw", "vp"] },
    { id: "t2", name: "OLD STYLE", transportId: "27B", supplierId: "kir", supplierIds: [] },
    { id: "t3", name: "PICKED ON SHIPMENT", transportId: "27C", supplierIds: [] },
  ];
  const ctx = (vehicles = {}, packingTransports = {}) => ({ transports, inv: { vehicles, packingTransports } });
  assert.equal(transportInfo(ctx(), "osw").name, "SHREE ROADWAYS");
  assert.equal(transportInfo(ctx(), "vp").name, "SHREE ROADWAYS");
  assert.equal(transportInfo(ctx(), "kir").name, "OLD STYLE");
  assert.equal(transportInfo(ctx(), "han").name, "—");                        // none in Setup
  assert.equal(transportInfo(ctx({ osw: { transportId: "t3" } }), "osw").name, "PICKED ON SHIPMENT");
  assert.equal(transportInfo(ctx({}, { osw: "t3" }), "osw").name, "PICKED ON SHIPMENT");
  // A transporter typed on the shipment and since removed from Setup still prints.
  assert.equal(transportInfo(ctx({ osw: { transportName: "GONE LOGISTICS" } }), "osw").name, "GONE LOGISTICS");
});

test("CWD preview is an A4 sheet's width, not as wide as its longest note", () => {
  assert.match(PREVIEW_CSS_712, /\.docprev \.cwd\{[^}]*width:760px/);
});

/* ---------------------------------------------------------------- V-7.12.0 */
import { roundGross, invoiceWeights } from "../src/lib/weights.js";
import { splitVessel, vesselText, withVessel } from "../src/lib/modes.js";
import { exporterOf } from "../src/lib/exporter.js";
import { pieceCost as pieceCost712 } from "../src/lib/priceCosting.js";

test("gross weight: to the nearest 100 kg over the five heaviest lines", () => {
  const g = [1200, 950.5, 800, 1500, 600, 400, 1117.5];          // 6568 as packed
  const r = roundGross(g);
  assert.equal(r.raw, 6568);
  assert.equal(r.gross, 6600);
  const after = g.map((x, i) => x + r.adj[i]);
  assert.ok(Math.abs(after.reduce((n, x) => n + x, 0) - 6600) < 1e-9);
  assert.equal(r.lines.length, 5);
  assert.deepEqual([...r.lines].sort(), [0, 1, 2, 3, 6]);          // 600 and 400 untouched
  assert.equal(r.adj[4], 0);
  assert.equal(r.adj[5], 0);
  assert.ok(r.adj[3] > r.adj[2]);                                    // heavier lines take more
  // Down as well as up, and nothing to do on a round figure or an empty one.
  const down = roundGross([3000, 1540]);
  assert.equal(down.gross, 4500);
  assert.ok(Math.abs(down.adj[0] + down.adj[1] + 40) < 1e-9);
  assert.equal(roundGross([3000, 1500]).diff, 0);
  assert.equal(roundGross([]).gross, 0);
  // Too light to take the cut: left as packed.
  assert.equal(roundGross([20, 10]).diff, 0);
});

test("gross weight: by air it stays as packed", () => {
  const items = [{ id: "a", net_per_box: 10, gross_per_box: 11.3 }];
  const inv = { lines: [{ item_id: "a", boxes: 10 }] };
  assert.equal(invoiceWeights(inv, items, { mode: "water" }).gross, 100);
  assert.equal(invoiceWeights(inv, items, { mode: "air" }).gross, 113);
  assert.equal(invoiceWeights(inv, items, { mode: "air" }).net, 100);
});

test("ship name and voyage: two boxes, one line on the papers", () => {
  assert.deepEqual(splitVessel({ vessel: "CAPE SYROS 092E" }), { shipName: "CAPE SYROS", voyage: "092E" });
  assert.deepEqual(splitVessel({ vessel: "MAERSK" }), { shipName: "MAERSK", voyage: "" });
  assert.deepEqual(splitVessel({ vessel: "X 1", shipName: "Y", voyage: "" }), { shipName: "Y", voyage: "" });
  // V-7.13.0: the word VOYAGE between the two, as their copies print it.
  assert.equal(vesselText({ shipName: " CAPE SYROS ", voyage: "092E" }), "CAPE SYROS VOYAGE 092E");
  assert.equal(withVessel({ shipName: "MSC ANNA", voyage: "" }).vessel, "MSC ANNA");
  assert.equal(withVessel({ vessel: "OLD" }).vessel, "OLD");                // untouched without the boxes
});

test("statutory details reach the exporter, empty keeps the old numbers", () => {
  const e = exporterOf({ pan: "ABCDE1234F", iec: "", lut_no: "AD27X", lut_date: "2026-04-01", msme_no: "UDYAM-1" });
  assert.equal(e.pan, "ABCDE1234F");
  assert.equal(e.iec, "AVIPS4808H");
  assert.equal(e.gstin, "27AVIPS4808H1Z8");
  assert.equal(e.lut, "AD27X");
  assert.equal(e.lutDate, "01.04.2026");
  assert.equal(e.msme, "UDYAM-1");
  assert.equal(exporterOf(undefined).pan, "AVIPS4808H");
});

test("price list: a supplier with no cartons carries no carton cost", () => {
  const row = { packing: 10, boxes_per_container: 0, sheets_per_box: 0, commission_pct: 0 };
  const params = { carton_price: 50 };
  assert.equal(pieceCost712(1, row, params).carton, 5);
  assert.equal(pieceCost712(1, { ...row, cartons: false }, params).carton, 0);
});

/* ---------------------------------------------------------------- V-7.12.1 */
import { legsFor, projectOwed, walkOldest, withLegsBack } from "../src/lib/poProject.js";

const OPEN_7121 = [
  { po: "2035525", date: "2026-01-05", open: 15 },
  { po: "2036048", date: "2026-02-01", remaining: 10 },
  { po: "2036048", date: "2026-02-01", remaining: 6 },   // a second line of one order
  { po: "2036486", date: "2026-03-01", open: 30 },
];

test("edit invoice: typed boxes clear the oldest orders first, one tag per order", () => {
  assert.deepEqual(walkOldest(OPEN_7121, 0), { legs: [], spare: 0 });
  const w = walkOldest(OPEN_7121, 20);
  assert.deepEqual(w.legs.map((l) => [l.po, l.boxes, l.closes]), [["2035525", 15, true], ["2036048", 5, false]]);
  assert.equal(w.spare, 0);
  const all = walkOldest(OPEN_7121, 70);
  assert.deepEqual(all.legs.map((l) => [l.po, l.boxes]), [["2035525", 15], ["2036048", 16], ["2036486", 30]]);
  assert.equal(all.spare, 9);                                          // beyond what is on order
});

test("edit invoice: still pending counts down as the boxes are typed", () => {
  assert.deepEqual(projectOwed(OPEN_7121, []), { boxes: 61, pos: ["2035525", "2036048", "2036486"] });
  assert.deepEqual(projectOwed(OPEN_7121, walkOldest(OPEN_7121, 20).legs), { boxes: 41, pos: ["2036048", "2036486"] });
  assert.deepEqual(projectOwed(OPEN_7121, walkOldest(OPEN_7121, 99).legs), { boxes: 0, pos: [] });
});

test("edit invoice: the ledger's answer is used only for the figure on screen", () => {
  const srv = { legs: [{ po: "2036048", boxes: 20 }], spare: 0 };    // a back-dated invoice
  assert.equal(legsFor(srv, OPEN_7121, 20), srv);
  assert.deepEqual(legsFor(srv, OPEN_7121, 25).legs.map((l) => l.po), ["2035525", "2036048"]);
  assert.deepEqual(legsFor(srv, OPEN_7121, ""), { legs: [], spare: 0 });
});

test("edit invoice: a line's own boxes are handed back to the orders they cleared", () => {
  const back = withLegsBack([{ po: "2036486", date: "2026-03-01", remaining: 30 }],
    [{ po: "2035525", date: "2026-01-05", boxes: 15 }, { po: "2036486", date: "2026-03-01", boxes: 4 }]);
  assert.deepEqual(back.map((o) => [o.po, o.open]), [["2035525", 15], ["2036486", 34]]);
});

/* ---------------------------------------------------------------- V-7.12.2 */
import { PRODUCT_GROUPS, defaultProductGroup, groupFamily, supplierGroup } from "../src/lib/productGroups.js";
import { familyOf } from "../src/lib/docs/common.js";
import { isBoxItem } from "../src/lib/packaging.js";
import { packedIn, packedSplit, PACKED_IN, supplierPackingSheet } from "../src/lib/docs/doc7.js";

const [PG_PIPES, PG_HYDRO, PG_PP, PG_NYLON, PG_PACKING] = PRODUCT_GROUPS;

test("groups: the five the list starts with, as the backend has them", async () => {
  const fs = await import("node:fs");
  const calc = fs.readFileSync(new URL("../../backend/app/calc.py", import.meta.url), "utf8");
  PRODUCT_GROUPS.forEach((g) => assert.ok(calc.includes(`"${g}"`), g));
  assert.equal(PRODUCT_GROUPS.length, 5);
});

test("groups: an item starts in its supplier's", () => {
  const oswin = { code: "Oswin", name: "Oswin Plastic Pvt Ltd" };
  assert.equal(defaultProductGroup(oswin, { group: '25 MM (1")', code: "PP2508", sticker_rule: "oswin" }), PG_PIPES);
  assert.equal(defaultProductGroup(oswin, { group: "PP PIPES M/F THREADED", code: "PMF2006" }), PG_PIPES);
  assert.equal(defaultProductGroup(oswin, { group: "HYDRO TUBES", code: "PFH-1305" }), PG_HYDRO);
  assert.equal(defaultProductGroup({ code: "Kiran", name: "Kiran Plastics" }, { group: "PP Moulded" }), PG_PP);
  assert.equal(defaultProductGroup({ code: "VPPlastics", name: "VP Plastics" }, { group: "GRN Range", sticker_rule: "grn" }), PG_NYLON);
  assert.equal(defaultProductGroup({ code: "hansa", name: "HANSA" }, {}), PG_PP);
  assert.equal(defaultProductGroup("", { code: "GD100" }), PG_PACKING);
  assert.equal(defaultProductGroup({ code: "New", name: "Someone" }, {}), "");
  // A supplier nobody knows: what most of its items are in.
  const sup = { id: "s9", code: "New", name: "Someone" };
  assert.equal(supplierGroup(sup, [{ supplier_id: "s9", product_group: "Brass" }, { supplier_id: "s9", product_group: "Brass" },
    { supplier_id: "s9", product_group: PG_PP }, { supplier_id: "x", product_group: PG_NYLON }], {}), "Brass");
});

test("groups: the papers print an item in its Group's table", () => {
  assert.deepEqual(PRODUCT_GROUPS.map(groupFamily), ["pipe", "pipe", "ppm", "grn", "box"]);
  assert.equal(groupFamily("Brass Valves"), null);
  const it = (productGroup, extra = {}) => ({ code: "X1", gd: "X1", productGroup, ...extra });
  assert.equal(familyOf(it(PG_PIPES, { group: '25 MM (1")' })), "mxm");
  assert.equal(familyOf(it(PG_PIPES, { group: "PP PIPES M/F THREADED" })), "mxf");
  assert.equal(familyOf(it(PG_PIPES, { description: "PMF 2006 P/RISER M X F" })), "mxf");   // no size band
  assert.equal(familyOf(it(PG_HYDRO, { group: "HYDRO TUBES" })), "mxm");
  assert.equal(familyOf(it(PG_PP, { stickerRule: "grn", group: "GRN Range" })), "ppm");    // moved: follows the Group
  assert.equal(familyOf(it(PG_NYLON, { group: "PP Moulded" })), "grn");
  assert.equal(familyOf(it(PG_PACKING)), "box");
  // No Group, or one that names none of them: the size band decides, as before.
  assert.equal(familyOf(it("", { group: "GRN Range", stickerRule: "grn" })), "grn");
  assert.equal(familyOf(it("Brass Valves", { group: "PP Moulded" })), "ppm");
  assert.equal(isBoxItem({ code: "X1", product_group: PG_PACKING }), true);
  assert.equal(isBoxItem({ code: "GD100", product_group: PG_PP }), false);
  assert.equal(isBoxItem({ code: "GD100" }), true);
});

test("supplier packing: each line says BUNDLE or CARTON, and the boxes are split under the total", () => {
  const row = (pack, boxes, packing = 10) => ({ it: { code: `C${boxes}`, gd: `C${boxes}`, pack, packSet: true, packing }, boxes, pieces: boxes * packing,
    packing, pos: ["PO1"], range: "1-2", volTotal: 0, netTotal: 0, grossTotal: 0, sup: { code: "Oswin", name: "Oswin" } });
  const rows = [row("carton", 4), row("bundle", 3, 5), row("carton", 2)];
  assert.deepEqual(rows.map((r) => packedIn(r.it)), [PACKED_IN.carton, PACKED_IN.bundle, PACKED_IN.carton]);
  assert.deepEqual(packedSplit(rows), { cartons: { pieces: 60, boxes: 6 }, bundles: { pieces: 15, boxes: 3 } });
  const sheet = supplierPackingSheet({ inv: { ship: {} }, po: "PO1", buyer: {}, buyerMaster: [] }, rows);
  const cells = sheet.rows.map((r) => (r || []).map((c) => (c && typeof c === "object" ? c.v ?? c.f : c)));
  assert.equal(cells[1][18], "PACKED IN");
  assert.deepEqual(cells.slice(3, 6).map((r) => r[18]), ["CARTON", "BUNDLE", "CARTON"]);
  const tail = cells.slice(-2);
  assert.deepEqual(tail.map((r) => r[10]), ["CARTONS", "BUNDLES"]);
  assert.match(String(sheet.rows.at(-1)[13].f), /^SUMIF\(\$S4:\$S6,"BUNDLE",N4:N6\)$/);
  // V-7.18.6: a kind with no boxes gets no row, in the workbook or on the paper.
  const ctx = { inv: { ship: {} }, po: "PO1", buyer: {}, buyerMaster: [] };
  const labels = (list) => supplierPackingSheet(ctx, list).rows.map((r) => r?.[10]?.v).filter((v) => ["TOTAL", "CARTONS", "BUNDLES"].includes(v));
  assert.deepEqual(labels([row("carton", 4)]), ["TOTAL", "CARTONS"]);
  assert.deepEqual(labels([row("bundle", 3)]), ["TOTAL", "BUNDLES"]);
  assert.deepEqual(labels(rows), ["TOTAL", "CARTONS", "BUNDLES"]);
  assert.deepEqual(labels([]), []);
});

/* ---------------------------------------------------------------- V-7.13.0 */
import { sheetHtml } from "../src/lib/docs/common.js";

test("Shipped per: CAPE SYROS VOYAGE 092E, from the two boxes, never doubled", () => {
  assert.equal(vesselText({ shipName: "CAPE SYROS", voyage: "VOYAGE 092E" }), "CAPE SYROS VOYAGE 092E");
  assert.equal(vesselText({ shipName: "XIN MEI ZHOU", voyage: "voy. 0FBIOE1NL" }), "XIN MEI ZHOU VOYAGE 0FBIOE1NL");
  assert.equal(vesselText({ shipName: "", voyage: "092E" }), "092E");
  // An older one-line entry with the word in it reads back into the two boxes.
  assert.deepEqual(splitVessel({ vessel: "CAPE SYROS VOYAGE 092E" }), { shipName: "CAPE SYROS", voyage: "092E" });
  assert.deepEqual(splitVessel({ vessel: "XIN MEI ZHOU VOY 0FBIOE1NL" }), { shipName: "XIN MEI ZHOU", voyage: "0FBIOE1NL" });
  // The papers rebuild the line (docCtx · docShip), so one saved as
  // "CAPE SYROS 092E" prints the word; a one-line entry is left as it is.
  assert.equal(withVessel({ shipName: "CAPE SYROS", voyage: "092E", vessel: "CAPE SYROS 092E" }).vessel, "CAPE SYROS VOYAGE 092E");
  assert.equal(withVessel({ vessel: "OLD LINE 7" }).vessel, "OLD LINE 7");
});

test("a worksheet drawn as HTML shows only its print area, less the columns it hides", () => {
  const sheet = {
    widths: [10, 10, 10, 10], printArea: "A1:C2",
    rows: [["a", "b", "c", "past the area"], [{ v: "wide" }, "", "", ""]],
    merges: ["A2:D2"],
  };
  const h = sheetHtml(sheet, { width: 300 });
  assert.equal((h.match(/<col /g) || []).length, 3);
  assert.doesNotMatch(h, /past the area/);
  assert.match(h, /colspan="3"/);                           // the merge stops at the area's edge
  const hid = sheetHtml({ ...sheet, hiddenCols: [1] }, { width: 300 });
  assert.equal((hid.match(/<col /g) || []).length, 2);
  assert.doesNotMatch(hid, />b</);
  assert.match(hid, /colspan="2"/);
  // Each shown column keeps its share of the width.
  assert.match(hid, /<col style="width:150\.00px"><col style="width:150\.00px">/);
});

import { PRINT_CSS as PRINT_CSS_7131, FORM_WRAPS } from "../src/lib/download.js";
import { PREVIEW_CSS as PREVIEW_CSS_7131 } from "../src/lib/docs/index.js";
import { SHEET_FONT_CSS } from "../src/lib/sheetFont.js";

test("Calibri travels with the papers: the machine's own, else the metric twin carried inline", () => {
  const faces = [...SHEET_FONT_CSS.matchAll(/@font-face\s*\{[^}]*font-family:\s*Calibri;[^}]*font-weight:\s*(\d+);[^}]*src:\s*local\("Calibri[^"]*"\)[^}]*url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\)/g)];
  assert.deepEqual(faces.map((m) => m[1]).sort(), ["400", "700"]);
  faces.forEach((m) => assert.equal(Buffer.from(m[2], "base64").subarray(0, 4).toString("latin1"), "wOF2"));
  // In the print styles and the preview alike — the direct PDF cannot fetch a font.
  assert.ok(PRINT_CSS_7131.includes(SHEET_FONT_CSS));
  assert.ok(PREVIEW_CSS_7131.includes(SHEET_FONT_CSS));
});

test("the reports' plain-table Arial leaves the forms typed in their own face", () => {
  ["sup", "pkd", "cha", "bla", "si", "cs", "ltb", "ebr", "ewx", "evd"].forEach((k) => assert.match(FORM_WRAPS, new RegExp(`\\.${k}\\b`)));
  // The selector in front of each plain-table rule, from the last "}" before it.
  const lead = (css) => { const i = css.indexOf("table:not([class]) td"); return css.slice(css.lastIndexOf("}", i) + 1, i); };
  assert.ok(lead(PRINT_CSS_7131).includes(`:not(${FORM_WRAPS})`), "print: the Arial rule skips the forms");
  assert.ok(lead(PREVIEW_CSS_7131).includes(`:not(${FORM_WRAPS})`), "preview: the Arial rule skips the forms");
  assert.match(PRINT_CSS_7131, /:where\([^)]*\.sup[^)]*\) td \{ font-family: inherit; font-size: inherit; \}/);
});


/* ---- V-7.15.0: the price worked box by box, then by the container --------- */
import { pieceCost as pc714, priceEstimate as pe714, fourDp, fourPlaces, inBasis as inBasis714 } from "../src/lib/priceCosting.js";
import { splitAside } from "../src/lib/labels.js";
import { basisWord, fieldLabel } from "../src/features/setup/itemFields.js";
import { FORMATS as XFORMATS } from "../src/lib/xlsx.js";

/* The same case backend/tests/test_v7150.py works through calc.price_estimate. */
const P714 = { barcode_sheet: 20, carton_price: 56, transport_fcl: 25000, other_fcl: 50000, ex_rate: 91, real_rate: 88 };
const R714 = { packing: 100, boxes_per_container: 500, sheets_per_box: 0.8, commission_pct: 3 };
const near714 = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} ≠ ${b}`);

test("7.15.0: the ten steps, one after another", () => {
  const e = pe714(0.8, R714, P714, { margin: 10, finalFobPc: 0.05 });
  near714(e.purchase_box, 80, "purchase / box");
  near714(e.barcode_box, 16, "barcode / box");
  near714(e.carton_box, 56, "carton / box");
  near714(e.base_box, 152, "01 base cost / box");
  near714(e.container_base, 76000, "02 container base");
  near714(e.freight, 25000, "freight");
  near714(e.other_fcl, 50000, "other");
  near714(e.commission_fcl, 1200, "commission = 3 % of 80 × 500");
  near714(e.container_total, 152200, "03 container total");
  near714(e.cost_box, 304.4, "04 cost / box");
  near714(e.cost, 3.044, "05 exact cost / pc");
  near714(e.selling, 3.3484, "06 selling price");
  near714(e.fob_calc, 3.3484 / 91, "07 calculated FOB");
  near714(e.actual, 0.05 * 88 - 3.044, "10 actual profit ₹");
  near714(e.actual_pct, ((0.05 * 88 - 3.044) * 100) / 3.044, "10 actual profit %");
});

test("7.15.0: the container working equals the old piece-by-piece sum", () => {
  for (const [pur, row] of [[0.8, R714], [12.34, { packing: 400, boxes_per_container: 600, sheets_per_box: 3.36, commission_pct: 0 }],
    [0.0345, { packing: 1000, boxes_per_container: 500, sheets_per_box: 8.8, commission_pct: 3, cartons: false }]]) {
    const e = pc714(pur, row, P714);
    near714(e.cost, e.purchase + e.barcode + e.carton + e.transport + e.other + e.commission, `sum at ${pur}`);
  }
});

test("7.15.0: no container or no pieces a box — nothing divided by nothing", () => {
  const e = pe714(2, { packing: 10, boxes_per_container: 0, sheets_per_box: 0, commission_pct: 3 }, P714);
  assert.equal(e.container_base, 0);
  assert.equal(e.freight, 0);
  assert.equal(e.other_fcl, 0);
  near714(e.cost_box, 20 + 56 + 0.6, "base + commission a box");
  near714(e.cost, 2 + 5.6 + 0.06, "a piece");
  assert.equal(e.actual, null);
  assert.equal(e.actual_pct, null);
  const z = pc714(1, { packing: 0, boxes_per_container: 500, commission_pct: 3 }, P714);
  near714(z.cost, 1.03, "no pieces a box: purchase + commission");
  assert.equal(z.freight, 0);
  assert.ok(Number.isFinite(pe714(1, R714, { ...P714, ex_rate: 0 }).fob_calc));
});

test("7.15.0: per 100 — the sale side in the item's FOB basis", () => {
  const e = pe714(3.45 / 100, { packing: 1000, boxes_per_container: 500, sheets_per_box: 0, commission_pct: 0 }, P714, { margin: 0 });
  near714(inBasis714(e.cost, "100"), e.cost * 100, "cost per 100");
  near714(inBasis714(e.fob_calc, "100"), (e.cost * 100) / 91, "FOB per 100");
});

test("7.15.0: final FOB typed to four places", () => {
  assert.equal(fourDp("0.12345"), "0.1234");
  assert.equal(fourDp("0.0835"), "0.0835");
  assert.equal(fourDp("1.2"), "1.2");
  assert.equal(fourDp(""), "");
  assert.equal(fourPlaces(0.03679), 0.0368);
  assert.equal(fourPlaces(0.00005), 0.0001);
  assert.equal(XFORMATS.inr4, '"₹"#,##0.0000');
});

test("7.15.0: a label's bracket goes into its i", () => {
  assert.deepEqual(splitAside("Barcode cost (₹ / sheet)"), { name: "Barcode cost", aside: "₹ / sheet" });
  assert.deepEqual(splitAside("Skid weight (kg)"), { name: "Skid weight", aside: "kg" });
  assert.deepEqual(splitAside("Buyer name (as on the PO) *"), { name: "Buyer name *", aside: "as on the PO" });
  assert.deepEqual(splitAside("Other reference(s)"), { name: "Other reference(s)", aside: "" });
  assert.deepEqual(splitAside("Serial (carton) start"), { name: "Serial (carton) start", aside: "" });
  assert.deepEqual(splitAside("Note"), { name: "Note", aside: "" });
  assert.deepEqual(splitAside("Odd ( )"), { name: "Odd ( )", aside: "" });
  assert.equal(splitAside(null).aside, "");
});

test("7.15.0: the item form names a price's basis", () => {
  assert.equal(basisWord("100"), "per 100");
  assert.equal(basisWord("piece"), "per pc");
  assert.equal(basisWord(undefined), "per pc");
  assert.equal(fieldLabel({ label: (f) => `Purchase price ₹ ${basisWord(f.value_mode)}` }, { value_mode: "100" }), "Purchase price ₹ per 100");
  assert.equal(fieldLabel({ label: "Code *" }, {}), "Code *");
});

/* ---- V-7.17.0: purchase order under LUT only, container size, the CWD's ring --- */
import { CONTAINER_SIZES, containerSize, isLcl } from "../src/lib/modes.js";
import { chaBoxNote, vgmBox, cwdRing } from "../src/lib/docs/common.js";
import { DOC_META as META_717, DOC_GROUPS as GROUPS_717 } from "../src/lib/docs/index.js";

test("the purchase order is held back with the GST letters for an invoice not under LUT (V-7.17.0)", () => {
  assert.equal(docForLut("8A", {}), false);
  assert.equal(docForLut("8A", { lut: false }), false);
  assert.equal(docForLut("8A", { lut: true }), true);
  // It is still the Suppliers' Reports' paper, after Purchase.
  const sup = GROUPS_717.find((g) => g.k === "SUP").docs;
  assert.equal(sup.indexOf("8A"), sup.indexOf("8") + 1);
});

test("container size: 20, 40, 40 HC or LCL, and 20 feet where none was chosen (V-7.17.0)", () => {
  assert.deepEqual(CONTAINER_SIZES.map((c) => c.k), ["20", "40", "40HC", "LCL"]);
  assert.equal(containerSize({}), "20");
  assert.equal(containerSize(undefined), "20");
  assert.equal(containerSize({ containerSize: "nonsense" }), "20");
  assert.equal(containerSize({ containerSize: "40" }), "40");
  assert.equal(containerSize({ containerSize: "40 hc" }), "40HC");
  assert.equal(containerSize({ containerSize: "lcl" }), "LCL");
  assert.equal(isLcl({ containerSize: "LCL" }), true);
  assert.equal(isLcl({}), false);
});

test("the letter to the CHA names the box, and drops 'nominated' for LCL (V-7.17.0)", () => {
  assert.equal(chaBoxNote({}), "1. This is a nominated 1 x 20' FCL shipment");
  assert.equal(chaBoxNote({ containerSize: "20" }), "1. This is a nominated 1 x 20' FCL shipment");
  assert.equal(chaBoxNote({ containerSize: "40" }), "1. This is a nominated 1 x 40' FCL shipment");
  assert.equal(chaBoxNote({ containerSize: "40HC" }), "1. This is a nominated 1 x 40' HC FCL shipment");
  assert.equal(chaBoxNote({ containerSize: "LCL" }), "1. This is an LCL shipment");
});

test("the VGM's item 7 and the CWD's container type follow the size (V-7.17.0)", () => {
  assert.equal(vgmBox({}), "1x20’FCL");
  assert.equal(vgmBox({ containerSize: "40" }), "1x40’FCL");
  assert.equal(vgmBox({ containerSize: "40HC" }), "1x40’HC FCL");
  assert.equal(vgmBox({ containerSize: "LCL" }), "LCL");
  assert.equal(cwdRing({}).box, "20ft");
  assert.equal(cwdRing({ containerSize: "40" }).box, "40ft");
  assert.equal(cwdRing({ containerSize: "40HC" }).box, "40HC");
  assert.equal(cwdRing({ containerSize: "LCL" }).box, null);
  // The cargo is always General, the status Full, the method the third.
  assert.deepEqual({ ...cwdRing({ containerSize: "40" }), box: undefined }, { status: "Full", cargo: "General", box: undefined, method: 3 });
});

test("the CWD is listed by its full name (V-7.17.0)", () => {
  assert.equal(META_717["34"], "Container Weight Declaration");
});

test("a ring in a Word document is an unfilled oval behind the text, placed from the cell (V-7.17.0)", async () => {
  const files = await sound(buildDOCX({ blocks: [{ kind: "tbl", grid: [1500, 1500], borders: "box", rows: [[
    { runs: [{ oval: { w: 60, h: 16, x: 2.5 } }, { text: "20ft" }], align: "center" }, { text: "40ft" },
  ]] }] }));
  const xml = files["word/document.xml"].toString("utf8");
  assert.match(xml, /xmlns:v="urn:schemas-microsoft-com:vml"/);
  assert.equal((xml.match(/<v:oval /g) || []).length, 1);
  assert.match(xml, /filled="f"/);
  assert.match(xml, /margin-left:2\.5pt;margin-top:0;width:60pt;height:16pt;z-index:-/);
  assert.match(xml, /mso-position-horizontal-relative:text/);
  // The word itself is not bold, nor bracketed.
  assert.doesNotMatch(xml, /\( 20ft \)/);
  assert.doesNotMatch(xml.split("20ft")[0].split("<w:tc>").pop(), /<w:b\/>/);
});

/* ---- V-7.17.0: delivery month, and a fixed print scale that fits the paper --- */
import { deliveryMonthOf } from "../src/lib/docs/common.js";
import { printScale } from "../src/lib/xlsx.js";

test("the proforma's delivery month is the month the invoice is raised in (V-7.17.0)", () => {
  assert.equal(deliveryMonthOf("2026-12-21"), "DECEMBER 2026");
  assert.equal(deliveryMonthOf("2026-12-20"), "DECEMBER 2026");
  assert.equal(deliveryMonthOf("2026-12-31"), "DECEMBER 2026");
  assert.equal(deliveryMonthOf("2027-01-02"), "JANUARY 2027");
  assert.equal(deliveryMonthOf(""), "");
});

test("a sheet printed at a fixed scale is made to fit across the paper (V-7.17.0)", () => {
  // The packing list's columns at its book's 86 %: too wide measured in Calibri…
  const pl = { widths: [11.83, 9.33, 9.33, 36.5, 12.66, 9.33, 9.16, 12.33, 12.33], rows: [],
    page: { paper: 9, orientation: "portrait", scale: 86, margins: { left: 0.393701, right: 0.393701 } } };
  const s = printScale(pl, "base");
  assert.ok(s < 86 && s >= 75, String(s));
  // …and just right in the Times New Roman their book measures in.
  assert.equal(printScale(pl, "normTnr"), 86);
  // A sheet that fits keeps its scale; one fitted to the page is the reader's to size.
  assert.equal(printScale({ widths: [10, 10], rows: [], page: { scale: 90 } }), 90);
  assert.equal(printScale({ ...pl, page: { ...pl.page, fit: true } }), 86);
  assert.equal(printScale({ widths: [10], rows: [] }), undefined);
  // A hidden column takes no room.
  assert.equal(printScale({ ...pl, hiddenCols: [3] }, "base"), 86);
});

/* ---- V-7.18.3: one ₹/$ rate per invoice ----------------------------------- */
import { exRate as exRate7183, rateNote as rateNote7183 } from "../src/lib/docs/common.js";
import { withRate as withRate7183 } from "../src/lib/modes.js";

test("papers read the rate entered on Edit invoice, never a made-up one", () => {
  const ctx = (inv) => ({ inv });
  assert.equal(exRate7183(ctx({ rbi: 91.5, ship: {} })), 91.5);          // the reported bug: printed 92.5
  assert.equal(exRate7183(ctx({ rbi: 91.5, ship: { exRate: "" } })), 91.5);
  assert.equal(exRate7183(ctx({ rbi: 91.5, ship: { exRate: "90.75" } })), 90.75);
  assert.equal(exRate7183(ctx({ rbi: 0, ship: {} })), 0);
  assert.equal(exRate7183(ctx({ ship: { exRate: "abc" } })), 0);
  assert.equal(exRate7183(ctx({ rbi: -3, ship: { exRate: -1 } })), 0);
  assert.equal(rateNote7183(0, "Rate @ Rs. 0/$"), "Rate not entered");
  assert.equal(rateNote7183(91.5, "Rate @ Rs. 91.5/$"), "Rate @ Rs. 91.5/$");
});

test("the shipment details' rate box shows the invoice's rate until one is typed", () => {
  assert.equal(withRate7183({}, 91.5).exRate, "91.5");
  assert.equal(withRate7183(null, 0).exRate, "");
  assert.equal(withRate7183({ exRate: "90" }, 91.5).exRate, "90");
});

/* ---- V-7.18.3: a packaging length kept to some suppliers ------------------ */
import { cleanRules as cleanRules7183, rulePack as rulePack7183, linePack as linePack7183 } from "../src/lib/packaging.js";

test("a length kept to Hansa and VP reaches only their items", () => {
  const rules = [{ type: "Bundles", above_mm: 1200, suppliers: ["vp", "hansa"] }];
  assert.equal(rulePack7183({ length: "1500", supplier_id: "hansa" }, rules), "Bundles");
  assert.equal(rulePack7183({ length: "1500", supplierId: "vp" }, rules), "Bundles");      // document item
  assert.equal(rulePack7183({ length: "1500", supplier_id: "oswin" }, rules), null);
  assert.equal(rulePack7183({ length: "1000", supplier_id: "hansa" }, rules), null);
  assert.equal(linePack7183({ length: "1500", supplier_id: "oswin" }, rules, null, null, ["Cartons", "Bundles"]).kind, "Cartons");
  // No list = every supplier, as before.
  assert.equal(rulePack7183({ length: "1500", supplier_id: "oswin" }, [{ type: "Bundles", above_mm: 1200 }]), "Bundles");
});

test("the longest length that holds for the item's supplier wins", () => {
  const rules = [{ type: "Crate", above_mm: 3000, suppliers: ["oswin"] }, { type: "Bundles", above_mm: 1200 }];
  assert.equal(rulePack7183({ length: "3500", supplier_id: "oswin" }, rules), "Crate");
  assert.equal(rulePack7183({ length: "3500", supplier_id: "hansa" }, rules), "Bundles");
});

test("rules keep their suppliers, sorted and once each; an empty list drops the rule", () => {
  assert.deepEqual(cleanRules7183([{ type: "Bundles", above_mm: 1200, suppliers: ["b", "a", "b", ""] }]),
    [{ type: "Bundles", above_mm: 1200, suppliers: ["a", "b"] }]);
  assert.deepEqual(cleanRules7183([{ type: "Bundles", above_mm: 1200, suppliers: [] }]), []);
});

/* ---- V-7.18.3: cost sheet direct cost = raw materials × supplier's % -------- */
import { csCosting as csCosting7183 } from "../src/lib/docs/common.js";

test("cost sheet: direct cost of processing is the supplier's % of the raw materials", () => {
  const ctx = { inv: { rbi: 91.5, ship: {} } };
  const arr = [{ fobTotal: 10000, valTotal: 759268, boxes: 341 }];
  const c = csCosting7183(ctx, arr, { processingPct: 8 });       // the client's VP sheet: F20 = F18 × 8 / 100
  assert.equal(c.purchase, 759268);
  assert.ok(Math.abs(c.direct - 60741.44) < 1e-6);
  assert.ok(Math.abs(c.overhead - (915000 - 759268 - 60741.44)) < 1e-6);
  assert.equal(c.pctSet, true);
  const none = csCosting7183(ctx, arr, { processingPct: null });  // not set: 0, flagged — never boxes × 16
  assert.equal(none.direct, 0);
  assert.equal(none.pctSet, false);
  assert.equal(csCosting7183(ctx, arr, { processingPct: 0 }).pctSet, true);   // 0 typed is a figure
});

/* ---- V-7.18.3: the CHA letter's Order Copy is the custom invoice's Buyers Order No ---- */
import { chaOrderCopy as chaOrderCopy7183, proformaRefOf as proformaRefOf7183 } from "../src/lib/docs/common.js";

test("letter to CHA: Order Copy = the custom invoice's Buyers Order No (the proforma)", () => {
  const ctx = { inv: { date: "2026-12-30", ship: { proformaNo: "JG/26-P/23", proformaDate: "2026-12-09" } }, buyer: {} };
  assert.deepEqual(chaOrderCopy7183(ctx), { po: "JG/26-P/23", date: "2026-12-09" });
  assert.equal(proformaRefOf7183(ctx), "JG/26-P/23 DT 09.12.2026");                  // what the custom invoice prints
  // No proforma on the invoice: the buyer's order number, as the custom invoice takes it.
  assert.equal(chaOrderCopy7183({ inv: { date: "2026-12-30", ship: {} }, buyer: { orderNo: "CC-4411" } }).po, "CC-4411");
});

/* ---- V-7.18.3: custom invoice names PP and PA moulded fittings once ---- */
import { goodsWrapped as goodsWrapped7183 } from "../src/lib/docs/common.js";

test("custom invoice: PP + PA moulded fittings read PLASTIC (PA & PP) MOULDED FITTINGS", () => {
  const one = (bands) => goodsWrapped7183(bands.map((key) => ({ key })), 400, 1)[0];
  assert.equal(one(["mxm", "ppm", "grn"]), "PLASTIC (PP) EXTRUDED PIPES, PLASTIC (PA & PP) MOULDED FITTINGS");
  // Narrow box: "(PA & PP)" stays on one line.
  assert.ok(goodsWrapped7183(["mxm", "ppm", "grn"].map((key) => ({ key })), 42, 3).some((l) => l.includes("(PA & PP)")));
  assert.equal(one(["ppm"]), "PLASTIC (PP) MOULDED FITTINGS");
  assert.equal(one(["grn", "box"]), "PLASTIC (PA) MOULDED FITTINGS, CORRUGATED BOXES");
});

/* ---- V-7.18.3: every Excel shows the form and nothing else ---- */
import { sheetXml as sheetXml7183 } from "../src/lib/xlsx.js";

test("Excel: rows under and columns right of the form are hidden, gaps inside kept", () => {
  const xml = sheetXml7183({ widths: [10, 12], rows: [["A", "B"], [], ["C", { v: "", s: { b: 1 } }, "D"]], merges: ["A5:E5"], heights: [] }, () => 0);
  assert.match(xml, /<sheetFormatPr[^>]* zeroHeight="1"/);
  assert.match(xml, /<col min="6" max="16384" width="0" hidden="1"\/>/);             // past the merge's E
  assert.match(xml, /<row r="2"\/>/);                                                // blank row inside stays shown
  assert.match(xml, /<row r="5"\/>/);                                                // merge row written
  assert.doesNotMatch(xml, /<row r="6"/);
  // A picture past the cells widens the area; a two-cell one reaches its far corner.
  const pic = sheetXml7183({ widths: [10], rows: [["A"]], images: [{ data: "x", col: 0, row: 0, to: { col: 7, row: 3 } }] }, () => 0);
  assert.match(pic, /<col min="9" max="16384"/);
  assert.match(pic, /<row r="4"\/>/);
  // A sheet meant to be typed on keeps its grid.
  const open = sheetXml7183({ open: true, widths: [10], rows: [["A"]] }, () => 0);
  assert.doesNotMatch(open, /zeroHeight|hidden="1"/);
});

/* ---------------------------------------------------------------- V-7.18.4 */
import { ewAddr as ewAddr7184, despatchTable as despatchTable7184, DESPATCH_HEAD as DESPATCH_HEAD7184, priceListDateOf as priceListDateOf7184 } from "../src/lib/docs/common.js";
import { supplierBundles as supplierBundles7184 } from "../src/lib/constants.js";

test("Bundles: Oswin and Pushpam keep the cartons / bundles break-up, every other supplier loses it", () => {
  assert.equal(supplierBundles7184({ code: "Oswin", name: "Oswin" }), true);
  assert.equal(supplierBundles7184({ code: "PU", name: "Pushpam Packaging" }), true);
  assert.equal(supplierBundles7184({ code: "HA", name: "Hansa Plastic Industries LLP" }), false);
  // Setup's own choice wins over the name.
  assert.equal(supplierBundles7184({ code: "HA", name: "Hansa", bundles: true }), true);
  assert.equal(supplierBundles7184({ code: "Oswin", name: "Oswin", bundles: false }), false);
  const row = (pack, boxes) => ({ it: { code: `C${boxes}`, gd: `C${boxes}`, pack, packSet: true }, boxes, pieces: boxes * 10,
    packing: 10, pos: ["PO1"], range: "1-2", volTotal: 0, netTotal: 0, grossTotal: 0, sup: { code: "HA", name: "Hansa" } });
  const sheet = supplierPackingSheet({ inv: { ship: {} }, po: "PO1", buyer: {}, buyerMaster: [] }, [row("carton", 4), row("bundle", 3)]);
  const cells = sheet.rows.map((r) => (r || []).map((c) => (c && typeof c === "object" ? c.v ?? c.f : c)));
  assert.equal(cells[1].length, 18);
  assert.ok(!cells.flat().includes("PACKED IN"));
  assert.ok(!cells.flat().includes("BUNDLES"));
  assert.equal(sheet.widths.length, 18);
  assert.ok(sheet.merges.includes("A1:R1") && !sheet.merges.includes("S2:S3"));
});

test("an address breaks into two lines of about the same length", () => {
  assert.deepEqual(ewAddr7184("5 - 1, UNITY INDUSTRIAL COMPLEX, VAPI CHALA, DAMAN ROAD, KACHIGAON, NANI DAMAN"),
    ["5 - 1, UNITY INDUSTRIAL COMPLEX, VAPI CHALA,", "DAMAN ROAD, KACHIGAON, NANI DAMAN"]);
  // The letter's town and PIN after the second line are counted.
  assert.deepEqual(ewAddr7184("UNIT 7 - 10, B - 10, PARASNATH INDL COMPLEX, VILLAGE VAL", "Bhiwandi 421302"),
    ["UNIT 7 - 10, B - 10, PARASNATH INDL COMPLEX,", "VILLAGE VAL"]);
  assert.deepEqual(ewAddr7184("ONE LINE ONLY"), ["ONE LINE ONLY", ""]);
});

test("Delivery instr.: the marking table carries gross weight and volume", () => {
  assert.deepEqual(DESPATCH_HEAD7184.slice(3), ["Gross Weight (kgs)", "Volume (M3)"]);
  const r = (range, boxes, gross, vol) => ({ range, boxes, grossTotal: gross, volTotal: vol, block: { key: "g", name: "PP MOULDED FITTINGS" }, it: {} });
  const { rows, total } = despatchTable7184({ inv: { ship: {} }, buyer: {} }, [r("1-3", 3, 30.5, 0.18), r("4-5", 2, 20, 0.12)]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].slice(3), ["50.500", "0.30"]);
  assert.deepEqual(total, ["Total", "5", "", "50.500", "0.30"]);
});

test("Purchase is headed with the price list of the orders the invoice cleared", () => {
  const ctx = { inv: { date: "2026-12-30" }, buyerMaster: [
    { itemId: "a", po: "P1", item: { priceFrom: "2026-11-01" } },
    { itemId: "a", po: "P2", item: { priceFrom: "2026-12-15" } },
  ] };
  assert.equal(priceListDateOf7184(ctx, [{ it: { id: "a" }, pos: ["P1"] }]), "2026-11-01");
  assert.equal(priceListDateOf7184(ctx, [{ it: { id: "a" } }]), "2026-12-15");
  assert.equal(priceListDateOf7184(ctx, [{ it: { id: "b" }, pos: ["P1"] }]), "2026-12-30");
});

import { containerCbm as containerCbm7184 } from "../src/lib/docs/common.js";
test("Boxes & volume: the capacity follows the container size, and LCL has none", () => {
  const at = (containerSize) => containerCbm7184({ inv: { ship: { containerSize } } });
  assert.equal(at("20"), 29);
  assert.equal(at("40"), 66);
  assert.equal(at("LCL"), null);
  assert.equal(at(undefined), 29);                    // saved before it was asked: a 20-foot box
});

/* ---- V-7.18.5 ------------------------------------------------------------- */
import { CS_COL as CS_COL7185, CS_PLACE as CS_PLACE7185, cs28Rows as cs28Rows7185, dropBlankLinks, keepLines } from "../src/lib/docs/common.js";
test("cost sheet: the letterhead stays inside the summary box's right edge, the address inside its frame", () => {
  const upTo = (n) => CS_COL7185.slice(0, n).reduce((a, x) => a + x, 0);
  const { frame, box, addr, mark } = CS_PLACE7185;
  assert.ok(box.x + box.cx <= upTo(10) && box.x >= frame.x + frame.cx);
  const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.cx <= b.x + b.cx && a.y + a.cy <= b.y + b.cy;
  assert.ok(inside(addr, frame) && inside(mark, box));
});
test("cost sheet: every row fills twelve columns, title and box edge over A to J", () => {
  const ctx = { inv: { ship: {}, invoiceNo: "X", date: "2026-12-31" } };
  const rows = cs28Rows7185(ctx, { id: "s" }, []);
  rows.forEach((r) => assert.equal(r.cells.reduce((n, [s]) => n + s, 0), 12));
  const title = rows.find((r) => r.cells[0][1] === "COST SHEET");
  assert.equal(title.cells[0][0], 10);
  const last = rows.findIndex((r) => String(r.cells[0][1]).includes("Including Profit"));
  assert.deepEqual(rows[last + 1].cells.map((c) => c[0]), [10, 2]);
});
test("page 2 links nothing to an empty cell, and keeps the others", () => {
  const g1 = { rows: [[{ v: "" }, { v: "x" }, { f: "SUM(A1:A2)" }]] };
  const g2 = { rows: [[{ f: "Page1!A1", s: 1 }, { f: "Page1!B1" }, { f: "Page1!C1" }]] };
  dropBlankLinks(g2, g1);
  assert.deepEqual(g2.rows[0], [{ v: "", s: 1 }, { f: "Page1!B1" }, { f: "Page1!C1" }]);
});
test("a margin page's empty lines are kept on screen", () => {
  assert.equal(keepLines('<tr class="gd fl"><td>'), '<tr class="gd fl mg"><td>');
  assert.equal(keepLines('<tr class="ln"><td>'), '<tr class="ln"><td>');
});

/* ---- V-7.18.6 · search ----------------------------------------------------- */
import { oneOff, search } from "../src/lib/search.js";
const SEARCH_VIEWS = [["home", "/", "Dashboard", "home"], ["orders", "/orders", "Purchase Orders", "orders.entry"], ["po-reports", "/po-reports", "PO Reports", "orders.reports"],
  ["packing", "/packing", "Packing", "shipment.packing"], ["shipments", "/shipments", "Shipment details", "shipment.details"],
  ["supplier-reports", "/supplier-reports", "Suppliers' Reports", "shipment.reports"], ["pre-shipment", "/pre-shipment", "Pre-Shipment Reports", "pre-shipment"],
  ["post-shipment", "/post-shipment", "Post Shipment Reports", "post-shipment"], ["documents", "/documents", "All Documents", ["pre-shipment", "orders.reports"]],
  ["setup", "/setup", "Setup", ["setup.items", "setup.parties"]]].map(([id, to, label, perm]) => ({ id, to, label, perm, desc: "", title: label }));
const searchData = {
  suppliers: [{ id: "s1", code: "Oswin", name: "Oswin Plastics", place: "Daman" }, { id: "s2", code: "Kiran", name: "Kiran Plastics" }],
  buyers: [{ id: "b1", name: "Corecomp Pty Ltd", brand: "G D Watermark" }],
  transports: [{ id: "t1", name: "Shree Roadways", supplier_ids: ["s1"] }],
  items: [{ id: "i1", code: "PP1518", gd: "PP1518", supplier_id: "s1", description: "P/RISER", barcode: "9319696015184" }],
  options: { terms_delivery: ["FOB MUMBAI"], banks: [] },
  pos: [{ po: "2036486", date: "2026-12-01", buyer_id: "b1", suppliers: ["s1", "s2"], ordered: 30, pending: 3, detail: [{ supplier_id: "s1", ordered: 10, pending: 0 }, { supplier_id: "s2", ordered: 20, pending: 3 }] },
    { po: "2035005", date: "2026-10-01", buyer_id: "b1", suppliers: ["s2"], ordered: 5, pending: 0, detail: [] }],
  invoices: [{ id: "v1", invoice_no: "JG/26-27/6015", date: "2026-12-21", buyer_id: "b1", status: "Shipped", ship: { containerSize: "20" }, lines: [{ supplier_id: "s1", boxes: 10 }, { supplier_id: "s2", boxes: 4 }], po_legs: { i1: [{ po: "2036486", boxes: 10 }] } },
    { id: "v2", invoice_no: "JG/26-27/6014", date: "2026-12-10", buyer_id: "b1", status: "", ship: {}, lines: [{ supplier_id: "s2", boxes: 4 }], po_legs: {} }],
};
const look = (q, extra = {}) => search({ q, data: searchData, views: SEARCH_VIEWS, ...extra });
const titles = (r) => r.sections.map((s) => s.title);
const sec = (r, title) => r.sections.find((s) => s.title === title)?.rows || [];

test("search: a supplier lists its settings, orders, invoices and papers, in any case", () => {
  for (const q of ["oswin", "OSWIN", " Oswin  ", "osw"]) {
    const r = look(q);
    assert.deepEqual(titles(r), ["Setup & additional settings", "Purchase orders", "Invoices", "PO Reports", "Suppliers' Reports", "Pre-Shipment Reports", "Post Shipment Reports"], q);
    assert.deepEqual(sec(r, "Purchase orders").map((x) => x.label), ["2036486"]);
    assert.deepEqual(sec(r, "Invoices").map((x) => x.label), ["JG/26-27/6015"]);
    assert.ok(sec(r, "Suppliers' Reports").every((x) => /inv=v1/.test(x.to) && /sup=s1/.test(x.to) && x.to.startsWith("/supplier-reports?")));
  }
});
test("search: an invoice by any way of typing its number opens its papers", () => {
  for (const q of ["6015", "JG/26-27/6015", "jg26276015", "26-27/6015", "jg 6015", "invoice 6015"]) {
    const r = look(q);
    assert.equal(r.sections[0].title, "Invoice JG/26-27/6015", q);
    assert.deepEqual(r.sections[0].rows.map((x) => x.label), ["Open JG/26-27/6015", "Order 2036486"], q);
    assert.ok(["Suppliers' Reports", "Pre-Shipment Reports", "Post Shipment Reports"].every((t) => titles(r).includes(t)), q);
  }
  // The LUT letters and the air papers are not this invoice's.
  const names = look("6015").sections.flatMap((s) => s.rows.map((x) => x.to || ""));
  assert.ok(!names.some((t) => /doc=(8A|8B|8C|30A|16A|26A)&/.test(t)));
});
test("search: part of a number suggests, and picking completes it", () => {
  const r = look("601");
  assert.deepEqual(sec(r, "Invoices").map((x) => x.label), ["JG/26-27/6015", "JG/26-27/6014"]);
  assert.equal(titles(r)[0], "Invoices");
  const next = look(sec(r, "Invoices")[1].fill);
  assert.equal(next.sections[0].title, "Invoice JG/26-27/6014");
  assert.deepEqual(sec(look("203"), "Purchase orders").map((x) => x.label), ["2036486", "2035005"]);
});
test("search: an order opens its own papers and those of the invoice that cleared it", () => {
  const r = look("PO 2036486");
  assert.equal(r.sections[0].title, "Purchase order 2036486");
  assert.deepEqual(r.sections[0].rows.map((x) => x.label), ["Open order 2036486", "Invoice JG/26-27/6015"]);
  assert.ok(sec(r, "PO Reports").every((x) => /po=2036486/.test(x.to)));
  assert.ok(sec(r, "Pre-Shipment Reports").every((x) => /inv=v1/.test(x.to)));
});
test("search: words beside the number name the supplier and the paper", () => {
  const r = look("6015 oswin vgm");
  assert.deepEqual(r.sections.flatMap((s) => s.docs ? s.rows : []).map((x) => x.to), ["/pre-shipment?doc=27&inv=v1"]);   // the whole container's weight
  assert.ok(sec(look("6015 oswin packing"), "Suppliers' Reports").some((x) => x.to === "/supplier-reports?doc=7&inv=v1&sup=s1"));
  assert.deepEqual(look("6015 nonsense").sections, []);
});
test("search: settings, documents, items, and nothing invented", () => {
  assert.ok(look("additional setting ").sections[0].rows.some((x) => x.label === "Additional settings" && x.to === "/setup?tab=additional"));
  assert.ok(sec(look("fob"), "Setup").some((x) => x.label === "FOB MUMBAI"));
  assert.ok(sec(look("proforma"), "Documents").some((x) => x.label === "Proforma"));
  assert.equal(sec(look("pp 1518"), "Items").length, 1);
  assert.equal(sec(look("6015"), "Items").length, 0);           // only inside a bar code
  assert.deepEqual(look("9999").sections, []);
});
test("search: a name one letter out is offered and said so; a number never is", () => {
  const r = look("oswing");
  assert.equal(r.near, "oswin");
  assert.equal(titles(r)[0], "Setup & additional settings");
  assert.equal(look("6016").near, undefined);
  assert.ok(oneOff("kiran", "kirna") && oneOff("oswin", "osin") && oneOff("oswin", "oswim") && !oneOff("oswin", "kiran") && !oneOff("abcd", "abxy"));
});
test("search: offers only what the person may open", () => {
  const has = (p) => [].concat(p).some((x) => x === "pre-shipment");
  const r = look("6015", { has });
  const to = r.sections.flatMap((s) => s.rows).map((x) => x.to).filter(Boolean);
  assert.ok(to.length && !to.some((t) => /^\/(shipments|orders|setup)/.test(t) || /doc=35/.test(t)));
  assert.ok(!titles(look("oswin", { has })).some((t) => t.startsWith("Setup")));
  assert.ok(!sec(look("activity"), "Setup").length && sec(look("activity", { isAdmin: true }), "Setup").length);
});
