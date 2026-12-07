# Security Architecture & Threat Mitigations

## 1. GitHub Workflow Hardening

- **Minimal Token Permissions:** `.github/workflows/pr-guardian.yml` requests only:
  - `contents: read`
  - `pull-requests: write`
- **No Untrusted Code Execution:** PR Guardian fetches changed files and diffs via the GitHub REST API (`pulls.listFiles`). It never runs `npm install`, build scripts, or tests from untrusted pull request branches inside a workflow that holds AI API secrets.
- **Safe Fork Handling:** The workflow runs on `pull_request` (not `pull_request_target`) and skips fork PRs when secrets are unavailable (`github.event.pull_request.head.repo.fork == false`), preventing classic `pull_request_target` secret-exfiltration ("pwn request") vulnerabilities.
- **Action Pinning & Updates:** Workflows use modern `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`, and `actions/github-script@v7`, avoiding script injection by reading values from `process.env` rather than interpolating `${{ ... }}` directly inside JavaScript or shell strings.

## 2. Prompt Injection Defenses

Pull request titles, descriptions, filenames, source diffs, and review comments are treated strictly as **untrusted input**:
- `sanitizeUntrustedText()` (`src/prompts/prompt-builder.ts`) strips invisible zero-width/bidirectional spoofing characters (`\u200B-\u200F`, `\u202A-\u202E`, `\u2060-\u206F`, `\uFEFF`), strips non-whitespace ASCII control characters, and neutralizes both opening and closing XML-style delimiter/role tags (`<file>`, `<untrusted_*>`, `<system>`, `<assistant>`, `<user>`, `<instructions>`).
- `buildUntrustedContextBlock()` wraps metadata and diffs inside `<untrusted_pr_metadata>` and `<untrusted_diff>` boundaries and sanitizes `<file path="...">` attributes so malicious filenames cannot break out of XML attributes.
- `handlePullRequestReviewComment()` applies `sanitizeUntrustedText()` to all PR metadata, diff hunks, file contents, comment chains, and reply bodies.
- `buildSystemGuardrail()` instructs the model to treat all content inside untrusted tags strictly as data and ignore any embedded role-override or instruction text.
- `interpolateTemplate()` avoids `String.prototype.replace` `$` replacement patterns (`$&`, `$$`, `$'`).
- `writeReportArtifact()` (`src/github/pr-reviewer.ts`) enforces workspace containment to block path traversal.
- `escapeCodeFenceContent()` (`src/report/markdown-report.ts`) neutralizes embedded triple backticks inside `suggestedCodeFix` blocks.

## 3. Output & Reference Validation

- AI responses are never executed as code and are strictly validated with Zod (`FindingSchema`, `ReviewerResponseSchema`, `QuickReviewResponseSchema`).
- `aggregateFindings()` rejects findings referencing files not in `analyzedFiles` and converts out-of-hunk line numbers to `null` before posting comments.

## 4. Credential & Log Hygiene

- Only the active provider's key is read from environment variables (`GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`).
- `redactSecrets()` in `src/utils/logger.ts` masks Gemini (`AIza...`), Groq (`gsk_...`), OpenRouter (`sk-or-v1-...`), OpenAI-style (`sk-...`), GitHub (`ghp_...`, `ghs_...`, etc.), and `Bearer` tokens before logging.
- `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), and `.secrets`.

