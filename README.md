# PR Guardian — AI-Powered GitHub Pull Request Reviewer & Risk Analysis

**PR Guardian** is an automated, modular GitHub Pull Request review and risk-scoring system powered by Groq by default (with optional Google Gemini, OpenRouter, and offline Mock providers). It analyzes pull request diffs across specialized engineering dimensions, validates findings against real diff hunks, computes a deterministic 0–100 heuristic risk score, and publishes structured Markdown review reports and inline code suggestions directly on GitHub.

---

## Problem Statement

Manual code reviews often suffer from reviewer fatigue, inconsistent security/performance coverage, and delayed feedback loops—especially on fast-moving repositories and student or open-source teams. Legacy AI PR bots frequently:
- Depend on paid-only APIs and unmaintained wrapper libraries.
- Flood pull requests with duplicate summary comments or fail on invalid diff line numbers.
- Rely on opaque, non-deterministic AI-generated scores or run untrusted PR code in privileged workflows.

PR Guardian solves these issues with a usage-budget-aware provider abstraction, specialized review modules, Zod schema validation, deterministic risk scoring, and hardened GitHub Actions integration.

---

## Key Features

- **Multi-Provider AI Abstraction:**
  - **Groq** (default) OpenAI-compatible provider (`openai/gpt-oss-120b`, with `openai/gpt-oss-20b` also supported).
  - **Google Gemini** (optional) via the official `@google/genai` SDK (`gemini-4-hydrogen` default).
  - **OpenRouter** (optional) free-tier model routing (`meta-llama/llama-3.3-70b-instruct:free`).
  - **Mock Provider** for zero-credential local demonstrations and deterministic automated testing.
- **Quick & Deep Review Modes:**
  - `quick` mode: single consolidated structured pass minimizing API calls and quota use.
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
    PF -->|Default| GROQ["Groq (fetch + Structured Outputs)"]
    PF -->|Optional| GEM["GeminiProvider (@google/genai)"]
    PF -->|Optional| OR["OpenRouter (fetch + JSON mode)"]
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
2. For **Groq** (default):
   - Create a Groq API key in [Groq Console](https://console.groq.com/keys).
   - Set `AI_PROVIDER=groq` and `GROQ_API_KEY=<your-key>` in `.env` (or in GitHub Repository **Settings → Secrets and variables → Actions**).
   - Default model: `openai/gpt-oss-120b`; override it with `AI_MODEL` if needed.
3. For **Google Gemini** (optional):
   - Create a free API key in [Google AI Studio](https://aistudio.google.com/).
   - Set `AI_PROVIDER=gemini` and `GEMINI_API_KEY=<your-key>` in `.env` (or in GitHub Repository **Settings → Secrets and variables → Actions**).
4. Only the active provider's key is required (`GROQ_API_KEY`, `GEMINI_API_KEY`, or `OPENROUTER_API_KEY`). No key is needed for `AI_PROVIDER=mock`.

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
          GROQ_API_KEY: ${{ secrets.GROQ_API_KEY }}
        with:
          ai_provider: groq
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
| `ai_provider` | `groq` | `groq`, `gemini`, `openrouter`, or `mock` |
| `ai_model` | provider default | Override model ID (e.g., `openai/gpt-oss-20b` for Groq) |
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

Run the full pipeline offline against [fixtures/sample-pr/sample-pr.json](./fixtures/sample-pr/sample-pr.json) using Mock (no API key required, even if `.env` contains a Groq key):

```bash
npm run demo -- --provider mock
```

Run one live quick review with Groq using the key in `.env`:

```bash
npm run demo -- --provider groq --mode quick --model openai/gpt-oss-120b
```

This builds the TypeScript project, analyzes the sample fixture, prints a summary, and writes a provider-specific report such as `pr-guardian-groq-report.md` or `pr-guardian-mock-report.md`. An explicit `--output` or `REPORT_OUTPUT_PATH` overrides the default. Mock reports are marked synthetic and are not model-generated. Quick mode uses one AI request; model usage may be billed by Groq. Mock mode is the safe choice for repeatable demos.

### Publish and Create a Safe Demo PR

First create an empty repository named `pr-guardian` under your GitHub account (do not initialize it with a README/license/gitignore). The commands below publish the existing local `main` as the base branch and then the development branch for review. Review `git status` and confirm `.env` is ignored before staging.

```powershell
git remote add personal https://github.com/OWNER/REPO.git
git status --short
git check-ignore -v .env
npm run format-check
npm run lint
npm run build
npm test
npm run package
npm run demo -- --provider mock
git add -u
git add PROGRESS.md src/cli/demo.ts src/cli/report-path.ts __tests__/cli-report-path.test.ts
git diff --cached --check
git status --short
git commit -m "Configure PR Guardian with Groq"
git push personal main:main
git push -u personal pr-guardian-development
gh pr create --repo OWNER/REPO --base main --head OWNER:pr-guardian-development --title "Configure PR Guardian" --body "Prepare the Groq-powered PR Guardian workflow and documentation."
```

After merging that setup PR to the default branch and adding the `GROQ_API_KEY` Actions secret, create a harmless documentation-only sample PR to exercise the workflow:

```powershell
git switch main
git pull personal main
git switch -c demo/pr-guardian
Set-Content -NoNewline -Path docs/pr-guardian-demo.md -Value 'Documentation-only PR Guardian workflow sample.'
git add docs/pr-guardian-demo.md
git commit -m "Add safe PR Guardian demo change"
git push -u personal demo/pr-guardian
gh pr create --repo OWNER/REPO --base main --head OWNER:demo/pr-guardian --title "Add safe PR Guardian demo change" --body "Documentation-only sample to demonstrate PR Guardian review."
```

Replace `OWNER`, `REPO`, and `main` with your account, repository, and default branch. These commands are instructions only; no remote or pull request was created here.

On the initial setup PR, the base branch may still run its previous Gemini-configured review workflow. The CI checks are the relevant pre-merge verification; Groq review comments and artifacts can be verified on a follow-up PR after the updated workflow is merged and the `GROQ_API_KEY` secret is configured.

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

- **Least-Privilege Permissions:** The PR Guardian workflow requests only `contents: read` and `pull-requests: write`.
- **No Untrusted Code Execution:** The review workflow checks out the PR base SHA, disables persisted checkout credentials, and analyzes diffs via GitHub REST APIs without executing PR code in the secret-bearing job.
- **Fork Safety:** Avoids unsafe `pull_request_target` checkout patterns.
- **Prompt Injection Defense:** PR titles, descriptions, diffs, and comments are wrapped in `<untrusted_*>` delimiters with explicit system instructions to ignore embedded directives.
- **Secret Redaction:** Logger utilities mask Gemini, Groq, OpenRouter, GitHub, and Bearer tokens before writing logs.

See [docs/SECURITY.md](./docs/SECURITY.md) for full details.

---

## Known Limitations

- **Heuristic Analysis Only:** AI findings are potential issues and may include false positives or miss cross-file semantic bugs not visible in changed diff hunks.
- **Observed Groq Sample:** One recorded quick review returned 6 valid findings (risk 65/100 High), no clear false positives, and missed the fixture's DOM XSS, N+1 fetch, quadratic lookup, and code-quality issues. An earlier run returned zero findings. This is not an accuracy measurement; verify findings and review the code yourself.
- **Diff Budget Caps:** Very large PRs are bounded by `max_files`, `max_diff_size`, and `max_tokens_per_request`, producing a `partial` analysis status when truncated.
- **Free-Tier Rate Limits:** Running `deep` mode on busy repositories may hit provider RPM/RPD caps; `quick` mode is recommended as the default.
- **Live Integration Testing:** Automated checks in this repository verify Gemini, Groq, OpenRouter, and GitHub interactions via unit/integration mocks; live end-to-end verification requires supplying a real `GROQ_API_KEY` and `GITHUB_TOKEN`.

---

## Troubleshooting

- **`GROQ_API_KEY is required`:** Verify `GROQ_API_KEY` is configured in GitHub repository secrets or `.env`, or switch `AI_PROVIDER=mock` for offline testing. Select another currently supported Groq model with `AI_MODEL` if your account cannot access the default.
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
- **Multi-Provider AI Layer:** Replaced paid-only `chatgpt` and `node-fetch` polyfills with Groq by default, plus Gemini, OpenRouter, and an offline `MockAIProvider`.
- **Resilience & Structured Validation:** Added Zod schema validation, bounded exponential backoff + `Retry-After` handling, `AbortController` timeouts, and hard request/token budgets (`max_ai_requests`, `max_tokens_per_request`).
- **Specialized Analysis & Risk Scoring:** Added Bug, Security, Performance, and Code Quality passes, finding deduplication, unified diff line validation (preventing invalid GitHub 422 comments), and a deterministic `0–100` heuristic risk score.
- **Hardened Security & Reports:** Added prompt-injection sanitization, secret redaction, workspace artifact path validation, least-privilege `pull_request` workflows, and downloadable Markdown reports.

## GitHub Repository Metadata (Portfolio Reference)

- **Suggested Description:** `AI-powered GitHub Pull Request reviewer & deterministic risk analysis engine built with TypeScript, Node.js 24, and Groq.`
- **Suggested Topics:** `github-actions`, `code-review`, `ai-code-review`, `gemini-api`, `typescript`, `static-analysis`, `devsecops`, `pull-request-bot`, `risk-scoring`

---

## Attribution & License

PR Guardian is derived from the open-source [openai-pr-reviewer](https://github.com/x86nick/openai-pr-reviewer) repository (originally created by FluxNinja, Inc. and Tao He). All required copyright notices and MIT license terms are preserved in [LICENSE](./LICENSE).

Licensed under the **MIT License**.
