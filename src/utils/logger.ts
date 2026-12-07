import * as core from '@actions/core'

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /gsk_[0-9A-Za-z]{20,}/g,
  /sk-or-v1-[0-9A-Za-z]{20,}/g,
  /sk-[0-9A-Za-z]{20,}/g,
  /gh[pousr]_[0-9A-Za-z]{20,}/g,
  /Bearer\s+[0-9A-Za-z._-]{16,}/gi
]

export function redactSecrets(message: string): string {
  let sanitized = message
  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED]')
  }
  return sanitized
}

export interface Logger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
  debug(message: string): void
}

export function createLogger(
  debugEnabled = false,
  useActionsCore = true
): Logger {
  const isActions = useActionsCore && Boolean(process.env.GITHUB_ACTIONS)

  return {
    info(message: string): void {
      const safe = redactSecrets(message)
      if (isActions) {
        core.info(safe)
      } else {
        console.log(safe)
      }
    },
    warn(message: string): void {
      const safe = redactSecrets(message)
      if (isActions) {
        core.warning(safe)
      } else {
        console.warn(safe)
      }
    },
    error(message: string): void {
      const safe = redactSecrets(message)
      if (isActions) {
        core.error(safe)
      } else {
        console.error(safe)
      }
    },
    debug(message: string): void {
      if (!debugEnabled) {
        return
      }
      const safe = redactSecrets(message)
      if (isActions) {
        core.info(`[debug] ${safe}`)
      } else {
        console.log(`[debug] ${safe}`)
      }
    }
  }
}
