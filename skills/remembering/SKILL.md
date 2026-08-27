---
name: remembering
description: Use when you want to store or retrieve memories. Guides recall, reflection, and selective end-of-task retention with Hindsight.
---

# Remembering

Use memory to preserve durable non-code context that will improve later work. Do not turn the memory bank into a task log, nor a way to research the codebase. Code is the ground truth - memories inform external data and connect it to code.

## Retrieve before deciding

- Use `recall` for facts, preferences, prior decisions, people, PRs, Jira issues, branches, and proven code patterns.
- Use `reflect` when the answer requires a recommendation or a pattern across several memories.
- Query with concrete names and identifiers. Include the person, repository, PR, Jira key, branch, language, or API when known.
- Treat recalled material as evidence, not authority. Check current code and primary sources when the fact may have changed.

## Review memory only after the task

Complete and verify the task first. Then review what deserves retention. A memory qualifies when it is:

- likely to matter in a later session;
- specific enough to change a future decision or implementation;
- durable beyond the current task state;
- supported by a person, issue, PR, document, test, or verified outcome.

Good candidates include:

- a named contributor's stated review preference and rationale;
- a project or user preference that affects recurring work;
- why a feature exists, with its PR, Jira issue, branch, and outcome;
- a successful design, implementation pattern, or code sample worth repeating;
- a lesson that would prevent repeated investigation or rework;

Do not retain temporary progress, speculative conclusions, routine command output, facts that are easier to read from the current code, or details useful only to the completed task. If nothing passes the gate, retain nothing.

## Respect people and their wisdom

- Attribute guidance to the person and source: "In PR 482, Priya asked owners of `IAsyncDisposable` resources to use `await using` because cleanup is asynchronous."
- Preserve the technical reason, not just the requested syntax.
- Record observed preferences, not inferred personality or motive.
- Write about contributors kindly. Keep criticism, blame, gossip, and unrelated personal details out of memory.
- Do not store secrets, credentials, private data, or accusations.
- Search for a person's prior guidance when reviewing their code, answering their comments, or working in an area they shaped.

## Retain the useful version

Pass rich source context to `retain`; Hindsight performs extraction. Include who, what, why, where, and the verified outcome when available. Prefer one coherent record over disconnected keywords.

Use `context`, `timestamp`, `tags`, and `metadata` for provenance. Give evolving records a stable `document_id` and use `update_mode: "replace"` when correcting or superseding them. Do not leave conflicting versions without explaining the change.

Examples of useful records:

- "Blake prefers clean, minimal changes that respect existing code. Reuse established systems when they satisfy the requirement, and delete branch-only APIs after migrating their callers."
- "Feature X was implemented in PR 482 for Jira MAP-917 on branch `feature/x`. It moved validation to the HTTP boundary so internal domain code can trust typed input. Integration tests verified malformed requests return 400."
- "The successful C# disposal pattern in this subsystem is `await using` at the resource-owning boundary. Reviewer Priya requested it in PR 482 because disposal flushes buffered writes asynchronously."

## Preserve lessons, not struggle

Record the result that future work should repeat. Do not preserve frustration, failed snippets, dead ends, or a narrative of who struggled.

- Instead of "We lost hours because the cache was broken," retain "When schema changes do not appear locally, clear the generated-schema cache before changing query code; this resolved MAP-917 and the regression test now covers it."
- Never store code. Store the pattern and the conditions that make the pattern correct.
- Do not retain abandoned approaches, or temporary workarounds as examples. If their lesson matters, state the positive rule and its evidence.

Before the final response, make the end-of-task memory review. Only call `retain` if there's anything to store and only for candidates that pass the gates.
