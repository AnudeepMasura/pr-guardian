import {z} from 'zod'
import {Finding} from '../types/review.js'
import {parseStructuredJson} from './json-parser.js'
import {
  AIGenerationRequest,
  AIGenerationResponse,
  AIProvider,
  StructuredGenerationResult
} from './types.js'

export interface MockProviderOptions {
  model?: string
  customResponder?: (request: AIGenerationRequest) => string | Promise<string>
}

/**
 * Deterministic offline AI provider for local demonstrations and automated tests.
 * Inspects diff snippets for common defect patterns to generate realistic,
 * schema-valid structured findings without external network calls or credentials.
 */
export class MockAIProvider implements AIProvider {
  readonly name = 'mock' as const
  readonly model: string
  private readonly customResponder?: (
    request: AIGenerationRequest
  ) => string | Promise<string>

  constructor(options: MockProviderOptions = {}) {
    this.model = options.model ?? 'mock-pr-guardian-v1'
    this.customResponder = options.customResponder
  }

  async generateText(
    request: AIGenerationRequest
  ): Promise<AIGenerationResponse> {
    const start = Date.now()
    const text = this.customResponder
      ? await this.customResponder(request)
      : this.buildDeterministicResponse(request)

    return {
      text,
      model: this.model,
      provider: 'mock',
      latencyMs: Date.now() - start,
      usage: {
        promptTokens: Math.ceil(request.prompt.length / 4),
        completionTokens: Math.ceil(text.length / 4),
        totalTokens: Math.ceil((request.prompt.length + text.length) / 4)
      }
    }
  }

  async generateStructured<T>(
    request: AIGenerationRequest,
    schema: z.ZodType<T>
  ): Promise<StructuredGenerationResult<T>> {
    const response = await this.generateText(request)
    const data = parseStructuredJson(response.text, schema)
    return {
      data,
      rawText: response.text,
      response
    }
  }

  private buildDeterministicResponse(request: AIGenerationRequest): string {
    if (!request.jsonSchema) {
      return 'PR Guardian Mock Reply: Reviewed the diff context. Consider validating inputs, adding null checks, and avoiding queries inside loops.'
    }

    const prompt = request.prompt
    const sys = request.systemInstruction.toLowerCase()
    const isQuickMode =
      prompt.includes('consolidated quick review') ||
      sys.includes('consolidated quick review')

    const isSecurityPass = sys.includes('specialized security reviewer')
    const isBugPass = sys.includes('specialized bug detection reviewer')
    const isPerformancePass = sys.includes('specialized performance reviewer')
    const isQualityPass = sys.includes('specialized code quality reviewer')

    const findings: Finding[] = []
    const files = extractFileSections(prompt)

    for (const file of files) {
      const detected = detectPatternFindings(file.filePath, file.body)
      for (const f of detected) {
        if (
          isQuickMode ||
          (isSecurityPass && f.category === 'security') ||
          (isBugPass && f.category === 'bug') ||
          (isPerformancePass && f.category === 'performance') ||
          (isQualityPass && f.category === 'code_quality')
        ) {
          findings.push(f)
        }
      }
    }

    if (isQuickMode) {
      const fileSummaries = files.map(f => ({
        filePath: f.filePath,
        summary: `Modified ${f.filePath} (${f.body.split('\n').length} diff lines inspected).`
      }))
      return JSON.stringify({
        prSummary:
          'Automated PR Guardian mock summary covering changed source files, potential defects, security risks, and optimization opportunities.',
        fileSummaries,
        releaseNotes:
          '- Added user profile lookup endpoint, batch order pricing helper, and profile banner component.',
        findings
      })
    }

    const categoryLabel = isSecurityPass
      ? 'Security'
      : isPerformancePass
        ? 'Performance'
        : isQualityPass
          ? 'Code quality'
          : 'Bug detection'

    return JSON.stringify({
      summary: `${categoryLabel} pass completed across ${files.length} file(s); identified ${findings.length} potential issue(s).`,
      findings
    })
  }
}

interface ExtractedFileSection {
  filePath: string
  body: string
}

function extractFileSections(prompt: string): ExtractedFileSection[] {
  const diffMatch = /<untrusted_diff>([\s\S]*?)<\/untrusted_diff>/.exec(prompt)
  const target = diffMatch ? diffMatch[1] : prompt
  const regex = /<file path="([^"]+)"[^>]*>([\s\S]*?)<\/file>/g
  const sections: ExtractedFileSection[] = []
  let match: RegExpExecArray | null
  while ((match = regex.exec(target)) !== null) {
    sections.push({
      filePath: match[1],
      body: match[2]
    })
  }
  return sections
}

function findLineNumber(body: string, needle: RegExp): number | null {
  const lines = body.split('\n')
  let currentNewLine = 0
  for (const line of lines) {
    const hunkMatch = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunkMatch) {
      currentNewLine = Number.parseInt(hunkMatch[1], 10) - 1
      continue
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentNewLine += 1
      if (needle.test(line)) {
        return currentNewLine
      }
    } else if (!line.startsWith('-')) {
      currentNewLine += 1
    }
  }
  return null
}

function detectPatternFindings(filePath: string, body: string): Finding[] {
  const findings: Finding[] = []

  if (/SELECT\s+.*\$\{/i.test(body)) {
    findings.push({
      title: 'Potential SQL injection via template string interpolation',
      category: 'security',
      severity: 'critical',
      confidence: 'high',
      filePath,
      lineNumber: findLineNumber(body, /SELECT\s+.*\$\{/i),
      problemDescription:
        'User-supplied input is interpolated directly into a raw SQL query string.',
      explanation:
        'An attacker can craft input containing SQL syntax to bypass filters or exfiltrate database records.',
      suggestedSolution:
        'Use parameterized queries or prepared statements instead of string interpolation.',
      suggestedCodeFix:
        "const rows = await db.query('SELECT id, email, profile FROM users WHERE email = $1', [email])"
    })
  }

  if (/JWT_SECRET\s*=.*\|\|\s*['"][^'"]+['"]/.test(body)) {
    findings.push({
      title: 'Hardcoded fallback JWT signing secret',
      category: 'security',
      severity: 'high',
      confidence: 'high',
      filePath,
      lineNumber: findLineNumber(body, /JWT_SECRET\s*=.*\|\|/),
      problemDescription:
        'A hardcoded fallback secret is used when process.env.JWT_SECRET is unset.',
      explanation:
        'If the environment variable is missing in production, anyone who reads the source code can forge valid JWT tokens.',
      suggestedSolution:
        'Fail fast on startup if JWT_SECRET is missing instead of falling back to a hardcoded string.',
      suggestedCodeFix:
        "const JWT_SECRET = process.env.JWT_SECRET\nif (!JWT_SECRET) {\n  throw new Error('JWT_SECRET environment variable must be configured')\n}"
    })
  }

  if (/innerHTML\s*=/.test(body)) {
    findings.push({
      title: 'Potential Cross-Site Scripting (XSS) via innerHTML',
      category: 'security',
      severity: 'high',
      confidence: 'high',
      filePath,
      lineNumber: findLineNumber(body, /innerHTML\s*=/),
      problemDescription:
        'Untrusted user fields are assigned directly to element.innerHTML.',
      explanation:
        'Unescaped HTML characters in user-controlled fields can execute arbitrary JavaScript in the browser.',
      suggestedSolution:
        'Use textContent or construct DOM nodes safely instead of assigning raw HTML strings.',
      suggestedCodeFix:
        "const banner = document.createElement('div')\nbanner.className = 'banner'\nbanner.textContent = `Welcome ${d.n ?? ''}`\nel.replaceChildren(banner)"
    })
  }

  if (/user\.profile\.avatarUrl/.test(body)) {
    findings.push({
      title: 'Possible null/undefined dereference on user and user.profile',
      category: 'bug',
      severity: 'high',
      confidence: 'high',
      filePath,
      lineNumber: findLineNumber(body, /user\.profile\.avatarUrl/),
      problemDescription:
        'user and user.profile are accessed without checking if rows[0] returned a record.',
      explanation:
        'When no database row matches the email or profile is null, accessing user.profile.avatarUrl throws a TypeError at runtime.',
      suggestedSolution:
        'Return a 404 response when user is undefined and use optional chaining for nested properties.',
      suggestedCodeFix:
        "if (!user) {\n  return { status: 404, body: { error: 'User not found' } }\n}\nreturn {\n  status: 200,\n  body: { id: user.id, email: user.email, avatar: user.profile?.avatarUrl ?? null }\n}"
    })
  }

  if (/for\s*\(\s*let\s+i\s*=\s*0;\s*i\s*<=\s*orders\.length/.test(body)) {
    findings.push({
      title: 'Off-by-one loop condition (i <= orders.length)',
      category: 'bug',
      severity: 'high',
      confidence: 'high',
      filePath,
      lineNumber: findLineNumber(body, /i\s*<=\s*orders\.length/),
      problemDescription:
        'Loop uses <= orders.length instead of < orders.length, iterating past the end of the array.',
      explanation:
        'On the final iteration orders[orders.length] is undefined, causing order.id to throw a runtime TypeError.',
      suggestedSolution:
        'Replace <= with < or iterate directly using a for...of loop.',
      suggestedCodeFix: 'for (const order of orders) {'
    })
  }

  if (/for\s*\([^)]*\)\s*\{[\s\S]*await\s+db\.fetchItems/.test(body)) {
    findings.push({
      title: 'N+1 database query inside order processing loop',
      category: 'performance',
      severity: 'medium',
      confidence: 'high',
      filePath,
      lineNumber: findLineNumber(body, /await\s+db\.fetchItems/),
      problemDescription:
        'db.fetchItems(order.id) is awaited sequentially for each order in a loop.',
      explanation:
        'Sequential per-order database round trips scale linearly with order count and degrade throughput under load.',
      suggestedSolution:
        'Batch fetch items for all order IDs in a single query before computing totals.',
      suggestedCodeFix:
        'const itemsByOrder = await db.fetchItemsByOrderIds(orders.map(o => o.id))'
    })
  }

  if (/for\s*\(const\s+item\s+of\s+items\)[\s\S]*catalog\.find/.test(body)) {
    findings.push({
      title: 'O(n*m) repeated linear lookup with catalog.find inside loop',
      category: 'performance',
      severity: 'low',
      confidence: 'medium',
      filePath,
      lineNumber: findLineNumber(body, /catalog\.find/),
      problemDescription:
        'catalog.find is invoked inside a nested loop over items and orders.',
      explanation:
        'Scanning the catalog array on every item yields quadratic behavior for large catalogs and batches.',
      suggestedSolution:
        'Index the catalog array into a Map<string, Product> once before iterating.',
      suggestedCodeFix:
        'const catalogMap = new Map(catalog.map(p => [p.id, p]))'
    })
  }

  if (/function\s+renderBanner\([^)]*\bd\b/.test(body)) {
    findings.push({
      title: 'Cryptic parameter names and deeply nested conditionals',
      category: 'code_quality',
      severity: 'low',
      confidence: 'high',
      filePath,
      lineNumber: findLineNumber(body, /function\s+renderBanner/),
      problemDescription:
        'Single-letter parameter/property names (d, n, r, a) and triple-nested if blocks reduce readability.',
      explanation:
        'Unclear identifiers and nested conditionals make future maintenance and code reviews harder.',
      suggestedSolution:
        'Use descriptive field names (user, name, role, isActive) and early returns to flatten control flow.',
      suggestedCodeFix: null
    })
  }

  return findings
}
