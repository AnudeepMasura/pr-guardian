import {z} from 'zod'

export const SEVERITIES = [
  'critical',
  'high',
  'medium',
  'low',
  'informational'
] as const
export type Severity = (typeof SEVERITIES)[number]

export const CONFIDENCE_LEVELS = ['high', 'medium', 'low'] as const
export type Confidence = (typeof CONFIDENCE_LEVELS)[number]

export const REVIEW_CATEGORIES = [
  'bug',
  'security',
  'performance',
  'code_quality'
] as const
export type ReviewCategory = (typeof REVIEW_CATEGORIES)[number]

export const REVIEW_MODES = ['quick', 'deep'] as const
export type ReviewMode = (typeof REVIEW_MODES)[number]

export const AI_PROVIDERS = ['gemini', 'groq', 'openrouter', 'mock'] as const
export type AIProviderName = (typeof AI_PROVIDERS)[number]

export const RISK_CLASSIFICATIONS = [
  'Low',
  'Moderate',
  'High',
  'Critical'
] as const
export type RiskClassification = (typeof RISK_CLASSIFICATIONS)[number]

export const ANALYSIS_STATUSES = [
  'success',
  'partial',
  'skipped',
  'failed'
] as const
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number]

export const FindingSchema = z.object({
  title: z.string().min(1).max(200),
  category: z.enum(REVIEW_CATEGORIES),
  severity: z.enum(SEVERITIES),
  confidence: z.enum(CONFIDENCE_LEVELS),
  filePath: z.string().min(1),
  lineNumber: z.number().int().positive().nullable().optional(),
  problemDescription: z.string().min(1),
  explanation: z.string().min(1),
  suggestedSolution: z.string().min(1),
  suggestedCodeFix: z.string().nullable().optional()
})

export type Finding = z.infer<typeof FindingSchema>

export const ReviewerResponseSchema = z.object({
  summary: z.string().optional().default(''),
  findings: z.array(FindingSchema).default([])
})

export type ReviewerResponse = z.infer<typeof ReviewerResponseSchema>

export const QuickReviewResponseSchema = z.object({
  prSummary: z.string().min(1),
  fileSummaries: z
    .array(
      z.object({
        filePath: z.string().min(1),
        summary: z.string().min(1)
      })
    )
    .default([]),
  releaseNotes: z.string().optional().default(''),
  findings: z.array(FindingSchema).default([])
})

export type QuickReviewResponse = z.infer<typeof QuickReviewResponseSchema>

export interface DiffHunk {
  header: string
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  patch: string
  addedLines: number[]
  validCommentLines: number[]
  defaultCommentLine: number
}

export interface PullRequestFile {
  filename: string
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed'
  additions: number
  deletions: number
  patch?: string
  content?: string
}

export interface ParsedPullRequestFile extends PullRequestFile {
  hunks: DiffHunk[]
  validCommentLines: Set<number>
  addedLines: Set<number>
}

export interface SkippedFile {
  filename: string
  reason: string
}

export interface PullRequestInput {
  number: number
  title: string
  description: string
  baseSha: string
  headSha: string
  author?: string
  files: PullRequestFile[]
}

export interface RiskContribution {
  findingTitle: string
  filePath: string
  severity: Severity
  category: ReviewCategory
  confidence: Confidence
  points: number
}

export interface RiskAssessment {
  score: number
  classification: RiskClassification
  exceedsThreshold: boolean
  threshold: number
  countsBySeverity: Record<Severity, number>
  countsByCategory: Record<ReviewCategory, number>
  contributions: RiskContribution[]
  disclaimer: string
}

export interface ReviewerExecutionSummary {
  reviewer: string
  category: ReviewCategory | 'consolidated'
  status: 'completed' | 'skipped' | 'failed'
  findingsCount: number
  requestsUsed: number
  error?: string
}

export interface ReviewReport {
  status: AnalysisStatus
  statusReason: string
  provider: AIProviderName
  model: string
  mode: ReviewMode
  prNumber: number
  prTitle: string
  prSummary: string
  releaseNotes: string
  fileSummaries: Array<{filePath: string; summary: string}>
  analyzedFiles: string[]
  skippedFiles: SkippedFile[]
  findings: Finding[]
  droppedFindingsCount: number
  deduplicatedCount: number
  risk: RiskAssessment
  reviewerRuns: ReviewerExecutionSummary[]
  requestsUsed: number
  requestBudget: number
  limitations: string[]
  recommendedNextSteps: string[]
  generatedAt: string
}
