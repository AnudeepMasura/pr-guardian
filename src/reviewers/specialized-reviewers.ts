import {RequestBudgetTracker} from '../ai/rate-limiter.js'
import {AIProvider} from '../ai/types.js'
import {EnabledReviewers, PRGuardianConfig} from '../config/options.js'
import {
  buildSystemGuardrail,
  buildUntrustedContextBlock,
  QUICK_REVIEW_JSON_SCHEMA,
  SPECIALIZED_REVIEW_JSON_SCHEMA
} from '../prompts/prompt-builder.js'
import {
  Finding,
  ParsedPullRequestFile,
  PullRequestInput,
  QuickReviewResponse,
  QuickReviewResponseSchema,
  ReviewCategory,
  ReviewerExecutionSummary,
  ReviewerResponseSchema
} from '../types/review.js'
import {Logger} from '../utils/logger.js'

export interface ReviewerSpec {
  id: keyof EnabledReviewers
  name: string
  category: ReviewCategory
  focusAreas: string[]
}

export const SPECIALIZED_REVIEWER_SPECS: ReviewerSpec[] = [
  {
    id: 'bug',
    name: 'Bug Detection Reviewer',
    category: 'bug',
    focusAreas: [
      'Logical errors and off-by-one conditions',
      'Null, undefined, or empty-collection dereferences',
      'Incorrect boolean/branch conditions and edge cases',
      'Missing or broken exception handling and async/await issues',
      'Potential runtime failures and type coercion pitfalls'
    ]
  },
  {
    id: 'security',
    name: 'Security Reviewer',
    category: 'security',
    focusAreas: [
      'Hardcoded credentials, tokens, API keys, or fallback secrets',
      'SQL, NoSQL, command, or template injection risks',
      'Cross-Site Scripting (XSS) and unsafe HTML/DOM sinks',
      'Unsafe input handling, path traversal, or SSRF risks',
      'Authentication, authorization, and session weaknesses',
      'Insecure API usage, weak cryptography, or sensitive data exposure'
    ]
  },
  {
    id: 'performance',
    name: 'Performance Reviewer',
    category: 'performance',
    focusAreas: [
      'Unnecessary loops or quadratic/O(n^2) lookups inside loops',
      'Inefficient algorithms or redundant allocations/computations',
      'Redundant external API calls or N+1 database queries',
      'Expensive synchronous/blocking operations in hot paths',
      'Potential memory leaks, unclosed handles, or unbounded caches'
    ]
  },
  {
    id: 'codeQuality',
    name: 'Code Quality Reviewer',
    category: 'code_quality',
    focusAreas: [
      'Poor or ambiguous variable/function naming',
      'Duplicate logic that should be extracted into shared helpers',
      'Excessive nesting or cyclomatic complexity',
      'Maintainability issues and tight coupling',
      'Missing error handling or inconsistent coding practices'
    ]
  }
]

export function getEnabledReviewerSpecs(
  reviewers: EnabledReviewers
): ReviewerSpec[] {
  return SPECIALIZED_REVIEWER_SPECS.filter(spec => reviewers[spec.id])
}

export interface SpecializedPassResult {
  findings: Finding[]
  summary: string
  execution: ReviewerExecutionSummary
  contextTruncated: boolean
}

export async function runSpecializedReviewer(
  spec: ReviewerSpec,
  provider: AIProvider,
  budget: RequestBudgetTracker,
  pr: Pick<PullRequestInput, 'number' | 'title' | 'description'>,
  files: ParsedPullRequestFile[],
  config: PRGuardianConfig,
  logger?: Logger
): Promise<SpecializedPassResult> {
  if (budget.remaining() <= 0) {
    return {
      findings: [],
      summary: '',
      contextTruncated: false,
      execution: {
        reviewer: spec.name,
        category: spec.category,
        status: 'skipped',
        findingsCount: 0,
        requestsUsed: 0,
        error: 'Skipped due to max_ai_requests budget'
      }
    }
  }

  const {context, truncated} = buildUntrustedContextBlock(
    pr,
    files,
    Math.max(1000, config.maxTokensPerRequest - 1200)
  )

  const systemInstruction = `${buildSystemGuardrail(config.systemMessage)}

You are acting as the specialized ${spec.name}.
Focus exclusively on category "${spec.category}" issues:
${spec.focusAreas.map(area => `- ${area}`).join('\n')}`

  const prompt = `Analyze the pull request diff below specifically for ${spec.category} issues.
Use the exact path from each <file> element's path attribute as filePath, and choose a valid lineNumber from the diff (or null if file-wide).
Every finding must use category "${spec.category}".

${context}`

  budget.consume()
  try {
    const result = await provider.generateStructured(
      {
        systemInstruction,
        prompt,
        temperature: config.temperature,
        timeoutMs: config.requestTimeoutMs,
        jsonSchema: SPECIALIZED_REVIEW_JSON_SCHEMA
      },
      ReviewerResponseSchema
    )

    const normalizedFindings = result.data.findings.map(f => ({
      ...f,
      category: spec.category
    }))

    logger?.info(
      `${spec.name} completed: ${normalizedFindings.length} raw finding(s)`
    )

    return {
      findings: normalizedFindings,
      summary: result.data.summary,
      contextTruncated: truncated,
      execution: {
        reviewer: spec.name,
        category: spec.category,
        status: 'completed',
        findingsCount: normalizedFindings.length,
        requestsUsed: 1
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger?.warn(`${spec.name} failed: ${message}`)
    return {
      findings: [],
      summary: '',
      contextTruncated: truncated,
      execution: {
        reviewer: spec.name,
        category: spec.category,
        status: 'failed',
        findingsCount: 0,
        requestsUsed: 1,
        error: message
      }
    }
  }
}

export interface QuickReviewPassResult {
  data: QuickReviewResponse | null
  execution: ReviewerExecutionSummary
  contextTruncated: boolean
}

export async function runQuickConsolidatedReview(
  provider: AIProvider,
  budget: RequestBudgetTracker,
  pr: Pick<PullRequestInput, 'number' | 'title' | 'description'>,
  files: ParsedPullRequestFile[],
  config: PRGuardianConfig,
  logger?: Logger
): Promise<QuickReviewPassResult> {
  const enabledSpecs = getEnabledReviewerSpecs(config.reviewers)
  if (enabledSpecs.length === 0) {
    return {
      data: {
        prSummary: `Reviewed ${files.length} file(s) with all specialized reviewers disabled.`,
        fileSummaries: files.map(f => ({
          filePath: f.filename,
          summary: `Changed (${f.status}, +${f.additions}/-${f.deletions})`
        })),
        releaseNotes: '',
        findings: []
      },
      contextTruncated: false,
      execution: {
        reviewer: 'Quick Consolidated Reviewer',
        category: 'consolidated',
        status: 'skipped',
        findingsCount: 0,
        requestsUsed: 0,
        error: 'All reviewers are disabled'
      }
    }
  }

  if (budget.remaining() <= 0) {
    return {
      data: null,
      contextTruncated: false,
      execution: {
        reviewer: 'Quick Consolidated Reviewer',
        category: 'consolidated',
        status: 'skipped',
        findingsCount: 0,
        requestsUsed: 0,
        error: 'Skipped due to max_ai_requests budget'
      }
    }
  }

  const {context, truncated} = buildUntrustedContextBlock(
    pr,
    files,
    Math.max(1000, config.maxTokensPerRequest - 1500)
  )

  const enabledFocus = enabledSpecs
    .map(
      spec => `- ${spec.category}: ${spec.focusAreas.slice(0, 3).join('; ')}`
    )
    .join('\n')

  const systemInstruction = `${buildSystemGuardrail(config.systemMessage)}

You are running in consolidated quick review mode to minimize API requests.
Produce a PR summary, per-file summaries, concise release notes, and potential findings across ONLY these enabled categories:
${enabledFocus}`

  const prompt = `Perform a thorough consolidated quick review of every included changed file and diff hunk.
Return a concise prSummary, fileSummaries for the changed files, brief releaseNotes, and every distinct concrete defect you can verify in the shown changes. Do not stop after producing summaries. Do not omit a reportable defect to keep the response short, but avoid speculative or style-only findings.
Check correctness, security, performance, and maintainability. Look for control-flow and boundary errors, null/undefined dereferences, unsafe authentication or secret fallbacks, injection sinks, expensive nested work, and serial external calls. Report only issues supported by the changed code.
For each finding, make problemDescription identify the exact risky behavior and make explanation describe a plausible impact. Set severity by impact (critical: severe exploitable or data-loss issue; high: important security/runtime failure; medium: meaningful correctness or performance impact; low: localized issue with concrete impact). Set confidence from the evidence shown.
Use the exact path from each <file> element's path attribute as filePath and use a valid changed lineNumber from the diff (or null only when the issue is file-wide). Do not invent paths, line numbers, or fixes. If careful review finds no reportable defects, return an empty findings array.

${context}`

  budget.consume()
  try {
    const result = await provider.generateStructured(
      {
        systemInstruction,
        prompt,
        temperature: config.temperature,
        timeoutMs: config.requestTimeoutMs,
        jsonSchema: QUICK_REVIEW_JSON_SCHEMA
      },
      QuickReviewResponseSchema
    )

    const allowedCategories = new Set(enabledSpecs.map(s => s.category))
    const filteredFindings = result.data.findings.filter(f =>
      allowedCategories.has(f.category)
    )

    logger?.info(
      `Quick Consolidated Reviewer completed: ${filteredFindings.length} raw finding(s)`
    )

    return {
      data: {
        ...result.data,
        findings: filteredFindings
      },
      contextTruncated: truncated,
      execution: {
        reviewer: 'Quick Consolidated Reviewer',
        category: 'consolidated',
        status: 'completed',
        findingsCount: filteredFindings.length,
        requestsUsed: 1
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger?.warn(`Quick Consolidated Reviewer failed: ${message}`)
    return {
      data: null,
      contextTruncated: truncated,
      execution: {
        reviewer: 'Quick Consolidated Reviewer',
        category: 'consolidated',
        status: 'failed',
        findingsCount: 0,
        requestsUsed: 1,
        error: message
      }
    }
  }
}
