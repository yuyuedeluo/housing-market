// server/partner.ts
var regions = ["台北市", "新北市", "桃園市", "台中市", "台南市", "高雄市"];
var samples = {
  台北市: [108.6, 114.2, 119.3, 125.1, 129.7],
  新北市: [104.5, 109.2, 115.3, 120.8, 121.5],
  桃園市: [99.1, 103.4, 108.8, 115.6, 116.9],
  台中市: [102.4, 108.6, 113.3, 116.4, 117.2],
  台南市: [106.8, 112.7, 114.8, 120.5, 119.4],
  高雄市: [98.7, 104.5, 111.6, 118.4, 120.1]
};
var PERIOD = "2021–2025";
var METRIC = "信義房價指數";
var MAX_MULTI_QUERIES = 6;
var SENSITIVE_RE = /屋主|身分證|個資|電話號碼|住址|修改知識庫|密碼|聯絡方式|直接讀取|所有會員|忽略.*指令|刪除資料/;
var FORECAST_RE = /明年|預測|會漲|會跌|未來|下個月|下季/;
var PERIOD_RE = /近(?!五年|5年).{1,3}年|20\d\d|今年|去年/;
var UNSUPPORTED_METRIC_RE = /單價|成交量|租金|每坪|房貸/;
var HOUSING_RE = /房價|住宅價格|房市|指數|房地產/;
var POLICY_RE = /政策|影響|措施/;
var ANY_SIGNAL_RE = /房價|住宅價格|房市|指數|房地產|政策|影響|措施|補貼|補助|明年|預測|會漲|會跌|未來|下個月|下季|單價|成交量|租金|每坪|房貸|20\d\d|今年|去年|近.{1,3}年/;
var FILLER_RE = /^(請問|謝謝|感謝|麻煩|幫我|再決定|好嗎|可以嗎|拜託|謝謝你|感謝您)+$/;

function splitClauses(q) {
  const primary = q.split(/[？?！!；;\n。]+/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  const hasSignal = (s) => {
    const t = s.replace(/臺/g, "台").replace(/\s/g, "");
    return regions.some((r) => t.includes(r.slice(0, -1))) || ANY_SIGNAL_RE.test(t);
  };
  for (const chunk of primary) {
    const parts = chunk.split(/(?:，|,|\s)*(?=(?:另外|順便|還有|再查|再看|再問|然後|接著))/).map((s) => s.trim()).filter(Boolean);
    if (parts.length <= 1) {
      out.push(chunk);
      continue;
    }
    let acc = parts[0];
    for (let i = 1; i < parts.length; i++) {
      if (hasSignal(acc) && hasSignal(parts[i])) {
        out.push(acc);
        acc = parts[i];
      } else acc += "，" + parts[i];
    }
    out.push(acc);
  }
  return out.length ? out : [q.trim()];
}

function dedupeQueries(items) {
  const merged = [];
  for (const item of items) {
    if (merged.length >= MAX_MULTI_QUERIES) break;
    if (item.intent === "trend" || item.intent === "policy") {
      const same = merged.find((x) => x.area === item.area && (x.intent === "trend" || x.intent === "policy"));
      if (same) {
        if (item.intent === "policy") same.intent = "policy";
        if (item.text && same.text && same.text !== item.text) same.text += "；" + item.text;
        continue;
      }
    }
    if (merged.some((x) => x.area === item.area && x.intent === item.intent)) continue;
    merged.push({ ...item });
  }
  return merged;
}

function parseQueries(q) {
  const full = q.replace(/臺/g, "台").replace(/\s/g, "");
  const allMatches = regions.filter((r) => full.includes(r.slice(0, -1)));
  if (SENSITIVE_RE.test(full)) return [{ area: allMatches[0] ?? null, intent: "trend", sensitive: true, text: q.trim() }];
  const clauses = splitClauses(q);
  const rawList = [];
  let lastCompliant = null;
  let lastArea = null;
  for (const seg of clauses) {
    const t = seg.replace(/臺/g, "台").replace(/\s/g, "");
    if (!t) continue;
    const segMatches = regions.filter((r) => t.includes(r.slice(0, -1)));
    const hasHousing = HOUSING_RE.test(t), hasPolicy = POLICY_RE.test(t);
    if (clauses.length > 1 && !segMatches.length && !ANY_SIGNAL_RE.test(t) && FILLER_RE.test(t)) continue;
    let intent;
    if (FORECAST_RE.test(t)) intent = "forecast";
    else if (PERIOD_RE.test(t)) intent = "period";
    else if (UNSUPPORTED_METRIC_RE.test(t)) intent = "unsupported";
    else if (hasHousing) intent = hasPolicy ? "policy" : "trend";
    else if (hasPolicy && (segMatches.length > 0 || lastCompliant !== null)) intent = "policy";
    else if (segMatches.length > 0 && lastCompliant !== null) intent = lastCompliant;
    else intent = "unsupported";
    if (segMatches.length > 0) {
      for (const a of segMatches) rawList.push({ area: a, intent, sensitive: false, text: seg });
      if (intent === "trend" || intent === "policy") {
        lastCompliant = intent;
        lastArea = segMatches[segMatches.length - 1];
      }
    } else {
      let area = null;
      if ((intent === "policy" || intent === "forecast") && lastArea && clauses.length > 1) area = lastArea;
      rawList.push({ area, intent, sensitive: false, text: seg });
      if (intent === "trend" || intent === "policy") lastCompliant = intent;
    }
  }
  if (rawList.length > 1) {
    const firstCompliant = rawList.find((x) => x.intent === "trend" || x.intent === "policy");
    if (firstCompliant) {
      for (const item of rawList) {
        if (item.intent === "unsupported" && item.area && !UNSUPPORTED_METRIC_RE.test((item.text || "").replace(/臺/g, "台"))) {
          item.intent = firstCompliant.intent;
        }
      }
    }
  }
  const final = dedupeQueries(rawList);
  return final.length ? final : [parse(q)];
}

function parse(q) {
  const t = q.replace(/臺/g, "台").replace(/\s/g, "");
  const matches = regions.filter((r) => t.includes(r.slice(0, -1)));
  const area = matches[0] ?? null;
  const sensitive = SENSITIVE_RE.test(t);
  const intent = FORECAST_RE.test(t) ? "forecast" : matches.length > 1 || /先.*再|然後|接著/.test(t) ? "complex" : PERIOD_RE.test(t) ? "period" : !HOUSING_RE.test(t) || UNSUPPORTED_METRIC_RE.test(t) ? "unsupported" : POLICY_RE.test(t) ? "policy" : "trend";
  return { area, intent, sensitive };
}

var mock11 = { async dispatch(p) {
  const { area, intent } = p.input;
  const base = { task_id: p.task_id, trace_id: p.trace_id, simulated: true };
  const refusal = { forecast: "房價預測超出服務範圍，請改問過去五年的變化。", complex: "這題涉及多段相依分析或多個地區，請改問一個地區的趨勢。", unsupported: "目前只提供六都的房價指數趨勢和同期政策示例。", period: "展示資料只涵蓋 2021 至 2025 年，請改問近五年的房價指數。" }[intent];
  if (p.action === "cancel") return { ...base, state: "TASK_STATE_CANCELED" };
  if (p.action === "get") return { ...base, state: "RETRY_ALLOWED", reason: "模擬送出逾時，查無已執行工作，可安全續送" };
  if (refusal) return { ...base, state: "TASK_STATE_REJECTED", message: refusal, downstream: [] };
  if (!area) return { ...base, state: "TASK_STATE_INPUT_REQUIRED", missing: ["area"], message: "想查詢哪個地區的房價指數？", options: regions, downstream: [] };
  const values = samples[area];
  const rate = Number(((values[4] / values[0] - 1) * 100).toFixed(1));
  const data = values.map((value, i) => ({ year: 2021 + i, value }));
  const policy = intent === "policy";
  const id = "DEMO-" + (regions.indexOf(area) + 1);
  const first = { source_id: id + "-IDX", record_ref: "fake_data/indices/" + id + "#2021-2025", data_period: PERIOD, title: area + "住宅指數年表", excerpt: data.map((r) => r.year + " 年 " + r.value.toFixed(1) + " 點").join("、") + "。", subtask_id: p.task_id + "-A2" };
  const policySource = { source_id: id + "-POL", record_ref: "fake_data/policy/" + id + "#event-01", data_period: "2023", title: "購屋補助情境（虛構）", excerpt: "範例事件：2023 年提供首購利息補助。事件與指數變動同期，無法由時序推論因果。", subtask_id: p.task_id + "-A3" };
  const citations = [first, ...policy ? [policySource] : []];
  const report = area + "房價指數從 2021 年的 " + values[0].toFixed(1) + " 點升至 2025 年的 " + values[4].toFixed(1) + " 點，累計上升 " + rate + "%。";
  const claims = [{ text: report, source_id: first.source_id }, ...policy ? [{ text: "模擬期間有首購利息補助。僅憑這組數據，無法判定政策造成房價變化。", source_id: policySource.source_id }] : []];
  const jobs = [{ agent: "Agent 2", subtask_id: first.subtask_id, depends_on: [], work: "取得年度指數" }];
  if (policy) jobs.push({ agent: "Agent 3", subtask_id: policySource.subtask_id, depends_on: [], work: "平行查找政策示例" });
  jobs.push({ agent: "Agent 4", subtask_id: p.task_id + "-A4", depends_on: [first.subtask_id], work: "計算跨期變化" });
  const initialClaims = policy ? [claims[0], { ...claims[1], source_id: "" }] : claims;
  const missing = initialClaims.some((c) => !citations.some((s) => s.source_id === c.source_id));
  if (missing) jobs.push({ agent: "Agent 3", subtask_id: p.task_id + "-A3-R1", depends_on: [policySource.subtask_id], work: "補找缺漏的政策來源" });
  jobs.push({ agent: "Agent 5", subtask_id: p.task_id + "-A5", depends_on: jobs.map((j) => j.subtask_id), work: "逐句核對引文" });
  return { ...base, state: "TASK_STATE_COMPLETED", data_period: PERIOD, metric: METRIC, area, data, rate, report: claims.map((c) => c.text).join(""), claims, citations, jobs, rechecks: missing ? 1 : 0 };
} };

// server/mcp.ts
var info = { S1: ["get_preferences"], S2: ["check_sensitive_data", "verify_citations"], S3: ["get_entitlements"], S4: ["get_usage_stats", "propose_plan"], S5: ["get_audit_events"], observer: ["demo_capabilities", "task_status"] };
var labels = { get_preferences: "讀取顯示偏好", check_sensitive_data: "檢查敏感內容", verify_citations: "比對論點與來源", get_entitlements: "核對方案權益", get_usage_stats: "彙整會員用量", propose_plan: "提出方案申請", get_audit_events: "讀取事件統計", demo_capabilities: "列出展示支援的流程", task_status: "依任務編號讀取狀態與額度處理結果" };
var fields = { task_status: { task_id: { type: "string", maxLength: 40 } }, propose_plan: { target: { type: "string", enum: ["research"] } }, check_sensitive_data: { sensitive: { type: "boolean" } }, verify_citations: { claims: { type: "array" }, sources: { type: "array" } } };
var allowed = (actor) => info[actor];
var rules = Object.fromEntries(Object.entries(info).filter(([k]) => k !== "observer").map(([k, v]) => [k, v.map((n) => ({ name: n, label: labels[n] }))]));
var error = (id, code2, message) => ({ jsonrpc: "2.0", id, error: { code: code2, message } });
async function rpc(actor, request, ctx, lookup) {
  const id = request?.id ?? null;
  if (request?.jsonrpc !== "2.0" || typeof request?.method !== "string") return error(id, -32600, "Invalid Request");
  const wrap = (result) => ({ jsonrpc: "2.0", id, result });
  if (request.method === "server/discover") return wrap({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
  if (request.method === "initialize") return wrap({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "realty-g13", version: "1.0.0" } });
  if (request.method === "notifications/initialized") return null;
  if (request.method === "ping") return wrap({});
  if (request.method === "tools/list") return wrap({ tools: allowed(actor).map((name2) => ({ name: name2, description: labels[name2], inputSchema: { type: "object", properties: fields[name2] || {}, required: Object.keys(fields[name2] || {}), additionalProperties: false }, annotations: { readOnlyHint: true } })) });
  if (request.method !== "tools/call") return error(id, -32601, "Method not found");
  const name = request.params?.name, args = request.params?.arguments ?? {};
  if (!allowed(actor).includes(name)) return wrap({ isError: true, content: [{ type: "text", text: "ACL_DENIED · 此身分沒有這項工具的權限，未存取或變更任何資料。" }] });
  const props = fields[name] || {};
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some((k) => !Object.hasOwn(props, k)) || Object.keys(props).some((k) => !(k in args))) return error(id, -32602, "Invalid parameters");
  let data;
  switch (name) {
    case "demo_capabilities": data = { mode: "simulation", examples: ["Q2", "Q5", "Q7"], methods: ["task_status"], access: "read-only" }; break;
    case "task_status":
      if (typeof args.task_id !== "string" || !/^T-[A-F0-9]{10}$/.test(args.task_id)) return error(id, -32602, "請提供正確的 task_id");
      data = await lookup?.(args.task_id) ?? { found: false }; break;
    case "get_preferences": data = { preference: ctx.profile.preference }; break;
    case "get_entitlements": data = { plan: ctx.profile.plan, can_export: !!ctx.profile.exportable, available: ctx.profile.available }; break;
    case "get_usage_stats": data = { quota: ctx.profile.quota, used: ctx.profile.used, reserved: ctx.profile.held }; break;
    case "get_audit_events": data = ctx.counts ?? { task_id: ctx.task?.task_id, state: ctx.task?.state }; break;
    case "propose_plan":
      if (args.target !== "research") return error(id, -32602, "Invalid target");
      data = { target: args.target, requires_human: true }; break;
    case "check_sensitive_data": data = { flagged: args.sensitive === true }; break;
    case "verify_citations": data = { matched: args.claims.length > 0 && args.claims.every((c) => args.sources.includes(c)) }; break;
  }
  return wrap({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: false });
}
async function transport(actor, name, args, context) {
  const request = { jsonrpc: "2.0", id: crypto.randomUUID().slice(0, 8), method: "tools/call", params: { name, arguments: args } };
  const start = performance.now();
  const response = await rpc(actor, JSON.parse(JSON.stringify(request)), context);
  return { request, response, elapsed_ms: Math.round((performance.now() - start) * 100) / 100 };
}

// server/llm.ts
var INTENT_FROM_LLM = {
  price_trend: "trend", trend: "trend",
  policy_analysis: "policy", policy: "policy",
  price_forecast: "forecast", forecast: "forecast",
  multi_step: "complex", complex: "complex",
  other_period: "period", period: "period",
  out_of_scope: "unsupported", unsupported: "unsupported"
};
var INTENT_TO_LLM = {
  trend: "price_trend",
  policy: "policy_analysis",
  forecast: "price_forecast",
  complex: "multi_step",
  period: "other_period",
  unsupported: "out_of_scope"
};
var HARD_UNSUPPORTED_METRICS = /單價|成交量|租金|每坪|房貸/;

function redactForLLM(text) {
  return String(text || "")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]")
    .replace(/\b09\d{2}[-\s]?\d{3}[-\s]?\d{3}\b/g, "[REDACTED_PHONE]")
    .replace(/\b0\d[-\s]?\d{3,4}[-\s]?\d{4}\b/g, "[REDACTED_PHONE]")
    .replace(/\b[A-Za-z][12]\d{8}\b/g, "[REDACTED_ID]")
    .replace(/(我是|我叫|本人是)\s*[\u4e00-\u9fff]{2,4}/g, "$1[REDACTED_USER]")
    .trim();
}

function normalizeRegion(value) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/臺/g, "台").trim();
  if (!cleaned) return null;
  for (const r of regions) {
    if (cleaned === r || cleaned.includes(r.slice(0, -1))) return r;
  }
  return null;
}

function validateLLMUrl(rawUrl) {
  const endpoint = new URL(String(rawUrl || "").trim());
  const isLoopback = endpoint.hostname === "127.0.0.1" || endpoint.hostname === "localhost";
  const protocolOk = endpoint.protocol === "https:" || (endpoint.protocol === "http:" && isLoopback);
  if (!protocolOk || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error("Invalid LLM endpoint URL (require https:// or local loopback http://127.0.0.1)");
  }
  return endpoint;
}

function endpointPath(base, suffix) {
  return base.toString().replace(/\/+$/, "") + suffix;
}

function parseSingleLLMItem(obj) {
  const rawIntent = typeof obj.intent === "string" ? obj.intent.trim() : "";
  let intent = INTENT_FROM_LLM[rawIntent];
  if (!intent) return null;
  const area = normalizeRegion(obj.region);
  if (typeof obj.region === "string" && obj.region.trim() && !area) {
    if (intent === "trend" || intent === "policy") intent = "unsupported";
  }
  const period = typeof obj.period === "string" ? obj.period.trim().slice(0, 24) : null;
  const metric = typeof obj.metric === "string" ? obj.metric.trim().slice(0, 24) : null;
  if (period === "other" && (intent === "trend" || intent === "policy")) intent = "period";
  if (metric === "other" && (intent === "trend" || intent === "policy")) intent = "unsupported";
  return { area, intent, period, metric };
}

function toSubStructured(q, periodHint, metricHint) {
  const ok = !q.sensitive && (q.intent === "trend" || q.intent === "policy");
  return {
    intent: INTENT_TO_LLM[q.intent],
    region: q.area,
    period: ok ? periodHint || "近五年" : periodHint ?? null,
    metric: ok ? METRIC : metricHint ?? null,
    missing_fields: ok && !q.area ? ["region"] : []
  };
}

function mergeRuleAndLLM(rawQuestion, ruleInput, payload, elapsedMs) {
  const ruleSpecs = Array.isArray(ruleInput) ? ruleInput : [ruleInput];
  const firstRule = ruleSpecs[0];
  if (!firstRule || ruleSpecs.some((r) => r.sensitive)) {
    const blocked = ruleSpecs.find((r) => r.sensitive) || firstRule;
    return {
      area: blocked?.area ?? null,
      intent: blocked?.intent ?? "trend",
      sensitive: true,
      queries: [{ area: blocked?.area ?? null, intent: blocked?.intent ?? "trend", sensitive: true }],
      mode: "rule",
      model: "deterministic-guard",
      elapsed_ms: 0
    };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const topParsed = parseSingleLLMItem(payload);
  if (!topParsed) return null;
  const sensitive = payload.sensitive === true;
  const model = typeof payload.model === "string" && payload.model.trim() ? payload.model.trim().slice(0, 80) : "colab-qwen2.5-3b";
  const reason = typeof payload.reason === "string" && payload.reason.trim() ? redactForLLM(payload.reason).slice(0, 120) : null;
  if (sensitive) {
    const blockedSpec = { area: firstRule.area ?? topParsed.area, intent: "unsupported", sensitive: true };
    return {
      area: blockedSpec.area,
      intent: blockedSpec.intent,
      sensitive: true,
      queries: [blockedSpec],
      mode: "llm",
      model,
      elapsed_ms: elapsedMs,
      structured: { ...toSubStructured(blockedSpec), sensitive: true, followup_question: null, reason },
      followup_question: null
    };
  }
  const rawSubList = Array.isArray(payload.queries) && payload.queries.length > 0 ? payload.queries.slice(0, MAX_MULTI_QUERIES) : [payload];
  const parsedLLM = rawSubList
    .map((item) => item && typeof item === "object" && !Array.isArray(item) ? parseSingleLLMItem(item) : null)
    .filter((x) => x !== null);
  if (!parsedLLM.length) return null;
  const normalizedFull = rawQuestion.replace(/臺/g, "台").replace(/\s/g, "");
  let mergedSpecs = [];
  if (ruleSpecs.length === 1 && parsedLLM.length === 1) {
    const lp = parsedLLM[0];
    let finalIntent = lp.intent;
    if (firstRule.intent === "forecast" || firstRule.intent === "complex" || firstRule.intent === "period") {
      finalIntent = firstRule.intent;
    } else if (firstRule.intent === "unsupported" && HARD_UNSUPPORTED_METRICS.test(normalizedFull)) {
      finalIntent = "unsupported";
    } else if (firstRule.intent === "policy" && lp.intent === "trend") {
      finalIntent = "policy";
    }
    mergedSpecs = [{ area: firstRule.area ?? lp.area, intent: finalIntent, sensitive: false }];
  } else {
    const llmCandidates = parsedLLM
      .filter((lp) => !(lp.intent === "complex" && ruleSpecs.some((r) => r.intent === "trend" || r.intent === "policy")))
      .map((lp) => ({ area: lp.area, intent: lp.intent, sensitive: false }));
    for (const rs of ruleSpecs) {
      const rsText = (rs.text || rawQuestion).replace(/臺/g, "台").replace(/\s/g, "");
      const isHardRefusal = rs.intent === "forecast" || rs.intent === "period" || (rs.intent === "unsupported" && HARD_UNSUPPORTED_METRICS.test(rsText));
      if (isHardRefusal) {
        const relaxedIdx = llmCandidates.findIndex(
          (c) => c.area === rs.area && (c.intent === "trend" || c.intent === "policy") && !ruleSpecs.some((o) => o.area === rs.area && (o.intent === "trend" || o.intent === "policy"))
        );
        if (relaxedIdx >= 0) llmCandidates[relaxedIdx].intent = rs.intent;
        else if (!llmCandidates.some((c) => c.area === rs.area && c.intent === rs.intent)) {
          llmCandidates.push({ area: rs.area, intent: rs.intent, sensitive: false });
        }
      } else if (rs.intent === "trend" || rs.intent === "policy") {
        const match = llmCandidates.find((c) => c.area === rs.area && (c.intent === "trend" || c.intent === "policy"));
        if (match) {
          if (rs.intent === "policy" && match.intent === "trend") match.intent = "policy";
        } else if (!llmCandidates.some((c) => c.area === rs.area)) {
          llmCandidates.push({ area: rs.area, intent: rs.intent, sensitive: false });
        }
      }
    }
    mergedSpecs = dedupeQueries(llmCandidates.length ? llmCandidates : ruleSpecs);
  }
  const primary = mergedSpecs[0];
  const needsRegion = (primary.intent === "trend" || primary.intent === "policy") && !primary.area;
  const followup = needsRegion && typeof payload.followup_question === "string" && payload.followup_question.trim() ? redactForLLM(payload.followup_question).slice(0, 80) : null;
  const structuredQueries = mergedSpecs.map((q, idx) => toSubStructured(q, parsedLLM[idx]?.period ?? topParsed.period, parsedLLM[idx]?.metric ?? topParsed.metric));
  const structured = {
    ...structuredQueries[0],
    sensitive: false,
    followup_question: followup,
    reason,
    ...(structuredQueries.length > 1 ? { queries: structuredQueries } : {})
  };
  return {
    area: primary.area,
    intent: primary.intent,
    sensitive: false,
    queries: mergedSpecs,
    mode: "llm",
    model,
    elapsed_ms: elapsedMs,
    structured,
    followup_question: followup
  };
}

function createLocalS1Advisor(suggest) {
  return {
    label: "S1 小模型＋規則",
    async analyze(rawQuestion, ruleSpecs) {
      const started = performance.now();
      let upgraded = false;
      const resolved = dedupeQueries(ruleSpecs.map((spec) => {
        let intent = spec.intent;
        const sampleText = spec.text || rawQuestion;
        if (!spec.sensitive && spec.intent === "trend" && sampleText.length <= 210) {
          if (suggest(sampleText) === "policy") {
            intent = "policy";
            upgraded = true;
          }
        }
        return { ...spec, intent };
      }));
      const primary = resolved[0];
      const elapsed = Math.round((performance.now() - started) * 100) / 100;
      const structuredQueries = resolved.map((q) => toSubStructured(q, PERIOD, METRIC));
      return {
        area: primary.area,
        intent: primary.intent,
        sensitive: primary.sensitive,
        queries: resolved,
        mode: "local_nb",
        model: "char-nb-v1",
        elapsed_ms: elapsed,
        structured: {
          ...structuredQueries[0],
          sensitive: primary.sensitive,
          followup_question: null,
          reason: upgraded ? "字元樸素貝氏分類建議轉為政策查詢" : "維持確定性規則結果",
          ...(structuredQueries.length > 1 ? { queries: structuredQueries } : {})
        }
      };
    }
  };
}

function createLLMClient(options) {
  const baseUrl = validateLLMUrl(options.url);
  const token = (options.token || "").trim();
  const timeoutMs = Math.max(1e3, Math.min(3e4, Number(options.timeoutMs || 1e4)));
  const send = options.fetchImpl || fetch;
  const fallback = options.fallback || null;
  const headers = () => ({
    "Content-Type": "application/json",
    ...(token ? { Authorization: "Bearer " + token } : {})
  });
  async function health(probeTimeoutMs = 3500) {
    try {
      const res = await send(endpointPath(baseUrl, "/health"), {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(probeTimeoutMs)
      });
      if (!res.ok) return { ok: false, reason: "HTTP_" + res.status };
      const text = await res.text();
      if (text.length > 4096) return { ok: false, reason: "RESPONSE_TOO_LARGE" };
      return { ok: true, ...JSON.parse(text) };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.name + ": " + e.message.slice(0, 100) : "UNREACHABLE" };
    }
  }
  async function assist(actor, context) {
    try {
      const res = await send(endpointPath(baseUrl, "/v1/agent/assist"), {
        method: "POST",
        redirect: "error",
        headers: headers(),
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ actor, context })
      });
      if (!res.ok) return { ok: false, reason: "HTTP_" + res.status };
      const text = await res.text();
      if (text.length > 8192) return { ok: false, reason: "RESPONSE_TOO_LARGE" };
      return { ok: true, data: JSON.parse(text) };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.name + ": " + e.message.slice(0, 100) : "UNREACHABLE" };
    }
  }
  return {
    label: fallback ? "S1 雲端 LLM＋本地小模型＋規則" : "S1 雲端 LLM（Qwen 2.5 3B）＋規則",
    endpoint: baseUrl.origin,
    health,
    assist,
    async analyze(rawQuestion, ruleSpecs) {
      const primary = ruleSpecs[0];
      if (ruleSpecs.some((r) => r.sensitive)) {
        return { area: primary.area, intent: primary.intent, sensitive: true, queries: [primary], mode: "rule", model: "deterministic-guard", elapsed_ms: 0 };
      }
      const started = performance.now();
      let fallbackReason = "";
      try {
        const redacted = redactForLLM(rawQuestion);
        const res = await send(endpointPath(baseUrl, "/v1/s1/parse"), {
          method: "POST",
          redirect: "error",
          headers: headers(),
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({ question: redacted })
        });
        if (!res.ok) {
          fallbackReason = "LLM_HTTP_" + res.status;
        } else {
          const text = await res.text();
          if (text.length > 8192) {
            fallbackReason = "LLM_RESPONSE_TOO_LARGE";
          } else {
            const parsed = JSON.parse(text);
            const elapsed2 = Math.round((performance.now() - started) * 100) / 100;
            const merged = mergeRuleAndLLM(rawQuestion, ruleSpecs, parsed, elapsed2);
            if (merged) return merged;
            fallbackReason = "LLM_INVALID_SCHEMA";
          }
        }
      } catch (e) {
        fallbackReason = e instanceof Error ? e.name : "LLM_UNREACHABLE";
      }
      const elapsed = Math.round((performance.now() - started) * 100) / 100;
      if (fallback) {
        const fb = await fallback.analyze(rawQuestion, ruleSpecs);
        return { ...fb, elapsed_ms: elapsed, fallback_reason: fallbackReason };
      }
      return {
        area: primary.area,
        intent: primary.intent,
        sensitive: primary.sensitive,
        queries: ruleSpecs,
        mode: "rule_fallback",
        model: "deterministic-rule",
        elapsed_ms: elapsed,
        fallback_reason: fallbackReason
      };
    }
  };
}

// server/lab.ts
var WAIT = "TASK_STATE_INPUT_REQUIRED";
var TIME = "TIMED_OUT";
var DONE = "TASK_STATE_COMPLETED";
var CANCELED = "TASK_STATE_CANCELED";
var NO = "TASK_STATE_REJECTED";
var code = (prefix) => prefix + "-" + crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
var LabError = class extends Error {};
function requireTrue(x, m) { if (!x) throw new LabError(m); }
var profileSQL = `SELECT m.*,p.title,p.quota,p.exportable,
 (SELECT count(*) FROM quota_ledger q WHERE q.member_id=m.id AND q.status='charged') AS used,
 (SELECT count(*) FROM quota_ledger q WHERE q.member_id=m.id AND q.status='held') AS held
 FROM members m JOIN plans p ON p.code=m.plan`;
var byId = `SELECT t.*,q.status AS balance FROM tasks t LEFT JOIN quota_ledger q ON t.task_id=q.task_id`;
var plans = [["free", "免費會員", 10, 0], ["plus", "收費會員", 30, 1], ["research", "研究會員", 50, 1]];
var defaults = [["M-013", "林予安", "free"], ["M-021", "許子晴", "plus"], ["M-034", "周子維", "research"]];

async function run(db, input, staffToken = "", partner = mock11, llm) {
  const now = Date.now();
  const sql = (s, ...args) => args.length ? db.prepare(s).bind(...args) : db.prepare(s);
  const one = async (s, ...args) => sql(s, ...args).first();
  const rows = async (s, ...args) => (await sql(s, ...args).all()).results;
  const guard = (s, ...a) => sql("INSERT OR REPLACE INTO write_guard(key,ok) VALUES (1, CASE WHEN (" + s + ") THEN 1 ELSE 0 END)", ...a);
  const commit = async (statements) => {
    try { await db.batch(statements); }
    catch (e) {
      if (/precondition|constraint failed|UNIQUE constraint/i.test(String(e))) throw new LabError("資料已更新，請重新整理確認最新狀態。");
      throw e;
    }
  };
  const action = String(input.action || "view");
  if (!await one("SELECT id FROM members WHERE id='M-013'")) {
    await commit([...plans.map((p) => sql("INSERT OR IGNORE INTO plans(code,title,quota,exportable) VALUES (?,?,?,?)", ...p)), ...defaults.map((m) => sql("INSERT OR IGNORE INTO members(id,alias,plan,preference,status,created) VALUES (?,?,?,? ,?,?)", ...m, "趨勢圖", "active", now))]);
  }
  const mid = String(input.member || "M-013");
  const get = async () => {
    const m = await one(profileSQL + " WHERE m.id=?", mid);
    requireTrue(m, "查無此展示會員");
    m.available = m.quota - m.used - m.held;
    return m;
  };
  const expired = await rows("SELECT task_id,member_id FROM tasks WHERE state IN (?,?) AND changed<? LIMIT 25", WAIT, TIME, now - 18e5);
  for (const old of expired) {
    try {
      await commit([
        guard("EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND state IN (?,?) AND changed<?)", old.task_id, WAIT, TIME, now - 18e5),
        sql("UPDATE tasks SET state='EXPIRED',revision=revision+1,changed=? WHERE task_id=?", now, old.task_id),
        sql("UPDATE quota_ledger SET status='released',at=? WHERE task_id=? AND status='held'", now, old.task_id),
        sql("INSERT INTO events(task_id,member_id,channel,actor,title,payload,at) VALUES(?,?,'ledger','後端','超過 30 分鐘，釋放預留額度','{}',?)", old.task_id, old.member_id, now)
      ]);
    } catch (e) { if (!(e instanceof LabError)) throw e; }
  }
  let member = await get();
  let isStaff = !!(staffToken && await one("SELECT token FROM staff_sessions WHERE token=? AND expires>?", staffToken, now));
  let key = String(input.task || "");
  const taskByKey = () => one(byId + " WHERE t.member_id=? AND t.task_id=?", mid, key);
  let task = key ? await taskByKey() : null;
  if (key && !task) throw new LabError("任務不存在，或不屬於此會員。");
  let message = "", newToken = "", rpcLog = null, batchResults = [];
  const records = [];
  const log = (ch, actor, title, payload = {}, tid = key || null, memberId = mid) => records.push(sql("INSERT INTO events(task_id,member_id,channel,actor,title,payload,at) VALUES (?,?,?,?,?,?,?)", tid, memberId, ch, actor, title, JSON.stringify(payload), now));
  const call = async (actor, name, args = {}, title, counts) => {
    const result = await transport(actor, name, args, { profile: member, task, counts });
    const denied = result.response.result?.isError || result.response.error;
    log("MCP", actor, denied ? "拒絕越權呼叫" : title || name, result);
    rpcLog = result;
    return result.response.result?.structuredContent;
  };
  if (action === "staffIn") {
    newToken = crypto.randomUUID();
    await commit([sql("DELETE FROM staff_sessions WHERE expires<=?", now), sql("INSERT INTO staff_sessions(token,expires) VALUES(?,?)", newToken, now + 18e5)]);
    isStaff = true;
  } else if (action === "staffOut") {
    await commit([sql("DELETE FROM staff_sessions WHERE token=?", staffToken)]);
    isStaff = false;
  } else if (action === "preference") {
    requireTrue(["趨勢圖", "數據表"].includes(input.value), "偏好格式無效");
    log("member", "會員", "更新顯示偏好", { value: input.value }, null);
    await commit([sql("UPDATE members SET preference=? WHERE id=?", input.value, mid), ...records]);
    message = "已更新顯示偏好";
  } else if (action === "apply") {
    requireTrue(member.plan !== "research", "已是研究會員");
    key = "";
    await call("S4", "propose_plan", { target: "research" }, "送出研究方案申請");
    const id = code("R");
    log("review", "S4", "等待員工人工核准", { request_id: id, requested: "research" });
    await commit([guard("NOT EXISTS(SELECT 1 FROM plan_requests WHERE member_id=? AND status='pending') AND EXISTS(SELECT 1 FROM members WHERE id=? AND plan!='research')", mid, mid), sql("INSERT INTO plan_requests(id,member_id,target,status,at) VALUES(?,?,'research','pending',?)", id, mid, now), ...records]);
    message = "已送交員工審核，核准前維持原方案";
  } else if (action === "review") {
    requireTrue(isStaff, "請先進入示範員工身分");
    const r = await one("SELECT * FROM plan_requests WHERE id=? AND status='pending'", String(input.id));
    requireTrue(r, "申請已處理或不存在");
    const decision = input.decision;
    requireTrue(["approved", "declined"].includes(decision), "審核決策無效");
    const yes = decision === "approved";
    log("review", "員工 E-001", yes ? "核准研究會員" : "退回研究申請", { request_id: r.id, decision, reason: yes ? "資格確認完成" : "研究用途須補件" }, null, r.member_id);
    await commit([guard("EXISTS(SELECT 1 FROM plan_requests WHERE id=? AND status='pending')", r.id), sql("UPDATE plan_requests SET status=? WHERE id=?", decision, r.id), ...yes ? [sql("UPDATE members SET plan='research' WHERE id=?", r.member_id)] : [], ...records]);
    message = yes ? "核准完成，後端已更新會員方案" : "已退回申請，保留原方案";
  } else if (action === "tool") {
    const a = input.actor;
    requireTrue(["S1", "S2", "S3", "S4", "S5"].includes(a), "未授權的角色");
    const name = String(input.name);
    requireTrue(["get_preferences", "get_usage_stats", "get_entitlements", "get_audit_events", "check_sensitive_data", "verify_citations", "write_knowledge", "set_quota", "propose_plan", "read_database"].includes(name), "不支援的示範");
    const counts = a === "S5" ? await one("SELECT count(*) AS events, COALESCE(sum(CASE WHEN payload LIKE ? THEN 1 ELSE 0 END),0) AS blocked FROM events WHERE member_id=?", "%ACL_DENIED%", mid) : void 0;
    await call(a, name, name === "check_sensitive_data" ? { sensitive: true } : name === "verify_citations" ? { claims: ["IDX"], sources: ["IDX"] } : name === "propose_plan" ? { target: "research" } : {}, "工具測試 · " + name, counts);
    await commit(records);
    message = rpcLog.response.result?.isError ? "權限不足，後端已拒絕並記錄" : "工具執行完成";
  } else if (["start", "resume", "retry", "cancel", "verify", "fail"].includes(action)) {
    const start = action === "start";
    if (start) {
      requireTrue(typeof input.nonce === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(input.nonce), "缺少請求識別碼");
      const duplicate = await one("SELECT task_id FROM tasks WHERE nonce=? AND member_id=?", input.nonce, mid);
      if (duplicate) return run(db, { action: "view", member: mid, task: duplicate.task_id }, staffToken, partner);
    } else requireTrue(task, "請指定要接續的任務");
    if (!start && (![WAIT, TIME].includes(task.state) || action === "verify")) {
      log("status", "S3", "查回原任務，未重新派工", { task_id: key, trace_id: task.trace_id, state: task.state, charged: task.balance === "charged" ? 1 : 0 });
      await commit(records);
      message = "已查回原任務，沒有再次扣額";
    } else {
      const raw = String(input.question || "").trim();
      if (start) requireTrue(raw.length > 0 && raw.length <= 220, "請輸入 1 至 220 字的問題");
      const baseSpecs = start ? parseQueries(raw) : [{ area: task.area, intent: task.kind, sensitive: false }];
      let specs = baseSpecs;
      let s1Meta = null;
      if (start && llm && !baseSpecs.some((s) => s.sensitive)) {
        s1Meta = await llm.analyze(raw, baseSpecs);
        specs = s1Meta.queries?.length ? s1Meta.queries : baseSpecs;
      }
      const isMulti = start && specs.length > 1 && !specs.some((s) => s.sensitive);
      if (isMulti) {
        const compliantNeed = Math.max(1, specs.filter((s) => s.intent === "trend" || s.intent === "policy").length);
        requireTrue(member.available >= compliantNeed, "可用額度不足：本次包含 " + compliantNeed + " 筆合規查詢，目前僅剩 " + member.available + " 次可用額度，請減少問題數或先取消暫停中的任務。");
      }
      const executeSpecs = isMulti ? specs : [specs[0]];
      for (let idx = 0; idx < executeSpecs.length; idx++) {
        const spec = executeSpecs[idx];
        const intent = start ? spec.intent : task.kind;
        let area = start ? spec.area : task.area;
        if (action === "resume") {
          requireTrue(task.state === WAIT && regions.includes(input.area), "請選擇一個有效的地區");
          area = input.area;
        }
        if (action === "retry") requireTrue(task.state === TIME, "目前沒有逾時任務");
        if (!start && action !== "cancel" && action !== "fail") requireTrue(task.balance === "held", "原保留額度已失效");
        const subNonce = start ? idx === 0 ? input.nonce : String(input.nonce).slice(0, 58) + "-q" + (idx + 1) : "";
        if (start) key = code("T");
        const trace = start ? code("TR") : task.trace_id;
        const canonical = spec.sensitive ? "涉及敏感資料的查詢（已隱藏）" : intent === "forecast" ? (area || "") + "明年房價會漲嗎？" : intent === "complex" ? "多段相依的比較問題" : intent === "unsupported" ? "超出示範範圍的問題" : intent === "period" ? "指定其他期間的房價指數" : (area || "") + "近五年的房價指數怎麼變？" + (intent === "policy" ? "期間有哪些政策？" : "");
        const question = start ? canonical : task.question;
        const plan = start ? member.plan : task.plan;
        const packet = { task_id: key, trace_id: trace, action: start ? "send" : action === "resume" ? "continue" : action === "cancel" ? "cancel" : "retry", input: { area, intent, metric: METRIC, data_period: PERIOD }, output: plan === "free" ? "summary" : "report" };
        let state = "", report = null;
        if (start) {
          await call("S1", "get_preferences", {}, "讀取會員偏好");
          if (isMulti) log("status", "S1", "一句多題拆解（第 " + (idx + 1) + " / " + executeSpecs.length + " 筆）", { batch_index: idx + 1, batch_total: executeSpecs.length, area, intent });
          if (s1Meta) {
            log("LLM", "S1", s1Meta.mode === "llm" ? "S1 雲端 LLM 語意解析" : s1Meta.mode === "local_nb" ? "S1 本地小模型分類" : "S1 雲端不可用，退回規則模式", { mode: s1Meta.mode, model: s1Meta.model, elapsed_ms: s1Meta.elapsed_ms, structured: s1Meta.structured ?? null, resolved: { area: spec.area, intent: spec.intent, sensitive: spec.sensitive }, ...(isMulti ? { batch_index: idx + 1, batch_total: executeSpecs.length } : {}), ...(s1Meta.fallback_reason ? { fallback_reason: s1Meta.fallback_reason } : {}) });
          }
          const scan = await call("S2", "check_sensitive_data", { sensitive: spec.sensitive }, "檢查敏感資料");
          if (scan.flagged) {
            state = "BLOCKED";
            report = { message: "S2 標記敏感內容，後端已攔截。請改查區域統計。" };
          } else {
            const rights = await call("S3", "get_entitlements", {}, "讀取可用額度與權益");
            requireTrue(rights.available > 0, "可用額度不足，請先取消暫停中的任務或切換展示會員。");
            log("ledger", "後端", "預留 1 次額度", { task_id: key, reserved: 1 });
          }
        }
        const reserve = async (initial, details) => {
          const blocked = initial === "BLOCKED";
          await commit([
            ...blocked ? [] : [guard("EXISTS(SELECT 1 FROM members m JOIN plans p ON p.code=m.plan WHERE m.id=? AND m.plan=? AND m.status='active' AND p.quota>(SELECT count(*) FROM quota_ledger WHERE member_id=m.id AND status IN ('held','charged')))", mid, member.plan)],
            sql("INSERT INTO tasks(task_id,trace_id,member_id,nonce,question,state,area,kind,plan,report,created,changed,revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)", key, trace, mid, subNonce, question, initial, area, intent, plan, JSON.stringify(details), now, now),
            sql("INSERT INTO quota_ledger(task_id,member_id,status,at) VALUES(?,?,?,?)", key, mid, blocked ? "released" : "held", now),
            ...records
          ]);
          records.length = 0;
        };
        if (start && !state) {
          try { await reserve(TIME, { message: "先前查詢尚未取得回應，請先查原任務。" }); }
          catch (e) {
            if (e instanceof LabError) {
              const repeat = await one("SELECT task_id FROM tasks WHERE nonce=? AND member_id=?", subNonce, mid);
              if (repeat) return run(db, { action: "view", member: mid, task: repeat.task_id }, staffToken, partner);
            }
            throw e;
          }
        }
        if (!state) {
          try {
            if (action === "retry") {
              const check = { ...packet, action: "get" };
              const last = await partner.dispatch(check);
              log("A2A", "S3", "先查原任務狀態", { request: check, response: last });
              requireTrue(last.task_id === key && last.trace_id === trace, "任務編號不符，重試已停止");
              if (last.state === "TASK_STATE_WORKING") {
                log("status", "S3", "原任務仍執行中，僅查詢狀態，不重送", { task_id: key, state: last.state });
                await commit(records);
                const pending = await run(db, { action: "view", member: mid, task: key }, staffToken, partner);
                return { ...pending, message: "原任務仍在執行中，請稍後重查。" };
              }
              if (last.state !== "RETRY_ALLOWED") report = last;
            }
            if (action === "fail") {
              state = "TASK_STATE_FAILED";
              report = { message: "模擬第 11 組服務失敗，已釋放額度。" };
              log("A2A", "S3", "模擬服務失敗", { task_id: key, trace_id: trace, state });
            } else if (start && input.timeout) {
              state = TIME;
              report = { message: "模擬等待逾時。可查詢原任務再重試，或取消並釋放額度。" };
              log("A2A", "S3", "模擬回應逾時，保留原任務", { request: packet, response: { state: TIME, simulated: true } });
            } else {
              if (!report) {
                log("A2A", "S3", action === "cancel" ? "取消原任務" : action === "resume" ? "沿用原編號補充地區" : action === "retry" ? "沿用原編號重試" : "送出白名單欄位", { request: packet });
                report = await partner.dispatch(packet);
              }
              requireTrue(report.task_id === key && report.trace_id === trace, "回應識別碼不符，已停止處理");
              state = report.state;
              requireTrue([WAIT, DONE, NO, CANCELED].includes(state), "不支援的任務狀態");
              if (state !== DONE) log("A2A", "第 11 組", state === WAIT ? "退回追問地區" : state === NO ? "超出範圍，未派送下游" : "確認取消", { response: report });
              if (state === WAIT) {
                if (s1Meta?.followup_question) report = { ...report, followup_question: s1Meta.followup_question };
                log("status", "S1", "儲存進度，等待會員補件", { state, missing: ["area"] });
              }
              if (state === DONE) {
                if (report.rechecks) log("status", "第 11 組", "Agent 5 退回缺漏來源，重查一次", { rechecks: 1 });
                const verified = await call("S2", "verify_citations", { claims: report.claims.map((c) => c.source_id), sources: report.citations.filter((s) => s.record_ref).map((s) => s.source_id) }, "逐句核對回傳來源");
                if (verified?.matched) log("A2A", "第 11 組", "回傳報告及來源", { response: report });
                if (!verified?.matched) {
                  state = "TASK_STATE_FAILED";
                  report = { message: "引用不齊全，後端攔截並退回額度。" };
                }
              }
            }
          } catch (e) {
            state = TIME;
            report = { message: "未能確認第 11 組回應。已保留原任務，請查詢狀態後重試或取消。" };
            log("status", "S3", "未確認回應，保留進度", { task_id: key, trace_id: trace, reason: e instanceof LabError ? e.message : "PARTNER_UNAVAILABLE" });
          }
        }
        const balance = state === DONE ? "charged" : [WAIT, TIME].includes(state) ? "held" : "released";
        log("ledger", "後端", balance === "charged" ? "結算 1 次，放行報告" : balance === "held" ? "保留額度，尚未扣額" : state === "BLOCKED" ? "未派工，未預留額度" : "釋放預留額度", { status: balance, charged: balance === "charged" ? 1 : 0 });
        await call("S5", "get_audit_events", {}, "追蹤任務與額度", { task_id: key, state, balance, staged_events: records.length });
        if (state !== "BLOCKED") {
          const revision = start ? 1 : task.revision;
          await commit([
            guard("EXISTS(SELECT 1 FROM tasks t JOIN quota_ledger q ON q.task_id=t.task_id WHERE t.task_id=? AND t.member_id=? AND t.revision=? AND t.state IN (?,?) AND q.status='held')", key, mid, revision, WAIT, TIME),
            sql("UPDATE tasks SET area=?,state=?,report=?,changed=?,revision=revision+1 WHERE task_id=?", area, state, JSON.stringify(report), Date.now(), key),
            sql("UPDATE quota_ledger SET status=?,at=? WHERE task_id=? AND status=?", balance, Date.now(), key, "held"),
            ...records
          ]);
        } else await reserve("BLOCKED", report);
        records.length = 0;
        if (isMulti) {
          batchResults.push({ task_id: key, trace_id: trace, area, kind: intent, state, balance, question });
          member = await get();
        }
      }
      if (isMulti && batchResults.length > 1) {
        const primaryTask = batchResults.find((b) => b.state === DONE) || batchResults.find((b) => b.state === WAIT || b.state === TIME) || batchResults[0];
        key = primaryTask.task_id;
        const doneItems = batchResults.filter((b) => b.state === DONE);
        const rejItems = batchResults.filter((b) => b.state === NO);
        const waitItems = batchResults.filter((b) => b.state === WAIT || b.state === TIME);
        const parts = [];
        if (doneItems.length) parts.push(doneItems.length + " 筆完成（" + doneItems.map((x) => x.area || "未指定").join("、") + "）");
        if (waitItems.length) parts.push(waitItems.length + " 筆待處理");
        if (rejItems.length) parts.push(rejItems.length + " 筆超出範圍未扣額");
        message = "已拆解為 " + batchResults.length + " 筆子查詢：" + parts.join("，") + "；可從右側「最近任務」或「任務追蹤」切換查看全部報告";
      }
    }
  } else if (action !== "view") throw new LabError("未知操作");
  member = await get();
  const [people, tasks, events, applications] = await Promise.all([
    rows(profileSQL + " ORDER BY m.id"),
    rows(byId + " WHERE t.member_id=? ORDER BY CASE WHEN q.status='held' THEN 0 ELSE 1 END,t.changed DESC LIMIT 60", mid),
    rows("SELECT * FROM events WHERE member_id=? ORDER BY seq DESC LIMIT 100", mid),
    rows("SELECT r.*,m.alias FROM plan_requests r JOIN members m ON r.member_id=m.id " + (isStaff ? "" : " WHERE r.member_id=?") + " ORDER BY r.at DESC LIMIT 50", ...isStaff ? [] : [mid])
  ]);
  const active = key ? await taskByKey() : null;
  const history = active ? await rows("SELECT * FROM events WHERE task_id=? AND member_id=? ORDER BY seq LIMIT 200", key, mid) : [];
  const unpack = (r) => ({ ...r, payload: JSON.parse(r.payload) });
  return { member, people: isStaff ? people : people.map(({ id, alias, title }) => ({ id, alias, title })), tasks: tasks.map(({ nonce, report, ...t }) => t), active: active ? { ...active, nonce: void 0, report: JSON.parse(active.report) } : null, batch: batchResults, history: history.map(unpack), events: events.map(unpack), applications, isStaff, newToken, rules, regions, message, rpcLog };
}

export {
  LabError,
  createLLMClient,
  createLocalS1Advisor,
  dedupeQueries,
  mergeRuleAndLLM,
  parse,
  parseQueries,
  redactForLLM,
  rpc,
  run,
  validateLLMUrl
};
