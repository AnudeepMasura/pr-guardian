import {
  Confidence,
  Finding,
  ReviewCategory,
  RiskAssessment,
  RiskClassification,
  RiskContribution,
  Severity
} from '../types/review.js'

export const SEVERITY_BASE_WEIGHTS: Record<Severity, number> = {
  critical: 28,
  high: 16,
  medium: 8,
  low: 3,
  informational: 1
}

export const CONFIDENCE_MULTIPLIERS: Record<Confidence, number> = {
  high: 1.0,
  medium: 0.75,
  low: 0.5
}

export const CATEGORY_MULTIPLIERS: Record<ReviewCategory, number> = {
  security: 1.25,
  bug: 1.15,
  performance: 1.0,
  code_quality: 0.8
}

/**
 * Diminishing-returns decay factor applied to repeated findings of the same severity
 * so numerous low-severity style items cannot inflate a PR into Critical risk.
 */
const SEVERITY_REPEAT_DECAY = 0.7

export const RISK_DISCLAIMER =
  'This risk score (0–100) is a deterministic heuristic indicator derived from validated AI findings. It is not a guarantee of code safety, correctness, or security.'

export function classifyRiskScore(score: number): RiskClassification {
  if (score <= 25) {
    return 'Low'
  }
  if (score <= 50) {
    return 'Moderate'
  }
  if (score <= 75) {
    return 'High'
  }
  return 'Critical'
}

/**
 * Computes a deterministic 0–100 risk score from validated, deduplicated findings.
 *
 * Formula per finding i (sorted highest impact first within each severity):
 *   points(i) = severityWeight * confidenceMultiplier * categoryMultiplier * (0.7 ^ severityRankIndex)
 * Raw sum is clamped to [0, 100] and rounded to the nearest integer.
 */
export function calculateRiskScore(
  findings: Finding[],
  threshold = 75
): RiskAssessment {
  const countsBySeverity: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    informational: 0
  }

  const countsByCategory: Record<ReviewCategory, number> = {
    bug: 0,
    security: 0,
    performance: 0,
    code_quality: 0
  }

  const rawItems = findings.map(finding => {
    countsBySeverity[finding.severity] += 1
    countsByCategory[finding.category] += 1

    const base = SEVERITY_BASE_WEIGHTS[finding.severity]
    const conf = CONFIDENCE_MULTIPLIERS[finding.confidence]
    const cat = CATEGORY_MULTIPLIERS[finding.category]
    return {
      finding,
      unscaledPoints: base * conf * cat
    }
  })

  // Sort descending by unscaled impact so highest-impact findings receive full weight
  rawItems.sort((a, b) => b.unscaledPoints - a.unscaledPoints)

  const seenPerSeverity: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    informational: 0
  }

  const contributions: RiskContribution[] = []
  let totalPoints = 0

  for (const item of rawItems) {
    const sev = item.finding.severity
    const index = seenPerSeverity[sev]
    seenPerSeverity[sev] += 1

    const decay = Math.pow(SEVERITY_REPEAT_DECAY, index)
    const points = Math.round(item.unscaledPoints * decay * 100) / 100
    totalPoints += points

    contributions.push({
      findingTitle: item.finding.title,
      filePath: item.finding.filePath,
      severity: sev,
      category: item.finding.category,
      confidence: item.finding.confidence,
      points
    })
  }

  const score = Math.min(100, Math.max(0, Math.round(totalPoints)))
  const classification = classifyRiskScore(score)

  return {
    score,
    classification,
    exceedsThreshold: score > threshold,
    threshold,
    countsBySeverity,
    countsByCategory,
    contributions,
    disclaimer: RISK_DISCLAIMER
  }
}
