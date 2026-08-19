#!/usr/bin/env node

const baseUrl = (process.env.HINDSIGHT_API_URL || "http://127.0.0.1:8888").replace(/\/+$/, "");
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 10_000);

function fail(message) {
  throw new Error(`Hindsight OpenAPI check failed: ${message}`);
}

function resolveRef(openapi, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#/"))
    fail(`unsupported schema ref ${String(ref)}`);
  return ref
    .slice(2)
    .split("/")
    .reduce((value, key) => value?.[key], openapi);
}

function requestSchema(openapi, path) {
  const operation = openapi.paths?.[path]?.post;
  if (!operation) fail(`missing POST ${path}`);
  const schema = operation.requestBody?.content?.["application/json"]?.schema;
  return schema?.$ref ? resolveRef(openapi, schema.$ref) : schema;
}

function requireProperties(schema, name, properties) {
  if (!schema || schema.type !== "object") fail(`${name} is not an object schema`);
  for (const property of properties) {
    if (!(property in (schema.properties || {}))) fail(`${name} is missing ${property}`);
  }
}

try {
  const response = await fetch(`${baseUrl}/openapi.json`, { signal: controller.signal });
  if (!response.ok) fail(`GET /openapi.json returned ${response.status}`);
  const openapi = await response.json();
  const retain = requestSchema(openapi, "/v1/default/banks/{bank_id}/memories");
  const recall = requestSchema(openapi, "/v1/default/banks/{bank_id}/memories/recall");
  const reflect = requestSchema(openapi, "/v1/default/banks/{bank_id}/reflect");
  requireProperties(retain, "RetainRequest", ["items"]);
  requireProperties(recall, "RecallRequest", [
    "query",
    "budget",
    "max_tokens",
    "types",
    "query_timestamp",
    "include",
  ]);
  requireProperties(reflect, "ReflectRequest", [
    "query",
    "budget",
    "max_tokens",
    "include",
    "apply_all_directives",
    "fact_types",
    "exclude_mental_models",
  ]);
  const memoryItemRef = retain.properties.items?.items?.$ref;
  const memoryItem = resolveRef(openapi, memoryItemRef);
  requireProperties(memoryItem, "MemoryItem", [
    "content",
    "timestamp",
    "context",
    "metadata",
    "document_id",
    "entities",
    "tags",
    "strategy",
    "update_mode",
  ]);
  console.log(
    `Hindsight ${openapi.info?.version || "unknown"} API matches the pi-hindsight contract at ${baseUrl}.`,
  );
} finally {
  clearTimeout(timeout);
}
