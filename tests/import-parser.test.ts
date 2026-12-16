import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseMarketplaceFile } from "../src/lib/imports/parser";

const csv = (rows: string[]) => Buffer.from(rows.join("\n"), "utf8");

describe("Flipkart Orders CSV parser", () => {
  it("groups multi-item orders and combines repeated SKU lines without losing quantity or value", async () => {
    const input = csv([
      "order_id,ordered_on,order_state,quantity,Selling Price Per Item,invoice_amount,product,sku",
      "FK-100,2026-12-01,Delivered,2,100.50,999.00,Bonsai Plant,SKU-A",
      "FK-100,2026-12-01,Delivered,1,75.00,999.00,Ceramic Vase,SKU-B",
      "FK-100,2026-12-01,Delivered,1,100.50,999.00,Bonsai Plant,SKU-A",
      "FK-101,2026-12-02,Shipped,1,50.00,50.00,Desk Planter,SKU-C",
    ]);

    const result = await parseMarketplaceFile("flipkart-orders.csv", input);

    assert.equal(result.rowCount, 4);
    assert.equal(result.orders.length, 2);
    assert.equal(result.totals.salePaise, 42650);
    const order = result.orders.find((row) => row.externalOrderId === "FK-100");
    assert.ok(order);
    assert.equal(order.grossAmountPaise, 37650);
    assert.equal(order.quantity, 4);
    assert.equal(order.items?.length, 2);

    const bonsai = order.items?.find((item) => item.sku === "SKU-A");
    assert.ok(bonsai);
    assert.equal(bonsai.quantity, 3);
    assert.equal(bonsai.grossAmountPaise, 30150);
    assert.equal(bonsai.unitPricePaise, 10050);
    assert.equal(bonsai.rawData.additional_rows instanceof Array, true);

    const vase = order.items?.find((item) => item.sku === "SKU-B");
    assert.ok(vase);
    assert.equal(vase.quantity, 1);
    assert.equal(vase.grossAmountPaise, 7500);
  });

  it("uses invoice_amount as a line-total fallback rather than multiplying it by quantity", async () => {
    const input = csv([
      "order_id,ordered_on,order_state,quantity,invoice_amount,product,sku",
      "FK-200,2026-12-03,Delivered,2,125.00,Table Decor,SKU-D",
    ]);

    const result = await parseMarketplaceFile("flipkart-orders.csv", input);
    const order = result.orders[0];

    assert.equal(order.grossAmountPaise, 12500);
    assert.equal(order.quantity, 2);
    assert.equal(order.unitPricePaise, 6250);
    assert.equal(order.items?.[0].grossAmountPaise, 12500);
  });

  it("records a validation error for rows without an order ID", async () => {
    const input = csv([
      "order_id,ordered_on,order_state,quantity,Selling Price Per Item,product,sku",
      ",2026-12-04,Delivered,1,99.00,Missing ID,SKU-E",
    ]);

    const result = await parseMarketplaceFile("flipkart-orders.csv", input);

    assert.equal(result.orders.length, 0);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /missing order_id/i);
  });

  it("preserves distinct orders even when they share the same SKU", async () => {
    const input = csv([
      "order_id,ordered_on,order_state,quantity,Selling Price Per Item,product,sku",
      "FK-301,2026-12-05,Delivered,1,80.00,Mini Planter,SKU-Z",
      "FK-302,2026-12-05,Delivered,2,80.00,Mini Planter,SKU-Z",
    ]);

    const result = await parseMarketplaceFile("flipkart-orders.csv", input);

    assert.equal(result.orders.length, 2);
    assert.deepEqual(result.orders.map((row) => row.externalOrderId), ["FK-301", "FK-302"]);
    assert.equal(result.totals.salePaise, 24000);
  });
});
