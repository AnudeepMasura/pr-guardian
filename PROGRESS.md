# PR Guardian Progress

## Completed

- Continued on `pr-guardian-development`, preserving existing work. Groq is the default; `GROQ_API_KEY` alone is required when selected. Gemini, OpenRouter, and Mock remain supported.
- Verified `openai/gpt-oss-120b` is currently listed by Groq and supports JSON Schema output. PR Guardian sends best-effort Groq JSON Schema requests and validates responses with Zod.
- Reviewed the latest user-provided Groq report against the isolated fixture. It contains 6 valid findings (2 security, 4 bug): hardcoded JWT fallback, SQL injection, jwt.verify exception on bad/missing auth (valid defect; impact wording about taking down the service is overstated), off-by-one order loop, missing user-row guard, and missing profile guard. No clear false positives. It missed DOM XSS, sequential N+1 fetching, quadratic catalog lookup, and low-severity code-quality issues. These observations are not an accuracy statistic.
- Added provider-specific CLI report filenames with explicit path overrides. Mock reports say they are synthetic, and reports include review status. Mock, Groq, Gemini, and OpenRouter defaults cannot overwrite each other. GitHub Actions retains `pr-guardian-report.md` as its artifact path.
- Reused the isolated sample fixture; its intentional code examples are JSON text and are not imported or executed. Added tests for diff context/path/line mapping, report paths, Mock labeling, and review limitations.
- Fixed the PR review workflow checkout to use `github.event.pull_request.base.sha` with persisted credentials disabled. It requests only `contents: read` and `pull-requests: write`, skips fork PRs, analyzes diffs via API, and does not execute PR code with secrets. Existing tests cover comments, inline suggestions, and report generation.
- Resolved npm audit's moderate Jest-transitive `glob@7.2.3` advisory with a narrow override to patched `glob@14.0.6`; did not use `npm audit fix --force`. `npm ci --no-audit` passed, `npm audit` found 0 vulnerabilities, and `npm ls glob --all` confirmed the override.
- Final local checks passed on Node.js 24.14.1: format check, lint, build, tests (**7 suites, 33 tests**), package, and `git diff --check`. Mock deep passed (8 findings, risk 96/100, 4 requests); Mock quick passed (8 findings, risk 96/100, 1 request). Latest user-reported Groq quick succeeded on `openai/gpt-oss-120b`: risk 65/100 High, 6 findings, 3 files analyzed, 2 skipped, 1 request; report `pr-guardian-groq-report.md`. This turn made no live API requests.
- Fixed CLI config precedence: demo now loads environment configuration before CLI overrides. The saved live report shows 1/6 because it predates this fix; with `MAX_AI_REQUESTS=1`, an offline quick demo after the fix reported **1 / 1**. Added an environment budget regression test. Post-fix checks passed: `npm run format-check`, `npm run lint`, `npm run build`, and `npm test -- --runInBand` (**7 suites, 34 tests**). The CLI budget check itself used Mock, so no live call was made.
- Scanned generated Groq and Mock reports for credential patterns and sensitive local values without displaying matches; no credentials or sensitive data found. `.env` remains ignored and untracked.
- `.env` remains ignored, untracked, and unstaged. Original MIT license and FluxNinja/Tao He attribution are preserved. README contains PowerShell publishing commands and a harmless documentation-only follow-up PR procedure. No commit, push, publication, repository creation, or GitHub PR occurred.

## Live Groq Result

- Command: `$env:RETRY_LIMIT='0'; $env:MAX_AI_REQUESTS='1'; npm run demo -- --provider groq --mode quick --model openai/gpt-oss-120b`
- Two live generation requests were submitted: the first response failed schema validation; after the JSON Schema fix, one request succeeded with 0 findings and risk 0/100 (Low). This is a false negative for the intentionally flawed fixture, not evidence that it is safe. The live report was inspected but later overwritten by the required Mock demo before provider-specific filenames were added.
- No more live calls or deep-mode requests were made. Groq lists per-token prices for GPT-OSS; free-tier availability was not confirmed. No billing was enabled and no fallback provider was used.

## Remaining Manual Steps

- Review and commit the working-tree changes. Add `GROQ_API_KEY` under the destination repository's **Settings → Secrets and variables → Actions**.
- Publish the base and development branches to your own `pr-guardian` repository using the PowerShell instructions in README, then open and merge the setup PR.
- After merge, open the harmless documentation-only demo PR. Confirm Groq summary/inline comments and artifact upload in GitHub Actions; this end-to-end GitHub run remains unverified.
- Review action references: workflows use version tags managed by daily Dependabot, not immutable commit SHAs.
