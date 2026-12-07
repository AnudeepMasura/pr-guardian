# Security Architecture & Threat Mitigations

## 1. GitHub Workflow Hardening

- **Minimal Token Permissions:** `.github/workflows/pr-guardian.yml` requests only:
  - `contents: read`
  - `pull-requests: write`
- **No Untrusted Code Execution:** The review workflow explicitly checks out `github.event.pull_request.base.sha` (not the PR merge ref), disables persisted checkout credentials, and analyzes changed files through the GitHub REST API (`pulls.listFiles`). It never runs build scripts or tests from untrusted pull request branches inside a workflow that holds AI API secrets.
- **Safe Fork Handling:** The workflow runs on `pull_request` (not `pull_request_target`) and skips fork PRs when secrets are unavailable (`github.event.pull_request.head.repo.fork == false`), preventing classic `pull_request_target` secret-exfiltration ("pwn request") vulnerabilities.
- **Action Versions & Updates:** Workflows use version tags for `actions/checkout`, `actions/setup-node`, `actions/upload-artifact`, and `actions/github-script`; Dependabot checks for updates daily. Workflow scripts pass event input through environment variables rather than interpolating `${{ ... }}` directly inside JavaScript or shell strings. These tags are not pinned to immutable commit SHAs.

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

- Only the selected provider's key is required and sent to that provider (`GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`).
- `redactSecrets()` in `src/utils/logger.ts` masks Gemini (`AIza...`), Groq (`gsk_...`), OpenRouter (`sk-or-v1-...`), OpenAI-style (`sk-...`), GitHub (`ghp_...`, `ghs_...`, etc.), and `Bearer` tokens before logging.
- `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), and `.secrets`.

