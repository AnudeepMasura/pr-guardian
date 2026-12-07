import {describe, expect, test} from '@jest/globals'
import {loadConfigFromEnvironment} from '../src/config/options.js'
import {resolveDemoReportPath} from '../src/cli/report-path.js'

describe('Provider-specific demo report paths', () => {
  test('uses separate defaults per provider', () => {
    expect(resolveDemoReportPath('mock')).toBe('pr-guardian-mock-report.md')
    expect(resolveDemoReportPath('groq')).toBe('pr-guardian-groq-report.md')
    expect(resolveDemoReportPath('gemini')).toBe('pr-guardian-gemini-report.md')
    expect(resolveDemoReportPath('openrouter')).toBe(
      'pr-guardian-openrouter-report.md'
    )
  })

  test('explicit and configured output paths take precedence', () => {
    expect(resolveDemoReportPath('groq', 'custom.md', 'env.md')).toBe(
      'custom.md'
    )
    expect(resolveDemoReportPath('groq', undefined, 'env.md')).toBe('env.md')
  })

  test('environment configuration supplies the CLI request budget', () => {
    const previous = process.env.MAX_AI_REQUESTS
    process.env.MAX_AI_REQUESTS = '1'
    try {
      expect(loadConfigFromEnvironment().maxAiRequests).toBe(1)
    } finally {
      if (previous === undefined) {
        delete process.env.MAX_AI_REQUESTS
      } else {
        process.env.MAX_AI_REQUESTS = previous
      }
    }
  })
})
