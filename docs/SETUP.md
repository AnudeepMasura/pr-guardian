# Setup & Integration Guide

## 1. Local Development Setup

### Prerequisites
- **Node.js 22+** (developed and verified on **Node.js 24.14.1**)
- **npm 10+**

### Steps
```bash
# 1. Install dependencies
npm install

# 2. Build TypeScript into lib/
npm run build

# 3. Run offline local demonstration (uses Mock explicitly, no API calls)
npm run demo -- --provider mock
```

Inspect the provider-specific report, for example `pr-guardian-mock-report.md`.

## 2. Configuring Environment Variables Locally

```bash
cp .env.example .env
```

Edit `.env` to select your provider:
- **Offline Mock (no key needed):** `AI_PROVIDER=mock`
- **Google Gemini (free tier available):**
  ```env
  AI_PROVIDER=gemini
  GEMINI_API_KEY=your-google-ai-studio-key
  REVIEW_MODE=quick
  ```
- **Groq (default):**
  ```env
  AI_PROVIDER=groq
  GROQ_API_KEY=your-groq-key
  ```
- **OpenRouter (optional):**
  ```env
  AI_PROVIDER=openrouter
  OPENROUTER_API_KEY=your-openrouter-key
  ```

Run a single quick review with Groq when you intentionally want a live API request:
```bash
npm run demo -- --provider groq --mode quick --model openai/gpt-oss-120b
```

Groq model usage may be billed by account. Do not use `deep` mode for a live demo unless you have confirmed your account's limits and spend settings.

## 3. GitHub Repository Integration

1. In your GitHub repository, go to **Settings → Secrets and variables → Actions → New repository secret**.
2. Add `GROQ_API_KEY` (create it in [Groq Console](https://console.groq.com/keys)). The default model is `openai/gpt-oss-120b`; set `AI_MODEL=openai/gpt-oss-20b` to select the other documented option.
3. Ensure `.github/workflows/pr-guardian.yml` is committed to your default branch (see the workflow file in this repository).
4. Remember to keep `dist/` up to date whenever `src/` changes by running:
   ```bash
   npm run build && npm run package
   ```

For the initial setup PR, the base branch may still use its prior Gemini review configuration; expect the CI workflow to be the pre-merge verification. Test Groq comments and artifact upload with a follow-up PR after merging the updated workflow and configuring the `GROQ_API_KEY` secret.

## 4. Creating a Sample Pull Request for Live Testing

1. Create a new feature branch in your GitHub repository:
   ```bash
   git checkout -b test/pr-guardian-live-check
   ```
2. Copy or introduce a small TypeScript file containing deliberate issues (for example, a function with a missing null check or an interpolated SQL string).
3. Commit and push the branch to your own repository (non-fork PR so `GROQ_API_KEY` is available to GitHub Actions), then open a Pull Request.
4. Observe the **PR Guardian Review** workflow run in the **Actions** tab:
   - It posts/updates the `# PR Guardian Review` summary comment on the PR.
   - It adds inline review comments with suggested fixes on valid changed diff lines.
   - It uploads `pr-guardian-report.md` as a downloadable workflow artifact.
5. Reply to any inline comment with `@pr-guardian explain why this is risky` to test interactive review replies.

