import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterAll, describe, expect, it } from "vitest";
import { registerHindsightExtension } from "../src/index.js";

type Tool = {
  readonly name: string;
  readonly execute: (
    toolCallId: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    onUpdate?: (value: unknown) => void,
    ctx?: { readonly cwd: string },
  ) => Promise<{ readonly content: readonly [{ readonly type: "text"; readonly text: string }] }>;
};

const enabled = process.env.HINDSIGHT_SMOKE === "1";
const suite = enabled ? describe : describe.skip;
const baseUrl = (process.env.HINDSIGHT_API_URL || "http://127.0.0.1:8888").replace(/\/+$/u, "");
const bankId = `pi-hindsight-smoke-${crypto.randomUUID()}`;
const apiKey = process.env.HINDSIGHT_API_KEY?.trim();

suite("live Hindsight service", () => {
  const tools: Tool[] = [];
  registerHindsightExtension(
    {
      registerTool: (tool: Tool) => tools.push(tool),
    } as unknown as ExtensionAPI,
    {
      environment: () => ({
        HINDSIGHT_API_URL: baseUrl,
        HINDSIGHT_API_KEY: apiKey,
        HINDSIGHT_BANK_ID: bankId,
        HINDSIGHT_TIMEOUT_MS: "330000",
      }),
    },
  );

  afterAll(async () => {
    const headers = new Headers();
    if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
    const response = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bankId)}`, {
      method: "DELETE",
      headers,
      signal: AbortSignal.timeout(30_000),
    }).catch(() => undefined);
    if (response && !response.ok && response.status !== 404) {
      throw new Error(`Temporary Hindsight bank cleanup returned ${response.status}`);
    }
  });

  it("retains, recalls, and reflects through the registered Pi tools", async () => {
    expect(tools.map(({ name }) => name)).toEqual(["retain", "recall", "reflect"]);
    const marker = crypto.randomUUID();
    const retained = await tools[0]!.execute(
      "retain-smoke",
      {
        content: `Smoke test marker ${marker}. Rowan chose PostgreSQL because transactions protect concurrent updates.`,
        context: "pi-hindsight integration test",
      },
      undefined,
      undefined,
      { cwd: process.cwd() },
    );
    expect(JSON.parse(retained.content[0].text)).toMatchObject({ success: true, items_count: 1 });

    const recalled = await tools[1]!.execute(
      "recall-smoke",
      {
        query: `Why did Rowan choose PostgreSQL? marker ${marker}`,
        budget: "high",
        max_tokens: 2_048,
      },
      undefined,
      undefined,
      { cwd: process.cwd() },
    );
    expect(JSON.parse(recalled.content[0].text).results).not.toHaveLength(0);

    const reflected = await tools[2]!.execute(
      "reflect-smoke",
      {
        query: `Why did Rowan choose PostgreSQL? Use marker ${marker} to find the source.`,
        budget: "low",
        max_tokens: 1_024,
        include_facts: true,
      },
      undefined,
      undefined,
      { cwd: process.cwd() },
    );
    expect(JSON.parse(reflected.content[0].text).text).toEqual(expect.any(String));
  }, 360_000);
});
