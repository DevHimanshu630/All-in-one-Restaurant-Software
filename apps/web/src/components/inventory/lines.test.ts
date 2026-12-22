import { describe, expect, it } from "vitest";
import type { Item } from "@/lib/inventory";
import { type DraftLine, readLines } from "./lines";

const sugar = { id: "i1", name: "Sugar", trackBatches: true, trackExpiry: true, units: [], baseUnit: "g", purchaseUnit: null } as unknown as Item;
const line: DraftLine = { key: 1, item: sugar, quantity: "2", unit: "kg", price: "40", gst: "0", batchNumber: "", expiryOn: "" };

describe("readLines", () => {
  it("asks for the batch of a batch-tracked item when stock comes in", () => {
    const { problems, ready } = readLines([line], { price: "required" });
    expect(problems[1]).toEqual({ batchNumber: "Enter the batch number.", expiryOn: "Enter the expiry date." });
    expect(ready).toHaveLength(0);
  });

  it("does not ask for a batch on a document that shows no batch fields", () => {
    // A purchase order, a request and a transfer name no batch: nothing may block them unseen.
    const { problems, ready } = readLines([line], { price: "required", batches: false });
    expect(problems).toEqual({});
    expect(ready).toEqual([{ line, item: sugar, quantity: 2, pricePaise: 4000 }]);
  });
});
