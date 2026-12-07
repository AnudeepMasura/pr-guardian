import {PathFilter, PRGuardianConfig} from '../config/options.js'
import {
  ParsedPullRequestFile,
  PullRequestFile,
  SkippedFile
} from '../types/review.js'
import {isBinaryOrEmptyPatch, parsePullRequestFile} from './diff-parser.js'

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.mp3',
  '.mp4',
  '.mov',
  '.avi'
])

export interface FilterFilesResult {
  analyzedFiles: ParsedPullRequestFile[]
  skippedFiles: SkippedFile[]
  totalDiffChars: number
}

function hasBinaryExtension(filename: string): boolean {
  const lower = filename.toLowerCase()
  const dotIdx = lower.lastIndexOf('.')
  if (dotIdx === -1) {
    return false
  }
  return BINARY_EXTENSIONS.has(lower.slice(dotIdx))
}

export function filterPullRequestFiles(
  files: PullRequestFile[],
  config: Pick<PRGuardianConfig, 'pathFilters' | 'maxFiles' | 'maxDiffSize'>
): FilterFilesResult {
  const pathFilter = new PathFilter(config.pathFilters)
  const analyzedFiles: ParsedPullRequestFile[] = []
  const skippedFiles: SkippedFile[] = []
  let totalDiffChars = 0

  for (const file of files) {
    if (hasBinaryExtension(file.filename)) {
      skippedFiles.push({
        filename: file.filename,
        reason: 'Binary file extension'
      })
      continue
    }

    if (!pathFilter.check(file.filename)) {
      skippedFiles.push({
        filename: file.filename,
        reason: 'Excluded by path_filters'
      })
      continue
    }

    if (file.status === 'removed') {
      skippedFiles.push({
        filename: file.filename,
        reason: 'Removed file'
      })
      continue
    }

    if (isBinaryOrEmptyPatch(file)) {
      skippedFiles.push({
        filename: file.filename,
        reason: 'Binary or missing diff patch'
      })
      continue
    }

    const parsed = parsePullRequestFile(file)
    if (parsed.hunks.length === 0) {
      skippedFiles.push({
        filename: file.filename,
        reason: 'No parseable diff hunks'
      })
      continue
    }

    if (config.maxFiles > 0 && analyzedFiles.length >= config.maxFiles) {
      skippedFiles.push({
        filename: file.filename,
        reason: `Exceeded max_files limit (${config.maxFiles})`
      })
      continue
    }

    const patchLength = file.patch?.length ?? 0
    if (
      config.maxDiffSize > 0 &&
      totalDiffChars + patchLength > config.maxDiffSize
    ) {
      skippedFiles.push({
        filename: file.filename,
        reason: `Exceeded max_diff_size budget (${config.maxDiffSize} chars)`
      })
      continue
    }

    totalDiffChars += patchLength
    analyzedFiles.push(parsed)
  }

  return {
    analyzedFiles,
    skippedFiles,
    totalDiffChars
  }
}
