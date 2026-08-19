export const DEFAULT_HINDSIGHT_API_URL = "http://127.0.0.1:8888";
export const DEFAULT_HINDSIGHT_TIMEOUT_MS = 330_000;
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface HindsightConfig {
  readonly baseUrl: string;
  readonly bankId?: string;
  readonly timeoutMs: number;
  /** Authentication material is intentionally non-enumerable at runtime. */
  readonly apiKey?: string;
}

export interface RetainRequest {
  readonly items: readonly Record<string, unknown>[];
  readonly async?: boolean;
  readonly operation_id?: string;
}

export interface RetainResponse extends Record<string, unknown> {
  readonly success: boolean;
  readonly bank_id: string;
  readonly items_count: number;
  readonly async: boolean;
}

export interface RecallRequest extends Record<string, unknown> {
  readonly query: string;
}

export interface RecallResult extends Record<string, unknown> {
  readonly id: string;
  readonly text: string;
}

export interface RecallResponse extends Record<string, unknown> {
  readonly results: readonly RecallResult[];
}

export interface ReflectRequest extends Record<string, unknown> {
  readonly query: string;
}

export interface ReflectResponse extends Record<string, unknown> {
  readonly text: string;
}

export interface HindsightClient {
  retain(bankId: string, request: RetainRequest, signal?: AbortSignal): Promise<RetainResponse>;
  recall(bankId: string, request: RecallRequest, signal?: AbortSignal): Promise<RecallResponse>;
  reflect(bankId: string, request: ReflectRequest, signal?: AbortSignal): Promise<ReflectResponse>;
}

export type HindsightClientProvider = () => HindsightClient;
export type HindsightEnvironment = Readonly<Record<string, string | undefined>>;
