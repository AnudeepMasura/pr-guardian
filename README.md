# PR Guardian — AI-Powered GitHub Pull Request Reviewer & Risk Analysis

**PR Guardian** is an automated, modular GitHub Pull Request review and risk-scoring system powered by the Google Gemini API (with optional Groq, OpenRouter, and offline Mock providers). It analyzes pull request diffs across specialized engineering dimensions, validates findings against real diff hunks, computes a deterministic 0–100 heuristic risk score, and publishes structured Markdown review reports and inline code suggestions directly on GitHub.

---

## Problem Statement

Manual code reviews often suffer from reviewer fatigue, inconsistent security/performance coverage, and delayed feedback loops—especially on fast-moving repositories and student or open-source teams. Legacy AI PR bots frequently:
- Depend on paid-only APIs and unmaintained wrapper libraries.
- Flood pull requests with duplicate summary comments or fail on invalid diff line numbers.
- Rely on opaque, non-deterministic AI-generated scores or run untrusted PR code in privileged workflows.

PR Guardian solves these issues with a free-tier-friendly provider abstraction, specialized review modules, strict Zod schema validation, deterministic risk scoring, and hardened GitHub Actions integration.

---

## Key Features

- **Multi-Provider AI Abstraction:**
  - **Google Gemini** (default) via the official `@google/genai` SDK (`gemini-4-hydrogen` default, configurable to `gemini-3.8-flash` or `gemini-3.1-flash-lite`).
  - **Groq** (optional) OpenAI-compatible provider (`llama-3.3-70b-versatile`).
  - **OpenRouter** (optional) free-tier model routing (`meta-llama/llama-3.3-70b-instruct:free`).
  - **Mock Provider** for zero-credential local demonstrations and deterministic automated testing.
- **Quick & Deep Review Modes:**
  - `quick` mode: single consolidated structured pass minimizing API calls for free-tier limits.
  - `deep` mode: independent specialized passes for **Bug Detection**, **Security**, **Performance**, and **Code Quality**, bounded by `max_ai_requests` and `concurrency_limit`.
- **Structured Findings & Validation:**
  - Every finding is validated with Zod schemas and checked against analyzed files and parsed unified diff hunks (`validCommentLines`), preventing invalid file or line references.
  - Overlapping findings across reviewers are deduplicated before scoring.
- **Deterministic Risk Scoring (0–100):**
  - Transparent, reproducible heuristic score based on validated severity, confidence, category risk multiplier, and diminishing-returns decay—classified into **Low (0–25)**, **Moderate (26–50)**, **High (51–75)**, and **Critical (76–100)**.
- **Professional GitHub Integration:**
  - Upserts a single `# PR Guardian Review` summary comment (updating on new commits instead of spamming duplicates).
  - Posts inline review comments with GitHub ```` ```suggestion ```` blocks on valid changed diff lines.
  - Preserves interactive reply threads (`@pr-guardian` / legacy `@openai`) with prompt-injection boundaries.
  - Exports a downloadable `pr-guardian-report.md` workflow artifact and action outputs (`risk_score`, `risk_classification`, `analysis_status`, `findings_count`).

---

## Architecture Diagram

```mermaid
flowchart TD
    GHA["GitHub Event (pull_request / review_comment) or Local CLI"] --> CFG["Config Loader & Zod Validator (options.ts)"]
    CFG --> FF["File Filter & PathFilter (file-filter.ts)"]
    FF --> DP["Unified Diff Hunk Parser (diff-parser.ts)"]
    DP --> PB["Prompt-Injection Hardened Context Builder (prompt-builder.ts)"]
    PB --> PF{"AI Provider Factory"}
    PF -->|Default| GEM["GeminiProvider (@google/genai)"]
    PF -->|Optional| GROQ["Groq / OpenRouter (fetch + JSON mode)"]
    PF -->|Offline| MOCK["MockAIProvider"]
    GEM & GROQ & MOCK --> RL["Rate Limiter, Timeout & Exponential Backoff"]
    RL --> MOD{"Review Mode"}
    MOD -->|quick| QM["Quick Consolidated Reviewer"]
    MOD -->|deep| DM["Bug / Security / Performance / Quality Reviewers"]
    QM & DM --> AGG["Aggregator & Line/File Validator (aggregator.ts)"]
    AGG --> RS["Deterministic Risk Scorer 0-100 (risk-scorer.ts)"]
    RS --> RPT["Markdown Report Generator (markdown-report.ts)"]
    RPT --> GH["GitHub Commenter & Artifact Writer"]
```

---

## Technology Stack

- **Runtime:** Node.js 24 LTS (`node24` GitHub Actions runtime)
- **Language:** TypeScript 5.9 (strict mode, ESM `NodeNext`)
- **AI SDKs & Validation:** `@google/genai`, `zod`, native `fetch`
- **GitHub Integration:** `@actions/core`, `@actions/github`, `@octokit/action`
- **Utilities:** `minimatch`, `p-limit`, `dotenv`
- **Quality & Bundling:** Jest 29 (`ts-jest`), ESLint 10, Prettier 3, `@vercel/ncc`

---

## Folder Structure

```text
├── .github/workflows/
│   ├── ci.yml                     # Lint, format, build, test, and offline demo CI
│   ├── pr-guardian.yml            # Secure pull_request review workflow + artifact upload
│   └── combine-prs.yml            # Hardened inherited maintenance workflow
├── __tests__/                     # Automated Jest test suites (no paid APIs needed)
├── dist/                          # Compiled & bundled GitHub Action entrypoint (dist/index.js)
├── docs/                          # Architecture, setup, providers, security, interview guide
├── fixtures/sample-pr/            # Sample PR fixture with intentional defects for demo/tests
├── src/
│   ├── ai/                        # Provider interface, Gemini, Groq/OpenRouter, Mock, rate limiter
│   ├── cli/demo.ts                # Local demonstration CLI runner
│   ├── config/options.ts          # Zod-validated configuration & PathFilter
│   ├── diff/                      # Unified diff hunk parser & file filter
│   ├── github/                    # Octokit wrapper, Commenter, PR & comment handlers
│   ├── prompts/prompt-builder.ts  # Untrusted-input isolation & JSON schemas
│   ├── report/markdown-report.ts  # Structured Markdown report & inline suggestion formatter
│   ├── review/pipeline.ts         # Core orchestration pipeline
│   ├── reviewers/                 # Specialized reviewers & finding aggregator
│   ├── scoring/risk-scorer.ts     # Deterministic 0-100 heuristic risk scorer
│   ├── types/review.ts            # Core TypeScript types & Zod schemas
│   ├── utils/                     # Secret-redacting logger & token budget estimator
│   └── main.ts                    # GitHub Action entrypoint
├── action.yml                     # GitHub Action metadata, inputs, and outputs
├── LICENSE                        # Original MIT License (attribution preserved)
└── package.json
```

---

## Installation Instructions

1. Ensure **Node.js >= 22** (tested on **Node.js 24.14.1**) and npm are installed.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Build TypeScript:
   ```bash
   npm run build
   ```

---

## API Key Setup Instructions

1. Copy `.env.example` to `.env` for local testing (`.env` is gitignored):
   ```bash
   cp .env.example .env
   ```
2. For **Google Gemini** (default):
   - Create a free API key in [Google AI Studio](https://aistudio.google.com/).
   - Set `AI_PROVIDER=gemini` and `GEMINI_API_KEY=<your-key>` in `.env` (or in GitHub Repository **Settings → Secrets and variables → Actions**).
3. Only the active provider's key is required (`GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`). No key is needed for `AI_PROVIDER=mock`.

See [docs/API_PROVIDERS.md](./docs/API_PROVIDERS.md) for detailed rate limits and model options.

---

## GitHub Actions Integration

Add `.github/workflows/pr-guardian.yml` to your repository:

```yaml
name: PR Guardian Review

permissions:
  contents: read
  pull-requests: write

on:
  pull_request:
    types: [opened, synchronize, reopened]
  pull_request_review_comment:
    types: [created]

jobs:
  review:
    runs-on: ubuntu-latest
    if: ${{ github.event.pull_request.head.repo.fork == false }}
    steps:
      - name: Run PR Guardian
        uses: <your-org-or-user>/pr-guardian@main
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
        with:
          ai_provider: gemini
          review_mode: quick
          max_files: '25'
          max_ai_requests: '6'
          risk_threshold: '75'

      - name: Upload Markdown Report
        if: always() && hashFiles('pr-guardian-report.md') != ''
        uses: actions/upload-artifact@v4
        with:
          name: pr-guardian-report
          path: pr-guardian-report.md
```

---

## Configuration Reference

| Input | Default | Description |
| --- | --- | --- |
| `ai_provider` | `gemini` | `gemini`, `groq`, `openrouter`, or `mock` |
| `ai_model` | provider default | Override model ID (e.g., `gemini-3.8-flash`) |
| `review_mode` | `quick` | `quick` (consolidated) or `deep` (per-category passes) |
| `max_files` | `25` | Max eligible files (`<= 0` for unlimited) |
| `max_diff_size` | `60000` | Max total diff characters across analyzed files |
| `max_ai_requests` | `6` | Hard cap on AI requests per run |
| `max_tokens_per_request` | `12000` | Approximate prompt token budget per request |
| `min_severity` | `low` | `critical`, `high`, `medium`, `low`, or `informational` |
| `path_filters` | excludes lockfiles/dist/media | Newline-separated `minimatch` include/exclude globs |
| `enable_bug_reviewer` | `true` | Enable Bug Detection Reviewer |
| `enable_security_reviewer` | `true` | Enable Security Reviewer |
| `enable_performance_reviewer` | `true` | Enable Performance Reviewer |
| `enable_quality_reviewer` | `true` | Enable Code Quality Reviewer |
| `request_timeout_ms` | `60000` | Per-request timeout in ms |
| `retry_limit` | `3` | Max retries on transient errors or HTTP 429 |
| `concurrency_limit` | `2` | Max concurrent passes in `deep` mode |
| `risk_threshold` | `75` | Heuristic score threshold for warnings/optional check fail |
| `fail_on_risk_threshold` | `false` | Fail GitHub check if `risk_score > risk_threshold` |
| `post_inline_comments` | `true` | Post inline comments on valid changed lines |
| `report_output_path` | `pr-guardian-report.md` | Output path for downloadable report artifact |

---

## Local Demonstration Instructions

Run the full pipeline offline against [fixtures/sample-pr/sample-pr.json](./fixtures/sample-pr/sample-pr.json) using the Mock provider (no API key required):

```bash
npm run demo
```

Or test quick mode / a live provider via `.env`:

```bash
node lib/cli/demo.js --mode quick --provider mock
```

This builds the TypeScript project, runs the pipeline, prints a summary to the console, and writes `pr-guardian-demo-report.md`.

---

## Example Review Output

Excerpt from `npm run demo` output on the sample PR fixture:

```markdown
# PR Guardian Review

✅ **Status: Successful Analysis** — Completed 4 review pass(es) across 3 file(s).

- **Pull Request:** #42 — feat: add user lookup endpoint, order batch processor, and profile banner
- **Provider / Model:** `mock` / `mock-pr-guardian-v1` (`deep` mode)
- **AI Requests Used:** 4 / 6

## Risk Assessment

- **Overall Risk Score:** **96 / 100**
- **Risk Classification:** **Critical**
- **Risk Threshold Status:** ⚠️ Exceeds configured threshold (75)

> **Note:** This risk score (0–100) is a deterministic heuristic indicator derived from validated AI findings. It is not a guarantee of code safety, correctness, or security.
```

---

## Testing Instructions

All automated tests use mocks and fixtures—no paid APIs or credentials are needed:

```bash
npm run format-check
npm run lint
npm run build
npm test
npm run package
```

---

## Security Considerations

- **Least-Privilege Permissions:** Workflows request only `contents: read` and `pull-requests: write`.
- **No Untrusted Code Execution:** PR Guardian analyzes diffs via GitHub REST APIs without executing PR build/test scripts in a secret-bearing workflow.
- **Fork Safety:** Avoids unsafe `pull_request_target` checkout patterns.
- **Prompt Injection Defense:** PR titles, descriptions, diffs, and comments are wrapped in `<untrusted_*>` delimiters with explicit system instructions to ignore embedded directives.
- **Secret Redaction:** Logger utilities mask Gemini, Groq, OpenRouter, GitHub, and Bearer tokens before writing logs.

See [docs/SECURITY.md](./docs/SECURITY.md) for full details.

---

## Known Limitations

- **Heuristic Analysis Only:** AI findings are potential issues and may include false positives or miss cross-file semantic bugs not visible in changed diff hunks.
- **Diff Budget Caps:** Very large PRs are bounded by `max_files`, `max_diff_size`, and `max_tokens_per_request`, producing a `partial` analysis status when truncated.
- **Free-Tier Rate Limits:** Running `deep` mode on busy repositories may hit provider RPM/RPD caps; `quick` mode is recommended as the default.
- **Live Integration Testing:** Automated checks in this repository verify Gemini, Groq, OpenRouter, and GitHub interactions via unit/integration mocks; live end-to-end verification requires supplying a real `GEMINI_API_KEY` and `GITHUB_TOKEN`.

---

## Troubleshooting

- **`GEMINI_API_KEY is required`:** Verify `GEMINI_API_KEY` is configured in GitHub repository secrets or `.env`, or switch `AI_PROVIDER=mock` for offline testing.
- **`429 Rate Limit` errors:** Switch `review_mode` to `quick`, reduce `concurrency_limit` to `1`, or lower `max_ai_requests`.
- **Inline comments skipped on certain lines:** Findings referencing lines outside parsed diff hunks are automatically downgraded to file-level findings in the main report to prevent GitHub API `422` errors.

---

## Future Improvements

- Lightweight web dashboard (documented as a future enhancement) for tracking historical PR risk trends, finding categories, and repository hotspots across merges.
- Optional SARIF export for GitHub Code Scanning tab integration.
- AST-aware context enrichment for call-graph neighbors beyond immediate diff hunks.

---

## Improvements Over the Original Repository

Compared to the inherited `x86nick/openai-pr-reviewer` codebase, PR Guardian introduces:
- **Modern Runtime & Tooling:** Upgraded from EOL `node16` / TypeScript 4.4 / Jest 27 to **Node.js 24 LTS (`node24`)**, TypeScript 5.9 strict mode, Jest 29 ESM, and ESLint 10 flat config.
- **Free-Tier-Friendly AI Layer:** Replaced paid-only `chatgpt` and `node-fetch` polyfills with the official `@google/genai` SDK (default `gemini-4-hydrogen`), optional Groq and OpenRouter providers, and an offline `MockAIProvider`.
- **Resilience & Structured Validation:** Added Zod schema validation, bounded exponential backoff + `Retry-After` handling, `AbortController` timeouts, and hard request/token budgets (`max_ai_requests`, `max_tokens_per_request`).
- **Specialized Analysis & Risk Scoring:** Added Bug, Security, Performance, and Code Quality passes, finding deduplication, unified diff line validation (preventing invalid GitHub 422 comments), and a deterministic `0–100` heuristic risk score.
- **Hardened Security & Reports:** Added prompt-injection sanitization, secret redaction, workspace artifact path validation, least-privilege `pull_request` workflows, and downloadable Markdown reports.

## GitHub Repository Metadata (Portfolio Reference)

- **Suggested Description:** `AI-powered GitHub Pull Request reviewer & deterministic risk analysis engine built with TypeScript, Node.js 24, and Google Gemini.`
- **Suggested Topics:** `github-actions`, `code-review`, `ai-code-review`, `gemini-api`, `typescript`, `static-analysis`, `devsecops`, `pull-request-bot`, `risk-scoring`

---

## Attribution & License

PR Guardian is derived from the open-source [openai-pr-reviewer](https://github.com/x86nick/openai-pr-reviewer) repository (originally created by FluxNinja, Inc. and Tao He). All required copyright notices and MIT license terms are preserved in [LICENSE](./LICENSE).

Licensed under the **MIT License**.
