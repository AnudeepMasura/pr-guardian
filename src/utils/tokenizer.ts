/**
 * Deterministic token estimation utility without native/WASM dependencies.
 * Estimates ~3.8 characters per token for source code and diffs, which is
 * slightly conservative for BPE/SentencePiece tokenizers to protect context budgets.
 */
const CHARS_PER_TOKEN = 3.8

export function getTokenCount(input: string): number {
  if (!input) {
    return 0
  }
  const normalized = input.replace(/<\|endoftext\|>/g, '')
  return Math.ceil(normalized.length / CHARS_PER_TOKEN)
}

/**
 * Backward-compatible alias for legacy callers.
 */
export function get_token_count(input: string): number {
  return getTokenCount(input)
}

export function truncateToTokenBudget(
  text: string,
  maxTokens: number,
  notice = '\n... [truncated due to token budget]'
): {text: string; truncated: boolean} {
  if (!text || maxTokens <= 0) {
    return {text: '', truncated: Boolean(text)}
  }
  if (getTokenCount(text) <= maxTokens) {
    return {text, truncated: false}
  }
  const maxChars = Math.max(
    0,
    Math.floor(maxTokens * CHARS_PER_TOKEN) - notice.length
  )
  if (maxChars <= 0) {
    return {text: notice.trim(), truncated: true}
  }
  return {
    text: `${text.slice(0, maxChars)}${notice}`,
    truncated: true
  }
}
