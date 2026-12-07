import {z} from 'zod'
import {AIProviderName} from '../types/review.js'
import {Logger} from '../utils/logger.js'
import {parseStructuredJson} from './json-parser.js'
import {parseRetryAfterMs, withRetry, withTimeout} from './rate-limiter.js'
import {
  AIGenerationRequest,
  AIGenerationResponse,
  AIProvider,
  AIProviderError,
  RateLimitError,
  StructuredGenerationResult
} from './types.js'

export interface OpenAICompatibleProviderOptions {
  provider: Extract<AIProviderName, 'groq' | 'openrouter'>
  apiKey: string
  model: string
  baseUrl?: string
  timeoutMs: number
  maxRetries: number
  temperature: number
  logger?: Logger
  fetchFn?: typeof fetch
}

const DEFAULT_ENDPOINTS: Record<'groq' | 'openrouter', string> = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions'
}

interface ChatCompletionPayload {
  choices?: Array<{
    message?: {
      content?: string | null
    }
  }>
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
  error?: {
    message?: string
  }
}

export class OpenAICompatibleProvider implements AIProvider {
  readonly name: Extract<AIProviderName, 'groq' | 'openrouter'>
  readonly model: string
  private readonly apiKey: string
  private readonly endpoint: string
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly defaultTemperature: number
  private readonly logger?: Logger
  private readonly fetchFn: typeof fetch

  constructor(options: OpenAICompatibleProviderOptions) {
    if (!options.apiKey) {
      const envVar =
        options.provider === 'groq' ? 'GROQ_API_KEY' : 'OPENROUTER_API_KEY'
      throw new AIProviderError(
        `${envVar} is required when using the ${options.provider} provider.`,
        {provider: options.provider, statusCode: 401, retryable: false}
      )
    }
    this.name = options.provider
    this.model = options.model
    this.apiKey = options.apiKey
    this.endpoint = options.baseUrl ?? DEFAULT_ENDPOINTS[options.provider]
    this.timeoutMs = options.timeoutMs
    this.maxRetries = options.maxRetries
    this.defaultTemperature = options.temperature
    this.logger = options.logger
    this.fetchFn = options.fetchFn ?? fetch
  }

  async generateText(
    request: AIGenerationRequest
  ): Promise<AIGenerationResponse> {
    const start = Date.now()
    const timeoutMs = request.timeoutMs ?? this.timeoutMs

    const payload = await withRetry(
      async () =>
        withTimeout(
          async signal => {
            const headers: Record<string, string> = {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${this.apiKey}`
            }

            if (this.name === 'openrouter') {
              headers['HTTP-Referer'] =
                'https://github.com/x86nick/openai-pr-reviewer'
              headers['X-Title'] = 'PR Guardian'
            }

            const body: Record<string, unknown> = {
              model: this.model,
              temperature: request.temperature ?? this.defaultTemperature,
              messages: [
                {role: 'system', content: request.systemInstruction},
                {role: 'user', content: request.prompt}
              ]
            }

            if (request.maxOutputTokens !== undefined) {
              body.max_tokens = request.maxOutputTokens
            }
            if (request.jsonSchema) {
              body.response_format =
                this.name === 'groq'
                  ? {
                      type: 'json_schema',
                      json_schema: {
                        name: 'pr_guardian_review',
                        strict: false,
                        schema: request.jsonSchema
                      }
                    }
                  : {type: 'json_object'}
            }

            const res = await this.fetchFn(this.endpoint, {
              method: 'POST',
              headers,
              body: JSON.stringify(body),
              signal
            })

            if (!res.ok) {
              const errorText = await res.text().catch(() => '')
              const retryAfterMs = parseRetryAfterMs(
                res.headers.get('retry-after')
              )
              if (res.status === 429) {
                throw new RateLimitError(
                  this.name,
                  `${this.name} rate limit (429): ${errorText || res.statusText}`,
                  retryAfterMs
                )
              }
              const retryable = res.status >= 500 || res.status === 408
              throw new AIProviderError(
                `${this.name} API error (${res.status}): ${errorText || res.statusText}`,
                {
                  provider: this.name,
                  statusCode: res.status,
                  retryable,
                  retryAfterMs
                }
              )
            }

            try {
              return (await res.json()) as ChatCompletionPayload
            } catch (parseErr) {
              throw new AIProviderError(
                `${this.name} returned invalid JSON response`,
                {
                  provider: this.name,
                  statusCode: res.status,
                  retryable: true,
                  cause: parseErr
                }
              )
            }
          },
          timeoutMs,
          this.name
        ),
      {
        maxRetries: this.maxRetries,
        provider: this.name,
        logger: this.logger
      }
    )

    const text = payload.choices?.[0]?.message?.content ?? ''
    if (!text.trim()) {
      throw new AIProviderError(`${this.name} returned an empty response`, {
        provider: this.name,
        retryable: true
      })
    }

    return {
      text,
      model: this.model,
      provider: this.name,
      latencyMs: Date.now() - start,
      usage: payload.usage
        ? {
            promptTokens: payload.usage.prompt_tokens,
            completionTokens: payload.usage.completion_tokens,
            totalTokens: payload.usage.total_tokens
          }
        : undefined
    }
  }

  async generateStructured<T>(
    request: AIGenerationRequest,
    schema: z.ZodType<T>
  ): Promise<StructuredGenerationResult<T>> {
    const response = await this.generateText(request)
    const data = parseStructuredJson(response.text, schema)
    return {
      data,
      rawText: response.text,
      response
    }
  }
}
