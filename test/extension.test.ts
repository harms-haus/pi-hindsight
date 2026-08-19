import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import Schema from "typebox/schema";
import { describe, expect, it, vi } from "vitest";
import type { HindsightClient } from "../src/contracts.js";
import { formatHindsightOutput } from "../src/output.js";
import { recallSchema, reflectSchema, retainSchema } from "../src/schemas.js";
import { registerHindsightExtension } from "../src/index.js";

type Tool = {
  readonly name: string;
  readonly label: string;
  readonly parameters: object;
  readonly execute: (
    toolCallId: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    onUpdate?: (value: unknown) => void,
    ctx?: { readonly cwd: string },
  ) => Promise<unknown>;
};

function extensionApi(tools: Tool[]): ExtensionAPI {
  return {
    registerTool: (tool: Tool) => tools.push(tool),
  } as unknown as ExtensionAPI;
}

describe("pi-hindsight extension", () => {
  it("registers exactly three strict tools without startup work", () => {
    const tools: Tool[] = [];
    const environment = vi.fn(() => ({ HINDSIGHT_BANK_ID: "bank" }));
    const fetch = vi.fn();
    const fetchGetter = vi.fn(() => fetch);
    const clientFactory = vi.fn();
    registerHindsightExtension(extensionApi(tools), {
      environment,
      fetch: fetchGetter,
      client: clientFactory,
    });

    expect(tools.map(({ name, label, parameters }) => [name, label, parameters])).toEqual([
      ["retain", "Retain memory", retainSchema],
      ["recall", "Recall memory", recallSchema],
      ["reflect", "Reflect on memory", reflectSchema],
    ]);
    expect(environment).not.toHaveBeenCalled();
    expect(fetchGetter).not.toHaveBeenCalled();
    expect(clientFactory).not.toHaveBeenCalled();

    const validInputs = [
      { content: "rich source" },
      { query: "what happened?" },
      { query: "why?" },
    ];
    tools.forEach((tool, index) => {
      const validator = Schema.Compile(tool.parameters);
      expect(validator.Check(validInputs[index])).toBe(true);
      expect(validator.Check({ ...validInputs[index], unexpected: true })).toBe(false);
    });
  });

  it("maps all tool inputs to the Hindsight API and reuses one lazy client", async () => {
    const retain = vi.fn(async () => ({
      success: true,
      bank_id: "configured-bank",
      items_count: 1,
      async: false,
    }));
    const recall = vi.fn(async () => ({ results: [{ id: "fact-1", text: "Stored fact" }] }));
    const reflect = vi.fn(async () => ({
      text: "Synthesis",
      based_on: { memories: [] },
      trace: { tool_calls: [] },
    }));
    const client: HindsightClient = { retain, recall, reflect };
    const environment = vi.fn(() => ({
      HINDSIGHT_BANK_ID: "configured-bank",
      HINDSIGHT_API_URL: "http://memory.test",
    }));
    const fetchGetter = vi.fn(() => vi.fn());
    const clientFactory = vi.fn(() => client);
    const projectBankId = vi.fn(async () => "derived-bank");
    const tools: Tool[] = [];
    registerHindsightExtension(extensionApi(tools), {
      environment,
      fetch: fetchGetter,
      client: clientFactory,
      projectBankId,
    });
    const controller = new AbortController();

    const retained = await tools[0]!.execute(
      "retain-call",
      {
        content: "Alice chose PostgreSQL because concurrent updates need transactions.",
        context: "architecture decision",
        timestamp: "2026-08-19T12:00:00Z",
        tags: ["project:alpha"],
        metadata: { source: "meeting" },
        document_id: "decision-1",
        entities: [{ text: "PostgreSQL", type: "TECHNOLOGY" }],
        strategy: "exact",
        update_mode: "append",
      },
      controller.signal,
      undefined,
      { cwd: "/work/project" },
    );
    const recalled = await tools[1]!.execute(
      "recall-call",
      {
        query: "What happened last June?",
        bank_id: "call-bank",
        include_entities: false,
        include_chunks: true,
        include_source_facts: true,
        query_timestamp: "2026-08-19T12:00:00Z",
        min_scores: { semantic: 0.2 },
      },
      controller.signal,
      undefined,
      { cwd: "/work/project" },
    );
    const reflected = await tools[2]!.execute(
      "reflect-call",
      {
        query: "What should we do next?",
        include_facts: true,
        include_trace: true,
        apply_all_directives: true,
        fact_types: ["observation", "world"],
        exclude_mental_model_ids: ["stale-model"],
      },
      controller.signal,
      undefined,
      { cwd: "/work/project" },
    );

    expect(environment).toHaveBeenCalledOnce();
    expect(fetchGetter).toHaveBeenCalledOnce();
    expect(clientFactory).toHaveBeenCalledOnce();
    expect(projectBankId).not.toHaveBeenCalled();
    expect(retain).toHaveBeenCalledWith(
      "configured-bank",
      {
        items: [
          {
            content: "Alice chose PostgreSQL because concurrent updates need transactions.",
            context: "architecture decision",
            timestamp: "2026-08-19T12:00:00Z",
            tags: ["project:alpha"],
            metadata: { source: "meeting" },
            document_id: "decision-1",
            entities: [{ text: "PostgreSQL", type: "TECHNOLOGY" }],
            strategy: "exact",
            update_mode: "append",
          },
        ],
      },
      controller.signal,
    );
    expect(recall).toHaveBeenCalledWith(
      "call-bank",
      {
        query: "What happened last June?",
        budget: "high",
        max_tokens: 4_096,
        prefer_observations: false,
        tags_match: "any",
        query_timestamp: "2026-08-19T12:00:00Z",
        include: {
          entities: null,
          chunks: { max_tokens: 8_192 },
          source_facts: { max_tokens: 4_096 },
        },
        trace: false,
        min_scores: { semantic: 0.2 },
      },
      controller.signal,
    );
    expect(reflect).toHaveBeenCalledWith(
      "configured-bank",
      {
        query: "What should we do next?",
        budget: "low",
        max_tokens: 4_096,
        tags_match: "any",
        apply_all_directives: true,
        fact_types: ["observation", "world"],
        exclude_mental_models: false,
        exclude_mental_model_ids: ["stale-model"],
        include: { facts: {}, tool_calls: { output: false } },
      },
      controller.signal,
    );
    expect(retained).toMatchObject({ details: { operation: "retain", itemsCount: 1 } });
    expect(recalled).toMatchObject({ details: { operation: "recall", resultCount: 1 } });
    expect(reflected).toMatchObject({
      details: { operation: "reflect", hasEvidence: true, hasTrace: true },
    });
  });

  it("derives and caches the bank from the project when no override exists", async () => {
    const retain = vi.fn(async () => ({
      success: true,
      bank_id: "github.com:team:project",
      items_count: 1,
      async: false,
    }));
    const client: HindsightClient = {
      retain,
      recall: vi.fn(),
      reflect: vi.fn(),
    };
    const tools: Tool[] = [];
    const exec = vi.fn(async () => ({
      stdout: "git@github.com:Team/Project.git\n",
      stderr: "",
      code: 0,
      killed: false,
    }));
    const pi = {
      registerTool: (tool: Tool) => tools.push(tool),
      exec,
    } as unknown as ExtensionAPI;
    registerHindsightExtension(pi, {
      environment: () => ({ HINDSIGHT_API_URL: "http://memory.test" }),
      fetch: () => vi.fn(),
      client: () => client,
    });
    const cwd = await mkdtemp(join(tmpdir(), "pi-hindsight-extension-"));
    const ctx = { cwd };
    try {
      await tools[0]!.execute("first", { content: "first" }, undefined, undefined, ctx);
      await tools[0]!.execute("second", { content: "second" }, undefined, undefined, ctx);

      expect(exec).toHaveBeenCalledOnce();
      expect(exec).toHaveBeenCalledWith("git", ["config", "--get", "remote.origin.url"], {
        cwd,
        timeout: 5_000,
      });
      expect(JSON.parse(await readFile(join(cwd, ".pi", "hindsight.json"), "utf8"))).toEqual({
        bankId: "github.com:team:project",
      });
      expect(retain).toHaveBeenNthCalledWith(
        1,
        "github.com:team:project",
        { items: [{ content: "first" }] },
        undefined,
      );
      expect(retain).toHaveBeenNthCalledWith(
        2,
        "github.com:team:project",
        { items: [{ content: "second" }] },
        undefined,
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("stores truncated full responses in a private temporary file", async () => {
    const value = {
      results: Array.from({ length: 3_000 }, (_, index) => ({ index, text: "x".repeat(40) })),
    };
    const result = await formatHindsightOutput("recall", "bank", value);
    const outputPath = result.details.fullOutputPath;
    expect(result.details.truncated).toBe(true);
    expect(outputPath).toBeTypeOf("string");
    expect(result.content[0].text).toContain("Output truncated");
    expect(JSON.parse(await readFile(outputPath!, "utf8"))).toEqual(value);
    expect((await stat(outputPath!)).mode & 0o777).toBe(0o600);
    await rm(dirname(outputPath!), { recursive: true, force: true });
  });
});
