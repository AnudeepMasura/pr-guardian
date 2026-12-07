import pLimit from 'p-limit'
import {RequestBudgetTracker} from '../ai/rate-limiter.js'
import {AIProvider} from '../ai/types.js'
import {PRGuardianConfig} from '../config/options.js'
import {filterPullRequestFiles} from '../diff/file-filter.js'
import {aggregateFindings} from '../reviewers/aggregator.js'
import {
  getEnabledReviewerSpecs,
  runQuickConsolidatedReview,
  runSpecializedReviewer
} from '../reviewers/specialized-reviewers.js'
import {calculateRiskScore} from '../scoring/risk-scorer.js'
import {
  AnalysisStatus,
  Finding,
  PullRequestInput,
  ReviewReport,
  ReviewerExecutionSummary
} from '../types/review.js'
import {Logger} from '../utils/logger.js'

export async function runReviewPipeline(
  pr: PullRequestInput,
  config: PRGuardianConfig,
  provider: AIProvider,
  logger?: Logger
): Promise<ReviewReport> {
  const budget = new RequestBudgetTracker(config.maxAiRequests)
  const filterResult = filterPullRequestFiles(pr.files, config)
  const analyzedFileNames = filterResult.analyzedFiles.map(f => f.filename)
  const generatedAt = new Date().toISOString()

  const baseLimitations: string[] = [
    'All AI findings represent potential issues and should be verified by a developer before applying changes.',
    'Review scope is limited to changed diff hunks within configured file count, diff size, and token budgets.',
    'An empty findings list is not proof that the pull request is safe; the model may miss defects.'
  ]

  if (filterResult.skippedFiles.length > 0) {
    baseLimitations.push(
      `${filterResult.skippedFiles.length} file(s) were skipped (excluded paths, binary files, or size/count limits).`
    )
  }

  // Case 1: Nothing to analyze -> Skipped analysis
  if (filterResult.analyzedFiles.length === 0) {
    const risk = calculateRiskScore([], config.riskThreshold)
    return {
      status: 'skipped',
      statusReason:
        pr.files.length === 0
          ? 'No changed files found in pull request.'
          : 'All changed files were excluded or skipped by configured filters/limits.',
      provider: provider.name,
      model: provider.model,
      mode: config.reviewMode,
      prNumber: pr.number,
      prTitle: pr.title,
      prSummary:
        'No eligible code files remained after applying file filters, binary checks, and size limits.',
      releaseNotes: '',
      fileSummaries: [],
      analyzedFiles: [],
      skippedFiles: filterResult.skippedFiles,
      findings: [],
      droppedFindingsCount: 0,
      deduplicatedCount: 0,
      risk,
      reviewerRuns: [],
      requestsUsed: 0,
      requestBudget: config.maxAiRequests,
      limitations: baseLimitations,
      recommendedNextSteps: [
        'Inspect skipped files manually if critical configuration or binary assets changed.'
      ],
      generatedAt
    }
  }

  let rawFindings: Finding[] = []
  let prSummary = ''
  let releaseNotes = ''
  let fileSummaries: Array<{filePath: string; summary: string}> = []
  const reviewerRuns: ReviewerExecutionSummary[] = []
  let contextTruncated = false

  if (config.reviewMode === 'quick') {
    const quickResult = await runQuickConsolidatedReview(
      provider,
      budget,
      pr,
      filterResult.analyzedFiles,
      config,
      logger
    )
    reviewerRuns.push(quickResult.execution)
    contextTruncated = quickResult.contextTruncated

    if (quickResult.data) {
      prSummary = quickResult.data.prSummary
      releaseNotes = quickResult.data.releaseNotes
      fileSummaries = quickResult.data.fileSummaries
      rawFindings = quickResult.data.findings
    }
  } else {
    const specs = getEnabledReviewerSpecs(config.reviewers)
    const limit = pLimit(config.concurrencyLimit)

    const passResults = await Promise.all(
      specs.map(spec =>
        limit(async () =>
          runSpecializedReviewer(
            spec,
            provider,
            budget,
            pr,
            filterResult.analyzedFiles,
            config,
            logger
          )
        )
      )
    )

    const summaryParts: string[] = []
    for (const pass of passResults) {
      reviewerRuns.push(pass.execution)
      rawFindings.push(...pass.findings)
      if (pass.contextTruncated) {
        contextTruncated = true
      }
      if (pass.summary) {
        summaryParts.push(`**${pass.execution.reviewer}:** ${pass.summary}`)
      }
    }

    prSummary =
      summaryParts.length > 0
        ? summaryParts.join('\n\n')
        : `Deep review executed across ${filterResult.analyzedFiles.length} file(s).`

    fileSummaries = filterResult.analyzedFiles.map(f => ({
      filePath: f.filename,
      summary: `Reviewed ${f.hunks.length} hunk(s) (+${f.addedLines.size} added line(s))`
    }))

    releaseNotes = `Reviewed ${filterResult.analyzedFiles.length} changed file(s) using PR Guardian deep mode.`
  }

  if (contextTruncated) {
    baseLimitations.push(
      'One or more diffs were truncated to fit within the configured max_tokens_per_request context budget.'
    )
  }

  const completedCount = reviewerRuns.filter(
    r => r.status === 'completed'
  ).length
  const failedCount = reviewerRuns.filter(r => r.status === 'failed').length
  const skippedPassesCount = reviewerRuns.filter(
    r => r.status === 'skipped'
  ).length

  let status: AnalysisStatus = 'success'
  let statusReason = `Completed ${completedCount} review pass(es) across ${analyzedFileNames.length} file(s).`

  if (completedCount === 0 && failedCount > 0) {
    status = 'failed'
    statusReason = `All ${failedCount} review pass(es) failed due to AI provider errors.`
    if (!prSummary) {
      prSummary =
        'AI analysis failed before a summary could be generated. See Reviewer Execution Summary for error details.'
    }
  } else if (completedCount === 0 && skippedPassesCount > 0) {
    status = 'skipped'
    statusReason =
      'All review passes were skipped (disabled or budget exhausted).'
    if (!prSummary) {
      prSummary = 'All review passes were skipped by configuration.'
    }
  } else if (
    failedCount > 0 ||
    skippedPassesCount > 0 ||
    filterResult.skippedFiles.some(
      s =>
        s.reason.startsWith('Exceeded max_files') ||
        s.reason.startsWith('Exceeded max_diff_size')
    ) ||
    contextTruncated
  ) {
    status = 'partial'
    statusReason = `Partial analysis: ${completedCount} pass(es) completed, ${failedCount} failed, ${skippedPassesCount} skipped.`
  }

  const aggregated = aggregateFindings(
    rawFindings,
    filterResult.analyzedFiles,
    config.minSeverity
  )

  if (aggregated.adjustedLineCount > 0) {
    baseLimitations.push(
      `${aggregated.adjustedLineCount} finding(s) referenced lines outside diff hunks and were converted to file-level findings.`
    )
  }

  const risk = calculateRiskScore(aggregated.findings, config.riskThreshold)

  const recommendedNextSteps: string[] = []
  if (status === 'failed') {
    recommendedNextSteps.push(
      'Check provider API key, quota/rate limits, and network connectivity, then re-run the workflow.'
    )
  } else {
    if (risk.countsBySeverity.critical > 0 || risk.countsBySeverity.high > 0) {
      recommendedNextSteps.push(
        'Address all Critical and High-severity findings (especially security and runtime bug risks) prior to merge.'
      )
    }
    if (risk.exceedsThreshold) {
      recommendedNextSteps.push(
        `Risk score (${risk.score}) exceeds threshold (${risk.threshold}); require senior maintainer sign-off before merging.`
      )
    }
    if (aggregated.findings.length === 0 && status === 'success') {
      recommendedNextSteps.push(
        'No findings met the reporting threshold; proceed with standard unit tests and human peer review.'
      )
    } else if (recommendedNextSteps.length === 0) {
      recommendedNextSteps.push(
        'Review Medium and Low findings, verify suggested fixes locally, and ensure automated tests cover modified paths.'
      )
    }
  }

  return {
    status,
    statusReason,
    provider: provider.name,
    model: provider.model,
    mode: config.reviewMode,
    prNumber: pr.number,
    prTitle: pr.title,
    prSummary,
    releaseNotes,
    fileSummaries,
    analyzedFiles: analyzedFileNames,
    skippedFiles: filterResult.skippedFiles,
    findings: aggregated.findings,
    droppedFindingsCount: aggregated.droppedInvalidFileCount,
    deduplicatedCount: aggregated.deduplicatedCount,
    risk,
    reviewerRuns,
    requestsUsed: budget.getUsed(),
    requestBudget: budget.getLimit(),
    limitations: baseLimitations,
    recommendedNextSteps,
    generatedAt
  }
}
