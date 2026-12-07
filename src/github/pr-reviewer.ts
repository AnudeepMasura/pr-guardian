import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import * as core from '@actions/core'
import {AIProvider} from '../ai/types.js'
import {PRGuardianConfig} from '../config/options.js'
import {
  formatInlineFindingComment,
  generateMarkdownReport
} from '../report/markdown-report.js'
import {runReviewPipeline} from '../review/pipeline.js'
import {
  PullRequestFile,
  PullRequestInput,
  ReviewReport
} from '../types/review.js'
import {Logger} from '../utils/logger.js'
import {Commenter, SUMMARIZE_TAG} from './commenter.js'
import {GitHubClient} from './types.js'

export interface GitHubPullRequestMetadata {
  owner: string
  repo: string
  pullNumber: number
  title: string
  description: string
  baseSha: string
  headSha: string
  author?: string
}

export interface PullRequestReviewExecutionResult {
  report: ReviewReport
  markdown: string
  inlineCommentsPosted: number
  inlineCommentsUpdated: number
  inlineCommentsFailed: number
  summaryCommentAction: 'created' | 'updated'
  reportPath: string
}

function mapFileStatus(status: string): PullRequestFile['status'] {
  switch (status) {
    case 'added':
    case 'modified':
    case 'removed':
    case 'renamed':
    case 'copied':
    case 'changed':
      return status
    default:
      return 'modified'
  }
}

function isInsideDirectory(targetPath: string, parentDir: string): boolean {
  const relative = path.relative(
    path.resolve(parentDir),
    path.resolve(targetPath)
  )
  return (
    relative === '' ||
    (!relative.startsWith('..') && !path.isAbsolute(relative))
  )
}

export async function writeReportArtifact(
  outputPath: string,
  markdown: string
): Promise<string> {
  const resolved = path.resolve(process.cwd(), outputPath)
  if (
    !isInsideDirectory(resolved, process.cwd()) &&
    !isInsideDirectory(resolved, os.tmpdir())
  ) {
    throw new Error(
      `Refusing to write report artifact outside workspace: ${outputPath}`
    )
  }
  await fs.mkdir(path.dirname(resolved), {recursive: true})
  await fs.writeFile(resolved, markdown, 'utf8')
  return resolved
}

export async function executePullRequestReview(
  meta: GitHubPullRequestMetadata,
  client: GitHubClient,
  provider: AIProvider,
  config: PRGuardianConfig,
  logger?: Logger
): Promise<PullRequestReviewExecutionResult> {
  const commenter = new Commenter(client, meta.owner, meta.repo, logger)
  const cleanDescription = commenter.stripReleaseNotes(meta.description)

  const rawFiles = await client.listPullRequestFiles({
    owner: meta.owner,
    repo: meta.repo,
    pull_number: meta.pullNumber
  })

  const prInput: PullRequestInput = {
    number: meta.pullNumber,
    title: meta.title,
    description: cleanDescription,
    baseSha: meta.baseSha,
    headSha: meta.headSha,
    author: meta.author,
    files: rawFiles.map(f => ({
      filename: f.filename,
      status: mapFileStatus(f.status),
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch
    }))
  }

  const report = await runReviewPipeline(prInput, config, provider, logger)
  const markdown = generateMarkdownReport(report)
  const reportPath = await writeReportArtifact(
    config.reportOutputPath,
    markdown
  )

  const summaryCommentAction = await commenter.upsertSummaryComment(
    meta.pullNumber,
    markdown,
    SUMMARIZE_TAG
  )

  let inlineCommentsPosted = 0
  let inlineCommentsUpdated = 0
  let inlineCommentsFailed = 0

  if (config.postInlineComments && report.status !== 'failed') {
    const inlineFindings = report.findings.filter(
      f => f.lineNumber !== null && f.lineNumber !== undefined
    )

    if (inlineFindings.length > 0) {
      const existingReviewComments = await client.listReviewComments({
        owner: meta.owner,
        repo: meta.repo,
        pull_number: meta.pullNumber
      })

      for (const finding of inlineFindings) {
        if (!finding.lineNumber) {
          continue
        }
        const outcome = await commenter.upsertInlineReviewComment({
          pullNumber: meta.pullNumber,
          commitId: meta.headSha,
          path: finding.filePath,
          line: finding.lineNumber,
          message: formatInlineFindingComment(finding),
          existingReviewComments
        })
        if (outcome === 'created') {
          inlineCommentsPosted += 1
        } else if (outcome === 'updated') {
          inlineCommentsUpdated += 1
        } else {
          inlineCommentsFailed += 1
        }
      }
    }
  }

  if (report.status !== 'failed' && report.releaseNotes.trim()) {
    await commenter.updateDescription(meta.pullNumber, report.releaseNotes)
  }

  if (process.env.GITHUB_ACTIONS) {
    core.setOutput('risk_score', String(report.risk.score))
    core.setOutput('risk_classification', report.risk.classification)
    core.setOutput('analysis_status', report.status)
    core.setOutput('findings_count', String(report.findings.length))
    core.setOutput('report_path', reportPath)
  }

  return {
    report,
    markdown,
    inlineCommentsPosted,
    inlineCommentsUpdated,
    inlineCommentsFailed,
    summaryCommentAction,
    reportPath
  }
}
