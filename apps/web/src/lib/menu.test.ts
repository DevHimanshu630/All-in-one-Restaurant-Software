import { describe, expect, it } from "vitest";
import { fileUrl, formatRate, groupRule, imageProblem, optionsLine, parseRate, parseRupees, priceLabel, priceProblem, priceWithTax, rupeesText, taxLine } from "./menu";

describe("menu helpers", () => {
  it("shows rates as percentages", () => {
    expect(formatRate(500)).toBe("5%");
    expect(formatRate(250)).toBe("2.5%");
    expect(formatRate(1225)).toBe("12.25%");
    expect(formatRate(0)).toBe("0%");
  });

  it("reads a typed percentage", () => {
    expect(parseRate("5")).toBe(500);
    expect(parseRate(" 2.5 % ")).toBe(250);
    expect(parseRate("12.25")).toBe(1225);
    expect(parseRate("100")).toBe(10000);
    expect(parseRate("101")).toBeUndefined();
    expect(parseRate("5.555")).toBeUndefined();
    expect(parseRate("five")).toBeUndefined();
    expect(parseRate("")).toBeUndefined();
  });

  it("reads a typed price without decimal mistakes", () => {
    expect(parseRupees("249")).toBe(24900);
    expect(parseRupees("249.5")).toBe(24950);
    expect(parseRupees("₹ 1,249.50")).toBe(124950);
    expect(parseRupees("0")).toBe(0);
    expect(parseRupees("0.07")).toBe(7);
    expect(parseRupees("19.99")).toBe(1999);
    expect(parseRupees("249.555")).toBeUndefined();
    expect(parseRupees("-5")).toBeUndefined();
    expect(parseRupees("abc")).toBeUndefined();
  });

  it("puts a price back into a field", () => {
    expect(rupeesText(24900)).toBe("249");
    expect(rupeesText(24950)).toBe("249.50");
    expect(rupeesText(5)).toBe("0.05");
    expect(rupeesText(0)).toBe("0");
  });

  it("explains a wrong price", () => {
    expect(priceProblem("")).toMatch(/Enter a price/);
    expect(priceProblem("12.345")).toMatch(/such as/);
    expect(priceProblem("0")).toBeUndefined();
  });

  it("says where an item's GST comes from", () => {
    expect(taxLine({ id: "x", name: "GST 5%", rateBps: 500, source: "default" })).toBe("GST 5% · restaurant default");
    expect(taxLine({ id: "x", name: "GST 18%", rateBps: 1800, source: "category" })).toBe("GST 18% · from its category");
  });

  it("works out what the guest pays", () => {
    expect(priceWithTax(10000, 500, false)).toBe("The guest pays ₹105.00 with GST at 5%.");
    expect(priceWithTax(10500, 500, true)).toBe("Includes ₹5.00 GST at 5%.");
    expect(priceWithTax(10000, 0, false)).toBe("No GST is charged on this item.");
  });

  it("puts an add-on rule in words", () => {
    expect(groupRule({ minSelect: 0, maxSelect: 1 })).toBe("Optional, choose 1");
    expect(groupRule({ minSelect: 0, maxSelect: 3 })).toBe("Optional, up to 3");
    expect(groupRule({ minSelect: 1, maxSelect: 1 })).toBe("Must choose 1");
    expect(groupRule({ minSelect: 1, maxSelect: 2 })).toBe("Must choose 1 to 2");
  });

  it("lists the options of a group, with extra prices", () => {
    expect(
      optionsLine([
        { name: "Roti", pricePaise: 0, status: "active" },
        { name: "Naan", pricePaise: 1500, status: "active" },
        { name: "Kulcha", pricePaise: 2000, status: "inactive" },
      ]),
    ).toBe("Roti · Naan +₹15");
  });

  it("shows one price, or the lowest size", () => {
    const variant = (pricePaise: number, status: "active" | "inactive" = "active") => ({ id: "v", name: "x", pricePaise, isDefault: false, status });
    expect(priceLabel({ pricePaise: 24900, variants: [] })).toBe("₹249");
    expect(priceLabel({ pricePaise: 24900, variants: [variant(24900), variant(14900)] })).toBe("From ₹149");
    expect(priceLabel({ pricePaise: 24900, variants: [variant(24900), variant(9900, "inactive")] })).toBe("₹249");
  });

  it("checks a chosen photo before uploading", () => {
    expect(imageProblem({ type: "image/jpeg", size: 300_000 })).toBeUndefined();
    expect(imageProblem({ type: "image/webp", size: 5 * 1024 * 1024 })).toBeUndefined();
    expect(imageProblem({ type: "image/gif", size: 1000 })).toMatch(/JPG, PNG or WebP/);
    expect(imageProblem({ type: "application/pdf", size: 1000 })).toMatch(/JPG, PNG or WebP/);
    expect(imageProblem({ type: "image/png", size: 5 * 1024 * 1024 + 1 })).toMatch(/larger than 5 MB/);
  });

  it("gives a stored file its full address", () => {
    expect(fileUrl("https://cdn.example.com/tenants/t/a-lg.webp")).toBe("https://cdn.example.com/tenants/t/a-lg.webp");
    expect(fileUrl("/api/v1/files/tenants/t/a-lg.webp")).toMatch(/^https?:\/\/[^/]+\/api\/v1\/files\/tenants\/t\/a-lg\.webp$/);
  });
});
