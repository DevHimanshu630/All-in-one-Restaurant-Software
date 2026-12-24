import { describe, expect, it } from "vitest";
import { deliveryAmountRows } from "./delivery";

describe("deliveryAmountRows", () => {
  it("shows the discount as money off and leaves out what is zero", () => {
    expect(deliveryAmountRows({ subtotalPaise: 70000, discountPaise: 5000, taxPaise: 0, chargesPaise: 2000, totalPaise: 67000 })).toEqual([
      { label: "Items", paise: 70000 },
      { label: "Discount", paise: -5000 },
      { label: "Packing and delivery", paise: 2000 },
    ]);
  });

  it("always shows the items line", () => {
    expect(deliveryAmountRows({ subtotalPaise: 0, discountPaise: 0, taxPaise: 0, chargesPaise: 0, totalPaise: 0 })).toEqual([{ label: "Items", paise: 0 }]);
  });
});
