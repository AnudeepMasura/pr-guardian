import {GoogleGenAI, Schema, Type} from '@google/genai'
import {z} from 'zod'
import {Logger} from '../utils/logger.js'
import {parseStructuredJson} from './json-parser.js'
import {withRetry, withTimeout} from './rate-limiter.js'
import {
  AIGenerationRequest,
  AIGenerationResponse,
  AIProvider,
  AIProviderError,
  JsonSchemaProperty,
  RateLimitError,
  StructuredGenerationResult
} from './types.js'

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string
      contents: string
      config?: {
        systemInstruction?: string
        temperature?: number
        maxOutputTokens?: number
        responseMimeType?: string
        responseSchema?: Schema
        abortSignal?: AbortSignal
      }
    }): Promise<{
      text?: string
      usageMetadata?: {
        promptTokenCount?: number
        candidatesTokenCount?: number
        totalTokenCount?: number
      }
    }>
  }
}

export interface GeminiProviderOptions {
  apiKey: string
  model: string
  timeoutMs: number
  maxRetries: number
  temperature: number
  logger?: Logger
  client?: GeminiClientLike
}

function toGeminiType(type: JsonSchemaProperty['type']): Type {
  switch (type) {
    case 'string':
      return Type.STRING
    case 'number':
      return Type.NUMBER
    case 'integer':
      return Type.INTEGER
    case 'boolean':
      return Type.BOOLEAN
    case 'array':
      return Type.ARRAY
    case 'object':
      return Type.OBJECT
  }
}

export function toGeminiSchema(prop: JsonSchemaProperty): Schema {
  const schema: Schema = {
    type: toGeminiType(prop.type)
  }
  if (prop.description) {
    schema.description = prop.description
  }
  if (prop.nullable !== undefined) {
    schema.nullable = prop.nullable
  }
  if (prop.enum) {
    schema.enum = [...prop.enum]
  }
  if (prop.items) {
    schema.items = toGeminiSchema(prop.items)
  }
  if (prop.properties) {
    const mapped: Record<string, Schema> = {}
    for (const [key, val] of Object.entries(prop.properties)) {
      mapped[key] = toGeminiSchema(val)
    }
    schema.properties = mapped
  }
  if (prop.required) {
    schema.required = [...prop.required]
  }
  return schema
}

function classifyGeminiError(error: unknown): AIProviderError {
  if (error instanceof AIProviderError) {
    return error
  }
  const message = error instanceof Error ? error.message : String(error)
  const lower = message.toLowerCase()
  const numericStatus =
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof (error as {status?: unknown}).status === 'number'
      ? (error as {status: number}).status
      : undefined
  const statusMatch = /\b(4\d\d|5\d\d)\b/.exec(message)
  const statusCode =
    numericStatus ??
    (statusMatch ? Number.parseInt(statusMatch[1], 10) : undefined)

  if (
    statusCode === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota')
  ) {
    return new RateLimitError('gemini', `Gemini rate limit: ${message}`)
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    lower.includes('api key not valid')
  ) {
    return new AIProviderError(`Gemini authentication failed: ${message}`, {
      provider: 'gemini',
      statusCode: statusCode ?? 401,
      retryable: false,
      cause: error
    })
  }

  const retryable =
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    lower.includes('timeout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed')

  return new AIProviderError(`Gemini API error: ${message}`, {
    provider: 'gemini',
    statusCode,
    retryable,
    cause: error
  })
}

export class GeminiProvider implements AIProvider {
  readonly name = 'gemini' as const
  readonly model: string
  private readonly client: GeminiClientLike
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly defaultTemperature: number
  private readonly logger?: Logger

  constructor(options: GeminiProviderOptions) {
    if (!options.apiKey && !options.client) {
      throw new AIProviderError(
        'GEMINI_API_KEY (or GOOGLE_API_KEY) is required when using the Gemini provider.',
        {provider: 'gemini', statusCode: 401, retryable: false}
      )
    }
    this.model = options.model
    this.timeoutMs = options.timeoutMs
    this.maxRetries = options.maxRetries
    this.defaultTemperature = options.temperature
    this.logger = options.logger
    this.client =
      options.client ??
      (new GoogleGenAI({
        apiKey: options.apiKey,
        httpOptions: {timeout: options.timeoutMs}
      }) as unknown as GeminiClientLike)
  }

  async generateText(
    request: AIGenerationRequest
  ): Promise<AIGenerationResponse> {
    const start = Date.now()
    const timeoutMs = request.timeoutMs ?? this.timeoutMs

    const response = await withRetry(
      async () =>
        withTimeout(
          async signal => {
            try {
              return await this.client.models.generateContent({
                model: this.model,
                contents: request.prompt,
                config: {
                  systemInstruction: request.systemInstruction,
                  temperature: request.temperature ?? this.defaultTemperature,
                  maxOutputTokens: request.maxOutputTokens,
                  responseMimeType: request.jsonSchema
                    ? 'application/json'
                    : undefined,
                  responseSchema: request.jsonSchema
                    ? toGeminiSchema(request.jsonSchema)
                    : undefined,
                  abortSignal: signal
                }
              })
            } catch (err) {
              throw classifyGeminiError(err)
            }
          },
          timeoutMs,
          'gemini'
        ),
      {
        maxRetries: this.maxRetries,
        provider: 'gemini',
        logger: this.logger
      }
    )

    const text = response.text ?? ''
    if (!text.trim()) {
      throw new AIProviderError('Gemini returned an empty response', {
        provider: 'gemini',
        retryable: true
      })
    }

    return {
      text,
      model: this.model,
      provider: 'gemini',
      latencyMs: Date.now() - start,
      usage: response.usageMetadata
        ? {
            promptTokens: response.usageMetadata.promptTokenCount,
            completionTokens: response.usageMetadata.candidatesTokenCount,
            totalTokens: response.usageMetadata.totalTokenCount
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
