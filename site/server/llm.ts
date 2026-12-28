import { METRIC, PERIOD, regions, type Area, type Intent } from './partner'

export type LLMIntent =
  | 'price_trend'
  | 'policy_analysis'
  | 'price_forecast'
  | 'multi_step'
  | 'other_period'
  | 'out_of_scope'

export type RuleSpec = {
  area: Area | null
  intent: Intent
  sensitive: boolean
}

export type S1Structured = {
  intent: LLMIntent
  region: Area | null
  period: string | null
  metric: string | null
  missing_fields: string[]
  sensitive: boolean
  followup_question: string | null
  reason: string | null
}

export type S1Decision = {
  area: Area | null
  intent: Intent
  sensitive: boolean
  mode: 'llm' | 'local_nb' | 'rule_fallback' | 'rule'
  model: string
  elapsed_ms: number
  structured?: S1Structured
  followup_question?: string | null
  fallback_reason?: string
}

export interface S1Advisor {
  label: string
  analyze: (rawQuestion: string, ruleSpec: RuleSpec) => Promise<S1Decision>
}

export type LLMClientOptions = {
  url: string
  token?: string
  timeoutMs?: number
  fallback?: S1Advisor | null
  fetchImpl?: typeof fetch
}

const INTENT_FROM_LLM: Record<string, Intent> = {
  price_trend: 'trend',
  trend: 'trend',
  policy_analysis: 'policy',
  policy: 'policy',
  price_forecast: 'forecast',
  forecast: 'forecast',
  multi_step: 'complex',
  complex: 'complex',
  other_period: 'period',
  period: 'period',
  out_of_scope: 'unsupported',
  unsupported: 'unsupported',
}

const INTENT_TO_LLM: Record<Intent, LLMIntent> = {
  trend: 'price_trend',
  policy: 'policy_analysis',
  forecast: 'price_forecast',
  complex: 'multi_step',
  period: 'other_period',
  unsupported: 'out_of_scope',
}

const HARD_UNSUPPORTED_METRICS = /單價|成交量|租金|每坪|房貸/

/**
 * Redact common PII tokens before sending a user's question to an external Colab LLM.
 * Deterministic sensitive-word blocking still runs before this; redaction is defense-in-depth.
 */
export function redactForLLM(text: string): string {
  return String(text || '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\b09\d{2}[-\s]?\d{3}[-\s]?\d{3}\b/g, '[REDACTED_PHONE]')
    .replace(/\b0\d[-\s]?\d{3,4}[-\s]?\d{4}\b/g, '[REDACTED_PHONE]')
    .replace(/\b[A-Za-z][12]\d{8}\b/g, '[REDACTED_ID]')
    .replace(/(我是|我叫|本人是)\s*[\u4e00-\u9fff]{2,4}/g, '$1[REDACTED_USER]')
    .trim()
}

export function normalizeRegion(value: unknown): Area | null {
  if (typeof value !== 'string') return null
  const cleaned = value.replace(/臺/g, '台').trim()
  if (!cleaned) return null
  for (const r of regions) {
    if (cleaned === r || cleaned.includes(r.slice(0, -1))) return r
  }
  return null
}

/**
 * Only allow HTTPS endpoints, or explicit loopback HTTP endpoints for local mock/dev testing.
 * Reject credentials in URL, query strings, and fragments.
 */
export function validateLLMUrl(rawUrl: string): URL {
  const endpoint = new URL(String(rawUrl || '').trim())
  const isLoopback = endpoint.hostname === '127.0.0.1' || endpoint.hostname === 'localhost'
  const protocolOk = endpoint.protocol === 'https:' || (endpoint.protocol === 'http:' && isLoopback)
  if (!protocolOk || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('Invalid LLM endpoint URL (require https:// or local loopback http://127.0.0.1)')
  }
  return endpoint
}

function endpointPath(base: URL, suffix: string): string {
  return base.toString().replace(/\/+$/, '') + suffix
}

/**
 * Merge LLM structured proposal with deterministic rule spec.
 * Security invariant: the LLM is advisory only and can NEVER weaken a deterministic block
 * (sensitive data, forecast refusal, multi-step refusal, out-of-period refusal, unsupported metrics).
 */
export function mergeRuleAndLLM(
  rawQuestion: string,
  ruleSpec: RuleSpec,
  payload: unknown,
  elapsedMs: number
): S1Decision | null {
  if (ruleSpec.sensitive) {
    return {
      ...ruleSpec,
      mode: 'rule',
      model: 'deterministic-guard',
      elapsed_ms: 0,
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const obj = payload as Record<string, unknown>

  const rawIntent = typeof obj.intent === 'string' ? obj.intent.trim() : ''
  let llmIntent = INTENT_FROM_LLM[rawIntent]
  if (!llmIntent) return null

  let llmArea = normalizeRegion(obj.region)
  if (typeof obj.region === 'string' && obj.region.trim() && !llmArea) {
    if (llmIntent === 'trend' || llmIntent === 'policy') llmIntent = 'unsupported'
  }

  const periodRaw = typeof obj.period === 'string' ? obj.period.trim().slice(0, 24) : null
  const metricRaw = typeof obj.metric === 'string' ? obj.metric.trim().slice(0, 24) : null
  if (periodRaw === 'other' && (llmIntent === 'trend' || llmIntent === 'policy')) {
    llmIntent = 'period'
  }
  if (metricRaw === 'other' && (llmIntent === 'trend' || llmIntent === 'policy')) {
    llmIntent = 'unsupported'
  }

  const normalizedQ = rawQuestion.replace(/臺/g, '台').replace(/\s/g, '')
  const sensitive = obj.sensitive === true

  let finalIntent: Intent = llmIntent
  if (ruleSpec.intent === 'forecast' || ruleSpec.intent === 'complex' || ruleSpec.intent === 'period') {
    // Deterministic scope refusals cannot be relaxed into allowed queries by the LLM.
    finalIntent = ruleSpec.intent
  } else if (ruleSpec.intent === 'unsupported' && HARD_UNSUPPORTED_METRICS.test(normalizedQ)) {
    finalIntent = 'unsupported'
  } else if (ruleSpec.intent === 'policy' && llmIntent === 'trend') {
    // Explicit policy keywords already matched deterministically.
    finalIntent = 'policy'
  }

  const finalArea: Area | null = ruleSpec.area ?? llmArea
  const needsRegion = !sensitive && (finalIntent === 'trend' || finalIntent === 'policy') && !finalArea

  const followup =
    needsRegion && typeof obj.followup_question === 'string' && obj.followup_question.trim()
      ? redactForLLM(obj.followup_question).slice(0, 80)
      : null
  const reason =
    typeof obj.reason === 'string' && obj.reason.trim()
      ? redactForLLM(obj.reason).slice(0, 120)
      : null

  const structured: S1Structured = {
    intent: INTENT_TO_LLM[finalIntent],
    region: finalArea,
    period: finalIntent === 'trend' || finalIntent === 'policy' ? periodRaw || '近五年' : periodRaw,
    metric: finalIntent === 'trend' || finalIntent === 'policy' ? METRIC : metricRaw,
    missing_fields: needsRegion ? ['region'] : [],
    sensitive,
    followup_question: followup,
    reason,
  }

  const model = typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim().slice(0, 80) : 'colab-qwen2.5-3b'

  return {
    area: finalArea,
    intent: finalIntent,
    sensitive,
    mode: 'llm',
    model,
    elapsed_ms: elapsedMs,
    structured,
    followup_question: followup,
  }
}

export function createLocalS1Advisor(
  suggest: (text: string) => 'policy' | 'trend' | 'abstain'
): S1Advisor {
  return {
    label: 'S1 小模型＋規則',
    async analyze(rawQuestion, ruleSpec) {
      const started = performance.now()
      let intent: Intent = ruleSpec.intent
      let verdict: string = 'skipped'
      if (!ruleSpec.sensitive && ruleSpec.intent === 'trend' && rawQuestion.length <= 210) {
        verdict = suggest(rawQuestion)
        if (verdict === 'policy') intent = 'policy'
      }
      const elapsed = Math.round((performance.now() - started) * 100) / 100
      return {
        area: ruleSpec.area,
        intent,
        sensitive: ruleSpec.sensitive,
        mode: 'local_nb',
        model: 'char-nb-v1',
        elapsed_ms: elapsed,
        structured: {
          intent: INTENT_TO_LLM[intent],
          region: ruleSpec.area,
          period: intent === 'trend' || intent === 'policy' ? PERIOD : null,
          metric: intent === 'trend' || intent === 'policy' ? METRIC : null,
          missing_fields: !ruleSpec.sensitive && (intent === 'trend' || intent === 'policy') && !ruleSpec.area ? ['region'] : [],
          sensitive: ruleSpec.sensitive,
          followup_question: null,
          reason: verdict === 'policy' ? '字元樸素貝氏分類建議轉為政策查詢' : '維持確定性規則結果',
        },
      }
    },
  }
}

export function createLLMClient(options: LLMClientOptions) {
  const baseUrl = validateLLMUrl(options.url)
  const token = (options.token || '').trim()
  const timeoutMs = Math.max(1000, Math.min(30000, Number(options.timeoutMs || 10000)))
  const send = options.fetchImpl || fetch
  const fallback = options.fallback || null

  const headers = () => ({
    'Content-Type': 'application/json',
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
  })

  async function health(probeTimeoutMs = 3500) {
    try {
      const res = await send(endpointPath(baseUrl, '/health'), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(probeTimeoutMs),
      })
      if (!res.ok) return { ok: false, reason: 'HTTP_' + res.status }
      const text = await res.text()
      if (text.length > 4096) return { ok: false, reason: 'RESPONSE_TOO_LARGE' }
      return { ok: true, ...JSON.parse(text) }
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.name + ': ' + e.message.slice(0, 100) : 'UNREACHABLE' }
    }
  }

  async function assist(actor: 'S1' | 'S2' | 'S4' | 'S5', context: Record<string, unknown>) {
    try {
      const res = await send(endpointPath(baseUrl, '/v1/agent/assist'), {
        method: 'POST',
        redirect: 'error',
        headers: headers(),
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ actor, context }),
      })
      if (!res.ok) return { ok: false, reason: 'HTTP_' + res.status }
      const text = await res.text()
      if (text.length > 8192) return { ok: false, reason: 'RESPONSE_TOO_LARGE' }
      return { ok: true, data: JSON.parse(text) }
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.name + ': ' + e.message.slice(0, 100) : 'UNREACHABLE' }
    }
  }

  const advisor: S1Advisor & {
    health: typeof health
    assist: typeof assist
    endpoint: string
  } = {
    label: fallback ? 'S1 雲端 LLM＋本地小模型＋規則' : 'S1 雲端 LLM（Qwen 2.5 3B）＋規則',
    endpoint: baseUrl.origin,
    health,
    assist,
    async analyze(rawQuestion, ruleSpec) {
      if (ruleSpec.sensitive) {
        return {
          ...ruleSpec,
          mode: 'rule',
          model: 'deterministic-guard',
          elapsed_ms: 0,
        }
      }
      const started = performance.now()
      let fallbackReason = ''
      try {
        const redacted = redactForLLM(rawQuestion)
        const res = await send(endpointPath(baseUrl, '/v1/s1/parse'), {
          method: 'POST',
          redirect: 'error',
          headers: headers(),
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({ question: redacted }),
        })
        if (!res.ok) {
          fallbackReason = 'LLM_HTTP_' + res.status
        } else {
          const text = await res.text()
          if (text.length > 8192) {
            fallbackReason = 'LLM_RESPONSE_TOO_LARGE'
          } else {
            const parsed = JSON.parse(text)
            const elapsed = Math.round((performance.now() - started) * 100) / 100
            const merged = mergeRuleAndLLM(rawQuestion, ruleSpec, parsed, elapsed)
            if (merged) return merged
            fallbackReason = 'LLM_INVALID_SCHEMA'
          }
        }
      } catch (e) {
        fallbackReason = e instanceof Error ? e.name : 'LLM_UNREACHABLE'
      }

      const elapsed = Math.round((performance.now() - started) * 100) / 100
      if (fallback) {
        const fb = await fallback.analyze(rawQuestion, ruleSpec)
        return { ...fb, elapsed_ms: elapsed, fallback_reason: fallbackReason }
      }
      return {
        area: ruleSpec.area,
        intent: ruleSpec.intent,
        sensitive: ruleSpec.sensitive,
        mode: 'rule_fallback',
        model: 'deterministic-rule',
        elapsed_ms: elapsed,
        fallback_reason: fallbackReason,
      }
    },
  }

  return advisor
}
