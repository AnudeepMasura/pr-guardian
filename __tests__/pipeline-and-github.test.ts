import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {describe, expect, test} from '@jest/globals'
import {MockAIProvider} from '../src/ai/mock-provider.js'
import {AIProvider, AIProviderError} from '../src/ai/types.js'
import {resolveConfig} from '../src/config/options.js'
import {
  COMMENT_REPLY_TAG,
  COMMENT_TAG,
  SUMMARIZE_TAG
} from '../src/github/commenter.js'
import {executePullRequestReview} from '../src/github/pr-reviewer.js'
import {handlePullRequestReviewComment} from '../src/github/review-comment-handler.js'
import {
  GitHubClient,
  GitHubIssueComment,
  GitHubPullFile,
  GitHubReviewComment
} from '../src/github/types.js'
import {runReviewPipeline} from '../src/review/pipeline.js'
import {PullRequestInput} from '../src/types/review.js'

class InMemoryGitHubClient implements GitHubClient {
  issueComments: GitHubIssueComment[] = []
  reviewComments: GitHubReviewComment[] = []
  prBody = 'Initial PR body'
  files: GitHubPullFile[] = []
  private nextId = 1

  constructor(files: GitHubPullFile[]) {
    this.files = files
  }

  async getPullRequest() {
    return {body: this.prBody, headSha: 'head123', baseSha: 'base123'}
  }

  async updatePullRequestBody(params: {body: string}) {
    this.prBody = params.body
  }

  async listPullRequestFiles() {
    return this.files
  }

  async listIssueComments() {
    return this.issueComments
  }

  async createIssueComment(params: {body: string}) {
    this.issueComments.push({id: this.nextId++, body: params.body})
  }

  async updateIssueComment(params: {comment_id: number; body: string}) {
    const target = this.issueComments.find(c => c.id === params.comment_id)
    if (target) {
      target.body = params.body
    }
  }

  async listReviewComments() {
    return this.reviewComments
  }

  async createReviewComment(params: {
    body: string
    path: string
    line: number
  }) {
    this.reviewComments.push({
      id: this.nextId++,
      path: params.path,
      line: params.line,
      body: params.body,
      user: {login: 'pr-guardian[bot]'}
    })
  }

  async updateReviewComment(params: {comment_id: number; body: string}) {
    const target = this.reviewComments.find(c => c.id === params.comment_id)
    if (target) {
      target.body = params.body
    }
  }

  async createReplyForReviewComment(params: {
    comment_id: number
    body: string
  }) {
    const parent = this.reviewComments.find(c => c.id === params.comment_id)
    this.reviewComments.push({
      id: this.nextId++,
      path: parent?.path ?? 'src/unknown.ts',
      line: parent?.line ?? 1,
      body: params.body,
      in_reply_to_id: params.comment_id,
      user: {login: 'pr-guardian[bot]'}
    })
  }

  async getFileContent() {
    return 'export const example = true'
  }
}

describe('End-to-End Review Pipeline & Mocked GitHub Integration', () => {
  test('runReviewPipeline analyzes sample PR fixture in quick and deep modes', async () => {
    const raw = await fs.readFile(
      path.join(process.cwd(), 'fixtures', 'sample-pr', 'sample-pr.json'),
      'utf8'
    )
    const samplePr = JSON.parse(raw) as PullRequestInput
    const provider = new MockAIProvider()

    const quickReport = await runReviewPipeline(
      samplePr,
      resolveConfig({aiProvider: 'mock', reviewMode: 'quick'}),
      provider
    )
    expect(quickReport.status).toBe('success')
    expect(quickReport.requestsUsed).toBe(1)
    expect(quickReport.analyzedFiles).toHaveLength(3)
    expect(quickReport.skippedFiles).toHaveLength(2)
    expect(quickReport.findings.length).toBeGreaterThanOrEqual(7)
    expect(quickReport.risk.score).toBeGreaterThan(75)
    expect(quickReport.risk.classification).toBe('Critical')
    expect(quickReport.limitations).toContain(
      'An empty findings list is not proof that the pull request is safe; the model may miss defects.'
    )

    const deepReport = await runReviewPipeline(
      samplePr,
      resolveConfig({aiProvider: 'mock', reviewMode: 'deep'}),
      provider
    )
    expect(deepReport.status).toBe('success')
    expect(deepReport.requestsUsed).toBe(4)
    expect(deepReport.reviewerRuns).toHaveLength(4)
    expect(deepReport.findings.length).toBe(quickReport.findings.length)
  })

  test('runReviewPipeline reports partial and failed statuses accurately on AI failures', async () => {
    const pr: PullRequestInput = {
      number: 5,
      title: 'Test PR',
      description: 'Desc',
      baseSha: 'b',
      headSha: 'h',
      files: [
        {
          filename: 'src/a.ts',
          status: 'added',
          additions: 2,
          deletions: 0,
          patch: '@@ -0,0 +1,2 @@\n+const a = 1\n+const b = 2'
        }
      ]
    }

    const alwaysFailProvider: AIProvider = {
      name: 'gemini',
      model: 'gemini-4-hydrogen',
      generateText: async () => {
        throw new AIProviderError('Service unavailable', {
          provider: 'gemini',
          statusCode: 503,
          retryable: false
        })
      },
      generateStructured: async () => {
        throw new AIProviderError('Service unavailable', {
          provider: 'gemini',
          statusCode: 503,
          retryable: false
        })
      }
    }

    const failedReport = await runReviewPipeline(
      pr,
      resolveConfig({aiProvider: 'gemini', reviewMode: 'quick'}),
      alwaysFailProvider
    )
    expect(failedReport.status).toBe('failed')

    let callNum = 0
    const partialProvider = new MockAIProvider({
      customResponder: async req => {
        callNum += 1
        if (req.systemInstruction.toLowerCase().includes('security reviewer')) {
          throw new AIProviderError('Transient fail', {
            provider: 'mock',
            retryable: false
          })
        }
        return JSON.stringify({summary: `ok ${callNum}`, findings: []})
      }
    })

    const partialReport = await runReviewPipeline(
      pr,
      resolveConfig({aiProvider: 'mock', reviewMode: 'deep'}),
      partialProvider
    )
    expect(partialReport.status).toBe('partial')
  })

  test('executePullRequestReview posts and updates summary comment without duplicating, and posts inline comments', async () => {
    const raw = await fs.readFile(
      path.join(process.cwd(), 'fixtures', 'sample-pr', 'sample-pr.json'),
      'utf8'
    )
    const samplePr = JSON.parse(raw) as PullRequestInput
    const ghFiles: GitHubPullFile[] = samplePr.files.map(f => ({
      filename: f.filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch
    }))

    const client = new InMemoryGitHubClient(ghFiles)
    const provider = new MockAIProvider()
    const tempReportPath = path.join(
      os.tmpdir(),
      `pr-guardian-test-${Date.now()}.md`
    )
    const config = resolveConfig({
      aiProvider: 'mock',
      reviewMode: 'quick',
      reportOutputPath: tempReportPath
    })

    const firstRun = await executePullRequestReview(
      {
        owner: 'demo',
        repo: 'repo',
        pullNumber: 42,
        title: samplePr.title,
        description: samplePr.description,
        baseSha: 'base123',
        headSha: 'head123'
      },
      client,
      provider,
      config
    )

    expect(firstRun.summaryCommentAction).toBe('created')
    expect(client.issueComments).toHaveLength(1)
    expect(client.issueComments[0].body).toContain(SUMMARIZE_TAG)
    expect(firstRun.inlineCommentsPosted).toBeGreaterThan(0)
    expect(client.prBody).toContain('PR Guardian Release Notes')

    const savedReport = await fs.readFile(tempReportPath, 'utf8')
    expect(savedReport).toContain('# PR Guardian Review')
    await fs.unlink(tempReportPath).catch(() => undefined)

    // Second run on PR update should update existing summary & inline comments rather than duplicating
    const secondRun = await executePullRequestReview(
      {
        owner: 'demo',
        repo: 'repo',
        pullNumber: 42,
        title: samplePr.title,
        description: client.prBody,
        baseSha: 'base123',
        headSha: 'head456'
      },
      client,
      provider,
      config
    )

    expect(secondRun.summaryCommentAction).toBe('updated')
    expect(client.issueComments).toHaveLength(1)
    expect(secondRun.inlineCommentsUpdated).toBe(firstRun.inlineCommentsPosted)
    expect(secondRun.inlineCommentsPosted).toBe(0)
  })

  test('handlePullRequestReviewComment replies to @pr-guardian mentions and ignores bot comments', async () => {
    const client = new InMemoryGitHubClient([])
    const botComment: GitHubReviewComment = {
      id: 100,
      path: 'src/api/userController.ts',
      line: 14,
      body: `SQL injection risk\n\n${COMMENT_TAG}`,
      diff_hunk: '@@ -10,2 +10,3 @@\n+const q = `SELECT *`'
    }
    const userFollowUp: GitHubReviewComment = {
      id: 101,
      path: 'src/api/userController.ts',
      line: 14,
      in_reply_to_id: 100,
      body: '@pr-guardian How should I parameterize this query?',
      diff_hunk: '@@ -10,2 +10,3 @@\n+const q = `SELECT *`',
      user: {login: 'alice'}
    }
    client.reviewComments.push(botComment, userFollowUp)

    const config = resolveConfig({aiProvider: 'mock'})
    const provider = new MockAIProvider()

    const botSelfResult = await handlePullRequestReviewComment(
      {
        owner: 'demo',
        repo: 'repo',
        pullNumber: 42,
        pullTitle: 'Test',
        pullBody: '',
        baseSha: 'base123',
        action: 'created',
        comment: botComment
      },
      client,
      provider,
      config
    )
    expect(botSelfResult).toBe('skipped')

    const replyResult = await handlePullRequestReviewComment(
      {
        owner: 'demo',
        repo: 'repo',
        pullNumber: 42,
        pullTitle: 'Test',
        pullBody: '',
        baseSha: 'base123',
        action: 'created',
        comment: userFollowUp
      },
      client,
      provider,
      config
    )
    expect(replyResult).toBe('replied')
    expect(
      client.reviewComments.some(c => c.body.includes(COMMENT_REPLY_TAG))
    ).toBe(true)
  })
})
