import {AIProviderName} from '../types/review.js'

export function resolveDemoReportPath(
  provider: AIProviderName,
  explicitPath?: string,
  configuredPath?: string
): string {
  return (
    explicitPath?.trim() ||
    configuredPath?.trim() ||
    `pr-guardian-${provider}-report.md`
  )
}
