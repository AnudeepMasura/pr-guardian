import {PRGuardianConfig} from '../config/options.js'
import {Logger} from '../utils/logger.js'
import {GeminiProvider} from './gemini-provider.js'
import {MockAIProvider} from './mock-provider.js'
import {OpenAICompatibleProvider} from './openai-compatible-provider.js'
import {AIProvider, AIProviderError} from './types.js'

export interface ProviderEnvironmentKeys {
  geminiApiKey?: string
  groqApiKey?: string
  openrouterApiKey?: string
}

export function createAIProvider(
  config: PRGuardianConfig,
  logger?: Logger,
  keys?: ProviderEnvironmentKeys
): AIProvider {
  const geminiKey =
    keys?.geminiApiKey ??
    process.env.GEMINI_API_KEY ??
    process.env.GOOGLE_API_KEY ??
    ''
  const groqKey = keys?.groqApiKey ?? process.env.GROQ_API_KEY ?? ''
  const openrouterKey =
    keys?.openrouterApiKey ?? process.env.OPENROUTER_API_KEY ?? ''

  switch (config.aiProvider) {
    case 'gemini':
      return new GeminiProvider({
        apiKey: geminiKey,
        model: config.aiModel,
        timeoutMs: config.requestTimeoutMs,
        maxRetries: config.retryLimit,
        temperature: config.temperature,
        logger
      })
    case 'groq':
      return new OpenAICompatibleProvider({
        provider: 'groq',
        apiKey: groqKey,
        model: config.aiModel,
        timeoutMs: config.requestTimeoutMs,
        maxRetries: config.retryLimit,
        temperature: config.temperature,
        logger
      })
    case 'openrouter':
      return new OpenAICompatibleProvider({
        provider: 'openrouter',
        apiKey: openrouterKey,
        model: config.aiModel,
        timeoutMs: config.requestTimeoutMs,
        maxRetries: config.retryLimit,
        temperature: config.temperature,
        logger
      })
    case 'mock':
      return new MockAIProvider({model: config.aiModel})
    default:
      throw new AIProviderError(
        `Unsupported AI provider: ${String(config.aiProvider)}`,
        {
          provider: 'gemini',
          retryable: false
        }
      )
  }
}
