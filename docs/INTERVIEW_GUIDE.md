# Technical Interview Guide — PR Guardian

This guide summarizes the actual engineering decisions, trade-offs, and implementation details in PR Guardian for technical interviews and portfolio walkthroughs.

## 1. Project Pitch (30-Second Summary)

> "PR Guardian is a TypeScript/Node.js 24 GitHub Action and CLI tool that reviews pull requests using Groq by default, with Gemini, OpenRouter, and offline Mock providers. It parses unified diff hunks to validate line numbers, uses structured JSON Schema output plus Zod validation, deduplicates findings, computes a deterministic 0–100 risk score, and publishes Markdown reports and inline suggestions."

## 2. Inherited Codebase vs. New Engineering

- **Inherited from `x86nick/openai-pr-reviewer`:** Basic GitHub Action structure (`action.yml` + `ncc` bundling to `dist/index.js`), `PathFilter` glob concept, comment-tag replacement idea, and interactive review thread support.
- **Problems Identified in Baseline:** EOL `node16` runtime, paid-only legacy `chatgpt` package, Jest 27 vs `@jest/globals` 29 mismatch, fragile `@dqbd/tiktoken` WASM dependency, naive regex hunk parser failing on single-line hunks, unvalidated inline line numbers causing GitHub 422 failures, missing `await` on PR description update, unsafe `pull_request_target` fork recommendations in docs, and zero real unit/integration tests.
- **What I Built:** Modernized to Node 24 + TS 5.9 + Jest 29 + ESLint 10; built the multi-provider AI abstraction (`@google/genai`, Groq/OpenRouter HTTP client, deterministic `MockAIProvider`); added Groq JSON Schema mode, bounded retries, timeouts, and request budgets; implemented specialized reviewers + `quick`/`deep` modes + finding deduplication + deterministic risk scoring + Markdown report + artifact export + 34 automated tests.

## 3. Key Architecture & Design Decisions

### Observed Live Review Limitation

- The latest recorded quick-mode run on Groq `openai/gpt-oss-120b` returned 6 valid findings and risk 65/100 (High): JWT fallback, SQL injection, uncaught token verification, order-loop off-by-one, missing user-row guard, and missing profile guard. It had no clear false positives, while missing fixture DOM XSS, N+1 fetching, quadratic lookup, and code-quality issues. An earlier run returned zero findings. These observations do not establish model accuracy; human review remains necessary.

### Why a Provider Abstraction + Zod Validation?
- **Problem:** Coupling directly to one SDK (`chatgpt`) made testing impossible without API keys and locked users into paid OpenAI billing.
- **Solution:** `AIProvider` interface (`generateText`, `generateStructured`) with `GeminiProvider`, `OpenAICompatibleProvider` (Groq/OpenRouter), and `MockAIProvider`.
- **Reliability:** `parseStructuredJson()` handles raw JSON and markdown-fenced JSON, then validates strictly with Zod (`ReviewerResponseSchema`), failing cleanly with `StructuredOutputError` rather than crashing downstream code on malformed LLM output.

### Why Deterministic Risk Scoring Instead of Asking the AI for a Score?
- **Problem:** Asking an LLM "rate risk 0–100" is non-deterministic, varies across prompts/temperatures, and cannot be audited or tuned consistently.
- **Solution:** `calculateRiskScore()` (`src/scoring/risk-scorer.ts`) computes a reproducible score strictly from **validated, deduplicated** findings:
  $$\text{points}(i) = w_{\text{severity}} \times m_{\text{confidence}} \times m_{\text{category}} \times 0.7^{k_{\text{severity}}}$$
  where:
  - $w_{\text{severity}}$: Critical=28, High=16, Medium=8, Low=3, Informational=1
  - $m_{\text{confidence}}$: High=1.0, Medium=0.75, Low=0.5
  - $m_{\text{category}}$: Security=1.25, Bug=1.15, Performance=1.0, Code Quality=0.8
  - $0.7^{k}$: diminishing-returns decay per additional finding of the same severity so 10 low-severity style items saturate within **Low (0–25)** instead of inflating into Critical.
- **Honesty:** Reported explicitly as a heuristic indicator, never a safety guarantee.

### How Did You Prevent Invalid Inline GitHub Comments?
- GitHub's `createReviewComment` API returns `422 Unprocessable Entity` if `line` is not part of the diff hunk on the head file.
- `splitPatchIntoHunks()` (`src/diff/diff-parser.ts`) parses unified diff headers (including single-line hunks like `@@ -1 +1,2 @@`), tracks `newStart` across `+` and context lines (skipping `-` deleted lines), and builds `validCommentLines: Set<number>`.
- `aggregateFindings()` validates every AI-reported `filePath` and `lineNumber`. Invalid files are dropped; out-of-hunk line numbers are downgraded to `null` (file-level) so the finding still appears in the Markdown report without breaking GitHub API calls.

### How Did You Handle Prompt Injection & Workflow Security?
- Never execute PR code with secrets (`pull_request` event + REST API diff fetching, never checking out and running PR scripts).
- Wrap untrusted PR metadata/diffs in `<untrusted_*>` delimiters, escape closing tags, and redact secret patterns in logs.

### Why `quick` vs. `deep` Review Modes?
- Free-tier APIs (like Gemini AI Studio or Groq) enforce strict RPM/RPD caps. `quick` mode consolidates summary + all enabled review categories into **1 request**, while `deep` mode trades up to **4 requests** for focused per-category reasoning bounded by `RequestBudgetTracker` and `p-limit`.

