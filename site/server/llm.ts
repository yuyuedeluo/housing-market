import {
  dedupeQueries,
  MAX_MULTI_QUERIES,
  METRIC,
  PERIOD,
  regions,
  type Area,
  type Intent,
  type QuerySpec,
} from './partner'

export type LLMIntent =
  | 'price_trend'
  | 'policy_analysis'
  | 'price_forecast'
  | 'multi_step'
  | 'other_period'
  | 'out_of_scope'

export type RuleSpec = QuerySpec

export type S1SubQueryStructured = {
  intent: LLMIntent
  region: Area | null
  period: string | null
  metric: string | null
  missing_fields: string[]
}

export type S1Structured = S1SubQueryStructured & {
  sensitive: boolean
  followup_question: string | null
  reason: string | null
  queries?: S1SubQueryStructured[]
}

export type S1Decision = {
  area: Area | null
  intent: Intent
  sensitive: boolean
  queries: QuerySpec[]
  mode: 'llm' | 'local_nb' | 'rule_fallback' | 'rule'
  model: string
  elapsed_ms: number
  structured?: S1Structured
  followup_question?: string | null
  fallback_reason?: string
}

export interface S1Advisor {
  label: string
  analyze: (rawQuestion: string, ruleSpecs: QuerySpec[]) => Promise<S1Decision>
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

function parseSingleLLMItem(obj: Record<string, unknown>): {
  area: Area | null
  intent: Intent
  period: string | null
  metric: string | null
} | null {
  const rawIntent = typeof obj.intent === 'string' ? obj.intent.trim() : ''
  let intent = INTENT_FROM_LLM[rawIntent]
  if (!intent) return null

  const area = normalizeRegion(obj.region)
  if (typeof obj.region === 'string' && obj.region.trim() && !area) {
    if (intent === 'trend' || intent === 'policy') intent = 'unsupported'
  }
  const period = typeof obj.period === 'string' ? obj.period.trim().slice(0, 24) : null
  const metric = typeof obj.metric === 'string' ? obj.metric.trim().slice(0, 24) : null
  if (period === 'other' && (intent === 'trend' || intent === 'policy')) intent = 'period'
  if (metric === 'other' && (intent === 'trend' || intent === 'policy')) intent = 'unsupported'
  return { area, intent, period, metric }
}

function toSubStructured(q: QuerySpec, periodHint?: string | null, metricHint?: string | null): S1SubQueryStructured {
  const ok = !q.sensitive && (q.intent === 'trend' || q.intent === 'policy')
  return {
    intent: INTENT_TO_LLM[q.intent],
    region: q.area,
    period: ok ? periodHint || '近五年' : periodHint ?? null,
    metric: ok ? METRIC : metricHint ?? null,
    missing_fields: ok && !q.area ? ['region'] : [],
  }
}

/**
 * Merge LLM structured proposal (single or multi-query) with deterministic rule specs.
 * Security invariant: the LLM is advisory only and can NEVER weaken a deterministic block
 * (sensitive data, forecast refusal, out-of-period refusal, unsupported metrics).
 */
export function mergeRuleAndLLM(
  rawQuestion: string,
  ruleInput: QuerySpec | QuerySpec[],
  payload: unknown,
  elapsedMs: number
): S1Decision | null {
  const ruleSpecs = Array.isArray(ruleInput) ? ruleInput : [ruleInput]
  const firstRule = ruleSpecs[0]
  if (!firstRule || ruleSpecs.some(r => r.sensitive)) {
    const blocked = ruleSpecs.find(r => r.sensitive) || firstRule
    return {
      area: blocked?.area ?? null,
      intent: blocked?.intent ?? 'trend',
      sensitive: true,
      queries: [{ area: blocked?.area ?? null, intent: blocked?.intent ?? 'trend', sensitive: true }],
      mode: 'rule',
      model: 'deterministic-guard',
      elapsed_ms: 0,
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const obj = payload as Record<string, unknown>

  const topParsed = parseSingleLLMItem(obj)
  if (!topParsed) return null

  const sensitive = obj.sensitive === true
  const model = typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim().slice(0, 80) : 'colab-qwen2.5-3b'
  const reason = typeof obj.reason === 'string' && obj.reason.trim() ? redactForLLM(obj.reason).slice(0, 120) : null

  if (sensitive) {
    const blockedSpec: QuerySpec = { area: firstRule.area ?? topParsed.area, intent: 'unsupported', sensitive: true }
    return {
      area: blockedSpec.area,
      intent: blockedSpec.intent,
      sensitive: true,
      queries: [blockedSpec],
      mode: 'llm',
      model,
      elapsed_ms: elapsedMs,
      structured: {
        ...toSubStructured(blockedSpec),
        sensitive: true,
        followup_question: null,
        reason,
      },
      followup_question: null,
    }
  }

  // Extract candidate sub-queries from payload.queries (if provided) or top-level fields.
  const rawSubList = Array.isArray(obj.queries) && obj.queries.length > 0 ? obj.queries.slice(0, MAX_MULTI_QUERIES) : [obj]
  const parsedLLM = rawSubList
    .map(item => (item && typeof item === 'object' && !Array.isArray(item) ? parseSingleLLMItem(item as Record<string, unknown>) : null))
    .filter((x): x is NonNullable<typeof x> => x !== null)
  if (!parsedLLM.length) return null

  const normalizedFull = rawQuestion.replace(/臺/g, '台').replace(/\s/g, '')
  let mergedSpecs: QuerySpec[] = []

  if (ruleSpecs.length === 1 && parsedLLM.length === 1) {
    const lp = parsedLLM[0]
    let finalIntent: Intent = lp.intent
    if (firstRule.intent === 'forecast' || firstRule.intent === 'complex' || firstRule.intent === 'period') {
      finalIntent = firstRule.intent
    } else if (firstRule.intent === 'unsupported' && HARD_UNSUPPORTED_METRICS.test(normalizedFull)) {
      finalIntent = 'unsupported'
    } else if (firstRule.intent === 'policy' && lp.intent === 'trend') {
      finalIntent = 'policy'
    }
    const finalArea: Area | null = firstRule.area ?? lp.area
    mergedSpecs = [{ area: finalArea, intent: finalIntent, sensitive: false }]
  } else {
    // Multi-query reconciliation:
    // 1. Start from LLM sub-queries (ignoring 'complex' if deterministic rules already split valid sub-queries).
    const llmCandidates: QuerySpec[] = parsedLLM
      .filter(lp => !(lp.intent === 'complex' && ruleSpecs.some(r => r.intent === 'trend' || r.intent === 'policy')))
      .map(lp => ({ area: lp.area, intent: lp.intent, sensitive: false }))

    // 2. Enforce every deterministic hard refusal & preserve deterministic compliant cities/policies.
    for (const rs of ruleSpecs) {
      const rsText = (rs.text || rawQuestion).replace(/臺/g, '台').replace(/\s/g, '')
      const isHardRefusal =
        rs.intent === 'forecast' ||
        rs.intent === 'period' ||
        (rs.intent === 'unsupported' && HARD_UNSUPPORTED_METRICS.test(rsText))

      if (isHardRefusal) {
        // LLM cannot relax a deterministic refusal on the same area into trend/policy.
        const relaxedIdx = llmCandidates.findIndex(
          c => c.area === rs.area && (c.intent === 'trend' || c.intent === 'policy') && !ruleSpecs.some(o => o.area === rs.area && (o.intent === 'trend' || o.intent === 'policy'))
        )
        if (relaxedIdx >= 0) llmCandidates[relaxedIdx].intent = rs.intent
        else if (!llmCandidates.some(c => c.area === rs.area && c.intent === rs.intent)) {
          llmCandidates.push({ area: rs.area, intent: rs.intent, sensitive: false })
        }
      } else if (rs.intent === 'trend' || rs.intent === 'policy') {
        const match = llmCandidates.find(c => c.area === rs.area && (c.intent === 'trend' || c.intent === 'policy'))
        if (match) {
          if (rs.intent === 'policy' && match.intent === 'trend') match.intent = 'policy'
        } else if (!llmCandidates.some(c => c.area === rs.area)) {
          // Small 3B model dropped a city the user explicitly asked for; keep it safely.
          llmCandidates.push({ area: rs.area, intent: rs.intent, sensitive: false })
        }
      }
    }

    // 3. Drop unsupported items if valid compliant items exist for the same area, or if the sentence had no real refusal.
    mergedSpecs = dedupeQueries(llmCandidates.length ? llmCandidates : ruleSpecs)
  }

  const primary = mergedSpecs[0]
  const needsRegion = (primary.intent === 'trend' || primary.intent === 'policy') && !primary.area
  const followup =
    needsRegion && typeof obj.followup_question === 'string' && obj.followup_question.trim()
      ? redactForLLM(obj.followup_question).slice(0, 80)
      : null

  const structuredQueries = mergedSpecs.map((q, idx) =>
    toSubStructured(q, parsedLLM[idx]?.period ?? topParsed.period, parsedLLM[idx]?.metric ?? topParsed.metric)
  )

  const structured: S1Structured = {
    ...structuredQueries[0],
    sensitive: false,
    followup_question: followup,
    reason,
    ...(structuredQueries.length > 1 ? { queries: structuredQueries } : {}),
  }

  return {
    area: primary.area,
    intent: primary.intent,
    sensitive: false,
    queries: mergedSpecs,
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
    async analyze(rawQuestion, ruleSpecs) {
      const started = performance.now()
      let upgraded = false
      const resolved = dedupeQueries(
        ruleSpecs.map(spec => {
          let intent: Intent = spec.intent
          const sampleText = spec.text || rawQuestion
          if (!spec.sensitive && spec.intent === 'trend' && sampleText.length <= 210) {
            if (suggest(sampleText) === 'policy') {
              intent = 'policy'
              upgraded = true
            }
          }
          return { ...spec, intent }
        })
      )
      const primary = resolved[0]
      const elapsed = Math.round((performance.now() - started) * 100) / 100
      const structuredQueries = resolved.map(q => toSubStructured(q, PERIOD, METRIC))
      return {
        area: primary.area,
        intent: primary.intent,
        sensitive: primary.sensitive,
        queries: resolved,
        mode: 'local_nb',
        model: 'char-nb-v1',
        elapsed_ms: elapsed,
        structured: {
          ...structuredQueries[0],
          sensitive: primary.sensitive,
          followup_question: null,
          reason: upgraded ? '字元樸素貝氏分類建議轉為政策查詢' : '維持確定性規則結果',
          ...(structuredQueries.length > 1 ? { queries: structuredQueries } : {}),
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

  return {
    label: fallback ? 'S1 雲端 LLM＋本地小模型＋規則' : 'S1 雲端 LLM（Qwen 2.5 3B）＋規則',
    endpoint: baseUrl.origin,
    health,
    assist,
    async analyze(rawQuestion: string, ruleSpecs: QuerySpec[]): Promise<S1Decision> {
      const primary = ruleSpecs[0]
      if (ruleSpecs.some(r => r.sensitive)) {
        return {
          area: primary.area,
          intent: primary.intent,
          sensitive: true,
          queries: [primary],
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
            const merged = mergeRuleAndLLM(rawQuestion, ruleSpecs, parsed, elapsed)
            if (merged) return merged
            fallbackReason = 'LLM_INVALID_SCHEMA'
          }
        }
      } catch (e) {
        fallbackReason = e instanceof Error ? e.name : 'LLM_UNREACHABLE'
      }

      const elapsed = Math.round((performance.now() - started) * 100) / 100
      if (fallback) {
        const fb = await fallback.analyze(rawQuestion, ruleSpecs)
        return { ...fb, elapsed_ms: elapsed, fallback_reason: fallbackReason }
      }
      return {
        area: primary.area,
        intent: primary.intent,
        sensitive: primary.sensitive,
        queries: ruleSpecs,
        mode: 'rule_fallback',
        model: 'deterministic-rule',
        elapsed_ms: elapsed,
        fallback_reason: fallbackReason,
      }
    },
  }
}
