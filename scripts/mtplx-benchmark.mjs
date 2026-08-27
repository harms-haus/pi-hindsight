#!/usr/bin/env node
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

const exec = promisify(execFile);
const DEFAULTS = Object.freeze({
  warmupWaves: 2,
  measuredWaves: 10,
  concurrency: [1, 2],
  timeoutMs: 120_000,
  maxTokens: 96,
  seed: 7,
});
const THRESHOLDS = Object.freeze({
  soloMedianRatio: 1.1,
  soloP95Ratio: 1.2,
  concurrentThroughputRatio: 1.2,
  maxBelowBaselineWaves: 1,
  concurrentP95Ratio: 1.5,
  concurrentP99Ratio: 2,
  minBatchWidth: 2,
  maxSwapDeltaMiB: 256,
  minHeadroomGiB: 8,
  minFreePercent: 10,
});
const SENTENCE =
  "The local benchmark uses unified memory to run transformer inference efficiently.";
const SCHEMA = Object.freeze({
  type: "object",
  properties: {
    content: { type: "string" },
    tags: { type: "array", items: { type: "string" } },
  },
  required: ["content", "tags"],
  additionalProperties: false,
});

class ProbeError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finiteNonNegative(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function validateEndpoint(value) {
  if (!value) throw new Error("an explicit MTPLX canary URL is required");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("invalid endpoint URL");
  }
  const hostname = url.hostname.replace(/^\[|\]$/gu, "");
  if (url.protocol !== "http:") throw new Error("canary endpoint must use HTTP");
  if (!["127.0.0.1", "localhost", "::1"].includes(hostname))
    throw new Error("canary endpoint must be loopback");
  const port = Number(url.port || 80);
  if ([8000, 8888].includes(port)) throw new Error("production ports are protected");
  if (url.username || url.password || url.search || url.hash)
    throw new Error("canary endpoint cannot contain credentials, query, or fragment");
  url.pathname = url.pathname.replace(/\/+$/u, "");
  return url;
}

function validatePayload(value) {
  if (
    !record(value) ||
    typeof value.content !== "string" ||
    !Array.isArray(value.tags) ||
    value.tags.some((tag) => typeof tag !== "string")
  )
    throw new ProbeError("schema", "response does not match the benchmark schema");
  return value;
}

function parseJsonText(text) {
  if (typeof text !== "string" || !text.trim())
    throw new ProbeError("empty", "response content is empty");
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/iu, "")
    .replace(/\s*```$/u, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new ProbeError("malformed", "response content is not JSON");
  }
}

export function validateSoftJsonResponse(value) {
  return validatePayload(parseJsonText(value?.choices?.[0]?.message?.content));
}

export function validateForcedToolResponse(value) {
  const choice = value?.choices?.[0];
  const calls = choice?.message?.tool_calls;
  if (choice?.finish_reason !== "tool_calls" || !Array.isArray(calls) || calls.length !== 1)
    throw new ProbeError("tool", "response must contain exactly one completed tool call");
  const fn = calls[0]?.function;
  if (fn?.name !== "extract_memory" || typeof fn.arguments !== "string")
    throw new ProbeError("tool", "tool name or arguments are invalid");
  return validatePayload(parseJsonText(fn.arguments));
}

export function hasArBatchProof(stats) {
  return !!(
    record(stats) &&
    stats.scheduler_lane === "ar_batch" &&
    finiteNonNegative(stats.active_batch_size) &&
    finiteNonNegative(stats.ar_batch_max_observed) &&
    stats.active_batch_size >= THRESHOLDS.minBatchWidth &&
    stats.ar_batch_max_observed >= THRESHOLDS.minBatchWidth
  );
}

function workloadDefinitions(mode, model) {
  const common = {
    model,
    stream: false,
    seed: DEFAULTS.seed,
    max_tokens: DEFAULTS.maxTokens,
    temperature: 0,
    top_p: 1,
    enable_thinking: false,
    generation_mode: mode === "ar_batch" ? "ar" : "mtp",
  };
  return [
    {
      name: "soft-json",
      body: {
        ...common,
        messages: [
          {
            role: "system",
            content: `Return only JSON matching this schema: ${JSON.stringify(SCHEMA)}`,
          },
          {
            role: "user",
            content: `Extract the content and useful tags from this sentence: ${SENTENCE}`,
          },
        ],
      },
      validate: validateSoftJsonResponse,
    },
    {
      name: "forced-tool",
      body: {
        ...common,
        messages: [
          {
            role: "user",
            content: `Call extract_memory for this sentence: ${SENTENCE}`,
          },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "extract_memory",
              description: "Extract content and tags from one sentence.",
              parameters: SCHEMA,
            },
          },
        ],
        tool_choice: "required",
      },
      validate: validateForcedToolResponse,
    },
  ];
}

export function createManifest({ url, mode, warmupWaves, measuredWaves, concurrency }) {
  const endpoint = validateEndpoint(url);
  return {
    dryRun: true,
    endpoint: endpoint.origin,
    mode,
    warmupWaves,
    measuredWaves,
    concurrency,
    workloads: workloadDefinitions(mode, "<server-model>").map(({ name, body }) => ({
      name,
      body,
    })),
    thresholds: THRESHOLDS,
  };
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

async function command(file, args) {
  try {
    return (await exec(file, args, { timeout: 10_000 })).stdout;
  } catch {
    return null;
  }
}

export async function snapshotMemory() {
  const [pressureText, swapText, vmText] = await Promise.all([
    command("/usr/bin/memory_pressure", ["-Q"]),
    command("/usr/sbin/sysctl", ["vm.swapusage"]),
    command("/usr/bin/vm_stat", []),
  ]);
  const freePercent = Number(pressureText?.match(/free percentage:\s*(\d+)%/iu)?.[1]);
  const swapMiB = Number(swapText?.match(/used\s*=\s*([\d.]+)M/iu)?.[1]);
  const pageSize = Number(vmText?.match(/page size of\s+(\d+) bytes/iu)?.[1]);
  const pages = (label) => Number(vmText?.match(new RegExp(`${label}:\\s+(\\d+)`, "iu"))?.[1]);
  const availablePages =
    pages("Pages free") +
    pages("Pages inactive") +
    pages("Pages speculative") +
    pages("Pages purgeable");
  const headroomGiB = (availablePages * pageSize) / 2 ** 30;
  const available = [freePercent, swapMiB, pageSize, availablePages, headroomGiB].every(
    Number.isFinite,
  );
  return {
    available,
    freePercent: available ? freePercent : null,
    pressure: available && freePercent >= THRESHOLDS.minFreePercent ? "normal" : "pressured",
    swapMiB: available ? swapMiB : null,
    headroomGiB: available ? headroomGiB : null,
  };
}

async function requestJson(base, path, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  const started = performance.now();
  try {
    const response = await fetch(`${base}${path}`, { ...options, signal: controller.signal });
    const text = await response.text();
    let body;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      throw new ProbeError("malformed", `${path} returned malformed JSON`);
    }
    if (!response.ok) throw new ProbeError("http", `${path} returned HTTP ${response.status}`);
    return {
      ok: true,
      status: response.status,
      body,
      startedAt,
      endedAt: Date.now(),
      durationMs: performance.now() - started,
    };
  } catch (error) {
    const kind =
      error?.name === "AbortError" ? "timeout" : error instanceof ProbeError ? error.kind : "http";
    return {
      ok: false,
      status: null,
      error: error instanceof Error ? error.message : String(error),
      failureKind: kind,
      startedAt,
      endedAt: Date.now(),
      durationMs: performance.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

function emptyFailures() {
  return Object.fromEntries(
    ["http", "timeout", "empty", "malformed", "schema", "tool", "telemetry"].map((kind) => [
      `${kind}Failures`,
      0,
    ]),
  );
}

function aggregateCells(records, waves, workloads, concurrency) {
  const cells = [];
  for (const workload of workloads)
    for (const width of concurrency) {
      const measuredRequests = records.filter(
        (record) =>
          record.kind === "completion" &&
          record.phase === "measured" &&
          record.workload === workload.name &&
          record.concurrency === width,
      );
      const measuredWaves = waves.filter(
        (wave) =>
          wave.phase === "measured" &&
          wave.workload === workload.name &&
          wave.concurrency === width,
      );
      const tokens = measuredWaves.reduce((sum, wave) => sum + wave.completionTokens, 0);
      const wallSeconds = measuredWaves.reduce((sum, wave) => sum + wave.wallMs, 0) / 1000;
      const latencies = measuredRequests
        .map((record) => record.durationMs)
        .filter(finiteNonNegative);
      cells.push({
        workload: workload.name,
        concurrency: width,
        measuredRequestCount: measuredRequests.length,
        measuredWaveCount: measuredWaves.length,
        completionTokens: tokens,
        wallMs: wallSeconds * 1000,
        outputTokensPerSecond: wallSeconds > 0 ? tokens / wallSeconds : null,
        medianMs: percentile(latencies, 0.5),
        p95Ms: percentile(latencies, 0.95),
        p99Ms: percentile(latencies, 0.99),
        waveRates: measuredWaves.map((wave) => wave.outputTokensPerSecond),
      });
    }
  return cells;
}

function matchingCell(artifact, workload, concurrency) {
  return artifact?.cells?.find(
    (cell) => cell.workload === workload && cell.concurrency === concurrency,
  );
}

export function evaluateCandidate(candidate, baseline) {
  const failures = candidate.failures;
  const zeroFailures = Object.values(failures).every((value) => value === 0);
  const workloadGates = candidate.workloads.map(({ name }) => {
    const candidateC1 = matchingCell(candidate, name, 1);
    const candidateC2 = matchingCell(candidate, name, 2);
    const baselineC1 = matchingCell(baseline, name, 1);
    const baselineC2 = matchingCell(baseline, name, 2);
    const baselineWaveRate = percentile(baselineC2?.waveRates ?? [], 0.5);
    const belowBaselineWaves = (candidateC2?.waveRates ?? []).filter(
      (rate) => finiteNonNegative(baselineWaveRate) && rate < baselineWaveRate,
    ).length;
    const ratios = {
      soloMedian:
        finiteNonNegative(candidateC1?.medianMs) &&
        finiteNonNegative(baselineC1?.medianMs) &&
        candidateC1.medianMs <= baselineC1.medianMs * THRESHOLDS.soloMedianRatio,
      soloP95:
        finiteNonNegative(candidateC1?.p95Ms) &&
        finiteNonNegative(baselineC1?.p95Ms) &&
        candidateC1.p95Ms <= baselineC1.p95Ms * THRESHOLDS.soloP95Ratio,
      concurrentThroughput:
        finiteNonNegative(candidateC2?.outputTokensPerSecond) &&
        finiteNonNegative(baselineC2?.outputTokensPerSecond) &&
        candidateC2.outputTokensPerSecond >=
          baselineC2.outputTokensPerSecond * THRESHOLDS.concurrentThroughputRatio,
      belowBaselineWaves: belowBaselineWaves <= THRESHOLDS.maxBelowBaselineWaves,
      concurrentP95:
        finiteNonNegative(candidateC2?.p95Ms) &&
        finiteNonNegative(baselineC2?.p95Ms) &&
        candidateC2.p95Ms <= baselineC2.p95Ms * THRESHOLDS.concurrentP95Ratio,
      concurrentP99:
        finiteNonNegative(candidateC2?.p99Ms) &&
        finiteNonNegative(baselineC2?.p99Ms) &&
        candidateC2.p99Ms <= baselineC2.p99Ms * THRESHOLDS.concurrentP99Ratio,
    };
    return { workload: name, belowBaselineWaves, ...ratios };
  });
  const memory = candidate.memory;
  const memoryGate = !!(
    memory?.pre?.available &&
    memory?.post?.available &&
    memory.post.pressure === "normal" &&
    finiteNonNegative(memory.swapDeltaMiB) &&
    memory.swapDeltaMiB <= THRESHOLDS.maxSwapDeltaMiB &&
    finiteNonNegative(memory.post.headroomGiB) &&
    memory.post.headroomGiB >= THRESHOLDS.minHeadroomGiB
  );
  const batchingGate = candidate.records.some(
    (record) =>
      record.kind === "completion" &&
      record.phase === "measured" &&
      record.concurrency >= 2 &&
      hasArBatchProof(record.mtplxStats),
  );
  const performanceGate = workloadGates.every((gate) =>
    [
      gate.soloMedian,
      gate.soloP95,
      gate.concurrentThroughput,
      gate.belowBaselineWaves,
      gate.concurrentP95,
      gate.concurrentP99,
    ].every(Boolean),
  );
  const gates = { zeroFailures, batching: batchingGate, memory: memoryGate, workloadGates };
  return { gates, adoptable: zeroFailures && batchingGate && memoryGate && performanceGate };
}

async function runBenchmark(options) {
  const endpoint = validateEndpoint(options.url);
  const base = endpoint.origin;
  const records = [];
  const waves = [];
  const failures = emptyFailures();
  const preMemory = await snapshotMemory();

  const snapshot = async (path, phase) => {
    const result = await requestJson(base, path, { method: "GET" }, options.timeoutMs);
    const entry = { kind: path === "/health" ? "health" : "metrics", path, phase, ...result };
    records.push(entry);
    if (!result.ok) failures[`${result.failureKind}Failures`]++;
    return result.ok ? result.body : { error: result.error, failureKind: result.failureKind };
  };

  const preHealth = await snapshot("/health", "pre");
  const preMetrics = await snapshot("/metrics", "pre");
  const model = typeof preHealth?.model === "string" ? preHealth.model : "mtplx";
  const workloads = workloadDefinitions(options.mode, model);

  for (const workload of workloads)
    for (const concurrency of options.concurrency)
      for (const phase of ["warmup", "measured"]) {
        const count = phase === "warmup" ? options.warmupWaves : options.measuredWaves;
        for (let wave = 0; wave < count; wave++) {
          const wallStart = performance.now();
          const requestResults = await Promise.all(
            Array.from({ length: concurrency }, async (_, index) => {
              const requestId = `${options.mode}-${workload.name}-${concurrency}-${phase}-${wave}-${index}`;
              const result = await requestJson(
                base,
                "/v1/chat/completions",
                {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "X-MTPLX-Request-ID": requestId,
                  },
                  body: JSON.stringify(workload.body),
                },
                options.timeoutMs,
              );
              const entry = {
                kind: "completion",
                requestId,
                workload: workload.name,
                phase,
                wave,
                concurrency,
                requestBody: workload.body,
                ...result,
              };
              if (!result.ok) {
                failures[`${result.failureKind}Failures`]++;
              } else {
                const usage = result.body?.usage;
                if (!finiteNonNegative(usage?.completion_tokens)) {
                  failures.emptyFailures++;
                } else {
                  entry.usage = usage;
                }
                try {
                  workload.validate(result.body);
                } catch (error) {
                  const kind = error instanceof ProbeError ? error.kind : "malformed";
                  failures[`${kind}Failures`]++;
                  entry.validationError = error instanceof Error ? error.message : String(error);
                }
                if (!record(result.body?.mtplx_stats)) failures.telemetryFailures++;
                else entry.mtplxStats = result.body.mtplx_stats;
              }
              records.push(entry);
              return entry;
            }),
          );
          const wallMs = performance.now() - wallStart;
          const completionTokens = requestResults.reduce(
            (sum, result) => sum + (result.usage?.completion_tokens ?? 0),
            0,
          );
          waves.push({
            workload: workload.name,
            phase,
            wave,
            concurrency,
            wallMs,
            completionTokens,
            outputTokensPerSecond: wallMs > 0 ? completionTokens / (wallMs / 1000) : null,
          });
        }
      }

  const postHealth = await snapshot("/health", "post");
  const postMetrics = await snapshot("/metrics", "post");
  const postMemory = await snapshotMemory();
  const memory = {
    pre: preMemory,
    post: postMemory,
    swapDeltaMiB:
      finiteNonNegative(preMemory.swapMiB) && finiteNonNegative(postMemory.swapMiB)
        ? postMemory.swapMiB - preMemory.swapMiB
        : null,
  };
  const cells = aggregateCells(records, waves, workloads, options.concurrency);
  const result = {
    version: 1,
    createdAt: new Date().toISOString(),
    endpoint: base,
    mode: options.mode,
    options: {
      warmupWaves: options.warmupWaves,
      measuredWaves: options.measuredWaves,
      concurrency: options.concurrency,
      timeoutMs: options.timeoutMs,
    },
    thresholds: THRESHOLDS,
    workloads: workloads.map(({ name, body }) => ({ name, body })),
    failures,
    records,
    waves,
    cells,
    snapshots: {
      health: { pre: preHealth, post: postHealth },
      metrics: { pre: preMetrics, post: postMetrics },
    },
    memory,
    batching: {
      proven: records.some((entry) => hasArBatchProof(entry.mtplxStats)),
      evidence: records
        .filter((entry) => hasArBatchProof(entry.mtplxStats))
        .map((entry) => ({ requestId: entry.requestId, stats: entry.mtplxStats })),
    },
    gates: {
      baselineValid: Object.values(failures).every((value) => value === 0) && memory.post.available,
    },
    adoptable: false,
  };

  if (options.mode === "ar_batch") {
    if (!options.baseline) throw new Error("--baseline is required for ar_batch mode");
    const baseline = JSON.parse(
      await (await import("node:fs/promises")).readFile(options.baseline, "utf8"),
    );
    const evaluation = evaluateCandidate(result, baseline);
    result.gates = evaluation.gates;
    result.adoptable = evaluation.adoptable;
  }
  return result;
}

function parseArgs(argv) {
  const take = (name) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const mode = take("--mode") ?? "serial";
  if (!["serial", "ar_batch"].includes(mode)) throw new Error("--mode must be serial or ar_batch");
  const concurrency = (take("--concurrency") ?? DEFAULTS.concurrency.join(","))
    .split(",")
    .map(Number);
  if (
    !concurrency.length ||
    concurrency.some((value) => !Number.isInteger(value) || value < 1 || value > 4)
  )
    throw new Error("--concurrency must contain integers from 1 through 4");
  const integer = (name, fallback) => {
    const value = Number(take(name) ?? fallback);
    if (!Number.isInteger(value) || value < 0)
      throw new Error(`${name} must be a non-negative integer`);
    return value;
  };
  return {
    url: take("--url") ?? process.env.MTPLX_URL,
    mode,
    output: take("--output"),
    baseline: take("--baseline"),
    run: argv.includes("--run"),
    warmupWaves: integer("--warmup-waves", DEFAULTS.warmupWaves),
    measuredWaves: integer("--measured-waves", DEFAULTS.measuredWaves),
    timeoutMs: integer("--timeout-ms", DEFAULTS.timeoutMs),
    concurrency,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  validateEndpoint(options.url);
  if (!options.run) {
    console.log(
      JSON.stringify(
        createManifest({
          url: options.url,
          mode: options.mode,
          warmupWaves: options.warmupWaves,
          measuredWaves: options.measuredWaves,
          concurrency: options.concurrency,
        }),
        null,
        2,
      ),
    );
    return;
  }
  if (!options.output) throw new Error("--output is required with --run");
  const result = await runBenchmark(options);
  await writeFile(options.output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  console.log(
    JSON.stringify({ output: options.output, adoptable: result.adoptable, gates: result.gates }),
  );
  if (options.mode === "serial" && !result.gates.baselineValid) process.exitCode = 2;
  if (options.mode === "ar_batch" && !result.adoptable) process.exitCode = 3;
}

const invoked = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invoked)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
