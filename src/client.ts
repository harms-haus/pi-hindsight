import {
  MAX_RESPONSE_BYTES,
  type FetchLike,
  type HindsightClient,
  type HindsightConfig,
  type RecallRequest,
  type RecallResponse,
  type ReflectRequest,
  type ReflectResponse,
  type RetainRequest,
  type RetainResponse,
} from "./contracts.js";
import { hindsightError } from "./errors.js";

type Operation = "retain" | "recall" | "reflect";
type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseRetain(value: unknown): RetainResponse {
  if (
    !isRecord(value) ||
    typeof value.success !== "boolean" ||
    typeof value.bank_id !== "string" ||
    typeof value.items_count !== "number" ||
    typeof value.async !== "boolean"
  ) {
    throw hindsightError("retain response was malformed");
  }
  return value as RetainResponse;
}

function parseRecall(value: unknown): RecallResponse {
  if (!isRecord(value) || !Array.isArray(value.results)) {
    throw hindsightError("recall response was malformed");
  }
  for (const result of value.results) {
    if (!isRecord(result) || typeof result.id !== "string" || typeof result.text !== "string") {
      throw hindsightError("recall response was malformed");
    }
  }
  return value as RecallResponse;
}

function parseReflect(value: unknown): ReflectResponse {
  if (!isRecord(value) || typeof value.text !== "string") {
    throw hindsightError("reflect response was malformed");
  }
  return value as ReflectResponse;
}

function errorDetail(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.detail === "string") return value.detail.slice(0, 500);
  if (!isRecord(value.detail) || !Array.isArray(value.detail.violations)) return undefined;
  const messages = value.detail.violations.flatMap((violation) => {
    if (!isRecord(violation)) return [];
    const detector = typeof violation.detector === "string" ? violation.detector : "policy";
    const message = typeof violation.message === "string" ? violation.message : "request rejected";
    return [`${detector}: ${message}`];
  });
  return messages.length === 0 ? undefined : messages.join("; ").slice(0, 500);
}

async function readBody(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw hindsightError("response body exceeded 8 MiB");
      }
      chunks.push(part.value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

function requestUrl(config: HindsightConfig, bankId: string, suffix: string): URL {
  const root = `${config.baseUrl}/`;
  return new URL(
    `v1/default/banks/${encodeURIComponent(bankId)}/${suffix.replace(/^\/+|\/+$/gu, "")}`,
    root,
  );
}

export function createHindsightClient(config: HindsightConfig, fetch: FetchLike): HindsightClient {
  const post = async (
    operation: Operation,
    bankId: string,
    suffix: string,
    request: object,
    signal: AbortSignal | undefined,
  ): Promise<unknown> => {
    if (signal?.aborted) throw hindsightError(`${operation} request aborted by caller`);
    const timeout = AbortSignal.timeout(config.timeoutMs);
    const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
    const headers = new Headers({ Accept: "application/json", "Content-Type": "application/json" });
    if (config.apiKey) headers.set("Authorization", `Bearer ${config.apiKey}`);

    let response: Response;
    try {
      response = await fetch(requestUrl(config, bankId, suffix), {
        method: "POST",
        redirect: "manual",
        headers,
        body: JSON.stringify(request),
        signal: combined,
      });
    } catch {
      if (signal?.aborted) throw hindsightError(`${operation} request aborted by caller`);
      if (timeout.aborted) throw hindsightError(`${operation} request timed out`);
      throw hindsightError(`${operation} network request failed`);
    }

    if (response.status >= 300 && response.status < 400) {
      throw hindsightError(`${operation} redirects are not allowed`);
    }

    let body: string;
    try {
      body = await readBody(response, combined);
    } catch (error) {
      if (signal?.aborted) throw hindsightError(`${operation} request aborted by caller`);
      if (timeout.aborted) throw hindsightError(`${operation} request timed out`);
      throw error;
    }

    let value: unknown;
    try {
      value = body === "" ? undefined : (JSON.parse(body) as unknown);
    } catch {
      throw hindsightError(`${operation} response contained malformed JSON`);
    }
    if (!response.ok) {
      const detail = errorDetail(value);
      throw hindsightError(
        `${operation} request failed with status ${response.status}${detail ? `: ${detail}` : ""}`,
      );
    }
    return value;
  };

  return {
    retain: async (bankId: string, request: RetainRequest, signal?: AbortSignal) =>
      parseRetain(await post("retain", bankId, "memories", request, signal)),
    recall: async (bankId: string, request: RecallRequest, signal?: AbortSignal) =>
      parseRecall(await post("recall", bankId, "memories/recall", request, signal)),
    reflect: async (bankId: string, request: ReflectRequest, signal?: AbortSignal) =>
      parseReflect(await post("reflect", bankId, "reflect", request, signal)),
  };
}
