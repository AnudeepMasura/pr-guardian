import {z} from 'zod'
import {AIProviderName} from '../types/review.js'

export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object'
  description?: string
  enum?: readonly string[]
  items?: JsonSchemaProperty
  properties?: Record<string, JsonSchemaProperty>
  required?: string[]
  nullable?: boolean
}

export interface AIGenerationRequest {
  systemInstruction: string
  prompt: string
  temperature?: number
  maxOutputTokens?: number
  timeoutMs?: number
  jsonSchema?: JsonSchemaProperty
}

export interface AIUsage {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
}

export interface AIGenerationResponse {
  text: string
  model: string
  provider: AIProviderName
  usage?: AIUsage
  latencyMs: number
}

export interface StructuredGenerationResult<T> {
  data: T
  rawText: string
  response: AIGenerationResponse
}

export interface AIProvider {
  readonly name: AIProviderName
  readonly model: string
  generateText(request: AIGenerationRequest): Promise<AIGenerationResponse>
  generateStructured<T>(
    request: AIGenerationRequest,
    schema: z.ZodType<T>
  ): Promise<StructuredGenerationResult<T>>
}

export class AIProviderError extends Error {
  readonly provider: AIProviderName
  readonly statusCode?: number
  readonly retryable: boolean
  readonly retryAfterMs?: number

  constructor(
    message: string,
    options: {
      provider: AIProviderName
      statusCode?: number
      retryable?: boolean
      retryAfterMs?: number
      cause?: unknown
    }
  ) {
    super(message, {cause: options.cause})
    this.name = 'AIProviderError'
    this.provider = options.provider
    this.statusCode = options.statusCode
    this.retryable = options.retryable ?? false
    this.retryAfterMs = options.retryAfterMs
  }
}

export class RateLimitError extends AIProviderError {
  constructor(
    provider: AIProviderName,
    message = 'AI provider rate limit exceeded',
    retryAfterMs?: number
  ) {
    super(message, {
      provider,
      statusCode: 429,
      retryable: true,
      retryAfterMs
    })
    this.name = 'RateLimitError'
  }
}

export class TimeoutError extends AIProviderError {
  constructor(provider: AIProviderName, timeoutMs: number) {
    super(`AI request timed out after ${timeoutMs}ms`, {
      provider,
      statusCode: 408,
      retryable: true
    })
    this.name = 'TimeoutError'
  }
}

export class BudgetExceededError extends Error {
  readonly used: number
  readonly limit: number

  constructor(used: number, limit: number) {
    super(`AI request budget exhausted (${used}/${limit} requests used)`)
    this.name = 'BudgetExceededError'
    this.used = used
    this.limit = limit
  }
}

export class StructuredOutputError extends Error {
  readonly rawOutput: string

  constructor(message: string, rawOutput: string) {
    super(message)
    this.name = 'StructuredOutputError'
    this.rawOutput = rawOutput
  }
}
