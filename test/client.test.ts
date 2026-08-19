import { describe, expect, it, vi } from "vitest";
import { createHindsightClient } from "../src/client.js";
import { loadHindsightConfig } from "../src/config.js";

describe("Hindsight HTTP client", () => {
  it("calls the three exact REST routes with auth, JSON, and caller cancellation", async () => {
    const responses = [
      { success: true, bank_id: "project:alpha", items_count: 1, async: false },
      { results: [{ id: "fact-1", text: "A fact" }] },
      { text: "A grounded answer" },
    ];
    const fetch = vi.fn(async () =>
      Promise.resolve(
        new Response(JSON.stringify(responses.shift()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const client = createHindsightClient(
      loadHindsightConfig({
        HINDSIGHT_API_URL: "https://memory.test/root",
        HINDSIGHT_API_KEY: "secret",
      }),
      fetch,
    );
    const controller = new AbortController();

    await client.retain(
      "project:alpha",
      { items: [{ content: "Remember this" }] },
      controller.signal,
    );
    await client.recall("project:alpha", { query: "What?" }, controller.signal);
    await client.reflect("project:alpha", { query: "Why?" }, controller.signal);

    expect(fetch).toHaveBeenCalledTimes(3);
    const calls = fetch.mock.calls as unknown as Array<[URL, RequestInit]>;
    expect(calls.map(([url]) => url.pathname)).toEqual([
      "/root/v1/default/banks/project%3Aalpha/memories",
      "/root/v1/default/banks/project%3Aalpha/memories/recall",
      "/root/v1/default/banks/project%3Aalpha/reflect",
    ]);
    for (const [, init] of calls) {
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("manual");
      expect(init.signal).toBeDefined();
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer secret");
      expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    }
    expect(JSON.parse(String(calls[0]![1].body))).toEqual({
      items: [{ content: "Remember this" }],
    });
  });

  it("does not send an authorization header without an API key", async () => {
    const fetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
      return new Response(
        JSON.stringify({ success: true, bank_id: "bank", items_count: 1, async: false }),
      );
    });
    const client = createHindsightClient(loadHindsightConfig({}), fetch);
    await client.retain("bank", { items: [{ content: "safe" }] });
  });

  it("reports caller cancellation without leaking transport errors", async () => {
    const fetch = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("transport internals should stay hidden")),
            { once: true },
          );
        }),
    );
    const client = createHindsightClient(loadHindsightConfig({}), fetch);
    const controller = new AbortController();
    const result = client.recall("bank", { query: "query" }, controller.signal);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    controller.abort();
    await expect(result).rejects.toThrow("Hindsight recall request aborted by caller");
    await expect(result).rejects.not.toThrow(/transport internals/u);
  });

  it("returns bounded Memory Defense diagnostics", async () => {
    const fetch = vi.fn(async () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            detail: {
              violations: [
                { detector: "sensitive_data", message: "Sensitive data pattern matched: API key" },
              ],
            },
          }),
          { status: 422 },
        ),
      ),
    );
    const client = createHindsightClient(loadHindsightConfig({}), fetch);
    await expect(
      client.retain("bank", { items: [{ content: "redacted in test" }] }),
    ).rejects.toThrow(
      "Hindsight retain request failed with status 422: sensitive_data: Sensitive data pattern matched: API key",
    );
  });

  it.each([
    ["retain", { nope: true }],
    ["recall", { results: [{ id: 1, text: "bad" }] }],
    ["reflect", { text: 42 }],
  ] as const)("rejects malformed %s responses", async (operation, response) => {
    const fetch = vi.fn(async () => Promise.resolve(new Response(JSON.stringify(response))));
    const client = createHindsightClient(loadHindsightConfig({}), fetch);
    const request =
      operation === "retain"
        ? client.retain("bank", { items: [{ content: "x" }] })
        : operation === "recall"
          ? client.recall("bank", { query: "x" })
          : client.reflect("bank", { query: "x" });
    await expect(request).rejects.toThrow(`Hindsight ${operation} response was malformed`);
  });
});
