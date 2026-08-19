import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { HindsightClient, HindsightConfig } from "./contracts.js";
import { formatHindsightOutput, type HindsightToolOutput } from "./output.js";
import {
  recallSchema,
  reflectSchema,
  retainSchema,
  type RecallInput,
  type ReflectInput,
  type RetainInput,
} from "./schemas.js";

export interface HindsightRuntime {
  readonly client: HindsightClient;
  readonly config: HindsightConfig;
}

export type HindsightRuntimeProvider = () => HindsightRuntime;
export type HindsightBankIdProvider = (
  inputBankId: string | undefined,
  cwd: string,
  signal?: AbortSignal,
) => Promise<string>;

function field<T>(value: T | undefined, key: string): Record<string, T> {
  return value === undefined ? {} : { [key]: value };
}

function recallInclude(input: RecallInput): Record<string, unknown> | undefined {
  if (
    input.include_entities === undefined &&
    input.include_chunks === undefined &&
    input.include_source_facts === undefined
  ) {
    return undefined;
  }
  return {
    entities: input.include_entities === false ? null : { max_tokens: 500 },
    chunks: input.include_chunks === true ? { max_tokens: 8_192 } : null,
    source_facts: input.include_source_facts === true ? { max_tokens: 4_096 } : null,
  };
}

export function createRetainTool(
  runtimeProvider: HindsightRuntimeProvider,
  bankIdProvider: HindsightBankIdProvider,
): ToolDefinition<typeof retainSchema, HindsightToolDetailsForDefinition> {
  return {
    name: "retain",
    label: "Retain memory",
    description:
      "Store rich source content in Hindsight. The service extracts temporal and causal facts, canonicalizes entities and relationships, and indexes dense and sparse representations. The bank's configured Memory Defense policy runs before storage. This synchronous call waits until the memory is available to recall.",
    promptSnippet: "Store durable facts and source-rich observations in Hindsight memory",
    promptGuidelines: [
      "Use retain for durable project knowledge, decisions, preferences, outcomes, and reusable procedures.",
      "Pass retain rich source context instead of pre-extracting facts; Hindsight performs fact and entity extraction.",
    ],
    parameters: retainSchema,
    async execute(_toolCallId, input, signal, onUpdate, ctx) {
      const args = input as RetainInput;
      const runtime = runtimeProvider();
      const bankId = await bankIdProvider(args.bank_id, ctx.cwd, signal);
      onUpdate?.({
        content: [{ type: "text", text: `Retaining memory in ${bankId}...` }],
        details: { operation: "retain", bankId, truncated: false },
      });
      const item = {
        content: args.content,
        ...field(args.context, "context"),
        ...field(args.timestamp, "timestamp"),
        ...field(args.tags, "tags"),
        ...field(args.metadata, "metadata"),
        ...field(args.document_id, "document_id"),
        ...field(args.entities, "entities"),
        ...field(args.strategy, "strategy"),
        ...field(args.update_mode, "update_mode"),
      };
      const response = await runtime.client.retain(bankId, { items: [item] }, signal);
      return formatHindsightOutput("retain", bankId, response, {
        itemsCount: response.items_count,
        asynchronous: response.async,
      });
    },
  };
}

export function createRecallTool(
  runtimeProvider: HindsightRuntimeProvider,
  bankIdProvider: HindsightBankIdProvider,
): ToolDefinition<typeof recallSchema, HindsightToolDetailsForDefinition> {
  return {
    name: "recall",
    label: "Recall memory",
    description:
      "Search Hindsight with TEMPR. Semantic, BM25 keyword, graph, and temporal retrieval run in parallel, then reciprocal-rank fusion and cross-encoder reranking merge the results. Use query_timestamp to anchor relative time phrases. Output is truncated at 2000 lines or 50KB; a private temp file holds the full response when needed.",
    promptSnippet: "Search Hindsight memory with semantic, keyword, graph, and temporal retrieval",
    promptGuidelines: [
      "Use recall for source facts and observations. Use reflect when the answer requires synthesis or advice.",
    ],
    parameters: recallSchema,
    async execute(_toolCallId, input, signal, onUpdate, ctx) {
      const args = input as RecallInput;
      const runtime = runtimeProvider();
      const bankId = await bankIdProvider(args.bank_id, ctx.cwd, signal);
      onUpdate?.({
        content: [{ type: "text", text: `Recalling from ${bankId}...` }],
        details: { operation: "recall", bankId, truncated: false },
      });
      const include = recallInclude(args);
      const request = {
        query: args.query,
        budget: args.budget ?? "high",
        max_tokens: args.max_tokens ?? 4_096,
        ...field(args.types, "types"),
        prefer_observations: args.prefer_observations ?? false,
        ...field(args.tags, "tags"),
        tags_match: args.tags_match ?? "any",
        ...field(args.query_timestamp, "query_timestamp"),
        ...field(include, "include"),
        trace: args.trace ?? false,
        ...field(args.min_scores, "min_scores"),
      };
      const response = await runtime.client.recall(bankId, request, signal);
      return formatHindsightOutput("recall", bankId, response, {
        resultCount: response.results.length,
      });
    },
  };
}

export function createReflectTool(
  runtimeProvider: HindsightRuntimeProvider,
  bankIdProvider: HindsightBankIdProvider,
): ToolDefinition<typeof reflectSchema, HindsightToolDetailsForDefinition> {
  return {
    name: "reflect",
    label: "Reflect on memory",
    description:
      "Ask Hindsight's tool-using reflection agent to synthesize a grounded answer. It prioritizes mental models, then observations, then raw facts, while applying the bank's mission, directives, and skepticism, literalism, and empathy disposition. Output is truncated at 2000 lines or 50KB; a private temp file holds the full response when needed.",
    promptSnippet:
      "Synthesize grounded answers from Hindsight mental models, observations, and facts",
    promptGuidelines: [
      "Use reflect for patterns, recommendations, or conclusions that require reasoning across memories.",
    ],
    parameters: reflectSchema,
    async execute(_toolCallId, input, signal, onUpdate, ctx) {
      const args = input as ReflectInput;
      const runtime = runtimeProvider();
      const bankId = await bankIdProvider(args.bank_id, ctx.cwd, signal);
      onUpdate?.({
        content: [{ type: "text", text: `Reflecting with ${bankId}...` }],
        details: { operation: "reflect", bankId, truncated: false },
      });
      const include =
        args.include_facts === true || args.include_trace === true
          ? {
              facts: args.include_facts === true ? {} : null,
              tool_calls: args.include_trace === true ? { output: false } : null,
            }
          : undefined;
      const request = {
        query: args.query,
        budget: args.budget ?? "low",
        max_tokens: args.max_tokens ?? 4_096,
        ...field(args.tags, "tags"),
        tags_match: args.tags_match ?? "any",
        apply_all_directives: args.apply_all_directives ?? false,
        ...field(args.fact_types, "fact_types"),
        exclude_mental_models: args.exclude_mental_models ?? false,
        ...field(args.exclude_mental_model_ids, "exclude_mental_model_ids"),
        ...field(include, "include"),
      };
      const response = await runtime.client.reflect(bankId, request, signal);
      return formatHindsightOutput("reflect", bankId, response, {
        hasEvidence: response.based_on !== undefined && response.based_on !== null,
        hasTrace: response.trace !== undefined && response.trace !== null,
      });
    },
  };
}

type HindsightToolDetailsForDefinition = HindsightToolOutput["details"];
