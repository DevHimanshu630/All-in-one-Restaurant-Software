import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "./api-client";

function client(response: Response | Error) {
  const fetchMock = vi.fn<typeof fetch>(() =>
    response instanceof Error
      ? Promise.reject(response)
      : Promise.resolve(response),
  );
  return {
    fetchMock,
    api: createApiClient({ baseUrl: "http://api.test", fetch: fetchMock }),
  };
}

const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "x-request-id": "req-1" },
    ...init,
  });

describe("api client", () => {
  it("calls the /api/v1 prefix and returns parsed JSON", async () => {
    const { api, fetchMock } = client(json({ status: "ok" }));
    await expect(api("/health")).resolves.toEqual({ status: "ok" });
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "http://api.test/api/v1/health",
    );
  });

  it("adds query parameters and skips undefined ones", async () => {
    const { api, fetchMock } = client(json({ data: [] }));
    await api("/menu-items", {
      query: { page: 2, sort: "name:asc", outletId: undefined },
    });
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "http://api.test/api/v1/menu-items?page=2&sort=name%3Aasc",
    );
  });

  it("sends the body as JSON", async () => {
    const { api, fetchMock } = client(json({ id: "1" }, { status: 201 }));
    await api("/menu-items", { method: "POST", body: { name: "Dosa" } });
    const init = fetchMock.mock.calls[0][1]!;
    expect(init.body).toBe('{"name":"Dosa"}');
    expect(init.headers).toMatchObject({ "Content-Type": "application/json" });
  });

  it("turns the standard error format into an ApiError", async () => {
    const { api } = client(
      json(
        {
          error: {
            code: "VALIDATION_FAILED",
            message: "Request validation failed",
            details: [{ field: "name", message: "Required" }],
            requestId: "req-9",
          },
        },
        { status: 400 },
      ),
    );
    const error = await api("/menu-items", { method: "POST", body: {} }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: "VALIDATION_FAILED",
      message: "Request validation failed",
      details: [{ field: "name", message: "Required" }],
      requestId: "req-9",
    });
  });

  it("handles an error response that is not JSON", async () => {
    const { api } = client(
      new Response("<html>Bad gateway</html>", {
        status: 502,
        headers: { "x-request-id": "req-2" },
      }),
    );
    await expect(api("/health")).rejects.toMatchObject({
      status: 502,
      code: "HTTP_502",
      requestId: "req-2",
    });
  });

  it("keeps the response body on the error", async () => {
    const { api } = client(
      json({ status: "error", checks: { database: "down" } }, { status: 503 }),
    );
    await expect(api("/health")).rejects.toMatchObject({
      status: 503,
      body: { checks: { database: "down" } },
    });
  });

  it("reports a network failure with a clear message", async () => {
    const { api } = client(new TypeError("Failed to fetch"));
    await expect(api("/health")).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
      message: expect.stringMatching(/Cannot reach the server/),
    });
  });

  it("returns undefined for 204 No Content", async () => {
    const { api } = client(new Response(null, { status: 204 }));
    await expect(api("/menu-items/1", { method: "DELETE" })).resolves.toBe(
      undefined,
    );
  });
});
