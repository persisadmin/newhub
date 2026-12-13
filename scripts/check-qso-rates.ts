/**
 * Checks for the published-rate extraction rules.
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/check-qso-rates.ts
 *
 * The schedules are read from images, so the rules that turn what the model
 * saw into a price row are worth asserting: rate shapes (a min–max range vs a
 * day-rate/month-rate pair), unit cleanup, "Ditto" inheritance and sub-row
 * parenting.
 */
import { parsePublishedRateRows } from "../lib/services/qso-rates";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failures++;
    console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

/* ---- a range keeps both ends ---- */
const range = parsePublishedRateRows([
  { description: "General Labour", rateText: "RM80.00 - RM100.00", price: 80, priceMax: 100, unit: "Day", itemNo: "1", section: "(A) GENERAL" },
]);
check("range: low end is the price", range[0].price, 80);
check("range: high end is kept", range[0].priceMax, 100);

/* ---- a dual day/month rate is NOT a range ---- */
const dual = parsePublishedRateRows([
  { description: "25 tonne vibrate roller", rateText: "RM550.00 / RM8,300.00", price: 550, priceMax: 8300, unit: "Day (8 hours) / Month", itemNo: "7", section: "(A) GENERATOR" },
]);
check("dual rate: the day rate is the price", dual[0].price, 550);
check("dual rate: no max is carried", dual[0].priceMax, null);
check("dual rate: the unit matches the kept rate", dual[0].unit, "Day");

/* ---- units are cleaned ---- */
const units = parsePublishedRateRows([
  { description: "Site security", rateText: "RM8.00 - RM10.00", price: 8, priceMax: 10, unit: "Hour per Guard", itemNo: "1" },
  { description: "Lorry hire", rateText: "RM500.00", price: 500, unit: "No (Rental)", itemNo: "2" },
  { description: "Roller", rateText: "RM900.00", price: 900, unit: "Day (8 hours)", itemNo: "3" },
]);
check("unit: 'Hour per Guard' -> 'Hour'", units[0].unit, "Hour");
check("unit: 'No (Rental)' -> 'No'", units[1].unit, "No");
check("unit: 'Day (8 hours)' -> 'Day'", units[2].unit, "Day");

/* ---- "Ditto" inherits the row above ---- */
const ditto = parsePublishedRateRows([
  { description: "Labour to lay cement & sand screed to floor; 50mm thick", rateText: "RM9.00", price: 9, unit: "M2", itemNo: "1" },
  { description: "Ditto ; 25mm thick", rateText: "RM7.00", price: 7, unit: "M2", itemNo: "2" },
]);
check(
  "ditto: the detail is kept and the parent prepended",
  ditto[1].description,
  "Labour to lay cement & sand screed to floor; 50mm thick — 25mm thick"
);

/* ---- a sub-row inherits its parent ---- */
const sub = parsePublishedRateRows([
  { description: "Labour to install 1.0mm thick metal door frame as below:-", rateText: "RM18.00", price: 18, unit: "No", itemNo: "3" },
  { description: "Overall size : 2400 x 3000mm wide", rateText: "RM20.00", price: 20, unit: "No", itemNo: null },
]);
check("sub-row: the parent is prepended", sub[1].description.startsWith("Labour to install 1.0mm"), true);

/* ---- a row with no price is dropped ---- */
const dropped = parsePublishedRateRows([
  { description: "Has a rate", rateText: "RM10.00", price: 10, unit: "No", itemNo: "1" },
  { description: "Has no rate", rateText: null, price: null, unit: null, itemNo: "2" },
]);
check("a row with no price is dropped", dropped.length, 1);

/* ---- duplicate rows from an overlapping strip are merged ---- */
const dupes = parsePublishedRateRows([
  { description: "General Labour", rateText: "RM80.00 - RM100.00", price: 80, priceMax: 100, unit: "Day", itemNo: "1" },
  { description: "General Labour", rateText: "RM80.00 - RM100.00", price: 80, priceMax: 100, unit: "Day", itemNo: "1" },
]);
check("a row seen twice is kept once", dupes.length, 1);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll published-rate checks passed.");
