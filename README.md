# pi-hindsight

A Pi package that connects three tools to a Hindsight memory service:

- `retain` stores rich source material. Hindsight extracts facts, entities, causal and temporal links, then indexes the result for dense and BM25 search.
- `recall` runs Hindsight's TEMPR retrieval over semantic, keyword, graph, and temporal indexes.
- `reflect` asks Hindsight's memory agent to reason over mental models, observations, and raw facts under the bank's mission, directives, and disposition.

The package is a thin HTTP client. Hindsight owns extraction, indexing, retrieval, reranking, Memory Defense, and reflection. It also includes the `remembering` skill, which guides selective retrieval and end-of-task retention.

## Install

Install this directory as a local Pi package:

```bash
pi install /absolute/path/to/pi-hindsight
```

For a one-off session:

```bash
pi -e /absolute/path/to/pi-hindsight
```

Pi loads `src/index.ts` and `skills/remembering` from the package manifest. Node.js 22 or newer is required.

## Configure

| Environment variable   | Default                 | Purpose                                                      |
| ---------------------- | ----------------------- | ------------------------------------------------------------ |
| `HINDSIGHT_API_URL`    | `http://127.0.0.1:8888` | Hindsight HTTP service root. HTTP and HTTPS are supported.   |
| `HINDSIGHT_API_KEY`    | unset                   | Optional bearer token for authenticated deployments.         |
| `HINDSIGHT_BANK_ID`    | project settings        | Optional default override. Each tool also accepts `bank_id`. |
| `HINDSIGHT_TIMEOUT_MS` | `330000`                | Per-request timeout, from 1 second through 30 minutes.       |

The package keeps project-local settings in `.pi/hindsight.json`:

```json
{
  "bankId": "github.com:team:project"
}
```

On first use, it derives `bankId` from the `origin` Git remote, the Git root directory, or the current directory. It then writes the result to this file. Later remote or directory changes do not switch banks, and unknown fields remain intact when the package adds `bankId`. Commit this file when clones of the project should share the same memory bank.

Bank selection follows this order:

1. The tool's `bank_id` input
2. `HINDSIGHT_BANK_ID`
3. `.pi/hindsight.json`
4. A newly derived ID, which is saved to `.pi/hindsight.json`

Set an environment override only when you want a temporary or machine-specific scope. It does not rewrite project settings:

```bash
export HINDSIGHT_BANK_ID=project-alpha
pi -e /absolute/path/to/pi-hindsight
```

## Skill

### `remembering`

Use this skill when storing or retrieving memories. It retrieves relevant facts before decisions, preserves contributors' guidance with attribution, and reviews memory candidates only after work is complete and verified. It retains durable preferences, provenance, successful patterns, and lessons rather than task logs, failed attempts, or blame.

## Tools

### `retain`

`retain` sends one memory item to `POST /v1/default/banks/{bank_id}/memories` and waits for ingestion to finish. Synchronous storage means a following `recall` can see the new memory.

Required input:

- `content`: full source text or a detailed observation

Optional input includes `context`, `timestamp`, `tags`, string `metadata`, `document_id`, entity hints, a named retain `strategy`, `update_mode`, and `bank_id`.

Pass the source with its rationale and outcome. Do not reduce it to isolated keywords before calling `retain`; Hindsight's extraction pipeline needs context.

### `recall`

`recall` calls `POST /v1/default/banks/{bank_id}/memories/recall`. It defaults to a `high` search budget so all useful retrieval paths have room to run.

Useful options:

- `query_timestamp` anchors phrases such as "last June."
- `types` limits results to world facts, experiences, or observations.
- `prefer_observations` removes raw facts already represented by an observation.
- `tags` and `tags_match` isolate bank scopes.
- `include_chunks` and `include_source_facts` return provenance.
- `trace` returns retrieval, fusion, and timing diagnostics.
- `min_scores` applies calibrated floors to semantic, keyword, reranker, or final scores.

### `reflect`

`reflect` calls `POST /v1/default/banks/{bank_id}/reflect`. Use it for patterns, recommendations, and conclusions. Use `recall` for direct fact lookup.

Set `include_facts` to return the memories, mental models, and directives used in the answer. `include_trace` returns tool-call inputs and timings but omits bulky internal tool outputs.

## Bank behavior

The three tools use existing bank configuration. They do not silently rewrite bank policy.

Configure the reflection mission and disposition through Hindsight's bank config endpoint. Use the derived project ID or an explicit override as `BANK_ID`:

```bash
BANK_ID=github.com:team:project
curl -X PATCH \
  "$HINDSIGHT_API_URL/v1/default/banks/$BANK_ID/config" \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $HINDSIGHT_API_KEY" \
  -d '{
    "updates": {
      "reflect_mission": "Preserve project decisions and explain trade-offs.",
      "disposition_skepticism": 4,
      "disposition_literalism": 3,
      "disposition_empathy": 2
    }
  }'
```

Disposition values range from 1 through 5. Directives are separate bank resources under `/v1/default/banks/{bank_id}/directives`.

## Memory Defense

Memory Defense is a bank-level Hindsight policy. This package does not duplicate secret or PII detection in the client. When the policy is enabled, the service scans each future `retain` request before extraction and either allows, redacts, or blocks matching content.

Enable redaction on a self-hosted Hindsight 0.9.x bank:

```bash
BANK_ID=github.com:team:project
curl -X PATCH \
  "$HINDSIGHT_API_URL/v1/default/banks/$BANK_ID/config" \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $HINDSIGHT_API_KEY" \
  -d '{
    "updates": {
      "memory_defense": {
        "enabled": true,
        "rules": [{ "on": "sensitive_data", "action": "redact" }]
      }
    }
  }'
```

Omit the `Authorization` header on deployments without authentication. Change `redact` to `block` to reject a matching item. Existing memories are not rescanned.

## Output limits

`recall` and `reflect` responses can be large. Every tool truncates model-visible output at Pi's standard limit of 2,000 lines or 50KB. If a response exceeds the limit, the tool writes the complete JSON to a mode `0600` file in a new private temporary directory and reports its path.

## Implementation notes

See [`docs/implementation-notes.md`](docs/implementation-notes.md) for the runtime design, Bank ID invariants, verification boundaries, and the Ollama structured-output debugging history.

## Development

```bash
npm install --legacy-peer-deps
npm run check
npm run typecheck
npm test
npm run check:openapi
```

`check:openapi` verifies the package's request contract against the configured live Hindsight service without changing it.

For a full integration check, run:

```bash
npm run test:smoke
```

The smoke test creates a uniquely named bank, exercises `retain`, `recall`, and `reflect`, then deletes that bank.
