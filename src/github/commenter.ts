import {Logger} from '../utils/logger.js'
import {GitHubClient, GitHubIssueComment, GitHubReviewComment} from './types.js'

export const COMMENT_TAG = '<!-- pr-guardian:inline-comment -->'
export const COMMENT_REPLY_TAG = '<!-- pr-guardian:inline-reply -->'
export const SUMMARIZE_TAG = '<!-- pr-guardian:summary-report -->'
export const DESCRIPTION_TAG = '<!-- pr-guardian:release-notes -->'
export const DESCRIPTION_TAG_END = '<!-- end of pr-guardian:release-notes -->'

export const LEGACY_COMMENT_TAG =
  '<!-- This is an auto-generated comment by OpenAI -->'
export const LEGACY_REPLY_TAG =
  '<!-- This is an auto-generated reply by OpenAI -->'

export class Commenter {
  private readonly client: GitHubClient
  private readonly owner: string
  private readonly repo: string
  private readonly logger?: Logger

  constructor(
    client: GitHubClient,
    owner: string,
    repo: string,
    logger?: Logger
  ) {
    this.client = client
    this.owner = owner
    this.repo = repo
    this.logger = logger
  }

  stripReleaseNotes(description: string): string {
    const start = description.indexOf(DESCRIPTION_TAG)
    const end = description.indexOf(DESCRIPTION_TAG_END)
    if (start >= 0 && end >= start) {
      return (
        description.slice(0, start) +
        description.slice(end + DESCRIPTION_TAG_END.length)
      ).trim()
    }
    return description
  }

  async updateDescription(
    pullNumber: number,
    releaseNotes: string
  ): Promise<void> {
    if (!releaseNotes.trim()) {
      return
    }
    try {
      const pr = await this.client.getPullRequest({
        owner: this.owner,
        repo: this.repo,
        pull_number: pullNumber
      })
      const baseDescription = this.stripReleaseNotes(pr.body ?? '')
      const block = `${DESCRIPTION_TAG}\n### PR Guardian Release Notes\n\n${releaseNotes.trim()}\n${DESCRIPTION_TAG_END}`
      const nextBody = baseDescription
        ? `${baseDescription}\n\n${block}`
        : block
      await this.client.updatePullRequestBody({
        owner: this.owner,
        repo: this.repo,
        pull_number: pullNumber,
        body: nextBody
      })
    } catch (error) {
      this.logger?.warn(
        `Failed to update PR description release notes: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  async findIssueCommentWithTag(
    pullNumber: number,
    tag: string
  ): Promise<GitHubIssueComment | null> {
    const comments = await this.client.listIssueComments({
      owner: this.owner,
      repo: this.repo,
      issue_number: pullNumber
    })
    return comments.find(c => Boolean(c.body && c.body.includes(tag))) ?? null
  }

  async upsertSummaryComment(
    pullNumber: number,
    markdownReport: string,
    tag = SUMMARIZE_TAG
  ): Promise<'created' | 'updated'> {
    const body = `${markdownReport.trim()}\n\n${tag}`
    const existing = await this.findIssueCommentWithTag(pullNumber, tag)
    if (existing) {
      await this.client.updateIssueComment({
        owner: this.owner,
        repo: this.repo,
        comment_id: existing.id,
        body
      })
      return 'updated'
    }

    await this.client.createIssueComment({
      owner: this.owner,
      repo: this.repo,
      issue_number: pullNumber,
      body
    })
    return 'created'
  }

  async upsertInlineReviewComment(params: {
    pullNumber: number
    commitId: string
    path: string
    line: number
    message: string
    tag?: string
    existingReviewComments?: GitHubReviewComment[]
  }): Promise<'created' | 'updated' | 'failed'> {
    const tag = params.tag ?? COMMENT_TAG
    const body = `${params.message.trim()}\n\n${tag}`

    try {
      const reviewComments =
        params.existingReviewComments ??
        (await this.client.listReviewComments({
          owner: this.owner,
          repo: this.repo,
          pull_number: params.pullNumber
        }))

      const existingAtLine = reviewComments.find(
        c =>
          c.path === params.path &&
          c.line === params.line &&
          (c.body.includes(tag) || c.body.includes(LEGACY_COMMENT_TAG))
      )

      if (existingAtLine) {
        await this.client.updateReviewComment({
          owner: this.owner,
          repo: this.repo,
          comment_id: existingAtLine.id,
          body
        })
        return 'updated'
      }

      await this.client.createReviewComment({
        owner: this.owner,
        repo: this.repo,
        pull_number: params.pullNumber,
        body,
        commit_id: params.commitId,
        path: params.path,
        line: params.line
      })
      return 'created'
    } catch (error) {
      this.logger?.warn(
        `Failed to post inline review comment on ${params.path}:${params.line}: ${error instanceof Error ? error.message : String(error)}`
      )
      return 'failed'
    }
  }

  async getConversationChain(
    pullNumber: number,
    comment: GitHubReviewComment
  ): Promise<{chain: string; topLevelComment: GitHubReviewComment | null}> {
    try {
      const allComments = await this.client.listReviewComments({
        owner: this.owner,
        repo: this.repo,
        pull_number: pullNumber
      })

      let topLevel = comment
      while (topLevel.in_reply_to_id) {
        const parent = allComments.find(c => c.id === topLevel.in_reply_to_id)
        if (!parent) {
          break
        }
        topLevel = parent
      }

      const replies = allComments
        .filter(c => c.in_reply_to_id === topLevel.id)
        .map(c => `${c.user?.login ?? 'user'}: ${c.body}`)

      replies.unshift(`${topLevel.user?.login ?? 'user'}: ${topLevel.body}`)
      return {
        chain: replies.join('\n---\n'),
        topLevelComment: topLevel
      }
    } catch (error) {
      this.logger?.warn(
        `Failed to fetch conversation chain: ${error instanceof Error ? error.message : String(error)}`
      )
      return {chain: '', topLevelComment: null}
    }
  }

  async replyToReviewComment(
    pullNumber: number,
    topLevelComment: GitHubReviewComment,
    replyMessage: string
  ): Promise<void> {
    const body = `${replyMessage.trim()}\n\n${COMMENT_REPLY_TAG}`
    await this.client.createReplyForReviewComment({
      owner: this.owner,
      repo: this.repo,
      pull_number: pullNumber,
      comment_id: topLevelComment.id,
      body
    })

    if (topLevelComment.body.includes(COMMENT_TAG)) {
      await this.client.updateReviewComment({
        owner: this.owner,
        repo: this.repo,
        comment_id: topLevelComment.id,
        body: topLevelComment.body.replace(COMMENT_TAG, COMMENT_REPLY_TAG)
      })
    }
  }
}
