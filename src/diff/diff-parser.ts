import {
  DiffHunk,
  ParsedPullRequestFile,
  PullRequestFile
} from '../types/review.js'

const HUNK_HEADER_REGEX = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/

export function splitPatchIntoHunks(
  patch: string | null | undefined
): DiffHunk[] {
  if (!patch || !patch.trim()) {
    return []
  }

  const lines = patch.split(/\r?\n/)
  const hunks: DiffHunk[] = []

  let currentHeader = ''
  let oldStart = 0
  let oldCount = 0
  let newStart = 0
  let newCount = 0
  let currentLines: string[] = []
  let addedLines: number[] = []
  let validCommentLines: number[] = []
  let currentNewLine = 0
  let inHunk = false

  const flushHunk = (): void => {
    if (!inHunk) {
      return
    }
    const defaultCommentLine =
      addedLines.length > 0
        ? addedLines[0]
        : validCommentLines.length > 0
          ? validCommentLines[0]
          : Math.max(1, newStart)

    hunks.push({
      header: currentHeader,
      oldStart,
      oldCount,
      newStart,
      newCount,
      patch: currentLines.join('\n'),
      addedLines,
      validCommentLines,
      defaultCommentLine
    })
  }

  for (const line of lines) {
    const match = HUNK_HEADER_REGEX.exec(line)
    if (match) {
      flushHunk()
      inHunk = true
      currentHeader = line
      oldStart = Number.parseInt(match[1], 10)
      oldCount = match[2] !== undefined ? Number.parseInt(match[2], 10) : 1
      newStart = Number.parseInt(match[3], 10)
      newCount = match[4] !== undefined ? Number.parseInt(match[4], 10) : 1
      currentLines = [line]
      addedLines = []
      validCommentLines = []
      currentNewLine = newStart - 1
      continue
    }

    if (!inHunk) {
      continue
    }

    currentLines.push(line)

    if (line.startsWith('\\ No newline at end of file')) {
      continue
    }
    if (line.startsWith('+')) {
      currentNewLine += 1
      addedLines.push(currentNewLine)
      validCommentLines.push(currentNewLine)
    } else if (line.startsWith('-')) {
      // Deleted lines only exist on the left (base) side; right-side line number does not advance.
    } else {
      currentNewLine += 1
      validCommentLines.push(currentNewLine)
    }
  }

  flushHunk()
  return hunks
}

export function parsePullRequestFile(
  file: PullRequestFile
): ParsedPullRequestFile {
  const hunks = splitPatchIntoHunks(file.patch)
  const validCommentLines = new Set<number>()
  const addedLines = new Set<number>()

  for (const hunk of hunks) {
    for (const ln of hunk.validCommentLines) {
      validCommentLines.add(ln)
    }
    for (const ln of hunk.addedLines) {
      addedLines.add(ln)
    }
  }

  return {
    ...file,
    hunks,
    validCommentLines,
    addedLines
  }
}

export function isBinaryOrEmptyPatch(file: PullRequestFile): boolean {
  if (file.status === 'removed') {
    return false
  }
  if (!file.patch || !file.patch.trim()) {
    return true
  }
  return file.patch.includes('Binary files ')
}
