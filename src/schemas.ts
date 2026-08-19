import { StringEnum } from "@earendil-works/pi-ai";
import { Type, type Static } from "typebox";

const BankId = Type.Optional(
  Type.String({
    minLength: 1,
    maxLength: 200,
    pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$",
    description: "Memory bank ID override. Defaults to HINDSIGHT_BANK_ID, then .pi/hindsight.json.",
  }),
);
const Tags = Type.Optional(
  Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
    maxItems: 100,
    description: "Visibility tags used to isolate memories.",
  }),
);
const TagsMatch = Type.Optional(
  StringEnum(["any", "all", "any_strict", "all_strict", "exact"] as const, {
    default: "any",
    description: "How requested tags match stored tags.",
  }),
);
const Budget = Type.Optional(
  StringEnum(["low", "mid", "high"] as const, {
    description: "Search depth and latency budget.",
  }),
);
const FactTypes = Type.Optional(
  Type.Array(StringEnum(["world", "experience", "observation"] as const), {
    minItems: 1,
    maxItems: 3,
    uniqueItems: true,
  }),
);

export const retainSchema = Type.Object(
  {
    content: Type.String({
      minLength: 1,
      maxLength: 1_000_000,
      description: "Rich source content to remember. Do not pre-extract or over-summarize it.",
    }),
    bank_id: BankId,
    context: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 2_000,
        description: "Source or situation, such as preferences, procedures, or meeting notes.",
      }),
    ),
    timestamp: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 100,
        description: "ISO 8601 event time, or 'unset' for timeless content. Defaults to now.",
      }),
    ),
    tags: Tags,
    metadata: Type.Optional(
      Type.Record(
        Type.String({ minLength: 1, maxLength: 200 }),
        Type.String({ maxLength: 4_000 }),
        {
          maxProperties: 100,
          description: "String metadata returned with recalled facts.",
        },
      ),
    ),
    document_id: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 500,
        description: "Stable source document ID for replacement or append behavior.",
      }),
    ),
    entities: Type.Optional(
      Type.Array(
        Type.Object(
          {
            text: Type.String({ minLength: 1, maxLength: 500 }),
            type: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
          },
          { additionalProperties: false },
        ),
        {
          maxItems: 100,
          description: "Entities that must be recognized in addition to automatic extraction.",
        },
      ),
    ),
    strategy: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 100,
        description: "Named retain strategy configured on the bank.",
      }),
    ),
    update_mode: Type.Optional(
      StringEnum(["replace", "append"] as const, {
        description: "How to handle an existing document_id. Defaults to replace.",
      }),
    ),
  },
  { additionalProperties: false },
);

export type RetainInput = Static<typeof retainSchema>;

export const recallSchema = Type.Object(
  {
    query: Type.String({
      minLength: 1,
      maxLength: 10_000,
      description: "Natural-language memory query, including temporal phrases when useful.",
    }),
    bank_id: BankId,
    budget: Budget,
    max_tokens: Type.Optional(Type.Integer({ minimum: 1, maximum: 32_768, default: 4_096 })),
    types: FactTypes,
    prefer_observations: Type.Optional(
      Type.Boolean({
        default: false,
        description: "Suppress raw facts already represented by returned observations.",
      }),
    ),
    tags: Tags,
    tags_match: TagsMatch,
    query_timestamp: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 100,
        description: "ISO 8601 anchor for relative time phrases such as 'last June'.",
      }),
    ),
    include_entities: Type.Optional(Type.Boolean({ default: true })),
    include_chunks: Type.Optional(Type.Boolean({ default: false })),
    include_source_facts: Type.Optional(Type.Boolean({ default: false })),
    trace: Type.Optional(
      Type.Boolean({ default: false, description: "Include retrieval and fusion diagnostics." }),
    ),
    min_scores: Type.Optional(
      Type.Object(
        {
          semantic: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
          keyword: Type.Optional(Type.Number({ minimum: 0 })),
          reranker: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
          final: Type.Optional(Type.Number({ minimum: 0 })),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

export type RecallInput = Static<typeof recallSchema>;

export const reflectSchema = Type.Object(
  {
    query: Type.String({
      minLength: 1,
      maxLength: 10_000,
      description: "Question that requires synthesis or advice grounded in memory.",
    }),
    bank_id: BankId,
    budget: Budget,
    max_tokens: Type.Optional(Type.Integer({ minimum: 1, maximum: 32_768, default: 4_096 })),
    tags: Tags,
    tags_match: TagsMatch,
    apply_all_directives: Type.Optional(
      Type.Boolean({
        default: false,
        description: "Apply all active directives regardless of tag scope.",
      }),
    ),
    fact_types: FactTypes,
    exclude_mental_models: Type.Optional(Type.Boolean({ default: false })),
    exclude_mental_model_ids: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
        maxItems: 100,
      }),
    ),
    include_facts: Type.Optional(
      Type.Boolean({
        default: false,
        description: "Return the memories, mental models, and directives used as evidence.",
      }),
    ),
    include_trace: Type.Optional(
      Type.Boolean({
        default: false,
        description: "Return tool-call inputs and timings without large tool outputs.",
      }),
    ),
  },
  { additionalProperties: false },
);

export type ReflectInput = Static<typeof reflectSchema>;
