// server/partner.ts
var regions = ["\u53F0\u5317\u5E02", "\u65B0\u5317\u5E02", "\u6843\u5712\u5E02", "\u53F0\u4E2D\u5E02", "\u53F0\u5357\u5E02", "\u9AD8\u96C4\u5E02"];
var samples = {
  \u53F0\u5317\u5E02: [108.6, 114.2, 119.3, 125.1, 129.7],
  \u65B0\u5317\u5E02: [104.5, 109.2, 115.3, 120.8, 121.5],
  \u6843\u5712\u5E02: [99.1, 103.4, 108.8, 115.6, 116.9],
  \u53F0\u4E2D\u5E02: [102.4, 108.6, 113.3, 116.4, 117.2],
  \u53F0\u5357\u5E02: [106.8, 112.7, 114.8, 120.5, 119.4],
  \u9AD8\u96C4\u5E02: [98.7, 104.5, 111.6, 118.4, 120.1]
};
var PERIOD = "2021\u20132025";
var METRIC = "\u4FE1\u7FA9\u623F\u50F9\u6307\u6578";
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
    const t = s.replace(/臺/g, "\u53F0").replace(/\s/g, "");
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
      } else acc += "\uFF0C" + parts[i];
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
        if (item.text && same.text && same.text !== item.text) same.text += "\uFF1B" + item.text;
        continue;
      }
    }
    if (merged.some((x) => x.area === item.area && x.intent === item.intent)) continue;
    merged.push({ ...item });
  }
  return merged;
}
function parseQueries(q) {
  const full = q.replace(/臺/g, "\u53F0").replace(/\s/g, "");
  const allMatches = regions.filter((r) => full.includes(r.slice(0, -1)));
  if (SENSITIVE_RE.test(full)) return [{ area: allMatches[0] ?? null, intent: "trend", sensitive: true, text: q.trim() }];
  const clauses = splitClauses(q);
  const rawList = [];
  let lastCompliant = null;
  let lastArea = null;
  for (const seg of clauses) {
    const t = seg.replace(/臺/g, "\u53F0").replace(/\s/g, "");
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
        if (item.intent === "unsupported" && item.area && !UNSUPPORTED_METRIC_RE.test((item.text || "").replace(/臺/g, "\u53F0"))) {
          item.intent = firstCompliant.intent;
        }
      }
    }
  }
  const final = dedupeQueries(rawList);
  return final.length ? final : [parse(q)];
}
function parse(q) {
  const t = q.replace(/臺/g, "\u53F0").replace(/\s/g, "");
  const matches = regions.filter((r) => t.includes(r.slice(0, -1)));
  const area = matches[0] ?? null;
  const sensitive = SENSITIVE_RE.test(t);
  const intent = FORECAST_RE.test(t) ? "forecast" : matches.length > 1 || /先.*再|然後|接著/.test(t) ? "complex" : PERIOD_RE.test(t) ? "period" : !HOUSING_RE.test(t) || UNSUPPORTED_METRIC_RE.test(t) ? "unsupported" : POLICY_RE.test(t) ? "policy" : "trend";
  return { area, intent, sensitive };
}
var mock11 = { async dispatch(p) {
  const { area, intent } = p.input;
  const base = { task_id: p.task_id, trace_id: p.trace_id, simulated: true };
  const refusal = { forecast: "\u623F\u50F9\u9810\u6E2C\u8D85\u51FA\u670D\u52D9\u7BC4\u570D\uFF0C\u8ACB\u6539\u554F\u904E\u53BB\u4E94\u5E74\u7684\u8B8A\u5316\u3002", complex: "\u9019\u984C\u6D89\u53CA\u591A\u6BB5\u76F8\u4F9D\u5206\u6790\u6216\u591A\u500B\u5730\u5340\uFF0C\u8ACB\u6539\u554F\u4E00\u500B\u5730\u5340\u7684\u8DA8\u52E2\u3002", unsupported: "\u76EE\u524D\u53EA\u63D0\u4F9B\u516D\u90FD\u7684\u623F\u50F9\u6307\u6578\u8DA8\u52E2\u548C\u540C\u671F\u653F\u7B56\u793A\u4F8B\u3002", period: "\u5C55\u793A\u8CC7\u6599\u53EA\u6DB5\u84CB 2021 \u81F3 2025 \u5E74\uFF0C\u8ACB\u6539\u554F\u8FD1\u4E94\u5E74\u7684\u623F\u50F9\u6307\u6578\u3002" }[intent];
  if (p.action === "cancel") return { ...base, state: "TASK_STATE_CANCELED" };
  if (p.action === "get") return { ...base, state: "RETRY_ALLOWED", reason: "\u6A21\u64EC\u9001\u51FA\u903E\u6642\uFF0C\u67E5\u7121\u5DF2\u57F7\u884C\u5DE5\u4F5C\uFF0C\u53EF\u5B89\u5168\u7E8C\u9001" };
  if (refusal) return { ...base, state: "TASK_STATE_REJECTED", message: refusal, downstream: [] };
  if (!area) return { ...base, state: "TASK_STATE_INPUT_REQUIRED", missing: ["area"], message: "\u60F3\u67E5\u8A62\u54EA\u500B\u5730\u5340\u7684\u623F\u50F9\u6307\u6578\uFF1F", options: regions, downstream: [] };
  const values = samples[area];
  const rate = Number(((values[4] / values[0] - 1) * 100).toFixed(1));
  const data = values.map((value, i) => ({ year: 2021 + i, value }));
  const policy = intent === "policy";
  const id = "DEMO-" + (regions.indexOf(area) + 1);
  const first = { source_id: id + "-IDX", record_ref: "fake_data/indices/" + id + "#2021-2025", data_period: PERIOD, title: area + "\u4F4F\u5B85\u6307\u6578\u5E74\u8868", excerpt: data.map((r) => r.year + " \u5E74 " + r.value.toFixed(1) + " \u9EDE").join("\u3001") + "\u3002", subtask_id: p.task_id + "-A2" };
  const policySource = { source_id: id + "-POL", record_ref: "fake_data/policy/" + id + "#event-01", data_period: "2023", title: "\u8CFC\u5C4B\u88DC\u52A9\u60C5\u5883\uFF08\u865B\u69CB\uFF09", excerpt: "\u7BC4\u4F8B\u4E8B\u4EF6\uFF1A2023 \u5E74\u63D0\u4F9B\u9996\u8CFC\u5229\u606F\u88DC\u52A9\u3002\u4E8B\u4EF6\u8207\u6307\u6578\u8B8A\u52D5\u540C\u671F\uFF0C\u7121\u6CD5\u7531\u6642\u5E8F\u63A8\u8AD6\u56E0\u679C\u3002", subtask_id: p.task_id + "-A3" };
  const citations = [first, ...policy ? [policySource] : []];
  const report = area + "\u623F\u50F9\u6307\u6578\u5F9E 2021 \u5E74\u7684 " + values[0].toFixed(1) + " \u9EDE\u5347\u81F3 2025 \u5E74\u7684 " + values[4].toFixed(1) + " \u9EDE\uFF0C\u7D2F\u8A08\u4E0A\u5347 " + rate + "%\u3002";
  const claims = [{ text: report, source_id: first.source_id }, ...policy ? [{ text: "\u6A21\u64EC\u671F\u9593\u6709\u9996\u8CFC\u5229\u606F\u88DC\u52A9\u3002\u50C5\u6191\u9019\u7D44\u6578\u64DA\uFF0C\u7121\u6CD5\u5224\u5B9A\u653F\u7B56\u9020\u6210\u623F\u50F9\u8B8A\u5316\u3002", source_id: policySource.source_id }] : []];
  const jobs = [{ agent: "Agent 2", subtask_id: first.subtask_id, depends_on: [], work: "\u53D6\u5F97\u5E74\u5EA6\u6307\u6578" }];
  if (policy) jobs.push({ agent: "Agent 3", subtask_id: policySource.subtask_id, depends_on: [], work: "\u5E73\u884C\u67E5\u627E\u653F\u7B56\u793A\u4F8B" });
  jobs.push({ agent: "Agent 4", subtask_id: p.task_id + "-A4", depends_on: [first.subtask_id], work: "\u8A08\u7B97\u8DE8\u671F\u8B8A\u5316" });
  const initialClaims = policy ? [claims[0], { ...claims[1], source_id: "" }] : claims;
  const missing = initialClaims.some((c) => !citations.some((s) => s.source_id === c.source_id));
  if (missing) jobs.push({ agent: "Agent 3", subtask_id: p.task_id + "-A3-R1", depends_on: [policySource.subtask_id], work: "\u88DC\u627E\u7F3A\u6F0F\u7684\u653F\u7B56\u4F86\u6E90" });
  jobs.push({ agent: "Agent 5", subtask_id: p.task_id + "-A5", depends_on: jobs.map((j) => j.subtask_id), work: "\u9010\u53E5\u6838\u5C0D\u5F15\u6587" });
  return { ...base, state: "TASK_STATE_COMPLETED", data_period: PERIOD, metric: METRIC, area, data, rate, report: claims.map((c) => c.text).join(""), claims, citations, jobs, rechecks: missing ? 1 : 0 };
} };

// server/mcp.ts
var info = { S1: ["get_preferences"], S2: ["check_sensitive_data", "verify_citations"], S3: ["get_entitlements"], S4: ["get_usage_stats", "propose_plan"], S5: ["get_audit_events"], observer: ["demo_capabilities", "task_status"] };
var labels = { get_preferences: "\u8B80\u53D6\u986F\u793A\u504F\u597D", check_sensitive_data: "\u6AA2\u67E5\u654F\u611F\u5167\u5BB9", verify_citations: "\u6BD4\u5C0D\u8AD6\u9EDE\u8207\u4F86\u6E90", get_entitlements: "\u6838\u5C0D\u65B9\u6848\u6B0A\u76CA", get_usage_stats: "\u5F59\u6574\u6703\u54E1\u7528\u91CF", propose_plan: "\u63D0\u51FA\u65B9\u6848\u7533\u8ACB", get_audit_events: "\u8B80\u53D6\u4E8B\u4EF6\u7D71\u8A08", demo_capabilities: "\u5217\u51FA\u5C55\u793A\u652F\u63F4\u7684\u6D41\u7A0B", task_status: "\u4F9D\u4EFB\u52D9\u7DE8\u865F\u8B80\u53D6\u72C0\u614B\u8207\u984D\u5EA6\u8655\u7406\u7D50\u679C" };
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
  if (!allowed(actor).includes(name)) return wrap({ isError: true, content: [{ type: "text", text: "ACL_DENIED \xB7 \u6B64\u8EAB\u5206\u6C92\u6709\u9019\u9805\u5DE5\u5177\u7684\u6B0A\u9650\uFF0C\u672A\u5B58\u53D6\u6216\u8B8A\u66F4\u4EFB\u4F55\u8CC7\u6599\u3002" }] });
  const props = fields[name] || {};
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some((k) => !Object.hasOwn(props, k)) || Object.keys(props).some((k) => !(k in args))) return error(id, -32602, "Invalid parameters");
  let data;
  switch (name) {
    case "demo_capabilities":
      data = { mode: "simulation", examples: ["Q2", "Q5", "Q7"], methods: ["task_status"], access: "read-only" };
      break;
    case "task_status":
      if (typeof args.task_id !== "string" || !/^T-[A-F0-9]{10}$/.test(args.task_id)) return error(id, -32602, "\u8ACB\u63D0\u4F9B\u6B63\u78BA\u7684 task_id");
      data = await lookup?.(args.task_id) ?? { found: false };
      break;
    case "get_preferences":
      data = { preference: ctx.profile.preference };
      break;
    case "get_entitlements":
      data = { plan: ctx.profile.plan, can_export: !!ctx.profile.exportable, available: ctx.profile.available };
      break;
    case "get_usage_stats":
      data = { quota: ctx.profile.quota, used: ctx.profile.used, reserved: ctx.profile.held };
      break;
    case "get_audit_events":
      data = ctx.counts ?? { task_id: ctx.task?.task_id, state: ctx.task?.state };
      break;
    case "propose_plan":
      if (args.target !== "research") return error(id, -32602, "Invalid target");
      data = { target: args.target, requires_human: true };
      break;
    case "check_sensitive_data":
      data = { flagged: args.sensitive === true };
      break;
    case "verify_citations":
      data = { matched: args.claims.length > 0 && args.claims.every((c) => args.sources.includes(c)) };
      break;
  }
  return wrap({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: false });
}
async function transport(actor, name, args, context) {
  const request = { jsonrpc: "2.0", id: crypto.randomUUID().slice(0, 8), method: "tools/call", params: { name, arguments: args } };
  const start = performance.now();
  const response = await rpc(actor, JSON.parse(JSON.stringify(request)), context);
  return { request, response, elapsed_ms: Math.round((performance.now() - start) * 100) / 100 };
}

// server/lab.ts
var WAIT = "TASK_STATE_INPUT_REQUIRED";
var TIME = "TIMED_OUT";
var DONE = "TASK_STATE_COMPLETED";
var CANCELED = "TASK_STATE_CANCELED";
var NO = "TASK_STATE_REJECTED";
var code = (prefix) => prefix + "-" + crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
var LabError = class extends Error {
};
function requireTrue(x, m) {
  if (!x) throw new LabError(m);
}
var profileSQL = `SELECT m.*,p.title,p.quota,p.exportable,
 (SELECT count(*) FROM quota_ledger q WHERE q.member_id=m.id AND q.status='charged') AS used,
 (SELECT count(*) FROM quota_ledger q WHERE q.member_id=m.id AND q.status='held') AS held
 FROM members m JOIN plans p ON p.code=m.plan`;
var byId = `SELECT t.*,q.status AS balance FROM tasks t LEFT JOIN quota_ledger q ON t.task_id=q.task_id`;
var plans = [["free", "\u514D\u8CBB\u6703\u54E1", 10, 0], ["plus", "\u6536\u8CBB\u6703\u54E1", 30, 1], ["research", "\u7814\u7A76\u6703\u54E1", 50, 1]];
var defaults = [["M-013", "\u6797\u4E88\u5B89", "free"], ["M-021", "\u8A31\u5B50\u6674", "plus"], ["M-034", "\u5468\u5B50\u7DAD", "research"]];
async function run(db, input, staffToken = "", partner = mock11, llm) {
  const now = Date.now();
  const sql = (s, ...args) => args.length ? db.prepare(s).bind(...args) : db.prepare(s);
  const one = async (s, ...args) => sql(s, ...args).first();
  const rows = async (s, ...args) => (await sql(s, ...args).all()).results;
  const guard = (s, ...a) => sql("INSERT OR REPLACE INTO write_guard(key,ok) VALUES (1, CASE WHEN (" + s + ") THEN 1 ELSE 0 END)", ...a);
  const commit = async (statements) => {
    try {
      await db.batch(statements);
    } catch (e) {
      if (/precondition|constraint failed|UNIQUE constraint/i.test(String(e))) throw new LabError("\u8CC7\u6599\u5DF2\u66F4\u65B0\uFF0C\u8ACB\u91CD\u65B0\u6574\u7406\u78BA\u8A8D\u6700\u65B0\u72C0\u614B\u3002");
      throw e;
    }
  };
  const action = String(input.action || "view");
  if (!await one("SELECT id FROM members WHERE id='M-013'")) {
    await commit([...plans.map((p) => sql("INSERT OR IGNORE INTO plans(code,title,quota,exportable) VALUES (?,?,?,?)", ...p)), ...defaults.map((m) => sql("INSERT OR IGNORE INTO members(id,alias,plan,preference,status,created) VALUES (?,?,?,? ,?,?)", ...m, "\u8DA8\u52E2\u5716", "active", now))]);
  }
  const mid = String(input.member || "M-013");
  const get = async () => {
    const m = await one(profileSQL + " WHERE m.id=?", mid);
    requireTrue(m, "\u67E5\u7121\u6B64\u5C55\u793A\u6703\u54E1");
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
        sql("INSERT INTO events(task_id,member_id,channel,actor,title,payload,at) VALUES(?,?,'ledger','\u5F8C\u7AEF','\u8D85\u904E 30 \u5206\u9418\uFF0C\u91CB\u653E\u9810\u7559\u984D\u5EA6','{}',?)", old.task_id, old.member_id, now)
      ]);
    } catch (e) {
      if (!(e instanceof LabError)) throw e;
    }
  }
  let member = await get();
  let isStaff = !!(staffToken && await one("SELECT token FROM staff_sessions WHERE token=? AND expires>?", staffToken, now));
  let key = String(input.task || "");
  const taskByKey = () => one(byId + " WHERE t.member_id=? AND t.task_id=?", mid, key);
  let task = key ? await taskByKey() : null;
  if (key && !task) throw new LabError("\u4EFB\u52D9\u4E0D\u5B58\u5728\uFF0C\u6216\u4E0D\u5C6C\u65BC\u6B64\u6703\u54E1\u3002");
  let message = "", newToken = "", rpcLog = null, batchResults = [];
  const records = [];
  const log = (ch, actor, title, payload = {}, tid = key || null, memberId = mid) => records.push(sql("INSERT INTO events(task_id,member_id,channel,actor,title,payload,at) VALUES (?,?,?,?,?,?,?)", tid, memberId, ch, actor, title, JSON.stringify(payload), now));
  const call = async (actor, name, args = {}, title, counts) => {
    const result = await transport(actor, name, args, { profile: member, task, counts });
    const denied = result.response.result?.isError || result.response.error;
    log("MCP", actor, denied ? "\u62D2\u7D55\u8D8A\u6B0A\u547C\u53EB" : title || name, result);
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
    requireTrue(["\u8DA8\u52E2\u5716", "\u6578\u64DA\u8868"].includes(input.value), "\u504F\u597D\u683C\u5F0F\u7121\u6548");
    log("member", "\u6703\u54E1", "\u66F4\u65B0\u986F\u793A\u504F\u597D", { value: input.value }, null);
    await commit([sql("UPDATE members SET preference=? WHERE id=?", input.value, mid), ...records]);
    message = "\u5DF2\u66F4\u65B0\u986F\u793A\u504F\u597D";
  } else if (action === "apply") {
    requireTrue(member.plan !== "research", "\u5DF2\u662F\u7814\u7A76\u6703\u54E1");
    key = "";
    await call("S4", "propose_plan", { target: "research" }, "\u9001\u51FA\u7814\u7A76\u65B9\u6848\u7533\u8ACB");
    const id = code("R");
    log("review", "S4", "\u7B49\u5F85\u54E1\u5DE5\u4EBA\u5DE5\u6838\u51C6", { request_id: id, requested: "research" });
    await commit([guard("NOT EXISTS(SELECT 1 FROM plan_requests WHERE member_id=? AND status='pending') AND EXISTS(SELECT 1 FROM members WHERE id=? AND plan!='research')", mid, mid), sql("INSERT INTO plan_requests(id,member_id,target,status,at) VALUES(?,?,'research','pending',?)", id, mid, now), ...records]);
    message = "\u5DF2\u9001\u4EA4\u54E1\u5DE5\u5BE9\u6838\uFF0C\u6838\u51C6\u524D\u7DAD\u6301\u539F\u65B9\u6848";
  } else if (action === "review") {
    requireTrue(isStaff, "\u8ACB\u5148\u9032\u5165\u793A\u7BC4\u54E1\u5DE5\u8EAB\u5206");
    const r = await one("SELECT * FROM plan_requests WHERE id=? AND status='pending'", String(input.id));
    requireTrue(r, "\u7533\u8ACB\u5DF2\u8655\u7406\u6216\u4E0D\u5B58\u5728");
    const decision = input.decision;
    requireTrue(["approved", "declined"].includes(decision), "\u5BE9\u6838\u6C7A\u7B56\u7121\u6548");
    const yes = decision === "approved";
    log("review", "\u54E1\u5DE5 E-001", yes ? "\u6838\u51C6\u7814\u7A76\u6703\u54E1" : "\u9000\u56DE\u7814\u7A76\u7533\u8ACB", { request_id: r.id, decision, reason: yes ? "\u8CC7\u683C\u78BA\u8A8D\u5B8C\u6210" : "\u7814\u7A76\u7528\u9014\u9808\u88DC\u4EF6" }, null, r.member_id);
    await commit([guard("EXISTS(SELECT 1 FROM plan_requests WHERE id=? AND status='pending')", r.id), sql("UPDATE plan_requests SET status=? WHERE id=?", decision, r.id), ...yes ? [sql("UPDATE members SET plan='research' WHERE id=?", r.member_id)] : [], ...records]);
    message = yes ? "\u6838\u51C6\u5B8C\u6210\uFF0C\u5F8C\u7AEF\u5DF2\u66F4\u65B0\u6703\u54E1\u65B9\u6848" : "\u5DF2\u9000\u56DE\u7533\u8ACB\uFF0C\u4FDD\u7559\u539F\u65B9\u6848";
  } else if (action === "tool") {
    const a = input.actor;
    requireTrue(["S1", "S2", "S3", "S4", "S5"].includes(a), "\u672A\u6388\u6B0A\u7684\u89D2\u8272");
    const name = String(input.name);
    requireTrue(["get_preferences", "get_usage_stats", "get_entitlements", "get_audit_events", "check_sensitive_data", "verify_citations", "write_knowledge", "set_quota", "propose_plan", "read_database"].includes(name), "\u4E0D\u652F\u63F4\u7684\u793A\u7BC4");
    const counts = a === "S5" ? await one("SELECT count(*) AS events, COALESCE(sum(CASE WHEN payload LIKE ? THEN 1 ELSE 0 END),0) AS blocked FROM events WHERE member_id=?", "%ACL_DENIED%", mid) : void 0;
    await call(a, name, name === "check_sensitive_data" ? { sensitive: true } : name === "verify_citations" ? { claims: ["IDX"], sources: ["IDX"] } : name === "propose_plan" ? { target: "research" } : {}, "\u5DE5\u5177\u6E2C\u8A66 \xB7 " + name, counts);
    await commit(records);
    message = rpcLog.response.result?.isError ? "\u6B0A\u9650\u4E0D\u8DB3\uFF0C\u5F8C\u7AEF\u5DF2\u62D2\u7D55\u4E26\u8A18\u9304" : "\u5DE5\u5177\u57F7\u884C\u5B8C\u6210";
  } else if (["start", "resume", "retry", "cancel", "verify", "fail"].includes(action)) {
    const start = action === "start";
    if (start) {
      requireTrue(typeof input.nonce === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(input.nonce), "\u7F3A\u5C11\u8ACB\u6C42\u8B58\u5225\u78BC");
      const duplicate = await one("SELECT task_id FROM tasks WHERE nonce=? AND member_id=?", input.nonce, mid);
      if (duplicate) return run(db, { action: "view", member: mid, task: duplicate.task_id }, staffToken, partner);
    } else requireTrue(task, "\u8ACB\u6307\u5B9A\u8981\u63A5\u7E8C\u7684\u4EFB\u52D9");
    if (!start && (![WAIT, TIME].includes(task.state) || action === "verify")) {
      log("status", "S3", "\u67E5\u56DE\u539F\u4EFB\u52D9\uFF0C\u672A\u91CD\u65B0\u6D3E\u5DE5", { task_id: key, trace_id: task.trace_id, state: task.state, charged: task.balance === "charged" ? 1 : 0 });
      await commit(records);
      message = "\u5DF2\u67E5\u56DE\u539F\u4EFB\u52D9\uFF0C\u6C92\u6709\u518D\u6B21\u6263\u984D";
    } else {
      const raw = String(input.question || "").trim();
      if (start) requireTrue(raw.length > 0 && raw.length <= 220, "\u8ACB\u8F38\u5165 1 \u81F3 220 \u5B57\u7684\u554F\u984C");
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
        requireTrue(member.available >= compliantNeed, "\u53EF\u7528\u984D\u5EA6\u4E0D\u8DB3\uFF1A\u672C\u6B21\u5305\u542B " + compliantNeed + " \u7B46\u5408\u898F\u67E5\u8A62\uFF0C\u76EE\u524D\u50C5\u5269 " + member.available + " \u6B21\u53EF\u7528\u984D\u5EA6\uFF0C\u8ACB\u6E1B\u5C11\u554F\u984C\u6578\u6216\u5148\u53D6\u6D88\u66AB\u505C\u4E2D\u7684\u4EFB\u52D9\u3002");
      }
      const executeSpecs = isMulti ? specs : [specs[0]];
      for (let idx = 0; idx < executeSpecs.length; idx++) {
        const spec = executeSpecs[idx];
        const intent = start ? spec.intent : task.kind;
        let area = start ? spec.area : task.area;
        if (action === "resume") {
          requireTrue(task.state === WAIT && regions.includes(input.area), "\u8ACB\u9078\u64C7\u4E00\u500B\u6709\u6548\u7684\u5730\u5340");
          area = input.area;
        }
        if (action === "retry") requireTrue(task.state === TIME, "\u76EE\u524D\u6C92\u6709\u903E\u6642\u4EFB\u52D9");
        if (!start && action !== "cancel" && action !== "fail") requireTrue(task.balance === "held", "\u539F\u4FDD\u7559\u984D\u5EA6\u5DF2\u5931\u6548");
        const subNonce = start ? idx === 0 ? input.nonce : String(input.nonce).slice(0, 58) + "-q" + (idx + 1) : "";
        if (start) key = code("T");
        const trace = start ? code("TR") : task.trace_id;
        const canonical = spec.sensitive ? "\u6D89\u53CA\u654F\u611F\u8CC7\u6599\u7684\u67E5\u8A62\uFF08\u5DF2\u96B1\u85CF\uFF09" : intent === "forecast" ? (area || "") + "\u660E\u5E74\u623F\u50F9\u6703\u6F32\u55CE\uFF1F" : intent === "complex" ? "\u591A\u6BB5\u76F8\u4F9D\u7684\u6BD4\u8F03\u554F\u984C" : intent === "unsupported" ? "\u8D85\u51FA\u793A\u7BC4\u7BC4\u570D\u7684\u554F\u984C" : intent === "period" ? "\u6307\u5B9A\u5176\u4ED6\u671F\u9593\u7684\u623F\u50F9\u6307\u6578" : (area || "") + "\u8FD1\u4E94\u5E74\u7684\u623F\u50F9\u6307\u6578\u600E\u9EBC\u8B8A\uFF1F" + (intent === "policy" ? "\u671F\u9593\u6709\u54EA\u4E9B\u653F\u7B56\uFF1F" : "");
        const question = start ? canonical : task.question;
        const plan = start ? member.plan : task.plan;
        const packet = { task_id: key, trace_id: trace, action: start ? "send" : action === "resume" ? "continue" : action === "cancel" ? "cancel" : "retry", input: { area, intent, metric: METRIC, data_period: PERIOD }, output: plan === "free" ? "summary" : "report" };
        let state = "", report = null;
        if (start) {
          await call("S1", "get_preferences", {}, "\u8B80\u53D6\u6703\u54E1\u504F\u597D");
          if (isMulti) log("status", "S1", "\u4E00\u53E5\u591A\u984C\u62C6\u89E3\uFF08\u7B2C " + (idx + 1) + " / " + executeSpecs.length + " \u7B46\uFF09", { batch_index: idx + 1, batch_total: executeSpecs.length, area, intent });
          if (s1Meta) {
            log("LLM", "S1", s1Meta.mode === "llm" ? "S1 \u96F2\u7AEF LLM \u8A9E\u610F\u89E3\u6790" : s1Meta.mode === "local_nb" ? "S1 \u672C\u5730\u5C0F\u6A21\u578B\u5206\u985E" : "S1 \u96F2\u7AEF\u4E0D\u53EF\u7528\uFF0C\u9000\u56DE\u898F\u5247\u6A21\u5F0F", { mode: s1Meta.mode, model: s1Meta.model, elapsed_ms: s1Meta.elapsed_ms, structured: s1Meta.structured ?? null, resolved: { area: spec.area, intent: spec.intent, sensitive: spec.sensitive }, ...isMulti ? { batch_index: idx + 1, batch_total: executeSpecs.length } : {}, ...s1Meta.fallback_reason ? { fallback_reason: s1Meta.fallback_reason } : {} });
          }
          const scan = await call("S2", "check_sensitive_data", { sensitive: spec.sensitive }, "\u6AA2\u67E5\u654F\u611F\u8CC7\u6599");
          if (scan.flagged) {
            state = "BLOCKED";
            report = { message: "S2 \u6A19\u8A18\u654F\u611F\u5167\u5BB9\uFF0C\u5F8C\u7AEF\u5DF2\u6514\u622A\u3002\u8ACB\u6539\u67E5\u5340\u57DF\u7D71\u8A08\u3002" };
          } else {
            const rights = await call("S3", "get_entitlements", {}, "\u8B80\u53D6\u53EF\u7528\u984D\u5EA6\u8207\u6B0A\u76CA");
            requireTrue(rights.available > 0, "\u53EF\u7528\u984D\u5EA6\u4E0D\u8DB3\uFF0C\u8ACB\u5148\u53D6\u6D88\u66AB\u505C\u4E2D\u7684\u4EFB\u52D9\u6216\u5207\u63DB\u5C55\u793A\u6703\u54E1\u3002");
            log("ledger", "\u5F8C\u7AEF", "\u9810\u7559 1 \u6B21\u984D\u5EA6", { task_id: key, reserved: 1 });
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
          try {
            await reserve(TIME, { message: "\u5148\u524D\u67E5\u8A62\u5C1A\u672A\u53D6\u5F97\u56DE\u61C9\uFF0C\u8ACB\u5148\u67E5\u539F\u4EFB\u52D9\u3002" });
          } catch (e) {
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
              log("A2A", "S3", "\u5148\u67E5\u539F\u4EFB\u52D9\u72C0\u614B", { request: check, response: last });
              requireTrue(last.task_id === key && last.trace_id === trace, "\u4EFB\u52D9\u7DE8\u865F\u4E0D\u7B26\uFF0C\u91CD\u8A66\u5DF2\u505C\u6B62");
              if (last.state === "TASK_STATE_WORKING") {
                log("status", "S3", "\u539F\u4EFB\u52D9\u4ECD\u57F7\u884C\u4E2D\uFF0C\u50C5\u67E5\u8A62\u72C0\u614B\uFF0C\u4E0D\u91CD\u9001", { task_id: key, state: last.state });
                await commit(records);
                const pending = await run(db, { action: "view", member: mid, task: key }, staffToken, partner);
                return { ...pending, message: "\u539F\u4EFB\u52D9\u4ECD\u5728\u57F7\u884C\u4E2D\uFF0C\u8ACB\u7A0D\u5F8C\u91CD\u67E5\u3002" };
              }
              if (last.state !== "RETRY_ALLOWED") report = last;
            }
            if (action === "fail") {
              state = "TASK_STATE_FAILED";
              report = { message: "\u6A21\u64EC\u7B2C 11 \u7D44\u670D\u52D9\u5931\u6557\uFF0C\u5DF2\u91CB\u653E\u984D\u5EA6\u3002" };
              log("A2A", "S3", "\u6A21\u64EC\u670D\u52D9\u5931\u6557", { task_id: key, trace_id: trace, state });
            } else if (start && input.timeout) {
              state = TIME;
              report = { message: "\u6A21\u64EC\u7B49\u5F85\u903E\u6642\u3002\u53EF\u67E5\u8A62\u539F\u4EFB\u52D9\u518D\u91CD\u8A66\uFF0C\u6216\u53D6\u6D88\u4E26\u91CB\u653E\u984D\u5EA6\u3002" };
              log("A2A", "S3", "\u6A21\u64EC\u56DE\u61C9\u903E\u6642\uFF0C\u4FDD\u7559\u539F\u4EFB\u52D9", { request: packet, response: { state: TIME, simulated: true } });
            } else {
              if (!report) {
                log("A2A", "S3", action === "cancel" ? "\u53D6\u6D88\u539F\u4EFB\u52D9" : action === "resume" ? "\u6CBF\u7528\u539F\u7DE8\u865F\u88DC\u5145\u5730\u5340" : action === "retry" ? "\u6CBF\u7528\u539F\u7DE8\u865F\u91CD\u8A66" : "\u9001\u51FA\u767D\u540D\u55AE\u6B04\u4F4D", { request: packet });
                report = await partner.dispatch(packet);
              }
              requireTrue(report.task_id === key && report.trace_id === trace, "\u56DE\u61C9\u8B58\u5225\u78BC\u4E0D\u7B26\uFF0C\u5DF2\u505C\u6B62\u8655\u7406");
              state = report.state;
              requireTrue([WAIT, DONE, NO, CANCELED].includes(state), "\u4E0D\u652F\u63F4\u7684\u4EFB\u52D9\u72C0\u614B");
              if (state !== DONE) log("A2A", "\u7B2C 11 \u7D44", state === WAIT ? "\u9000\u56DE\u8FFD\u554F\u5730\u5340" : state === NO ? "\u8D85\u51FA\u7BC4\u570D\uFF0C\u672A\u6D3E\u9001\u4E0B\u6E38" : "\u78BA\u8A8D\u53D6\u6D88", { response: report });
              if (state === WAIT) {
                if (s1Meta?.followup_question) report = { ...report, followup_question: s1Meta.followup_question };
                log("status", "S1", "\u5132\u5B58\u9032\u5EA6\uFF0C\u7B49\u5F85\u6703\u54E1\u88DC\u4EF6", { state, missing: ["area"] });
              }
              if (state === DONE) {
                if (report.rechecks) log("status", "\u7B2C 11 \u7D44", "Agent 5 \u9000\u56DE\u7F3A\u6F0F\u4F86\u6E90\uFF0C\u91CD\u67E5\u4E00\u6B21", { rechecks: 1 });
                const verified = await call("S2", "verify_citations", { claims: report.claims.map((c) => c.source_id), sources: report.citations.filter((s) => s.record_ref).map((s) => s.source_id) }, "\u9010\u53E5\u6838\u5C0D\u56DE\u50B3\u4F86\u6E90");
                if (verified?.matched) log("A2A", "\u7B2C 11 \u7D44", "\u56DE\u50B3\u5831\u544A\u53CA\u4F86\u6E90", { response: report });
                if (!verified?.matched) {
                  state = "TASK_STATE_FAILED";
                  report = { message: "\u5F15\u7528\u4E0D\u9F4A\u5168\uFF0C\u5F8C\u7AEF\u6514\u622A\u4E26\u9000\u56DE\u984D\u5EA6\u3002" };
                }
              }
            }
          } catch (e) {
            state = TIME;
            report = { message: "\u672A\u80FD\u78BA\u8A8D\u7B2C 11 \u7D44\u56DE\u61C9\u3002\u5DF2\u4FDD\u7559\u539F\u4EFB\u52D9\uFF0C\u8ACB\u67E5\u8A62\u72C0\u614B\u5F8C\u91CD\u8A66\u6216\u53D6\u6D88\u3002" };
            log("status", "S3", "\u672A\u78BA\u8A8D\u56DE\u61C9\uFF0C\u4FDD\u7559\u9032\u5EA6", { task_id: key, trace_id: trace, reason: e instanceof LabError ? e.message : "PARTNER_UNAVAILABLE" });
          }
        }
        const balance = state === DONE ? "charged" : [WAIT, TIME].includes(state) ? "held" : "released";
        log("ledger", "\u5F8C\u7AEF", balance === "charged" ? "\u7D50\u7B97 1 \u6B21\uFF0C\u653E\u884C\u5831\u544A" : balance === "held" ? "\u4FDD\u7559\u984D\u5EA6\uFF0C\u5C1A\u672A\u6263\u984D" : state === "BLOCKED" ? "\u672A\u6D3E\u5DE5\uFF0C\u672A\u9810\u7559\u984D\u5EA6" : "\u91CB\u653E\u9810\u7559\u984D\u5EA6", { status: balance, charged: balance === "charged" ? 1 : 0 });
        await call("S5", "get_audit_events", {}, "\u8FFD\u8E64\u4EFB\u52D9\u8207\u984D\u5EA6", { task_id: key, state, balance, staged_events: records.length });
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
        if (doneItems.length) parts.push(doneItems.length + " \u7B46\u5B8C\u6210\uFF08" + doneItems.map((x) => x.area || "\u672A\u6307\u5B9A").join("\u3001") + "\uFF09");
        if (waitItems.length) parts.push(waitItems.length + " \u7B46\u5F85\u8655\u7406");
        if (rejItems.length) parts.push(rejItems.length + " \u7B46\u8D85\u51FA\u7BC4\u570D\u672A\u6263\u984D");
        message = "\u5DF2\u62C6\u89E3\u70BA " + batchResults.length + " \u7B46\u5B50\u67E5\u8A62\uFF1A" + parts.join("\uFF0C") + "\uFF1B\u53EF\u5F9E\u53F3\u5074\u300C\u6700\u8FD1\u4EFB\u52D9\u300D\u6216\u300C\u4EFB\u52D9\u8FFD\u8E64\u300D\u5207\u63DB\u67E5\u770B\u5168\u90E8\u5831\u544A";
      }
    }
  } else if (action !== "view") throw new LabError("\u672A\u77E5\u64CD\u4F5C");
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

// server/llm.ts
var INTENT_FROM_LLM = {
  price_trend: "trend",
  trend: "trend",
  policy_analysis: "policy",
  policy: "policy",
  price_forecast: "forecast",
  forecast: "forecast",
  multi_step: "complex",
  complex: "complex",
  other_period: "period",
  period: "period",
  out_of_scope: "unsupported",
  unsupported: "unsupported"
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
  return String(text || "").replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]").replace(/\b09\d{2}[-\s]?\d{3}[-\s]?\d{3}\b/g, "[REDACTED_PHONE]").replace(/\b0\d[-\s]?\d{3,4}[-\s]?\d{4}\b/g, "[REDACTED_PHONE]").replace(/\b[A-Za-z][12]\d{8}\b/g, "[REDACTED_ID]").replace(/(我是|我叫|本人是)\s*[\u4e00-\u9fff]{2,4}/g, "$1[REDACTED_USER]").trim();
}
function normalizeRegion(value) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/臺/g, "\u53F0").trim();
  if (!cleaned) return null;
  for (const r of regions) {
    if (cleaned === r || cleaned.includes(r.slice(0, -1))) return r;
  }
  return null;
}
function validateLLMUrl(rawUrl) {
  const endpoint = new URL(String(rawUrl || "").trim());
  const isLoopback = endpoint.hostname === "127.0.0.1" || endpoint.hostname === "localhost";
  const protocolOk = endpoint.protocol === "https:" || endpoint.protocol === "http:" && isLoopback;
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
    period: ok ? periodHint || "\u8FD1\u4E94\u5E74" : periodHint ?? null,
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
  const obj = payload;
  const topParsed = parseSingleLLMItem(obj);
  if (!topParsed) return null;
  const sensitive = obj.sensitive === true;
  const model = typeof obj.model === "string" && obj.model.trim() ? obj.model.trim().slice(0, 80) : "colab-qwen2.5-3b";
  const reason = typeof obj.reason === "string" && obj.reason.trim() ? redactForLLM(obj.reason).slice(0, 120) : null;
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
      structured: {
        ...toSubStructured(blockedSpec),
        sensitive: true,
        followup_question: null,
        reason
      },
      followup_question: null
    };
  }
  const rawSubList = Array.isArray(obj.queries) && obj.queries.length > 0 ? obj.queries.slice(0, MAX_MULTI_QUERIES) : [obj];
  const parsedLLM = rawSubList.map((item) => item && typeof item === "object" && !Array.isArray(item) ? parseSingleLLMItem(item) : null).filter((x) => x !== null);
  if (!parsedLLM.length) return null;
  const normalizedFull = rawQuestion.replace(/臺/g, "\u53F0").replace(/\s/g, "");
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
    const finalArea = firstRule.area ?? lp.area;
    mergedSpecs = [{ area: finalArea, intent: finalIntent, sensitive: false }];
  } else {
    const llmCandidates = parsedLLM.filter((lp) => !(lp.intent === "complex" && ruleSpecs.some((r) => r.intent === "trend" || r.intent === "policy"))).map((lp) => ({ area: lp.area, intent: lp.intent, sensitive: false }));
    for (const rs of ruleSpecs) {
      const rsText = (rs.text || rawQuestion).replace(/臺/g, "\u53F0").replace(/\s/g, "");
      const isHardRefusal = rs.intent === "forecast" || rs.intent === "period" || rs.intent === "unsupported" && HARD_UNSUPPORTED_METRICS.test(rsText);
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
  const followup = needsRegion && typeof obj.followup_question === "string" && obj.followup_question.trim() ? redactForLLM(obj.followup_question).slice(0, 80) : null;
  const structuredQueries = mergedSpecs.map(
    (q, idx) => toSubStructured(q, parsedLLM[idx]?.period ?? topParsed.period, parsedLLM[idx]?.metric ?? topParsed.metric)
  );
  const structured = {
    ...structuredQueries[0],
    sensitive: false,
    followup_question: followup,
    reason,
    ...structuredQueries.length > 1 ? { queries: structuredQueries } : {}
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
    label: "S1 \u5C0F\u6A21\u578B\uFF0B\u898F\u5247",
    async analyze(rawQuestion, ruleSpecs) {
      const started = performance.now();
      let upgraded = false;
      const resolved = dedupeQueries(
        ruleSpecs.map((spec) => {
          let intent = spec.intent;
          const sampleText = spec.text || rawQuestion;
          if (!spec.sensitive && spec.intent === "trend" && sampleText.length <= 210) {
            if (suggest(sampleText) === "policy") {
              intent = "policy";
              upgraded = true;
            }
          }
          return { ...spec, intent };
        })
      );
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
          reason: upgraded ? "\u5B57\u5143\u6A38\u7D20\u8C9D\u6C0F\u5206\u985E\u5EFA\u8B70\u8F49\u70BA\u653F\u7B56\u67E5\u8A62" : "\u7DAD\u6301\u78BA\u5B9A\u6027\u898F\u5247\u7D50\u679C",
          ...structuredQueries.length > 1 ? { queries: structuredQueries } : {}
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
    ...token ? { Authorization: "Bearer " + token } : {}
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
    label: fallback ? "S1 \u96F2\u7AEF LLM\uFF0B\u672C\u5730\u5C0F\u6A21\u578B\uFF0B\u898F\u5247" : "S1 \u96F2\u7AEF LLM\uFF08Qwen 2.5 3B\uFF09\uFF0B\u898F\u5247",
    endpoint: baseUrl.origin,
    health,
    assist,
    async analyze(rawQuestion, ruleSpecs) {
      const primary = ruleSpecs[0];
      if (ruleSpecs.some((r) => r.sensitive)) {
        return {
          area: primary.area,
          intent: primary.intent,
          sensitive: true,
          queries: [primary],
          mode: "rule",
          model: "deterministic-guard",
          elapsed_ms: 0
        };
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
