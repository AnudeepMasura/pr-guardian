# Architecture Overview

## Design Goals

PR Guardian transforms a legacy single-provider ChatGPT PR bot into a modular, testable, provider-agnostic code review and risk analysis pipeline suitable for GitHub Actions and local CLI execution.

## High-Level Pipeline

```mermaid
sequenceDiagram
    participant Trigger as GitHub Action / CLI Demo
    participant Config as Config Loader (Zod)
    participant Filter as File Filter & Diff Parser
    participant Reviewer as Quick / Specialized Reviewers
    participant AI as AI Provider (Gemini / Groq / OpenRouter / Mock)
    participant Agg as Aggregator & Risk Scorer
    participant Output as Report & GitHub Commenter

    Trigger->>Config: Load inputs & env vars
    Config->>Filter: Filter binaries, globs, maxFiles, maxDiffSize
    Filter->>Reviewer: ParsedPullRequestFile[] with validCommentLines
    Reviewer->>AI: Prompt with <untrusted_*> isolation + JSON Schema
    AI-->>Reviewer: Structured JSON (validated via Zod)
    Reviewer->>Agg: Raw Finding[] + execution metadata
    Agg->>Agg: Validate paths/lines, deduplicate, filter minSeverity
    Agg->>Agg: Deterministic 0-100 risk calculation
    Agg->>Output: ReviewReport
    Output->>Output: Render Markdown, upsert PR comment, post inline suggestions
```

## Module Responsibilities

| Module | Path | Responsibility |
| --- | --- | --- |
| Configuration | `src/config/options.ts` | Zod-validated configuration (`resolveConfig`, `loadConfigFromEnvironment`), `PathFilter` glob matching, safe template interpolation. |
| AI Types & Resilience | `src/ai/types.ts`, `src/ai/rate-limiter.ts`, `src/ai/json-parser.ts` | Provider interface, typed errors (`RateLimitError`, `TimeoutError`, `BudgetExceededError`, `StructuredOutputError`), `RequestBudgetTracker`, timeout via `AbortController`, exponential backoff + jitter, fenced JSON extraction. |
| AI Providers | `src/ai/gemini-provider.ts`, `src/ai/openai-compatible-provider.ts`, `src/ai/mock-provider.ts`, `src/ai/provider-factory.ts` | Groq is the default and sends best-effort JSON Schema responses followed by Zod validation; Gemini uses the official `@google/genai` SDK; OpenRouter and deterministic offline Mock remain available. Only the selected provider's key is required. |
| Diff & Filtering | `src/diff/diff-parser.ts`, `src/diff/file-filter.ts` | Unified diff hunk parser supporting standard and single-line hunks, binary/empty patch detection, and configurable budget enforcement. |
| Prompt Builder | `src/prompts/prompt-builder.ts` | Wraps PR metadata and diffs in `<untrusted_pr_metadata>` / `<untrusted_diff>` tags, truncates diffs to token budgets, and defines provider-agnostic JSON schemas. |
| Specialized Reviewers | `src/reviewers/specialized-reviewers.ts` | Modular passes for Bug Detection, Security, Performance, and Code Quality (`deep` mode) plus consolidated `quick` mode. |
| Aggregator | `src/reviewers/aggregator.ts` | Validates file paths against analyzed files, converts out-of-hunk line numbers to file-level (`null`), deduplicates overlapping findings, and filters by `minSeverity`. |
| Risk Scorer | `src/scoring/risk-scorer.ts` | Deterministic 0–100 risk score with severity weights, confidence/category multipliers, diminishing-returns decay, classification bands, and heuristic disclaimer. |
| Report & GitHub | `src/report/markdown-report.ts`, `src/github/*` | Markdown report generator, inline suggestion formatter, injectable `GitHubClient`, idempotent `Commenter`, PR review orchestrator, and interactive thread reply handler. |
| Entrypoints | `src/main.ts`, `src/cli/demo.ts` | GitHub Action runtime (`node24`) and offline/online local CLI demonstration runner. |

## Inherited vs. Newly Implemented Components

### Inherited & Preserved Concepts
- Overall GitHub Action lifecycle (`pull_request` + `pull_request_review_comment` event handling) and `dist/index.js` NCC bundling workflow.
- Glob-based `PathFilter` semantics (`minimatch` inclusion/exclusion rules).
- Idempotent PR comment tagging pattern (replacing existing summary/inline comments instead of spamming new ones) and interactive review-comment reply threads.
- Original MIT license and attribution (`LICENSE`).

### Newly Implemented / Rewritten Components
- Replaced `chatgpt` (`OPENAI_API_KEY`), `node-fetch` polyfill, and `@dqbd/tiktoken` WASM with `@google/genai`, native Node 24 `fetch`, `zod`, and a zero-WASM token budget estimator.
- Built the multi-provider AI layer (`GeminiProvider`, `OpenAICompatibleProvider`, `MockAIProvider`), timeout/retry/rate-limit handling, and request budget tracking.
- Implemented specialized Bug, Security, Performance, and Code Quality reviewers, `quick` vs `deep` modes, finding deduplication, and line-number validation.
- Implemented the deterministic 0–100 risk-scoring engine and full `# PR Guardian Review` Markdown report + downloadable artifact output.
- Added prompt-injection isolation, secret-redacting logger, least-privilege CI/review workflows, sample PR fixtures, local demo CLI, and comprehensive Jest unit/integration tests.

