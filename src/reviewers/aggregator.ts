import {
  Confidence,
  Finding,
  ParsedPullRequestFile,
  Severity
} from '../types/review.js'

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  informational: 1
}

const CONFIDENCE_RANK: Record<Confidence, number> = {
  high: 3,
  medium: 2,
  low: 1
}

export interface AggregateFindingsResult {
  findings: Finding[]
  droppedInvalidFileCount: number
  adjustedLineCount: number
  deduplicatedCount: number
  filteredBySeverityCount: number
}

export function normalizeRepoPath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|a\/|b\/)+/, '')
}

function tokenizeTitle(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(token => token.length > 2)
  )
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0
  }
  let intersection = 0
  for (const token of a) {
    if (b.has(token)) {
      intersection += 1
    }
  }
  const union = a.size + b.size - intersection
  return union === 0 ? 0 : intersection / union
}

function isDuplicateFinding(existing: Finding, candidate: Finding): boolean {
  if (existing.filePath !== candidate.filePath) {
    return false
  }

  const sameLine =
    existing.lineNumber !== null &&
    existing.lineNumber !== undefined &&
    candidate.lineNumber !== null &&
    candidate.lineNumber !== undefined &&
    Math.abs(existing.lineNumber - candidate.lineNumber) <= 2

  const bothFileLevel =
    (existing.lineNumber === null || existing.lineNumber === undefined) &&
    (candidate.lineNumber === null || candidate.lineNumber === undefined)

  const titleA = tokenizeTitle(existing.title)
  const titleB = tokenizeTitle(candidate.title)
  const similarity = jaccardSimilarity(titleA, titleB)

  if (
    existing.category === candidate.category &&
    sameLine &&
    similarity >= 0.35
  ) {
    return true
  }
  if (sameLine && similarity >= 0.65) {
    return true
  }
  if (
    bothFileLevel &&
    existing.category === candidate.category &&
    similarity >= 0.5
  ) {
    return true
  }
  return (
    existing.title.trim().toLowerCase() ===
      candidate.title.trim().toLowerCase() &&
    (sameLine || bothFileLevel)
  )
}

function choosePreferredFinding(a: Finding, b: Finding): Finding {
  const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
  if (sevDiff !== 0) {
    return sevDiff > 0 ? a : b
  }
  const confDiff = CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence]
  if (confDiff !== 0) {
    return confDiff > 0 ? a : b
  }
  if (a.suggestedCodeFix && !b.suggestedCodeFix) {
    return a
  }
  if (b.suggestedCodeFix && !a.suggestedCodeFix) {
    return b
  }
  return a.explanation.length >= b.explanation.length ? a : b
}

export function compareFindings(a: Finding, b: Finding): number {
  const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]
  if (sevDiff !== 0) {
    return sevDiff
  }
  const confDiff = CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence]
  if (confDiff !== 0) {
    return confDiff
  }
  const fileCmp = a.filePath.localeCompare(b.filePath)
  if (fileCmp !== 0) {
    return fileCmp
  }
  return (
    (a.lineNumber ?? Number.MAX_SAFE_INTEGER) -
    (b.lineNumber ?? Number.MAX_SAFE_INTEGER)
  )
}

export function aggregateFindings(
  rawFindings: Finding[],
  analyzedFiles: ParsedPullRequestFile[],
  minSeverity: Severity = 'low'
): AggregateFindingsResult {
  const fileMap = new Map<string, ParsedPullRequestFile>()
  for (const file of analyzedFiles) {
    fileMap.set(normalizeRepoPath(file.filename), file)
  }

  let droppedInvalidFileCount = 0
  let adjustedLineCount = 0
  const validated: Finding[] = []

  for (const raw of rawFindings) {
    const normalizedPath = normalizeRepoPath(raw.filePath)
    const matchedFile = fileMap.get(normalizedPath)
    if (!matchedFile) {
      droppedInvalidFileCount += 1
      continue
    }

    let lineNumber: number | null = raw.lineNumber ?? null
    if (lineNumber !== null && !matchedFile.validCommentLines.has(lineNumber)) {
      lineNumber = null
      adjustedLineCount += 1
    }

    validated.push({
      ...raw,
      filePath: matchedFile.filename,
      lineNumber
    })
  }

  // Deduplicate overlapping findings
  const deduped: Finding[] = []
  let deduplicatedCount = 0

  for (const candidate of validated) {
    const dupIndex = deduped.findIndex(existing =>
      isDuplicateFinding(existing, candidate)
    )
    if (dupIndex === -1) {
      deduped.push(candidate)
    } else {
      deduped[dupIndex] = choosePreferredFinding(deduped[dupIndex], candidate)
      deduplicatedCount += 1
    }
  }

  const minRank = SEVERITY_RANK[minSeverity]
  const filtered = deduped.filter(f => SEVERITY_RANK[f.severity] >= minRank)
  const filteredBySeverityCount = deduped.length - filtered.length

  filtered.sort(compareFindings)

  return {
    findings: filtered,
    droppedInvalidFileCount,
    adjustedLineCount,
    deduplicatedCount,
    filteredBySeverityCount
  }
}
