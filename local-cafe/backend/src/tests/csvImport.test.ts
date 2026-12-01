import assert from "node:assert/strict";
import test from "node:test";
import { parseCsvBoolean, parseCsvRows, parseCsvSizes } from "../lib/csv.js";

test("parseCsvRows handles BOM, # guide lines, CRLF, quoted commas, and flexible headers", () => {
  const csv =
    "\uFEFF# comment row ignored\r\n" +
    "# another guide line\r\n" +
    "Name,Category,Price,Description,Is Veg,Sizes\r\n" +
    'Cappuccino,Coffee,149,"Creamy espresso, microfoam",yes,"Regular:149|Large:199"\r\n' +
    '"Chicken ""Hot"" Momo",Momo,169,"Spicy, juicy",false,\r\n';

  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].data.name, "Cappuccino");
  assert.equal(rows[0].data.category, "Coffee");
  assert.equal(rows[0].data.description, "Creamy espresso, microfoam");
  assert.equal(rows[0].data.isveg, "yes");
  assert.equal(rows[1].data.name, 'Chicken "Hot" Momo');
  assert.equal(rows[1].lineNumber, 5);
});

test("parseCsvBoolean and parseCsvSizes parse variants accurately", () => {
  assert.equal(parseCsvBoolean("true", false), true);
  assert.equal(parseCsvBoolean("YES", false), true);
  assert.equal(parseCsvBoolean("false", true), false);
  assert.equal(parseCsvBoolean("non-veg", true), false);
  assert.equal(parseCsvBoolean("", true), true);

  assert.deepEqual(parseCsvSizes("Regular:149|Large:199"), [
    { label: "Regular", price: 149 },
    { label: "Large", price: 199 },
  ]);
  assert.deepEqual(parseCsvSizes('[{"label":"Half","price":99}]'), [
    { label: "Half", price: 99 },
  ]);
});
