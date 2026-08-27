import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error The executable ESM harness intentionally has no declaration file.
import * as benchmark from "../scripts/mtplx-benchmark.mjs";

const {
  createManifest,
  evaluateCandidate,
  hasArBatchProof,
  validateEndpoint,
  validateForcedToolResponse,
  validateSoftJsonResponse,
} = benchmark;

const exec = promisify(execFile);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { force: true, recursive: true })),
  );
});

function completion(message: Record<string, unknown>, finishReason = "stop") {
  return {
    choices: [{ message, finish_reason: finishReason }],
    usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
    mtplx_stats: { generation_mode: "mtp" },
  };
}

function cells(multiplier = 1) {
  return ["soft-json", "forced-tool"].flatMap((workload) => [
    {
      workload,
      concurrency: 1,
      medianMs: 100 * multiplier,
      p95Ms: 110 * multiplier,
      p99Ms: 115 * multiplier,
      outputTokensPerSecond: 10,
      waveRates: [10, 10, 10],
    },
    {
      workload,
      concurrency: 2,
      medianMs: 150 * multiplier,
      p95Ms: 180 * multiplier,
      p99Ms: 190 * multiplier,
      outputTokensPerSecond: 20 / multiplier,
      waveRates: [20 / multiplier, 20 / multiplier, 20 / multiplier],
    },
  ]);
}

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    workloads: [{ name: "soft-json" }, { name: "forced-tool" }],
    failures: {
      httpFailures: 0,
      timeoutFailures: 0,
      emptyFailures: 0,
      malformedFailures: 0,
      schemaFailures: 0,
      toolFailures: 0,
      telemetryFailures: 0,
    },
    cells: cells().map((cell) =>
      cell.concurrency === 2
        ? { ...cell, outputTokensPerSecond: 30, waveRates: [30, 30, 30] }
        : cell,
    ),
    records: [
      {
        kind: "completion",
        phase: "measured",
        concurrency: 2,
        mtplxStats: {
          scheduler_lane: "ar_batch",
          active_batch_size: 2,
          ar_batch_max_observed: 2,
        },
      },
    ],
    memory: {
      pre: { available: true, swapMiB: 100, headroomGiB: 12, pressure: "normal" },
      post: { available: true, swapMiB: 100, headroomGiB: 12, pressure: "normal" },
      swapDeltaMiB: 0,
    },
    ...overrides,
  };
}

describe("MTPLX benchmark boundaries", () => {
  it.each([
    [undefined, "explicit"],
    ["https://127.0.0.1:18000", "HTTP"],
    ["http://example.com:18000", "loopback"],
    ["http://127.0.0.1:8000", "protected"],
    ["http://127.0.0.1:8888", "protected"],
  ])("rejects unsafe endpoint %s", (value, message) => {
    expect(() => validateEndpoint(value)).toThrow(message);
  });

  it.each(["http://127.0.0.1:18000", "http://localhost:18000", "http://[::1]:18000"])(
    "accepts loopback canary endpoint %s",
    (value) => expect(validateEndpoint(value).port).toBe("18000"),
  );

  it("builds a bounded, Hindsight-shaped dry-run manifest", () => {
    const manifest = createManifest({
      url: "http://127.0.0.1:18000",
      mode: "ar_batch",
      warmupWaves: 2,
      measuredWaves: 10,
      concurrency: [1, 2],
    });
    expect(manifest.dryRun).toBe(true);
    expect(manifest.workloads).toHaveLength(2);
    for (const workload of manifest.workloads) {
      expect(workload.body).toMatchObject({
        stream: false,
        max_tokens: 96,
        seed: 7,
        generation_mode: "ar",
      });
      expect(workload.body).not.toHaveProperty("response_format");
      expect(JSON.stringify(workload.body)).toContain("local benchmark uses unified memory");
    }
    expect(
      manifest.workloads.find((item: { name: string }) => item.name === "forced-tool")?.body.tools,
    ).toHaveLength(1);
  });
});

describe("MTPLX response validation", () => {
  it("accepts valid soft JSON", () => {
    expect(
      validateSoftJsonResponse(
        completion({ content: '```json\n{"content":"x","tags":["a"]}\n```' }),
      ),
    ).toEqual({ content: "x", tags: ["a"] });
  });

  it.each(["", "not-json", '{"content":"x"}', '{"tags":[]}'])(
    "rejects invalid soft JSON %s",
    (content) => expect(() => validateSoftJsonResponse(completion({ content }))).toThrow(),
  );

  it("accepts exactly one valid forced tool call", () => {
    const response = completion(
      {
        tool_calls: [
          {
            function: {
              name: "extract_memory",
              arguments: '{"content":"x","tags":["a"]}',
            },
          },
        ],
      },
      "tool_calls",
    );
    expect(validateForcedToolResponse(response)).toEqual({ content: "x", tags: ["a"] });
  });

  it("rejects missing, multiple, malformed, or wrong forced tool calls", () => {
    expect(() => validateForcedToolResponse(completion({}))).toThrow();
    expect(() =>
      validateForcedToolResponse(
        completion({ tool_calls: [{ function: {} }, { function: {} }] }, "tool_calls"),
      ),
    ).toThrow();
    expect(() =>
      validateForcedToolResponse(
        completion(
          { tool_calls: [{ function: { name: "wrong", arguments: "{}" } }] },
          "tool_calls",
        ),
      ),
    ).toThrow();
  });
});

describe("MTPLX adoption gates", () => {
  it("requires one strict server telemetry record", () => {
    expect(
      hasArBatchProof({
        scheduler_lane: "ar_batch",
        active_batch_size: 2,
        ar_batch_max_observed: 2,
      }),
    ).toBe(true);
    expect(hasArBatchProof({ scheduler_lane: "ar_batch", active_batch_size: 2 })).toBe(false);
    expect(hasArBatchProof({ active_batch_size: 8, ar_batch_max_observed: 8 })).toBe(false);
  });

  it("accepts only a complete passing candidate", () => {
    const result = evaluateCandidate(candidate(), { cells: cells() });
    expect(result.adoptable).toBe(true);
    expect(result.gates).toMatchObject({ zeroFailures: true, batching: true, memory: true });
  });

  it("rejects failures, missing batching, regressions, and unavailable memory", () => {
    expect(
      evaluateCandidate(candidate({ failures: { ...candidate().failures, toolFailures: 1 } }), {
        cells: cells(),
      }).adoptable,
    ).toBe(false);
    expect(evaluateCandidate(candidate({ records: [] }), { cells: cells() }).adoptable).toBe(false);
    expect(evaluateCandidate(candidate({ cells: cells(2) }), { cells: cells() }).adoptable).toBe(
      false,
    );
    expect(
      evaluateCandidate(
        candidate({
          memory: {
            pre: { available: false },
            post: { available: false },
            swapDeltaMiB: null,
          },
        }),
        { cells: cells() },
      ).adoptable,
    ).toBe(false);
  });
});

describe("MTPLX benchmark CLI", () => {
  it("defaults to dry-run without touching the endpoint", async () => {
    const { stdout } = await exec(process.execPath, [
      "scripts/mtplx-benchmark.mjs",
      "--url",
      "http://127.0.0.1:18000",
      "--mode",
      "serial",
    ]);
    expect(JSON.parse(stdout)).toMatchObject({ dryRun: true, mode: "serial" });
  });

  it("writes a complete valid serial artifact against a bounded fixture", async () => {
    const requests: Array<{ path?: string; body?: Record<string, unknown> }> = [];
    const server = createServer(async (request, response) => {
      let text = "";
      for await (const chunk of request) text += chunk;
      const body = text ? JSON.parse(text) : undefined;
      requests.push({ ...(request.url === undefined ? {} : { path: request.url }), body });
      response.setHeader("content-type", "application/json");
      if (request.url === "/health") {
        response.end(
          JSON.stringify({ ok: true, model: "fixture", scheduler: { config: { mode: "serial" } } }),
        );
      } else if (request.url === "/metrics") {
        response.end(JSON.stringify({ latest: null, recent: [] }));
      } else if (body?.tools) {
        response.end(
          JSON.stringify(
            completion(
              {
                tool_calls: [
                  {
                    function: {
                      name: "extract_memory",
                      arguments: '{"content":"x","tags":["a"]}',
                    },
                  },
                ],
              },
              "tool_calls",
            ),
          ),
        );
      } else {
        response.end(JSON.stringify(completion({ content: '{"content":"x","tags":["a"]}' })));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("fixture did not bind");
    const directory = await mkdtemp(join(tmpdir(), "mtplx-benchmark-test-"));
    temporaryDirectories.push(directory);
    const output = join(directory, "serial.json");
    try {
      await exec(process.execPath, [
        "scripts/mtplx-benchmark.mjs",
        "--run",
        "--url",
        `http://127.0.0.1:${address.port}`,
        "--mode",
        "serial",
        "--warmup-waves",
        "0",
        "--measured-waves",
        "1",
        "--concurrency",
        "1",
        "--output",
        output,
      ]);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
    const artifact = JSON.parse(await readFile(output, "utf8"));
    expect(artifact).toMatchObject({
      version: 1,
      mode: "serial",
      failures: {
        httpFailures: 0,
        timeoutFailures: 0,
        emptyFailures: 0,
        malformedFailures: 0,
        schemaFailures: 0,
        toolFailures: 0,
        telemetryFailures: 0,
      },
      gates: { baselineValid: true },
      adoptable: false,
    });
    expect(
      artifact.records.filter((item: { kind: string }) => item.kind === "completion"),
    ).toHaveLength(2);
    expect(artifact.cells).toHaveLength(2);
    expect(requests.every((request) => !request.path?.includes("/banks/"))).toBe(true);
  });
});
