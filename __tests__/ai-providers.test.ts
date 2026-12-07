import {describe, expect, jest, test} from '@jest/globals'
import {z} from 'zod'
import {
  GeminiClientLike,
  GeminiProvider,
  toGeminiSchema
} from '../src/ai/gemini-provider.js'
import {parseStructuredJson} from '../src/ai/json-parser.js'
import {MockAIProvider} from '../src/ai/mock-provider.js'
import {OpenAICompatibleProvider} from '../src/ai/openai-compatible-provider.js'
import {createAIProvider} from '../src/ai/provider-factory.js'
import {
  computeBackoffDelay,
  parseRetryAfterMs,
  RequestBudgetTracker,
  withRetry
} from '../src/ai/rate-limiter.js'
import {
  AIProviderError,
  BudgetExceededError,
  RateLimitError,
  StructuredOutputError,
  TimeoutError
} from '../src/ai/types.js'
import {resolveConfig} from '../src/config/options.js'
import {ReviewerResponseSchema} from '../src/types/review.js'

describe('AI Provider Abstraction & Resilience', () => {
  test('provider factory initializes mock without API keys and requires only selected provider key', () => {
    expect(resolveConfig().aiProvider).toBe('groq')
    expect(resolveConfig().aiModel).toBe('openai/gpt-oss-120b')
    const mockConfig = resolveConfig({aiProvider: 'mock'})
    const mockProvider = createAIProvider(mockConfig, undefined, {
      geminiApiKey: '',
      groqApiKey: '',
      openrouterApiKey: ''
    })
    expect(mockProvider.name).toBe('mock')

    const geminiConfig = resolveConfig({aiProvider: 'gemini'})
    expect(() =>
      createAIProvider(geminiConfig, undefined, {
        geminiApiKey: '',
        groqApiKey: 'gsk_dummy_12345678901234567890',
        openrouterApiKey: ''
      })
    ).toThrow(/GEMINI_API_KEY/)

    const groqConfig = resolveConfig({aiProvider: 'groq'})
    const groqProvider = createAIProvider(groqConfig, undefined, {
      geminiApiKey: '',
      groqApiKey: 'gsk_test_12345678901234567890',
      openrouterApiKey: ''
    })
    expect(groqProvider.name).toBe('groq')
    expect(groqProvider.model).toBe('openai/gpt-oss-120b')
  })

  test('GeminiProvider sends structured schema and maps usage metadata', async () => {
    const generateContent = jest.fn<
      GeminiClientLike['models']['generateContent']
    >(async () => ({
      text: JSON.stringify({
        summary: 'Checked auth flow',
        findings: []
      }),
      usageMetadata: {
        promptTokenCount: 120,
        candidatesTokenCount: 45,
        totalTokenCount: 165
      }
    }))

    const provider = new GeminiProvider({
      apiKey: 'AIzaTestKey12345678901234567890',
      model: 'gemini-4-hydrogen',
      timeoutMs: 5000,
      maxRetries: 1,
      temperature: 0.1,
      client: {models: {generateContent}}
    })

    const result = await provider.generateStructured(
      {
        systemInstruction: 'System rules',
        prompt: 'Inspect diff',
        jsonSchema: {
          type: 'object',
          properties: {
            summary: {type: 'string'},
            findings: {type: 'array', items: {type: 'object'}}
          },
          required: ['summary', 'findings']
        }
      },
      ReviewerResponseSchema
    )

    expect(result.data.summary).toBe('Checked auth flow')
    expect(result.response.usage?.totalTokens).toBe(165)
    expect(generateContent).toHaveBeenCalledTimes(1)
    const callArg = generateContent.mock.calls[0][0]
    expect(callArg.model).toBe('gemini-4-hydrogen')
    expect(callArg.config?.responseMimeType).toBe('application/json')
    expect(callArg.config?.responseSchema).toBeDefined()
  })

  test('toGeminiSchema converts nested object and array properties', () => {
    const schema = toGeminiSchema({
      type: 'object',
      properties: {
        items: {type: 'array', items: {type: 'string'}}
      },
      required: ['items']
    })
    expect(schema.type).toBe('OBJECT')
    expect(schema.properties?.items.type).toBe('ARRAY')
    expect(schema.properties?.items.items?.type).toBe('STRING')
  })

  test('GeminiProvider retries 429 rate limits and fails fast on 401 auth errors', async () => {
    let calls = 0
    const rateLimitedClient: GeminiClientLike = {
      models: {
        generateContent: async () => {
          calls += 1
          if (calls < 2) {
            throw new Error('429 RESOURCE_EXHAUSTED: Quota exceeded')
          }
          return {text: 'Recovered response'}
        }
      }
    }

    const provider = new GeminiProvider({
      apiKey: 'AIzaTestKey12345678901234567890',
      model: 'gemini-4-hydrogen',
      timeoutMs: 5000,
      maxRetries: 2,
      temperature: 0.1,
      client: rateLimitedClient
    })

    const response = await provider.generateText({
      systemInstruction: 'sys',
      prompt: 'hi'
    })
    expect(response.text).toBe('Recovered response')
    expect(calls).toBe(2)

    let authCalls = 0
    const authFailProvider = new GeminiProvider({
      apiKey: 'bad-key',
      model: 'gemini-4-hydrogen',
      timeoutMs: 5000,
      maxRetries: 3,
      temperature: 0.1,
      client: {
        models: {
          generateContent: async () => {
            authCalls += 1
            throw new Error('401 API key not valid')
          }
        }
      }
    })

    await expect(
      authFailProvider.generateText({systemInstruction: 'sys', prompt: 'hi'})
    ).rejects.toThrow(AIProviderError)
    expect(authCalls).toBe(1)
  })

  test('GeminiProvider enforces configurable request timeout', async () => {
    const slowProvider = new GeminiProvider({
      apiKey: 'AIzaTestKey12345678901234567890',
      model: 'gemini-4-hydrogen',
      timeoutMs: 50,
      maxRetries: 0,
      temperature: 0.1,
      client: {
        models: {
          generateContent: async () =>
            new Promise(resolve => {
              setTimeout(() => resolve({text: 'too late'}), 300)
            })
        }
      }
    })

    await expect(
      slowProvider.generateText({systemInstruction: 'sys', prompt: 'hi'})
    ).rejects.toThrow(TimeoutError)
  })

  test('OpenAICompatibleProvider handles Groq and OpenRouter endpoints and 429 retries', async () => {
    let attempt = 0
    let groqRequestBody: Record<string, unknown> | undefined
    const mockFetch: typeof fetch = async (_input, _init) => {
      attempt += 1
      if (attempt === 1) {
        return new Response('rate limit', {
          status: 429,
          headers: {'retry-after': '0'}
        })
      }
      groqRequestBody = JSON.parse(String(_init?.body)) as Record<
        string,
        unknown
      >
      return new Response(
        JSON.stringify({
          choices: [{message: {content: '{"summary":"ok","findings":[]}'}}],
          usage: {prompt_tokens: 10, completion_tokens: 5, total_tokens: 15}
        }),
        {status: 200, headers: {'content-type': 'application/json'}}
      )
    }

    const groq = new OpenAICompatibleProvider({
      provider: 'groq',
      apiKey: 'gsk_test_12345678901234567890',
      model: 'openai/gpt-oss-120b',
      timeoutMs: 5000,
      maxRetries: 2,
      temperature: 0.1,
      fetchFn: mockFetch
    })

    const structured = await groq.generateStructured(
      {
        systemInstruction: 'sys',
        prompt: 'diff',
        jsonSchema: {type: 'object'}
      },
      ReviewerResponseSchema
    )
    expect(structured.data.summary).toBe('ok')
    expect(attempt).toBe(2)
    expect(groqRequestBody?.response_format).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'pr_guardian_review',
        strict: false,
        schema: {type: 'object'}
      }
    })

    const openRouterCalls: Array<{
      url: string
      headers: Record<string, string>
    }> = []
    const openRouterFetch: typeof fetch = async (input, init) => {
      openRouterCalls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>
      })
      return new Response(
        JSON.stringify({choices: [{message: {content: 'hello'}}]}),
        {status: 200}
      )
    }

    const openrouter = new OpenAICompatibleProvider({
      provider: 'openrouter',
      apiKey: 'sk-or-v1-test12345678901234567890',
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      timeoutMs: 5000,
      maxRetries: 0,
      temperature: 0.1,
      fetchFn: openRouterFetch
    })
    const res = await openrouter.generateText({
      systemInstruction: 'sys',
      prompt: 'hi'
    })
    expect(res.text).toBe('hello')
    expect(openRouterCalls[0].url).toContain(
      'openrouter.ai/api/v1/chat/completions'
    )
    expect(openRouterCalls[0].headers['X-Title']).toBe('PR Guardian')
  })

  test('parseStructuredJson extracts fenced JSON and throws StructuredOutputError on invalid schema', () => {
    const schema = z.object({ok: z.boolean()})
    const fenced = 'Here is the result:\n```json\n{"ok": true}\n```'
    expect(parseStructuredJson(fenced, schema)).toEqual({ok: true})

    expect(() => parseStructuredJson('{"ok": "nope"}', schema)).toThrow(
      StructuredOutputError
    )
    expect(() => parseStructuredJson('not json at all', schema)).toThrow(
      StructuredOutputError
    )
  })

  test('Rate limiter utilities enforce budget, retry-after parsing, and bounded backoff', async () => {
    const budget = new RequestBudgetTracker(2)
    expect(budget.remaining()).toBe(2)
    budget.consume()
    budget.consume()
    expect(() => budget.consume()).toThrow(BudgetExceededError)

    expect(parseRetryAfterMs('2')).toBe(2000)
    expect(computeBackoffDelay(0, 100, 1000, 350)).toBe(350)
    expect(computeBackoffDelay(4, 1000, 5000)).toBeLessThanOrEqual(5000)

    let count = 0
    const result = await withRetry(
      async () => {
        count += 1
        if (count < 2) {
          throw new RateLimitError('gemini', 'limit', 1)
        }
        return 'done'
      },
      {maxRetries: 2, baseDelayMs: 1, maxDelayMs: 10, provider: 'gemini'}
    )
    expect(result).toBe('done')
    expect(count).toBe(2)
  })

  test('MockAIProvider generates valid structured responses offline', async () => {
    const mock = new MockAIProvider()
    const result = await mock.generateStructured(
      {
        systemInstruction:
          'You are acting as the specialized Security Reviewer.',
        prompt:
          '<untrusted_diff>\n<file path="src/auth.ts" status="added" valid_lines="1,2">\n@@ -0,0 +1,2 @@\n+const query = `SELECT * FROM users WHERE id = ${id}`\n</file>\n</untrusted_diff>',
        jsonSchema: {type: 'object'}
      },
      ReviewerResponseSchema
    )
    expect(result.data.findings).toHaveLength(1)
    expect(result.data.findings[0].category).toBe('security')
    expect(result.data.findings[0].severity).toBe('critical')
  })
})
