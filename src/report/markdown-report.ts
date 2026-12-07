import {
  AnalysisStatus,
  Finding,
  ReviewCategory,
  ReviewReport,
  Severity
} from '../types/review.js'

const STATUS_BADGES: Record<AnalysisStatus, string> = {
  success: '✅ **Status: Successful Analysis**',
  partial: '⚠️ **Status: Partial Analysis**',
  skipped: '⏭️ **Status: Skipped Analysis**',
  failed: '❌ **Status: Failed Analysis**'
}

const SEVERITY_LABELS: Record<Severity, string> = {
  critical: '🔴 Critical',
  high: '🟠 High',
  medium: '🟡 Medium',
  low: '🔵 Low',
  informational: '⚪ Informational'
}

const CATEGORY_TITLES: Record<ReviewCategory, string> = {
  bug: 'Bug Detection Analysis',
  security: 'Security Analysis',
  performance: 'Performance Analysis',
  code_quality: 'Code Quality Analysis'
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
}

function escapeCodeFenceContent(code: string): string {
  return code.trim().replace(/```/g, '`\\``')
}

function renderFindingBlock(finding: Finding, index: number): string {
  const location = finding.lineNumber
    ? `\`${finding.filePath}:${finding.lineNumber}\``
    : `\`${finding.filePath}\` (file-level)`

  const lines = [
    `#### ${index + 1}. ${finding.title}`,
    `- **Location:** ${location}`,
    `- **Category:** \`${finding.category}\` | **Severity:** ${SEVERITY_LABELS[finding.severity]} | **Confidence:** \`${finding.confidence}\``,
    `- **Problem:** ${finding.problemDescription}`,
    `- **Explanation:** ${finding.explanation}`,
    `- **Suggested Solution:** ${finding.suggestedSolution}`
  ]

  if (finding.suggestedCodeFix && finding.suggestedCodeFix.trim()) {
    lines.push(
      `- **Suggested Fix:**\n\`\`\`ts\n${escapeCodeFenceContent(finding.suggestedCodeFix)}\n\`\`\``
    )
  }

  return lines.join('\n')
}

function renderSeveritySection(
  heading: string,
  findings: Finding[],
  severity: Severity
): string {
  const matching = findings.filter(f => f.severity === severity)
  if (matching.length === 0) {
    return `### ${heading}\n\n_No ${severity}-severity potential issues reported._\n`
  }
  return `### ${heading} (${matching.length})\n\n${matching
    .map((f, idx) => renderFindingBlock(f, idx))
    .join('\n\n')}\n`
}

function renderCategorySection(
  findings: Finding[],
  category: ReviewCategory
): string {
  const matching = findings.filter(f => f.category === category)
  const heading = CATEGORY_TITLES[category]
  if (matching.length === 0) {
    return `### ${heading}\n\n_No potential ${category.replace('_', ' ')} issues identified in analyzed files._\n`
  }

  const rows = matching
    .map(f => {
      const loc = f.lineNumber
        ? `\`${f.filePath}:${f.lineNumber}\``
        : `\`${f.filePath}\``
      return `| ${SEVERITY_LABELS[f.severity]} | \`${f.confidence}\` | ${loc} | ${escapeMarkdownCell(f.title)} |`
    })
    .join('\n')

  return `### ${heading} (${matching.length})

| Severity | Confidence | Location | Potential Issue |
| --- | --- | --- | --- |
${rows}
`
}

export function generateMarkdownReport(report: ReviewReport): string {
  const {risk} = report
  const thresholdNote = risk.exceedsThreshold
    ? `⚠️ Exceeds configured threshold (${risk.threshold})`
    : `Within configured threshold (${risk.threshold})`

  const summaryTableRows = [
    `| 🔴 Critical | ${risk.countsBySeverity.critical} |`,
    `| 🟠 High | ${risk.countsBySeverity.high} |`,
    `| 🟡 Medium | ${risk.countsBySeverity.medium} |`,
    `| 🔵 Low | ${risk.countsBySeverity.low} |`,
    `| ⚪ Informational | ${risk.countsBySeverity.informational} |`
  ].join('\n')

  const categorySummaryRows = [
    `| Bug Detection | ${risk.countsByCategory.bug} |`,
    `| Security | ${risk.countsByCategory.security} |`,
    `| Performance | ${risk.countsByCategory.performance} |`,
    `| Code Quality | ${risk.countsByCategory.code_quality} |`
  ].join('\n')

  const analyzedFilesSection =
    report.analyzedFiles.length > 0
      ? report.analyzedFiles.map(f => `- \`${f}\``).join('\n')
      : '_No files analyzed._'

  const skippedFilesSection =
    report.skippedFiles.length > 0
      ? report.skippedFiles
          .map(f => `- \`${f.filename}\` — ${f.reason}`)
          .join('\n')
      : '_No files skipped._'

  const fileSummariesSection =
    report.fileSummaries.length > 0
      ? `| File | Summary |\n| --- | --- |\n${report.fileSummaries
          .map(
            fs =>
              `| \`${escapeMarkdownCell(fs.filePath)}\` | ${escapeMarkdownCell(fs.summary)} |`
          )
          .join('\n')}`
      : '_Per-file summaries were not generated for this run._'

  const suggestedFixes = report.findings.filter(
    f => f.suggestedCodeFix && f.suggestedCodeFix.trim().length > 0
  )
  const suggestedFixesSection =
    suggestedFixes.length > 0
      ? suggestedFixes
          .map((f, idx) => {
            const loc = f.lineNumber
              ? `\`${f.filePath}:${f.lineNumber}\``
              : `\`${f.filePath}\``
            return `#### Fix ${idx + 1}: ${f.title} (${loc})\n\n${f.suggestedSolution}\n\n\`\`\`ts\n${escapeCodeFenceContent(f.suggestedCodeFix ?? '')}\n\`\`\``
          })
          .join('\n\n')
      : '_No inline code replacement snippets were generated._'

  const nextStepsSection =
    report.recommendedNextSteps.length > 0
      ? report.recommendedNextSteps.map(step => `- ${step}`).join('\n')
      : '- Review all findings above and verify edge cases before merging.'

  const limitationsSection =
    report.limitations.length > 0
      ? report.limitations.map(lim => `- ${lim}`).join('\n')
      : '- AI review findings are potential issues and require human verification.'

  const reviewerRunsRows =
    report.reviewerRuns.length > 0
      ? report.reviewerRuns
          .map(
            run =>
              `| ${escapeMarkdownCell(run.reviewer)} | \`${run.status}\` | ${run.findingsCount} | ${run.requestsUsed} | ${escapeMarkdownCell(run.error ?? '—')} |`
          )
          .join('\n')
      : '| None | `skipped` | 0 | 0 | — |'

  return `# PR Guardian Review

${STATUS_BADGES[report.status]} — ${report.statusReason}

- **Pull Request:** #${report.prNumber} — ${report.prTitle}
- **Provider / Model:** \`${report.provider}\` / \`${report.model}\` (\`${report.mode}\` mode)
${report.provider === 'mock' ? '- **Report Type:** Synthetic deterministic Mock output; this is not a model-generated review.\n' : ''}- **Review Status:** \`${report.status}\`
- **AI Requests Used:** ${report.requestsUsed} / ${report.requestBudget}
- **Generated At:** ${report.generatedAt}

---

## Pull Request Summary

${report.prSummary}

${fileSummariesSection}

---

## Risk Assessment

- **Overall Risk Score:** **${risk.score} / 100**
- **Risk Classification:** **${risk.classification}**
- **Risk Threshold Status:** ${thresholdNote}

> **Note:** ${risk.disclaimer}

### Findings Summary Table

| Severity | Count |
| --- | ---: |
${summaryTableRows}

| Category | Count |
| --- | ---: |
${categorySummaryRows}

*(Deduplicated ${report.deduplicatedCount} overlapping finding(s); dropped ${report.droppedFindingsCount} finding(s) with invalid file references.)*

---

## Files Analyzed (${report.analyzedFiles.length})

${analyzedFilesSection}

## Files Skipped (${report.skippedFiles.length})

${skippedFilesSection}

---

## Findings by Severity

${renderSeveritySection('Critical Findings', report.findings, 'critical')}
${renderSeveritySection('High-Severity Findings', report.findings, 'high')}
${renderSeveritySection('Medium-Severity Findings', report.findings, 'medium')}
${renderSeveritySection('Low-Severity Findings', report.findings, 'low')}
${
  report.findings.some(f => f.severity === 'informational')
    ? renderSeveritySection(
        'Informational Findings',
        report.findings,
        'informational'
      )
    : ''
}
---

## Specialized Category Breakdown

${renderCategorySection(report.findings, 'security')}
${renderCategorySection(report.findings, 'performance')}
${renderCategorySection(report.findings, 'code_quality')}
${renderCategorySection(report.findings, 'bug')}

### Reviewer Execution Summary

| Reviewer | Status | Raw Findings | Requests | Notes |
| --- | --- | ---: | ---: | --- |
${reviewerRunsRows}

---

## Suggested Fixes

${suggestedFixesSection}

---

## Recommended Next Steps

${nextStepsSection}

---

## Review Limitations

${limitationsSection}
`
}

export function formatInlineFindingComment(finding: Finding): string {
  const lines = [
    `### ${SEVERITY_LABELS[finding.severity]} · ${finding.title}`,
    `**Category:** \`${finding.category}\` | **Confidence:** \`${finding.confidence}\``,
    '',
    `**Problem:** ${finding.problemDescription}`,
    '',
    `**Explanation:** ${finding.explanation}`,
    '',
    `**Suggested Solution:** ${finding.suggestedSolution}`
  ]

  if (finding.suggestedCodeFix && finding.suggestedCodeFix.trim()) {
    lines.push(
      '',
      '```suggestion',
      escapeCodeFenceContent(finding.suggestedCodeFix),
      '```'
    )
  }

  return lines.join('\n')
}
