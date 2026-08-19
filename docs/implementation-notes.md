# Implementation and debugging notes

Status captured on 2026-08-19.

## What this package owns

`pi-hindsight` is a Pi extension and HTTP adapter for an existing Hindsight service. It registers exactly three model-callable tools:

- `retain` stores source-rich content.
- `recall` retrieves facts and observations through Hindsight's TEMPR search.
- `reflect` asks Hindsight's agent loop to synthesize an answer.

The package does not implement fact extraction, embeddings, BM25, graph traversal, temporal analysis, reranking, observations, mental models, directives, or Memory Defense. Hindsight owns those behaviors. Keeping that boundary clear avoids a second, subtly different memory system in the Pi client.

The package targets the Hindsight 0.9.1 HTTP contract. `scripts/check-openapi.mjs` checks the running service before release or debugging work.

## Runtime flow

Pi loads `src/index.ts` from the package manifest. `registerHindsightExtension()` wires dependencies but performs no network, environment, Git, or filesystem work during startup. The first tool execution creates and caches the runtime configuration and HTTP client.

Each tool follows the same path:

1. Pi validates input against a strict TypeBox schema.
2. The tool resolves its Bank ID.
3. The tool maps the model-friendly input to Hindsight's wire shape.
4. `src/client.ts` sends one JSON POST request.
5. The client validates the minimum successful response shape.
6. `src/output.ts` serializes and bounds the model-visible result.

The shared client is deliberate. Configuration and authentication should not change halfway through one extension runtime. Restart Pi or use `/reload` after changing environment variables or `.pi/hindsight.json`.

### Tool mapping

| Tool      | Endpoint                                           | Important defaults                                                 | Result details               |
| --------- | -------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------- |
| `retain`  | `POST /v1/default/banks/{bank_id}/memories`        | Synchronous, one item per tool call                                | `itemsCount`, `asynchronous` |
| `recall`  | `POST /v1/default/banks/{bank_id}/memories/recall` | `budget: high`, `max_tokens: 4096`, entities included by Hindsight | `resultCount`                |
| `reflect` | `POST /v1/default/banks/{bank_id}/reflect`         | `budget: low`, `max_tokens: 4096`, evidence and trace omitted      | `hasEvidence`, `hasTrace`    |

`retain` is synchronous so a following `recall` can observe the new memory. The tool accepts one rich item rather than exposing batch ingestion because agent calls usually represent one source event and need a clear completion result.

`recall` defaults to a high search budget because it is the direct retrieval tool. `reflect` defaults to low because the Hindsight agent can issue several internal searches and LLM calls; callers can opt into a broader budget.

The tool schemas use `StringEnum` for provider-compatible string enums and reject unknown top-level fields. Wire response validators are intentionally shallow. They require the fields the tools consume while allowing Hindsight to add response fields without breaking the package.

## Why the package uses direct HTTP

The package uses `fetch` rather than the generated Hindsight TypeScript client.

Reasons:

- Node 22 already provides the required transport and abort APIs.
- The wrapper needs only three fixed endpoints.
- Direct requests expose current REST options such as directive scope and reflect evidence without waiting for high-level SDK option coverage.
- Fewer runtime dependencies make a Pi package easier to install and audit.

The cost is that this repository must track Hindsight's request contract. `scripts/check-openapi.mjs` is the executable check for that decision.

## Bank identity

A Bank ID selects an isolated Hindsight memory collection. Silent changes are dangerous because the old data still exists but appears missing.

Selection order is:

1. Tool input `bank_id`
2. `HINDSIGHT_BANK_ID`
3. `.pi/hindsight.json`
4. A newly derived project ID

The first derived project ID is written to `.pi/hindsight.json` and reused. This repository stores:

```json
{
  "bankId": "pi-hindsight"
}
```

Persisting the value fixed an early design problem. The first implementation required an explicit environment variable. The next version derived the bank from the Git project, but adding an `origin` would have changed `pi-hindsight` to a remote-based ID on the next Pi run. No data would be deleted, but recall would search a different bank. The current settings file makes project identity stable before and after remote or directory changes.

When no setting exists, derivation tries:

1. `git config --get remote.origin.url`
2. `git rev-parse --show-toplevel`
3. The current directory name

Remote credentials are discarded. IDs are lowercase, restricted to letters, numbers, `.`, `_`, `:`, and `-`, and capped at 200 characters. Long IDs keep a deterministic SHA-256 suffix.

`src/project-settings.ts` limits the settings file to 64KB, requires a JSON object, preserves unknown fields, and serializes first-use writes with Pi's file mutation queue. That lets future project-only settings share the file without losing data. Invalid JSON or an invalid `bankId` fails closed and is never overwritten.

Tool and environment overrides do not rewrite project settings. They are temporary scopes by design.

## Transport and data boundaries

`src/config.ts` validates external configuration once:

- The service URL must use HTTP or HTTPS.
- URL credentials, query strings, and fragments are rejected.
- The timeout must be an integer from 1 second through 30 minutes.
- Bank IDs must match the package's restricted format.
- The API key is stored as a non-enumerable config property.

`src/client.ts` owns network behavior:

- It sends `Authorization: Bearer ...` only when a key exists.
- It combines caller cancellation with a 330-second default timeout.
- It uses manual redirect handling and rejects every redirect.
- It caps streamed response bodies at 8 MiB.
- It rejects malformed JSON and malformed minimum response shapes.
- It does not include underlying transport exceptions in model-visible errors.

Hindsight error strings are bounded to 500 characters. Memory Defense violation errors retain the detector and message because a caller needs to know why storage was blocked. Server error text is still model-visible, so Hindsight itself remains part of the trusted boundary.

Remote deployments should use HTTPS even though the client permits HTTP. Localhost HTTP is the default for the fully local installation.

## Output handling

Pi tools must not flood model context. `src/output.ts` applies Pi's standard 2,000-line or 50KB limit to every response. If the JSON is larger, the complete response is written to a new temporary directory with file mode `0600`, and the returned text names that path.

Those files are intentionally not deleted automatically. The model may need to read one after a truncated result. The operating system's temporary-file cleanup policy owns eventual removal.

Project settings are not secret-bearing. `.pi/hindsight.json` uses normal project file permissions and must never contain `HINDSIGHT_API_KEY`.

## Memory Defense and bank policy

Memory Defense, missions, disposition, directives, retain strategies, and observation settings belong to the Hindsight bank. The three Pi tools consume existing bank policy but do not mutate it.

This avoids a surprising global side effect from an ordinary `retain` call. For example, a per-call `memory_defense: block` option would have to rewrite shared bank configuration and could race another caller. Administrative configuration stays in Hindsight's bank endpoints.

## Verification model

The checks are intentionally layered.

### Local checks

`npm run verify` runs:

- `vp check` for formatting and linting
- `tsc --noEmit`
- the normal Vitest suite
- the live OpenAPI contract check

The normal suite currently has 45 passing tests and one skipped live test. It covers request mapping, lazy composition, strict schemas, configuration validation, Bank ID derivation and persistence, first-use races, cancellation, response validation, Memory Defense diagnostics, truncation, and output file permissions.

### OpenAPI check

`npm run check:openapi` reads `/openapi.json` and verifies the three POST routes plus the request fields this package sends. It proves contract compatibility. It does not prove the LLM, embeddings, reranker, database writes, or returned answer quality.

### Live tool smoke test

`npm run test:smoke` sets `HINDSIGHT_SMOKE=1` and runs `test/smoke.integration.test.ts`. The test:

1. Registers the real extension.
2. Executes the registered `retain` tool.
3. Executes `recall` against the retained marker.
4. Executes `reflect` with source evidence enabled.
5. Deletes the unique temporary bank.

This tests the actual tool definitions and client, not only raw API calls. It also exercises Hindsight extraction, storage, embeddings, retrieval, reranking, consolidation, and reflection.

It does not run a full Pi agent turn where an LLM independently decides to call these tools. Pi package discovery has been checked separately with `pi -e . --list-models`, and package contents have been checked with `npm pack --dry-run`.

## Debugging journey

### Initial service failure

The unit suite, package loading, packing, health endpoint, and OpenAPI check all passed. The first live smoke test still failed in `retain`:

```text
Hindsight retain request failed with status 500:
Fact extraction failed: 1/1 chunks failed.
JSONDecodeError: Expecting value: line 1 column 1 (char 0)
```

The client was reaching Hindsight correctly. `/Users/blake/hindsight/api.log` showed four Ollama retries with:

```text
Model: ollama/gpt-oss:20b
Content length: 0 chars
Content preview: '<empty>'
```

Installed components at the time were Hindsight 0.9.1, Ollama 0.32.14, and `gpt-oss:20b`.

### Root cause

Hindsight's native Ollama structured-output path defaults to:

```json
{
  "think": false
}
```

That default works for models whose thinking can be disabled with a boolean. `gpt-oss` uses Ollama's harmony format and expects a named level such as `"low"`, `"medium"`, or `"high"`.

A direct `/api/chat` probe reproduced the fault outside Hindsight:

| Setting          | Content        | JSON    |
| ---------------- | -------------- | ------- |
| `"think": false` | 0 characters   | invalid |
| `"think": "low"` | 237 characters | valid   |

This matched Hindsight issue #3246 and confirmed that changing the Pi client would only hide the real problem.

### Repair

Hindsight 0.9.1 includes configurable Ollama request fields. The local installation now has this in `~/hindsight/hindsight.env`:

```bash
export HINDSIGHT_API_LLM_EXTRA_BODY='{"think":"low"}'
```

`~/hindsight/README.md` records the requirement. Restarting only Hindsight was sufficient because Ollama and the model were healthy:

```bash
kill -TERM "$(lsof -tiTCP:8888 -sTCP:LISTEN)"
nohup ~/hindsight/start.sh >> ~/hindsight/api.log 2>&1 </dev/null &
```

After restart:

- `/health/live` reported Hindsight 0.9.1 alive.
- `/health/ready` reported the database healthy.
- The full registered-tool smoke test passed in about 28 seconds.
- The log showed one extracted fact, semantic and keyword retrieval, cross-encoder reranking, one consolidated observation, and a three-iteration reflection.

### Fast diagnosis if this returns

Check the services first:

```bash
curl -fsS http://127.0.0.1:8888/health/ready
curl -fsS http://127.0.0.1:11434/api/version
ollama list
```

Check the active Hindsight process, not only the file on disk:

```bash
pid=$(lsof -tiTCP:8888 -sTCP:LISTEN)
ps eww -p "$pid" | tr ' ' '\n' | grep '^HINDSIGHT_API_LLM_EXTRA_BODY='
```

Then inspect the provider warnings:

```bash
grep -n 'Ollama JSON parse error\|Content preview' ~/hindsight/api.log | tail -20
```

If `gpt-oss` returns empty content and the active process lacks `{"think":"low"}`, source the corrected environment by restarting Hindsight. Do not add retries or JSON fallbacks to the Pi client. Hindsight already retries four times; the request shape is the cause.

## Known constraints

- The Hindsight service and its bank configuration are trusted. This package does not locally redact retained content.
- HTTP is allowed for local and self-hosted deployments. Use HTTPS for remote servers.
- Project settings are cached for one extension runtime. Use `/reload` after editing `.pi/hindsight.json`.
- Response temporary files have no package-managed retention policy.
- Timeout and redirect behavior exist in production code, but the unit suite currently tests caller cancellation and manual redirect configuration more directly than timeout and redirect failure branches.
- The smoke test proves one complete path, not retrieval quality for every query or every optional filter.
- No automated test asks a Pi model to choose among the tools. Tool registration and tool execution are tested separately.
