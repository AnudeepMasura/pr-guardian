import * as core from '@actions/core'
import * as github from '@actions/github'
import {createAIProvider} from './ai/provider-factory.js'
import {loadConfigFromEnvironment} from './config/options.js'
import {executePullRequestReview} from './github/pr-reviewer.js'
import {handlePullRequestReviewComment} from './github/review-comment-handler.js'
import {createOctokitGitHubClient, GitHubReviewComment} from './github/types.js'
import {createLogger, redactSecrets} from './utils/logger.js'

export async function run(): Promise<void> {
  const config = loadConfigFromEnvironment()
  const logger = createLogger(config.debug, true)
  const eventName = process.env.GITHUB_EVENT_NAME ?? github.context.eventName

  if (
    eventName !== 'pull_request' &&
    eventName !== 'pull_request_target' &&
    eventName !== 'pull_request_review_comment'
  ) {
    logger.warn(
      `Skipped: unsupported GitHub event "${eventName}". PR Guardian runs on pull_request and pull_request_review_comment.`
    )
    return
  }

  if (eventName === 'pull_request_target') {
    logger.warn(
      'Security notice: running under pull_request_target. Ensure this workflow does not check out or execute untrusted fork PR code with secrets.'
    )
  }

  const githubToken = core.getInput('token') || process.env.GITHUB_TOKEN || ''
  if (!githubToken) {
    core.setFailed(
      'GITHUB_TOKEN (or token input) is required to interact with GitHub pull requests.'
    )
    return
  }

  let provider
  try {
    provider = createAIProvider(config, logger)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    core.setFailed(
      `Failed to initialize AI provider "${config.aiProvider}": ${redactSecrets(message)}`
    )
    return
  }

  const client = createOctokitGitHubClient(githubToken)
  const context = github.context
  const {owner, repo} = context.repo

  if (eventName === 'pull_request' || eventName === 'pull_request_target') {
    const pr = context.payload.pull_request
    if (!pr) {
      logger.warn('Skipped: context.payload.pull_request is missing.')
      return
    }

    const result = await executePullRequestReview(
      {
        owner,
        repo,
        pullNumber: pr.number,
        title: String(pr.title ?? ''),
        description: String(pr.body ?? ''),
        baseSha: String(pr.base?.sha ?? ''),
        headSha: String(pr.head?.sha ?? ''),
        author: pr.user?.login ? String(pr.user.login) : undefined
      },
      client,
      provider,
      config,
      logger
    )

    logger.info(
      `PR Guardian completed: status=${result.report.status}, risk=${result.report.risk.score}/100 (${result.report.risk.classification}), findings=${result.report.findings.length}, report=${result.reportPath}`
    )

    if (result.report.status === 'failed') {
      core.setFailed(result.report.statusReason)
      return
    }

    if (config.failOnRiskThreshold && result.report.risk.exceedsThreshold) {
      core.setFailed(
        `Heuristic risk score ${result.report.risk.score}/100 exceeded threshold (${config.riskThreshold}).`
      )
    }
    return
  }

  if (eventName === 'pull_request_review_comment') {
    const pr = context.payload.pull_request
    const comment = context.payload.comment as GitHubReviewComment | undefined
    if (!pr || !comment) {
      logger.warn(
        'Skipped: pull_request_review_comment payload missing pull_request or comment.'
      )
      return
    }

    await handlePullRequestReviewComment(
      {
        owner,
        repo,
        pullNumber: pr.number,
        pullTitle: String(pr.title ?? ''),
        pullBody: String(pr.body ?? ''),
        baseSha: String(pr.base?.sha ?? ''),
        action: String(context.payload.action ?? ''),
        comment
      },
      client,
      provider,
      config,
      logger
    )
  }
}

function isDirectEntrypoint(): boolean {
  if (process.env.JEST_WORKER_ID !== undefined) {
    return false
  }
  return true
}

if (isDirectEntrypoint()) {
  run().catch(error => {
    const message = error instanceof Error ? error.message : String(error)
    core.setFailed(`PR Guardian failed: ${redactSecrets(message)}`)
  })
}
