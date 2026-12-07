# Sample Pull Request Fixture

[sample-pr.json](./sample-pr.json) is an isolated demonstration fixture simulating PR `#42` (`feat: add user lookup endpoint, order batch processor, and profile banner`). None of these snippets are imported or executed by the application runtime.

## Intentional Issues Included

| File | Category | Severity | Intentional Defect |
| --- | --- | --- | --- |
| `src/api/userController.ts` | Security | Critical | Raw SQL string interpolation (`SELECT ... '${email}'`) enabling SQL injection |
| `src/api/userController.ts` | Security | High | Hardcoded fallback JWT signing secret (`\|\| 'hardcoded-fallback-secret-9876'`) |
| `src/api/userController.ts` | Bug | High | Unchecked `user` / `user.profile` dereference (`user.profile.avatarUrl`) |
| `src/services/orderProcessor.ts` | Bug | High | Off-by-one loop condition (`i <= orders.length`) causing `undefined` access |
| `src/services/orderProcessor.ts` | Performance | Medium | Sequential N+1 `await db.fetchItems(order.id)` inside loop |
| `src/services/orderProcessor.ts` | Performance | Low | Quadratic `catalog.find(...)` lookup inside nested loop |
| `src/ui/profileBanner.ts` | Security | High | DOM XSS sink via `el.innerHTML = ...` with untrusted fields |
| `src/ui/profileBanner.ts` | Code Quality | Low | Single-letter identifiers (`d`, `n`, `r`, `a`) and nested conditionals |
| `package-lock.json` | — | — | Expected to be **skipped** (`Excluded by path_filters`) |
| `assets/logo.png` | — | — | Expected to be **skipped** (`Binary file extension`) |

## Expected Mock Review Behavior (`npm run demo -- --provider mock`)

- **Files Analyzed:** 3 (`src/api/userController.ts`, `src/services/orderProcessor.ts`, `src/ui/profileBanner.ts`)
- **Files Skipped:** 2 (`package-lock.json`, `assets/logo.png`)
- **Findings:** 8 validated findings (1 Critical, 4 High, 1 Medium, 2 Low)
- **Risk Score:** `96 / 100` (**Critical**, exceeds default `75` threshold)
- **AI Requests Used:** `4 / 6` in `deep` mode, `1 / 6` in `quick` mode

The fixture diff is included as untrusted text and is never imported or executed. Mock findings are deterministic demonstrations, not a real model's assessment. Live providers may return different findings and can miss defects.

The latest recorded live Groq quick check returned 6 findings (risk 65/100 High): six matched real fixture defects, with no clear false positives. It missed DOM XSS, N+1 fetching, quadratic lookup, and code-quality issues. An earlier run returned no findings. These observations are not an accuracy statistic; do not use the fixture as proof of live-model accuracy.

