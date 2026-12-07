import {describe, expect, test} from '@jest/globals'
import {parsePullRequestFile} from '../src/diff/diff-parser.js'
import {aggregateFindings} from '../src/reviewers/aggregator.js'
import {
  calculateRiskScore,
  classifyRiskScore
} from '../src/scoring/risk-scorer.js'
import {Finding} from '../src/types/review.js'

const sampleFile = parsePullRequestFile({
  filename: 'src/api/auth.ts',
  status: 'modified',
  additions: 5,
  deletions: 1,
  patch: [
    '@@ -10,4 +10,8 @@ export function login(user: string) {',
    ' const ok = true',
    '+const secret = "hardcoded"',
    '+const sql = `SELECT * FROM users WHERE name = ${user}`',
    '+if (!user) return null',
    ' return ok',
    '}'
  ].join('\n')
})

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    title: 'Sample issue',
    category: 'bug',
    severity: 'medium',
    confidence: 'high',
    filePath: 'src/api/auth.ts',
    lineNumber: 11,
    problemDescription: 'Problem description',
    explanation: 'Detailed explanation',
    suggestedSolution: 'Fix it cleanly',
    suggestedCodeFix: null,
    ...overrides
  }
}

describe('Finding Aggregation & Deterministic Risk Scoring', () => {
  test('aggregateFindings drops invalid files, clears invalid lines, deduplicates, and filters by minSeverity', () => {
    const raw: Finding[] = [
      makeFinding({
        title: 'Hardcoded secret fallback',
        category: 'security',
        severity: 'high',
        confidence: 'medium',
        filePath: './src/api/auth.ts',
        lineNumber: 11
      }),
      makeFinding({
        title: 'Hardcoded secret fallback in code',
        category: 'security',
        severity: 'critical',
        confidence: 'high',
        filePath: 'b/src/api/auth.ts',
        lineNumber: 12,
        suggestedCodeFix: 'const secret = process.env.SECRET'
      }),
      makeFinding({
        title: 'Invalid file reference',
        filePath: 'src/nonexistent.ts',
        lineNumber: 5
      }),
      makeFinding({
        title: 'Line outside hunk becomes file-level',
        severity: 'medium',
        filePath: 'src/api/auth.ts',
        lineNumber: 999
      }),
      makeFinding({
        title: 'Minor naming suggestion',
        category: 'code_quality',
        severity: 'informational',
        filePath: 'src/api/auth.ts',
        lineNumber: 13
      })
    ]

    const result = aggregateFindings(raw, [sampleFile], 'low')
    expect(result.droppedInvalidFileCount).toBe(1)
    expect(result.adjustedLineCount).toBe(1)
    expect(result.deduplicatedCount).toBe(1)
    expect(result.filteredBySeverityCount).toBe(1)
    expect(result.findings).toHaveLength(2)
    expect(result.findings[0].severity).toBe('critical')
    expect(result.findings[0].filePath).toBe('src/api/auth.ts')
    expect(result.findings[1].lineNumber).toBeNull()
  })

  test('classifyRiskScore maps 0-100 bands accurately', () => {
    expect(classifyRiskScore(0)).toBe('Low')
    expect(classifyRiskScore(25)).toBe('Low')
    expect(classifyRiskScore(26)).toBe('Moderate')
    expect(classifyRiskScore(50)).toBe('Moderate')
    expect(classifyRiskScore(51)).toBe('High')
    expect(classifyRiskScore(75)).toBe('High')
    expect(classifyRiskScore(76)).toBe('Critical')
    expect(classifyRiskScore(100)).toBe('Critical')
  })

  test('calculateRiskScore is deterministic, applies decay, and deduplication prevents inflation', () => {
    const emptyRisk = calculateRiskScore([], 75)
    expect(emptyRisk.score).toBe(0)
    expect(emptyRisk.classification).toBe('Low')
    expect(emptyRisk.exceedsThreshold).toBe(false)
    expect(emptyRisk.disclaimer).toContain('heuristic indicator')

    const duplicatedRaw: Finding[] = [
      makeFinding({
        title: 'SQL Injection',
        category: 'security',
        severity: 'critical',
        confidence: 'high',
        lineNumber: 12
      }),
      makeFinding({
        title: 'SQL Injection vulnerability',
        category: 'security',
        severity: 'critical',
        confidence: 'high',
        lineNumber: 12
      })
    ]

    const agg = aggregateFindings(duplicatedRaw, [sampleFile], 'low')
    expect(agg.findings).toHaveLength(1)

    const riskSingle = calculateRiskScore(agg.findings, 30)
    // 28 * 1.0 * 1.25 = 35
    expect(riskSingle.score).toBe(35)
    expect(riskSingle.classification).toBe('Moderate')
    expect(riskSingle.exceedsThreshold).toBe(true)

    // Numerous low-severity quality findings saturate gracefully without hitting Critical
    const manyLowFindings = Array.from({length: 10}, (_, i) =>
      makeFinding({
        title: `Style issue ${i}`,
        category: 'code_quality',
        severity: 'low',
        confidence: 'high',
        lineNumber: 11
      })
    )
    const lowRisk = calculateRiskScore(manyLowFindings, 75)
    expect(lowRisk.score).toBeLessThanOrEqual(25)
    expect(lowRisk.classification).toBe('Low')
  })
})
