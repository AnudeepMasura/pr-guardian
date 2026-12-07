import {z} from 'zod'
import {StructuredOutputError} from './types.js'

/**
 * Extracts a JSON payload from raw LLM text (supporting fenced code blocks
 * and raw JSON objects/arrays) and validates it against a Zod schema.
 */
export function parseStructuredJson<T>(
  rawText: string,
  schema: z.ZodType<T>
): T {
  const trimmed = rawText.trim()
  if (!trimmed) {
    throw new StructuredOutputError('AI returned an empty response', rawText)
  }

  const candidates: string[] = [trimmed]

  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  if (fencedMatch && fencedMatch[1]) {
    candidates.unshift(fencedMatch[1].trim())
  }

  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1))
  }

  let lastParseError: unknown
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      const validated = schema.safeParse(parsed)
      if (validated.success) {
        return validated.data
      }
      lastParseError = validated.error
    } catch (err) {
      lastParseError = err
    }
  }

  const detail =
    lastParseError instanceof Error
      ? lastParseError.message
      : String(lastParseError)
  throw new StructuredOutputError(
    `Failed to validate structured AI response: ${detail}`,
    rawText
  )
}
