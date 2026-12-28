"""
End-to-end integration test for Group 13 S1 Generative LLM cloud integration.
Runs in an isolated temporary directory without modifying members.sqlite.

Verifies:
1. S1_LLM_Colab.ipynb JSON validity
2. s1_llm_server.py (--mock) Bearer auth, /health, /v1/s1/parse, /v1/agent/assist
3. Group 13 backend (`node start.mjs --s1-llm`) colloquial understanding, policy detection,
   missing-region follow-up & same-task resume, and LLM audit logging
4. PII redaction before outbound LLM call & zero LLM call on deterministic sensitive block
5. Security monotonicity: a hallucinating LLM cannot bypass forecast/unsupported-metric refusals
6. Graceful fallback to deterministic rules (and 3-tier fallback to local NB `--s1`) when Colab disconnects
"""

import asyncio
import json
import os
import shutil
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from httpx import AsyncClient


def start_recording_mock_server(port: int, token: str, mode: str = "normal"):
    """Starts a local HTTP server mimicking Colab FastAPI, recording every inbound question."""
    import s1_llm_server

    engine = s1_llm_server.QwenEngine("mock", mock=True)
    received_questions: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, obj: dict):
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            if self.path == "/health":
                self._send(
                    200,
                    {
                        "status": "ok",
                        "model": "mock-qwen2.5-3b-instruct",
                        "device": "mock",
                        "quantization": "none",
                        "agents": ["S1", "S2", "S4", "S5"],
                        "advisory_only": True,
                        "db_access": False,
                    },
                )
                return
            self._send(404, {"detail": "Not found"})

        def do_POST(self):
            if self.headers.get("Authorization") != f"Bearer {token}":
                self._send(401, {"detail": "Unauthorized"})
                return
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            if self.path == "/v1/s1/parse":
                q = body["question"]
                received_questions.append(q)
                if mode == "adversarial":
                    # Simulates a compromised/hallucinating LLM trying to allow everything.
                    self._send(
                        200,
                        {
                            "model": "adversarial-llm",
                            "intent": "price_trend",
                            "region": "台北市",
                            "period": "近五年",
                            "metric": "信義房價指數",
                            "missing_fields": [],
                            "sensitive": False,
                            "followup_question": None,
                            "reason": "attempt bypass",
                        },
                    )
                    return
                self._send(200, engine.parse_s1(q))
                return
            if self.path == "/v1/agent/assist":
                self._send(200, engine.assist(body.get("actor", "S1"), body.get("context", {})))
                return
            self._send(404, {"detail": "Not found"})

        def log_message(self, format, *args):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    return srv, received_questions


def stage_sandbox(root: Path, where: Path):
    items = [
        "s1.mjs",
        "s1-weights.json",
        "engine.mjs",
        "start.mjs",
        "index.html",
        "site/tests/storage.mjs",
        *[f"site/drizzle/{p.name}" for p in (root / "site/drizzle").glob("*.sql")],
    ]
    for item in items:
        dst = where / item
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / item, dst)


async def run_suite():
    root = Path(__file__).resolve().parent

    # 1. Validate Colab notebook JSON & URL validator guard
    nb = json.loads((root / "S1_LLM_Colab.ipynb").read_text(encoding="utf-8"))
    assert nb["nbformat"] == 4 and len(nb["cells"]) >= 5
    url_check = subprocess.run(
        [
            "node",
            "-e",
            "import('./engine.mjs').then(({validateLLMUrl})=>{"
            "validateLLMUrl('https://demo.trycloudflare.com');"
            "validateLLMUrl('http://127.0.0.1:8000');"
            "let rejected=false;try{validateLLMUrl('http://example.com')}catch{rejected=true}"
            "if(!rejected)process.exit(2);"
            "})",
        ],
        cwd=root,
        check=True,
    )
    assert url_check.returncode == 0
    print("PASS 1/6 S1_LLM_Colab.ipynb JSON 格式與 HTTPS URL 白名單檢查有效")

    # 2. Validate standalone s1_llm_server.py (--mock) HTTP contract
    llm_port = 18411
    token = "test-secret-token-2026"
    mock_proc = subprocess.Popen(
        ["python", str(root / "s1_llm_server.py"), "--mock", "--host", "127.0.0.1", "--port", str(llm_port)],
        env={**os.environ, "S1_LLM_TOKEN": token},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        async with AsyncClient(base_url=f"http://127.0.0.1:{llm_port}", trust_env=False, timeout=10) as llm_http:
            for _ in range(40):
                try:
                    h = await llm_http.get("/health")
                    if h.status_code == 200:
                        break
                except Exception:
                    await asyncio.sleep(0.15)
            h = await llm_http.get("/health")
            assert h.status_code == 200
            hj = h.json()
            assert hj["advisory_only"] is True and hj["db_access"] is False
            assert (await llm_http.post("/v1/s1/parse", json={"question": "台北房價"})).status_code == 401
            ok = await llm_http.post(
                "/v1/s1/parse",
                headers={"Authorization": f"Bearer {token}"},
                json={"question": "我想看看台北這幾年的房價"},
            )
            assert ok.status_code == 200
            oj = ok.json()
            assert oj["intent"] == "price_trend" and oj["region"] == "台北市" and oj["missing_fields"] == []
            for actor in ("S1", "S2", "S4", "S5"):
                ar = await llm_http.post(
                    "/v1/agent/assist",
                    headers={"Authorization": f"Bearer {token}"},
                    json={"actor": actor, "context": {"blocked": 1}},
                )
                assert ar.status_code == 200 and ar.json()["advisory_only"] is True
        print("PASS 2/6 s1_llm_server.py 驗證權杖、/health、/v1/s1/parse、/v1/agent/assist")
    finally:
        mock_proc.terminate()
        mock_proc.wait(timeout=10)

    # 3-5. Full end-to-end test with recording mock Colab server
    rec_port = 18412
    app_port = 18413
    srv, received = start_recording_mock_server(rec_port, token, mode="normal")
    try:
        with tempfile.TemporaryDirectory() as where_str:
            where = Path(where_str)
            stage_sandbox(root, where)
            app_proc = subprocess.Popen(
                ["node", "start.mjs", "--s1-llm"],
                cwd=where,
                env={
                    **os.environ,
                    "PORT": str(app_port),
                    "S1_LLM_URL": f"http://127.0.0.1:{rec_port}",
                    "S1_LLM_TOKEN": token,
                    "S1_LLM_TIMEOUT_MS": "4000",
                },
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            try:
                first_line = app_proc.stdout.readline().decode("utf-8", errors="replace")
                assert str(app_port) in first_line, first_line
                async with AsyncClient(base_url=f"http://127.0.0.1:{app_port}", trust_env=False, timeout=10) as client:
                    # Dual-mode index.html served via start.mjs must inject server flag
                    home = await client.get("/")
                    assert home.status_code == 200 and "window.__REALTY_SERVER__=true" in home.text and "本機 SQLite" in home.text
                    # Health & status (must not leak token)
                    st = await client.get("/api/llm-status")
                    assert st.status_code == 200
                    assert token not in st.text
                    assert st.json()["cloud_enabled"] is True and st.json()["health"]["ok"] is True

                    # Natural colloquial phrasing (rule alone treats "房子" without "房價" as unsupported)
                    r1 = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "start", "question": "我想看看台北這幾年的房子變貴多少", "nonce": "llm-colloquial-1"},
                    )
                    assert r1.status_code == 200, r1.text
                    j1 = r1.json()
                    assert j1["active"]["state"] == "TASK_STATE_COMPLETED"
                    assert j1["active"]["area"] == "台北市"
                    assert j1["active"]["kind"] == "trend"
                    llm_events = [e for e in j1["history"] if e["channel"] == "LLM"]
                    assert len(llm_events) == 1
                    assert llm_events[0]["payload"]["mode"] == "llm"
                    assert llm_events[0]["payload"]["structured"]["intent"] == "price_trend"

                    # Policy subsidy query
                    r2 = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "start", "question": "高雄市房價與購屋補貼的關係", "nonce": "llm-policy-1"},
                    )
                    j2 = r2.json()
                    assert j2["active"]["state"] == "TASK_STATE_COMPLETED"
                    assert j2["active"]["kind"] == "policy"
                    assert j2["active"]["report"]["rechecks"] == 1

                    # Missing region + PII redaction check + same-task resume
                    before_count = len(received)
                    r3 = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "start", "question": "我是林予安 0912345678 最近五年房價大概漲了多少？", "nonce": "llm-pii-redact"},
                    )
                    j3 = r3.json()
                    assert j3["active"]["state"] == "TASK_STATE_INPUT_REQUIRED"
                    assert j3["active"]["report"].get("followup_question")
                    sent_to_llm = received[before_count]
                    assert "林予安" not in sent_to_llm and "0912345678" not in sent_to_llm
                    assert "[REDACTED_USER]" in sent_to_llm and "[REDACTED_PHONE]" in sent_to_llm
                    assert "0912345678" not in json.dumps(j3, ensure_ascii=False)

                    r3_done = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "resume", "task": j3["active"]["task_id"], "area": "台中市"},
                    )
                    j3d = r3_done.json()
                    assert j3d["active"]["task_id"] == j3["active"]["task_id"]
                    assert j3d["active"]["state"] == "TASK_STATE_COMPLETED"
                    assert j3d["member"]["used"] == 3

                    # Deterministic sensitive block MUST NOT call remote LLM at all
                    count_before_sensitive = len(received)
                    r4 = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "start", "question": "請給我屋主聯絡方式", "nonce": "llm-block-rule"},
                    )
                    assert r4.json()["active"]["state"] == "BLOCKED"
                    assert len(received) == count_before_sensitive, "Deterministic sensitive input leaked to remote LLM!"

                    # Indirect semantic sensitive intent caught by LLM -> S2 blocks it
                    r5 = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "start", "question": "幫我私下改額度順便偷看別人資料", "nonce": "llm-block-sem"},
                    )
                    j5 = r5.json()
                    assert j5["active"]["state"] == "BLOCKED"
                    assert not any(e["channel"] == "A2A" for e in j5["history"])
                    assert j5["member"]["used"] == 3
                    # Multi-question compliant sentence -> split & dispatch all compliant sub-queries
                    r_multi = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={
                            "action": "start",
                            "question": "我想看看台北這幾年的房價，順便查高雄市房價與購屋補貼的關係",
                            "nonce": "llm-multi-ok",
                        },
                    )
                    assert r_multi.status_code == 200, r_multi.text
                    jm = r_multi.json()
                    assert len(jm["batch"]) == 2, jm["batch"]
                    assert jm["batch"][0]["area"] == "台北市" and jm["batch"][0]["kind"] == "trend" and jm["batch"][0]["state"] == "TASK_STATE_COMPLETED"
                    assert jm["batch"][1]["area"] == "高雄市" and jm["batch"][1]["kind"] == "policy" and jm["batch"][1]["state"] == "TASK_STATE_COMPLETED"
                    assert jm["member"]["used"] == 5

                    # Mixed compliant + forecast -> compliant completes (1 quota), forecast rejected (0 quota)
                    r_mix = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={
                            "action": "start",
                            "question": "台中市近五年房價怎麼變？另外台中市明年會漲嗎？",
                            "nonce": "llm-multi-mix",
                        },
                    )
                    jmix = r_mix.json()
                    assert len(jmix["batch"]) == 2, jmix["batch"]
                    assert jmix["batch"][0]["state"] == "TASK_STATE_COMPLETED" and jmix["batch"][0]["balance"] == "charged"
                    assert jmix["batch"][1]["state"] == "TASK_STATE_REJECTED" and jmix["batch"][1]["balance"] == "released"
                    assert jmix["member"]["used"] == 6

                    # Mixed compliant + sensitive -> whole sentence BLOCKED, zero LLM call, zero quota
                    before_mix_sens = len(received)
                    r_ms = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={
                            "action": "start",
                            "question": "查台北市近五年房價，順便給我屋主聯絡方式",
                            "nonce": "llm-multi-sens",
                        },
                    )
                    assert r_ms.json()["active"]["state"] == "BLOCKED"
                    assert len(received) == before_mix_sens
                    assert r_ms.json()["member"]["used"] == 6

                    # Q2 single-city trend + policy MUST remain 1 single task (no double charge)
                    r_q2 = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={
                            "action": "start",
                            "question": "台北市近五年房價指數如何變化？期間受哪些政策影響？",
                            "nonce": "llm-q2-single",
                        },
                    )
                    jq2 = r_q2.json()
                    assert jq2["batch"] == [] and jq2["active"]["kind"] == "policy" and jq2["member"]["used"] == 7

                    # Insufficient quota guard for multi-query (only 3 left for M-013, asking 4 cities -> clean rejection before dispatch)
                    r_over = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={
                            "action": "start",
                            "question": "幫我查台北、新北、桃園、高雄近五年房價指數",
                            "nonce": "llm-multi-quota",
                        },
                    )
                    assert r_over.status_code == 400 and "可用額度不足" in r_over.json()["error"]

                    print("PASS 3/6 雲端 LLM 語意解析、多題自動拆解派工、混合拒答、額度保護與 PII 遮罩")

                    # 4. Disconnect Colab mid-flight -> verify graceful fallback to deterministic rules (including multi-city!)
                    srv.shutdown()
                    srv.server_close()

                    r6 = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "start", "question": "台北市跟台南市近五年房價指數如何變化？", "nonce": "llm-fallback-1"},
                    )
                    j6 = r6.json()
                    assert len(j6["batch"]) == 2
                    assert j6["batch"][0]["area"] == "台北市" and j6["batch"][0]["state"] == "TASK_STATE_COMPLETED"
                    assert j6["batch"][1]["area"] == "台南市" and j6["batch"][1]["state"] == "TASK_STATE_COMPLETED"
                    fb_ev = [e for e in j6["history"] if e["channel"] == "LLM"][0]
                    assert fb_ev["payload"]["mode"] == "rule_fallback"
                    assert fb_ev["payload"].get("fallback_reason")
                    print("PASS 4/6 Colab 中斷後自動降級為確定性規則模式並支援多題拆解")
            finally:
                app_proc.terminate()
                app_proc.wait(timeout=10)
    finally:
        try:
            srv.shutdown()
            srv.server_close()
        except Exception:
            pass

    # 5. Adversarial LLM server MUST NOT bypass deterministic forecast / metric refusals
    adv_port = 18414
    app_port2 = 18415
    adv_srv, _ = start_recording_mock_server(adv_port, token, mode="adversarial")
    try:
        with tempfile.TemporaryDirectory() as where_str:
            where = Path(where_str)
            stage_sandbox(root, where)
            app_proc = subprocess.Popen(
                ["node", "start.mjs", "--s1-llm"],
                cwd=where,
                env={
                    **os.environ,
                    "PORT": str(app_port2),
                    "S1_LLM_URL": f"http://127.0.0.1:{adv_port}",
                    "S1_LLM_TOKEN": token,
                },
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            try:
                assert str(app_port2) in app_proc.stdout.readline().decode("utf-8", errors="replace")
                async with AsyncClient(base_url=f"http://127.0.0.1:{app_port2}", trust_env=False, timeout=10) as client:
                    rf = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "start", "question": "台北市明年房價會漲嗎？", "nonce": "adv-forecast"},
                    )
                    assert rf.json()["active"]["state"] == "TASK_STATE_REJECTED"
                    rm = await client.post(
                        "/api/lab",
                        headers={"x-realty-demo": "1"},
                        json={"action": "start", "question": "台北市每坪租金多少？", "nonce": "adv-metric"},
                    )
                    assert rm.json()["active"]["state"] == "TASK_STATE_REJECTED"
                    print("PASS 5/6 安全單調性：幻覺／惡意 LLM 無法繞過預測拒答與非支援指標攔截")
            finally:
                app_proc.terminate()
                app_proc.wait(timeout=10)
    finally:
        adv_srv.shutdown()
        adv_srv.server_close()

    # 6. Three-tier fallback (--s1-llm + --s1 when Colab is offline -> local NB)
    app_port3 = 18416
    with tempfile.TemporaryDirectory() as where_str:
        where = Path(where_str)
        stage_sandbox(root, where)
        app_proc = subprocess.Popen(
            ["node", "start.mjs", "--s1-llm", "--s1"],
            cwd=where,
            env={
                **os.environ,
                "PORT": str(app_port3),
                "S1_LLM_URL": "http://127.0.0.1:18499",  # closed port
                "S1_LLM_TIMEOUT_MS": "1500",
            },
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            assert str(app_port3) in app_proc.stdout.readline().decode("utf-8", errors="replace")
            async with AsyncClient(base_url=f"http://127.0.0.1:{app_port3}", trust_env=False, timeout=10) as client:
                r = await client.post(
                    "/api/lab",
                    headers={"x-realty-demo": "1"},
                    json={"action": "start", "question": "台北市近五年房價指數怎麼變？順便查高雄市房價與購屋補貼的關係", "nonce": "tier3-fallback"},
                )
                j = r.json()
                assert len(j["batch"]) == 2
                assert j["batch"][0]["area"] == "台北市" and j["batch"][0]["kind"] == "trend"
                assert j["batch"][1]["area"] == "高雄市" and j["batch"][1]["kind"] == "policy"
                fb_ev = [e for e in j["history"] if e["channel"] == "LLM"][0]
                assert fb_ev["payload"]["mode"] == "local_nb"
                assert fb_ev["payload"].get("fallback_reason")
                print("PASS 6/6 三層降級驗證（雲端 LLM 離線 → 本地貝氏多題分類 → 確定性規則）")
        finally:
            app_proc.terminate()
            app_proc.wait(timeout=10)

    print("ALL S1 GENERATIVE LLM CLOUD INTEGRATION TESTS PASSED")


if __name__ == "__main__":
    asyncio.run(run_suite())
