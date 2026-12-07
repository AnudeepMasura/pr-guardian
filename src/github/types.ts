import {Octokit} from '@octokit/action'

export interface GitHubIssueComment {
  id: number
  body?: string
}

export interface GitHubReviewComment {
  id: number
  path: string
  line?: number | null
  body: string
  in_reply_to_id?: number
  diff_hunk?: string
  user?: {
    login?: string
  } | null
}

export interface GitHubPullFile {
  filename: string
  status: string
  additions: number
  deletions: number
  patch?: string
}

export interface GitHubClient {
  getPullRequest(params: {
    owner: string
    repo: string
    pull_number: number
  }): Promise<{body: string | null; headSha: string; baseSha: string}>

  updatePullRequestBody(params: {
    owner: string
    repo: string
    pull_number: number
    body: string
  }): Promise<void>

  listPullRequestFiles(params: {
    owner: string
    repo: string
    pull_number: number
  }): Promise<GitHubPullFile[]>

  listIssueComments(params: {
    owner: string
    repo: string
    issue_number: number
  }): Promise<GitHubIssueComment[]>

  createIssueComment(params: {
    owner: string
    repo: string
    issue_number: number
    body: string
  }): Promise<void>

  updateIssueComment(params: {
    owner: string
    repo: string
    comment_id: number
    body: string
  }): Promise<void>

  listReviewComments(params: {
    owner: string
    repo: string
    pull_number: number
  }): Promise<GitHubReviewComment[]>

  createReviewComment(params: {
    owner: string
    repo: string
    pull_number: number
    body: string
    commit_id: string
    path: string
    line: number
  }): Promise<void>

  updateReviewComment(params: {
    owner: string
    repo: string
    comment_id: number
    body: string
  }): Promise<void>

  createReplyForReviewComment(params: {
    owner: string
    repo: string
    pull_number: number
    comment_id: number
    body: string
  }): Promise<void>

  getFileContent(params: {
    owner: string
    repo: string
    path: string
    ref: string
  }): Promise<string>
}

export function createOctokitGitHubClient(token: string): GitHubClient {
  const octokit = new Octokit({auth: token})

  return {
    async getPullRequest({owner, repo, pull_number}) {
      const {data} = await octokit.pulls.get({owner, repo, pull_number})
      return {
        body: data.body ?? null,
        headSha: data.head.sha,
        baseSha: data.base.sha
      }
    },

    async updatePullRequestBody({owner, repo, pull_number, body}) {
      await octokit.pulls.update({owner, repo, pull_number, body})
    },

    async listPullRequestFiles({owner, repo, pull_number}) {
      const files: GitHubPullFile[] = []
      let page = 1
      for (;;) {
        const {data} = await octokit.pulls.listFiles({
          owner,
          repo,
          pull_number,
          page,
          per_page: 100
        })
        for (const f of data) {
          files.push({
            filename: f.filename,
            status: f.status,
            additions: f.additions,
            deletions: f.deletions,
            patch: f.patch
          })
        }
        if (data.length < 100) {
          break
        }
        page += 1
      }
      return files
    },

    async listIssueComments({owner, repo, issue_number}) {
      const comments: GitHubIssueComment[] = []
      let page = 1
      for (;;) {
        const {data} = await octokit.issues.listComments({
          owner,
          repo,
          issue_number,
          page,
          per_page: 100
        })
        for (const c of data) {
          comments.push({id: c.id, body: c.body})
        }
        if (data.length < 100) {
          break
        }
        page += 1
      }
      return comments
    },

    async createIssueComment({owner, repo, issue_number, body}) {
      await octokit.issues.createComment({owner, repo, issue_number, body})
    },

    async updateIssueComment({owner, repo, comment_id, body}) {
      await octokit.issues.updateComment({owner, repo, comment_id, body})
    },

    async listReviewComments({owner, repo, pull_number}) {
      const comments: GitHubReviewComment[] = []
      let page = 1
      for (;;) {
        const {data} = await octokit.pulls.listReviewComments({
          owner,
          repo,
          pull_number,
          page,
          per_page: 100
        })
        for (const c of data) {
          comments.push({
            id: c.id,
            path: c.path,
            line: c.line,
            body: c.body,
            in_reply_to_id: c.in_reply_to_id,
            diff_hunk: c.diff_hunk,
            user: c.user
          })
        }
        if (data.length < 100) {
          break
        }
        page += 1
      }
      return comments
    },

    async createReviewComment({
      owner,
      repo,
      pull_number,
      body,
      commit_id,
      path,
      line
    }) {
      await octokit.pulls.createReviewComment({
        owner,
        repo,
        pull_number,
        body,
        commit_id,
        path,
        line
      })
    },

    async updateReviewComment({owner, repo, comment_id, body}) {
      await octokit.pulls.updateReviewComment({
        owner,
        repo,
        comment_id,
        body
      })
    },

    async createReplyForReviewComment({
      owner,
      repo,
      pull_number,
      comment_id,
      body
    }) {
      await octokit.pulls.createReplyForReviewComment({
        owner,
        repo,
        pull_number,
        comment_id,
        body
      })
    },

    async getFileContent({owner, repo, path, ref}) {
      const {data} = await octokit.repos.getContent({owner, repo, path, ref})
      if (!Array.isArray(data) && data.type === 'file' && data.content) {
        return Buffer.from(data.content, 'base64').toString('utf8')
      }
      return ''
    }
  }
}
