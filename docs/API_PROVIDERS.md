# AI Providers & Free-Tier Guidance

PR Guardian uses a modular `AIProvider` interface (`src/ai/types.ts`) so that only the selected provider's credentials are required, with **no automatic fallback to paid services**.

## Supported Providers

| Provider | Default Model | Env Variable | Transport / SDK |
| --- | --- | --- | --- |
| **Groq** (default) | `openai/gpt-oss-120b` | `GROQ_API_KEY` | Native `fetch` (`https://api.groq.com/openai/v1/chat/completions`) |
| **Google Gemini** (optional) | `gemini-4-hydrogen` | `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) | Official `@google/genai` SDK |
| **OpenRouter** (optional) | `meta-llama/llama-3.3-70b-instruct:free` | `OPENROUTER_API_KEY` | Native `fetch` (`https://openrouter.ai/api/v1/chat/completions`) |
| **Mock** (offline) | `mock-pr-guardian-v1` | None required | Deterministic local pattern-based analyzer |

## Google Gemini Details

- **SDK:** `@google/genai` (`GoogleGenAI`) with `systemInstruction`, `responseMimeType: 'application/json'`, and `responseSchema` mapped via `toGeminiSchema()`.
- **Free-Tier Models:**
  - `gemini-4-hydrogen` (default): balanced intelligence and speed with a 1M-token context window.
  - `gemini-3.8-flash`: alternative workhorse Flash model for coding workflows.
  - `gemini-3.1-flash-lite`: ultra-low latency option for high-frequency or tight-quota usage.
- **Free-Tier Notes:** Google AI Studio enforces dynamic per-project RPM, TPM, and RPD limits (check your live quota in Google AI Studio). Note that Google's free tier may allow data review for product improvement; upgrade to a paid billing tier or self-hosted/compliant provider for sensitive proprietary repositories.

## Groq Details

- Set `AI_PROVIDER=groq` and provide `GROQ_API_KEY`; `AI_MODEL` is optional.
- Default model `openai/gpt-oss-120b` supports Groq Structured Outputs. PR Guardian sends its finding schema in best-effort (`strict: false`) JSON Schema mode and validates the result again with Zod. `openai/gpt-oss-20b` is another supported choice. Groq currently publishes per-token prices for both; do not assume a free quota. Model access and pricing depend on the account, so check Groq's [supported models](https://console.groq.com/docs/models) and [Structured Outputs](https://console.groq.com/docs/structured-outputs) pages before use.
- The former default `llama-3.3-70b-versatile` was deprecated for non-enterprise accounts on August 16, 2026; use a currently listed model instead.

## Request Budget Controls

To limit provider usage for typical pull requests:
- **`review_mode: quick`** (default) uses **1 AI request** per PR review.
- **`review_mode: deep`** uses up to **4 AI requests** (1 per enabled specialized reviewer), capped by `max_ai_requests` (default `6`) and `concurrency_limit` (default `2`).
- **`max_diff_size: 60000`** and **`max_tokens_per_request: 12000`** bound prompt size and TPM usage.

Provider pricing and free quotas vary by model and account. In particular, Groq currently publishes per-token pricing for the GPT-OSS models listed above; do not assume a free allocation.

## Error Handling, Timeouts & Retries

- **Timeouts:** Every call runs under `withTimeout()` using `AbortController` (`request_timeout_ms`, default `60000` ms).
- **Rate Limits & Retries:** HTTP `429` (`RateLimitError`) and transient `5xx`/network errors are retried up to `retry_limit` (default `3`) with bounded exponential backoff and jitter (honoring `Retry-After` headers when supplied).
- **Non-Retryable Errors:** `401`/`403` authentication errors fail fast without wasting quota.
- **Schema Validation:** All structured outputs pass through `parseStructuredJson()` + Zod schema checks, throwing `StructuredOutputError` if invalid.

