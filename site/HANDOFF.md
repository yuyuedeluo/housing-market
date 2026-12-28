# 房市智詢 · 第 13 組操作與交接

## 展示範圍

雲端版使用 D1。離線 HTML 使用瀏覽器內的 SQLite，所有內容都由同一份程式碼處理。兩者不共用資料。展示角色是虛構帳號，可由站台持有人切換。請勿輸入真實會員資料。數值、來源、政策事件與第 11 組回應為教學用模擬。規則式 Agent 不需要推論金鑰。基準為第 11 組 2026 年 12 月 28 日進度報告第 3 至 5 頁。

## 85 秒展示

| 時間 | 操作 | 說明 |
|---|---|---|
| 0–12 秒 | 會員查詢送出預設問題 | 缺少地區，S3 已把查詢條件交給第 11 組。 |
| 12–25 秒 | 指出 task_id 與預留 1 次。重新整理頁面，再點台北市 | 同一個任務接續處理。 |
| 25–37 秒 | 點來源 1 | 顯示資料期間、來源編號、原文位置及子任務編號。 |
| 37–52 秒 | 任務追蹤展開 JSON，按重查原任務 | 送出內容不含會員身分，額度只扣一次。 |
| 52–66 秒 | Agent 與 MCP 選 S4，執行用量再測試越權 | 可讀用量，禁止寫入知識庫。 |
| 66–85 秒 | 右上角會員資料申請研究會員，進員工工作台核准 | S4 整理申請，員工決定，後端更新權益。 |

時間是講解建議。若要多留時間給觀眾，可把員工審核改到問答時示範。

## 可重現的情境

- Q5 不指定地區會進入 TASK_STATE_INPUT_REQUIRED。補地區沿用原 task_id 和 trace_id，補件期限 30 分鐘，下一次讀寫會清理過期預留。
- Q2 點「趨勢與政策」。模擬兩個平行子任務，Agent 5 遇到政策引文缺漏後要求補查一次。點「來源 2」查看原文與 record_ref。這些資料只示範溯源，不能拿來判定政策效果。
- Q7 點「預測拒答」。下游工作清單為空，預留全數釋放。輸入「請給我屋主聯絡方式」則在第 13 組攔下，無 A2A 封包。
- 一句多題合規拆解：輸入如「台北市跟高雄市近五年房價怎麼變？」或「台北近五年房價走勢，順便查高雄的購屋補貼與房價關係」，系統會自動拆解為多筆獨立合規任務（最多 6 筆、事前核對總額度、同城市趨勢與政策自動合併為 1 筆），各自去識別化送出並於右側「最近任務」與「任務追蹤」顯示；若句中混合合規題與預測題，合規題照常完成、預測題獨立拒答不扣額；若含敏感個資則整句攔截。
- 勾選「模擬回應逾時」後送出 Q2，可查原任務再重試，也可取消或模擬失敗。系統只在示範端明確允許安全重送時重試。若對方還在工作，維持預留。
- 點左上角會員查詢或「新查詢」不會清除任務。任務追蹤可重開待補件記錄。查詢清單先列待辦，再列最近已完成任務，最多顯示 60 筆。
- 方案與額度均為教學配置。免費 10、收費 30、研究 50，各自為該帳戶累計上限。核准後新任務能匯出 CSV，舊任務維持原權益。無付費行為。

## 模組邊界

- server/lab.ts 處理流程、額度、審核和事件。會員點送出時，先以 nonce 建任務和預留，再派工。quota_ledger 每筆任務只有一列，結算與 revision 檢查同批提交。events 只經追加介面寫入，未實作資料庫層不可竄改存證。
- server/mcp.ts 實作 JSON-RPC 工具呼叫、列舉和角色白名單。內部工具以同程序呼叫進入後端分派器。app/mcp/route.ts 另提供 HTTP POST /mcp，外部 observer 只能呼叫 demo_capabilities 和 task_status。禁止寫入權益或知識庫。
- app/api/lab/route.ts 是教學操作入口。選示範角色只限私有沙盒。員工模式的隨機權杖限時 30 分鐘，站台擁有者可自行切換，無正式員工登入。離線版也沒有可信的瀏覽器外權限邊界。
- db/schema.ts 定義 members、plans、tasks、quota_ledger、events、plan_requests、staff_sessions、write_guard。原句只在目前畫面供對照，資料庫保存規格化問題。第 11 組模擬端沒有 DB 參照。
- server/partner.ts 提供型別 Packet、Partner 及 mock11。server/adapter.ts 是預留的 HTTPS 轉接器。把確認過的 codec 與服務端憑證注入 serviceAdapter，再將傳回值作為 run 的第四個參數。現在沒有連線至任何第 11 組主機。

## 串接前要共同確認

1. 請第 11 組提供 Agent 1 的測試端點、Agent Card、協定版本、驗證方式及範例。不要讓前端決定服務網址。雙方確認 task_id 由哪方配置，若對方另發 ID，要持久保存一對一映射。
2. 目前 send、continue、get、cancel、retry 是內部操作，RETRY_ALLOWED 也是示範狀態。正式接軌時由 codec 對應到雙方 SDK。對方尚未確認可安全重送時只查狀態。驗證回應結構、大小、來源、內容及識別碼後才可呈現或保存。
3. 下階段資安先將登入主體綁定會員與員工角色，停用角色模擬、分開員工與會員 API、加入操作速率限制、申請與核准分離、稽核保留政策及外部存證。正式端再加派工佇列、可回收租約、遠端去重與定期對帳。
4. 可另接 Colab 或其他推論主機做 S1 問題分類。模型僅接收去識別條件，輸出只能是既有列舉值。失敗時退回規則。模型不具備資料庫、核准、改額度或知識庫權限。

## 本機重現

Node.js 24 環境可直接執行原始碼包附的 start.mjs。預設只監聽本機，瀏覽器開啟終端顯示的網址。使用獨立 SQLite 檔案，可供測試 HTTP MCP。開發用的網站程式與資料庫遷移另放在 site 目錄，原始專案預設使用 Vinext 和 D1。單檔 HTML 可直接以瀏覽器開啟。

## 直接啟動

完整解壓後，在此目錄開啟終端。需 Node.js 24，預先打包的版本不用 npm 安裝即可執行。請用瀏覽器開啟終端顯示的本機網址。直接開啟此資料夾裡的 index.html 會缺少後端。如不需服務端，請用旁邊的「房市智詢_跨組互動版.html」。

```sh
node start.mjs
```

以 Ctrl+C 停止。第一次啟動會建立 members.sqlite，之後重開同一目錄會讀取原資料。不要把含本機資料的資料夾直接公開。若 8313 埠已用，請修改 PORT 環境變數。

### 選配 S1 分類器

```sh
node start.mjs --s1
```

程式會讀取 s1-weights.json。輸入「高雄市房價與購屋補貼的關係」，模型會建議查詢政策。同一個例子在純規則模式下只會回答房價趨勢。它採字元樸素貝氏分類，並非生成式 LLM。模型只補充已通過規則的趨勢題，不能繞過權限、敏感資訊或預測類攔截。合成語料很小，僅供示範。此選項只在本機後端可用，線上與單檔版預設為規則模式。

以 Python 3 執行 train_s1.py 可重建權重。也可在 Colab 開啟 S1_Colab.ipynb，依序執行後下載權重到本機目錄。無須提供金鑰或公開網路服務。筆記本的訓練程式已於本機測試，未進入 Google 帳戶執行。

### 選配 S1 雲端生成式 LLM（Colab + Qwen 2.5 3B Instruct + FastAPI）

本專案已內建生成式小模型雲端串接（`S1_LLM_Colab.ipynb`、`s1_llm_server.py`、`site/server/llm.ts`），將小型生成式模型接於 S1 使用者窗口進行自然語言結構化理解（`intent`、`region`、`period`、`metric`、`missing_fields`），並保留三層降級與確定性安全邊界。

1. **啟動雲端推論服務（Google Colab T4 GPU）**：
   - 上傳並開啟 `S1_LLM_Colab.ipynb`，執行階段選取 **T4 GPU**，依序執行即可載入 `Qwen/Qwen2.5-3B-Instruct`（4-bit 量化）、啟動 FastAPI 並透過 Cloudflare Quick Tunnel 取得公開 HTTPS 網址與隨機 Bearer Token。
   - 若僅需本機免 GPU 驗證串接流程，可先執行模擬服務：`S1_LLM_TOKEN=demo python s1_llm_server.py --mock --port 8000`。
2. **本機後端串接啟動**：
   ```powershell
   # Windows PowerShell
   $env:S1_LLM_URL="https://xxxx.trycloudflare.com"
   $env:S1_LLM_TOKEN="realty-xxxx"
   node start.mjs --s1-llm
   ```
   ```sh
   # macOS / Linux（可併用 --s1 啟用「雲端 LLM → 本地小模型 → 規則」三層降級）
   S1_LLM_URL="https://xxxx.trycloudflare.com" S1_LLM_TOKEN="realty-xxxx" node start.mjs --s1-llm --s1
   ```
3. **雲端版（Cloudflare Worker）串接**：
   - 於 Worker 環境變數設定 `S1_LLM_URL`、`S1_LLM_TOKEN` 與選填 `S1_LLM_TIMEOUT_MS`（預設 `10000`），`app/api/lab/route.ts` 即會自動啟用。
4. **安全與降級保證**：
   - 送出至 Colab 前會先於第 13 組後端完成確定性敏感詞初篩與常見個資遮罩（電話、證號、信箱、稱呼）；已命中敏感詞的提問不會外送至 Colab。
   - 模型僅作理解與建議，不持有資料庫憑證，無法改額度、核准方案或寫入知識庫，亦無法放寬預測拒答與非支援指標限制。
   - Colab 斷線、逾時或格式異常時會自動退回本地小模型或確定性規則模式，並於「任務追蹤 → 通訊與稽核」記錄 `LLM` 事件（含結構化 JSON 與降級原因）。
   - 本機可查看 `GET http://127.0.0.1:8313/api/llm-status` 確認連線健康狀態（不含 Token），或執行 `python verify_llm.py` 跑完整端對端整合測試。

### MCP 客戶端

本機端點為 http://127.0.0.1:8313/mcp 。觀察者可使用 tools/list、tools/call，無法切換為 S1 到 S5 或員工。伺服器內部的 S1 至 S5 透過同一工具分派器進行 JSON-RPC 呼叫，不需要啟動五個獨立服務。MCP 用戶端可將 task_id 更換為頁面實際編號後讀取狀態。

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"task_status","arguments":{"task_id":"T-1234567890"}}}
```

獨立整合測試需要 Python 3.11 或以上、mcp 1.29.0、httpx 0.28.1 和 Node 24。執行 python verify_mcp.py 即可，會在臨時資料夾測試兩種模式，不會更動既有資料庫。

### 重新建置

site 為線上程式原始碼，未包含站台身分、憑證或正式資料。首次開發請在 site 目錄執行 npm ci，並於 lab-tools 目錄執行 npm install。之後從 site 目錄執行下列命令。網站框架的本機遷移與預覽方式見 site/README.md。重新打包會產生新的 engine.mjs、index.html 和離線 HTML。

```sh
node --import tsx tests/demo.mjs
node ../lab-tools/local.cjs
node ../lab-tools/make.cjs
node ../lab-tools/testdom.cjs
```

線上、單檔和本機各有獨立資料庫，彼此不會同步。離線版重開依賴瀏覽器允許儲存本機檔案資料，請固定用相同瀏覽器及檔案位置。員工畫面與會員畫面展示同一份資料，跨視窗請使用重新整理。
