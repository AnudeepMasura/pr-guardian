import {describe, expect, test} from '@jest/globals'
import {PathFilter, resolveConfig} from '../src/config/options.js'
import {
  isBinaryOrEmptyPatch,
  parsePullRequestFile,
  splitPatchIntoHunks
} from '../src/diff/diff-parser.js'
import {filterPullRequestFiles} from '../src/diff/file-filter.js'
import {PullRequestFile} from '../src/types/review.js'

describe('Diff Parsing and File Filtering', () => {
  test('splitPatchIntoHunks parses standard, single-line, and multi-hunk diffs accurately', () => {
    const patch = [
      '@@ -1 +1,2 @@',
      '-const oldVal = 1',
      '+const newVal = 1',
      '+const extra = 2',
      '@@ -20,3 +21,4 @@ export function demo() {',
      ' const a = 1',
      '-const b = 2',
      '+const b = 3',
      '+const c = 4',
      ' return a + b + c'
    ].join('\n')

    const hunks = splitPatchIntoHunks(patch)
    expect(hunks).toHaveLength(2)
    expect(hunks[0].newStart).toBe(1)
    expect(hunks[0].addedLines).toEqual([1, 2])
    expect(hunks[1].newStart).toBe(21)
    expect(hunks[1].addedLines).toEqual([22, 23])
    expect(hunks[1].validCommentLines).toEqual([21, 22, 23, 24])
  })

  test('parsePullRequestFile builds validCommentLines and addedLines sets', () => {
    const parsed = parsePullRequestFile({
      filename: 'src/app.ts',
      status: 'modified',
      additions: 2,
      deletions: 1,
      patch:
        '@@ -5,3 +5,4 @@\n const keep = true\n-const bad = 1\n+const good = 2\n+const more = 3\n return good'
    })

    expect(parsed.addedLines.has(6)).toBe(true)
    expect(parsed.addedLines.has(7)).toBe(true)
    expect(parsed.validCommentLines.has(5)).toBe(true)
    expect(parsed.validCommentLines.has(8)).toBe(true)
    expect(parsed.validCommentLines.has(99)).toBe(false)
  })

  test('PathFilter handles exclusion and inclusion patterns', () => {
    const defaultFilter = new PathFilter(['!dist/**', '!**/*.lock'])
    expect(defaultFilter.check('src/index.ts')).toBe(true)
    expect(defaultFilter.check('dist/index.js')).toBe(false)
    expect(defaultFilter.check('yarn.lock')).toBe(false)

    const scopedFilter = new PathFilter(['src/**/*.ts', '!src/generated/**'])
    expect(scopedFilter.check('src/app.ts')).toBe(true)
    expect(scopedFilter.check('src/generated/types.ts')).toBe(false)
    expect(scopedFilter.check('README.md')).toBe(false)
  })

  test('filterPullRequestFiles skips binaries, removed files, excluded paths, and enforces limits', () => {
    const config = resolveConfig({
      maxFiles: 2,
      maxDiffSize: 200
    })

    const files: PullRequestFile[] = [
      {
        filename: 'assets/banner.png',
        status: 'added',
        additions: 0,
        deletions: 0
      },
      {
        filename: 'package-lock.json',
        status: 'modified',
        additions: 10,
        deletions: 5,
        patch: '@@ -1,1 +1,1 @@\n-a\n+b'
      },
      {
        filename: 'src/old.ts',
        status: 'removed',
        additions: 0,
        deletions: 5,
        patch: '@@ -1,2 +0,0 @@\n-a\n-b'
      },
      {
        filename: 'src/a.ts',
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@ -1,1 +1,2 @@\n const a = 1\n+const b = 2'
      },
      {
        filename: 'src/b.ts',
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@ -1,1 +1,2 @@\n const x = 1\n+const y = 2'
      },
      {
        filename: 'src/c.ts',
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@ -1,1 +1,2 @@\n const p = 1\n+const q = 2'
      }
    ]

    const result = filterPullRequestFiles(files, config)
    expect(result.analyzedFiles.map(f => f.filename)).toEqual([
      'src/a.ts',
      'src/b.ts'
    ])
    expect(result.skippedFiles).toEqual([
      {filename: 'assets/banner.png', reason: 'Binary file extension'},
      {filename: 'package-lock.json', reason: 'Excluded by path_filters'},
      {filename: 'src/old.ts', reason: 'Removed file'},
      {filename: 'src/c.ts', reason: 'Exceeded max_files limit (2)'}
    ])
    expect(isBinaryOrEmptyPatch(files[0])).toBe(true)
  })
})
