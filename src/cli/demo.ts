import 'dotenv/config'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {createAIProvider} from '../ai/provider-factory.js'
import {loadConfigFromEnvironment, resolveConfig} from '../config/options.js'
import {generateMarkdownReport} from '../report/markdown-report.js'
import {resolveDemoReportPath} from './report-path.js'
import {runReviewPipeline} from '../review/pipeline.js'
import {AIProviderName, PullRequestInput, ReviewMode} from '../types/review.js'
import {createLogger} from '../utils/logger.js'

interface DemoCliArgs {
  fixturePath: string
  outputPath: string
  provider: AIProviderName
  mode: ReviewMode
  model?: string
}

function parseArgs(argv: string[]): DemoCliArgs {
  const args: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const value = argv[i + 1]
      if (value && !value.startsWith('--')) {
        args[key] = value
        i += 1
      }
    }
  }

  const defaultProvider = (process.env.AI_PROVIDER?.trim().toLowerCase() ||
    'mock') as AIProviderName
  const provider = (args.provider?.toLowerCase() ||
    defaultProvider) as AIProviderName
  const mode = (args.mode?.toLowerCase() ||
    process.env.REVIEW_MODE?.toLowerCase() ||
    'deep') as ReviewMode

  return {
    fixturePath:
      args.fixture || path.join('fixtures', 'sample-pr', 'sample-pr.json'),
    outputPath: resolveDemoReportPath(
      provider,
      args.output,
      process.env.REPORT_OUTPUT_PATH
    ),
    provider,
    mode,
    model: args.model || process.env.AI_MODEL || undefined
  }
}

async function main(): Promise<void> {
  const cli = parseArgs(process.argv.slice(2))
  const logger = createLogger(process.env.DEBUG === 'true', false)

  const resolvedFixture = path.resolve(process.cwd(), cli.fixturePath)
  const raw = await fs.readFile(resolvedFixture, 'utf8')
  const prInput = JSON.parse(raw) as PullRequestInput

  const config = resolveConfig({
    ...loadConfigFromEnvironment(),
    aiProvider: cli.provider,
    aiModel: cli.model,
    reviewMode: cli.mode,
    reportOutputPath: cli.outputPath,
    debug: process.env.DEBUG === 'true'
  })

  logger.info(
    `Running PR Guardian local demo (provider=${config.aiProvider}, model=${config.aiModel}, mode=${config.reviewMode})`
  )

  const provider = createAIProvider(config, logger)
  const report = await runReviewPipeline(prInput, config, provider, logger)
  const markdown = generateMarkdownReport(report)

  const resolvedOutput = path.resolve(process.cwd(), cli.outputPath)
  await fs.writeFile(resolvedOutput, markdown, 'utf8')

  console.log('\n=== PR Guardian Demo Summary ===')
  console.log(`Status:         ${report.status} (${report.statusReason})`)
  console.log(
    `Risk Score:     ${report.risk.score}/100 (${report.risk.classification})`
  )
  console.log(`Files Analyzed: ${report.analyzedFiles.length}`)
  console.log(`Files Skipped:  ${report.skippedFiles.length}`)
  console.log(
    `Findings:       ${report.findings.length} (deduplicated: ${report.deduplicatedCount})`
  )
  console.log(`AI Requests:    ${report.requestsUsed}/${report.requestBudget}`)
  console.log(`Report Written: ${resolvedOutput}\n`)
}

main().catch(err => {
  console.error(
    `PR Guardian demo failed: ${err instanceof Error ? err.message : String(err)}`
  )
  process.exitCode = 1
})
