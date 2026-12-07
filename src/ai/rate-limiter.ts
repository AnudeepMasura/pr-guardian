import {AIProviderName} from '../types/review.js'
import {Logger} from '../utils/logger.js'
import {
  AIProviderError,
  BudgetExceededError,
  RateLimitError,
  TimeoutError
} from './types.js'

export interface RetryOptions {
  maxRetries: number
  baseDelayMs?: number
  maxDelayMs?: number
  provider: AIProviderName
  logger?: Logger
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, ms)
  })
}

export function parseRetryAfterMs(
  headerValue: string | null
): number | undefined {
  if (!headerValue) {
    return undefined
  }
  const seconds = Number(headerValue)
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000)
  }
  const targetDate = Date.parse(headerValue)
  if (!Number.isNaN(targetDate)) {
    return Math.max(0, targetDate - Date.now())
  }
  return undefined
}

export function isRetryableError(error: unknown): boolean {
  if (error instanceof AIProviderError) {
    return error.retryable
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase()
    if (
      msg.includes('429') ||
      msg.includes('rate limit') ||
      msg.includes('resource_exhausted') ||
      msg.includes('timeout') ||
      msg.includes('timed out') ||
      msg.includes('econnreset') ||
      msg.includes('etimedout') ||
      msg.includes('503') ||
      msg.includes('502') ||
      msg.includes('500')
    ) {
      return true
    }
  }
  return false
}

export function computeBackoffDelay(
  attempt: number,
  baseDelayMs = 1000,
  maxDelayMs = 16000,
  retryAfterMs?: number
): number {
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return Math.min(retryAfterMs, maxDelayMs)
  }
  const exponential = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt))
  const jitter = Math.floor(Math.random() * Math.min(500, exponential * 0.25))
  return Math.min(maxDelayMs, exponential + jitter)
}

export async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  provider: AIProviderName
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new TimeoutError(provider, timeoutMs))
    }, timeoutMs)
  })

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions
): Promise<T> {
  const baseDelayMs = options.baseDelayMs ?? 1000
  const maxDelayMs = options.maxDelayMs ?? 16000
  const attempts = Math.max(1, options.maxRetries + 1)

  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      const isLast = attempt >= attempts - 1
      if (isLast || !isRetryableError(error)) {
        throw error
      }
      const retryAfterMs =
        error instanceof AIProviderError ? error.retryAfterMs : undefined
      const delayMs = computeBackoffDelay(
        attempt,
        baseDelayMs,
        maxDelayMs,
        retryAfterMs
      )
      const label =
        error instanceof RateLimitError
          ? 'Rate limited (429)'
          : 'Transient error'
      options.logger?.warn(
        `${label} from ${options.provider} (attempt ${attempt + 1}/${attempts}); retrying in ${delayMs}ms`
      )
      await sleep(delayMs)
    }
  }

  throw lastError
}

export class RequestBudgetTracker {
  private used = 0
  private readonly limit: number

  constructor(limit: number) {
    this.limit = Math.max(1, limit)
  }

  consume(): void {
    if (this.used >= this.limit) {
      throw new BudgetExceededError(this.used, this.limit)
    }
    this.used += 1
  }

  remaining(): number {
    return Math.max(0, this.limit - this.used)
  }

  getUsed(): number {
    return this.used
  }

  getLimit(): number {
    return this.limit
  }
}
