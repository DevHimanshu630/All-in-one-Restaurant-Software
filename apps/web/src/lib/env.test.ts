import { describe, expect, it } from "vitest";
import { parsePublicEnv } from "./env";

describe("parsePublicEnv", () => {
  it("accepts a URL and removes a trailing slash", () => {
    expect(
      parsePublicEnv({ NEXT_PUBLIC_API_URL: "http://localhost:4000/" }),
    ).toEqual({ NEXT_PUBLIC_API_URL: "http://localhost:4000" });
  });

  it("names the variable when it is missing or invalid", () => {
    expect(() => parsePublicEnv({})).toThrow(/NEXT_PUBLIC_API_URL/);
    expect(() =>
      parsePublicEnv({ NEXT_PUBLIC_API_URL: "localhost:4000" }),
    ).toThrow(/NEXT_PUBLIC_API_URL/);
  });
});
