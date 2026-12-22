# herdr-office 優化藍圖（Roadmap）

這份文件整理了 `herdr-office` 目前架構盤點後的優化方向與實作建議，供後續迭代參考。

## 核心設計原則（優化時需保留的專案特質）

- **零外部 npm 相依**：維持純 Node.js 20+ 內建標準庫與 `node --test`，不引入打包工具（bundler）或龐大的第三方依賴。
- **純邏輯與渲染分離**：幾何座標、座位分配、狀態計算維持純函式（如 [`mods/office/logic.js`](./mods/office/logic.js)），方便直接用單元測試驗證。
- **程式化像素美術**：維持由 [`mods/office/art/generate.mjs`](./mods/office/art/generate.mjs) 產生三種風格 SVG，確保美術風格一致且可由程式碼精確控制。

---

## P0：架構收斂與雙螢幕體驗對齊

目前 Herdr 內建面板（GPUI：[`mods/office/main.js`](./mods/office/main.js)）與獨立桌面視窗（Web DOM：[`mods/office/web/app.js`](./mods/office/web/app.js)）各自維護了一份場景合成與閒置行為邏輯，已經開始出現功能分叉。

### 1. 補齊桌面視窗（`web/`）的中庭場景與互動操作
- [x] **同步中庭（Courtyard）與果樹澆水**
  - **現況**：[`main.js`](./mods/office/main.js) 已有中庭散步路線（`courtyardRoute`）、分頁切換與果樹澆水動畫／紀錄，但 [`web/app.js`](./mods/office/web/app.js) 的 `errandTick` 仍只包含 `["water", "window", "cat", "chat"]`，單一樓層時也會直接隱藏分頁列，無法切換至中庭。
  - **做法**：在 `web/app.js` 補上中庭分頁、果樹渲染與澆水狀態顯示，並在 `web/server.mjs` 提供 `POST /api/water` 原子更新 `shared.json`。
- [x] **讓桌面視窗支援完整雙向操作（派工、取名、開新 Agent）**
  - **現況**：[`mods/office/web/server.mjs`](./mods/office/web/server.mjs) 目前僅提供 `POST /api/focus`，副螢幕看到 Agent 閒置或做完時，仍需切回 Herdr 主視窗面板才能派工或澆水。
  - **做法**：
    1. `server.mjs` 啟動時產生隨機 Session Token 注入 `index.html`（防範跨站請求，比單純檢查 `Origin` 更穩健）。
    2. 新增本機 API：`POST /api/dispatch`（呼叫 `hc send` 並寫入 `talk.jsonl`）、`POST /api/water`（更新 `shared.json` 澆水時間）、`POST /api/start-agent`、`POST /api/rename`、`POST /api/interrupt`。

### 2. 將「場景狀態合成器」下沉至共用模組
- [x] **抽離共用的 Scene Frame 計算**
  - **現況**：`STYLES`、`RUGS`、`errandTick`、以及角色座標／會議座位／對話泡泡／遠端桌牌（`farPlates`）的合成邏輯，在 `main.js`（`scene()`）與 `web/app.js`（`renderScene()`）重複實作。
  - **做法**：在 `mods/office/logic.js` 實作純函式 `buildSceneFrame(state)` 與 `stepErrands(state)`，輸出標準化的渲染清單，讓 `main.js` 與 `web/app.js` 退化為單純的 Thin Renderer。

### 3. 模組化拆分 `mods/office/main.js`
- [x] **依職責拆檔（由約 1,480 行精簡拆分為清晰模組）**
  - **現況**：單一 `Office` 類別同時承載主場景、中庭、用量條、成員清單，以及 6 種 Overlay 彈窗（`rename`、`settings`、`meetingSetup`、`menu`、`send`、`confirm`）。
  - **做法**：拆分為：
    - `overlays.js`：右鍵選單、派工對話框、取名、確認喊停／收工、會議設定、齒輪設定
    - `usage-view.js`：上方額度圓環與計數器渲染
    - `courtyard-view.js`：中庭與果樹互動渲染
    - `view-support.js` / `bins.js`：共用狀態、執行檔解析與輔助動作
    - `main.js`：面板主骨架、按需計時器協調與房間渲染

---

## P1：效能、I/O 與跨環境穩健度

### 1. 消除 `web/server.mjs` 的 `N+1` 子程序風暴並改用 SSE
- [x] **快取終端機資訊，減少 `hc get` 呼叫次數**
  - **現況**：`web/app.js` 每 1.5 秒輪詢 `/api/state`，[`server.mjs`](./mods/office/web/server.mjs) 的 `collect()` 每次都會執行 `herdr-app ls` + `hc ls --json`，再對**每一個** live terminal 並發 `execFile("hc", ["get", addr, "--json"])`。開啟 10 個以上終端機時，Windows 每秒需建立十多個短命子程序，容易造成 CPU 波動。
  - **做法**：以終端機 `address` + 狀態簽章快取 `hc get` 結果（`createTerminalCache`），僅在新終端機出現、狀態改變或超過 15 秒 TTL 時重新查詢。
- [x] **以 SSE（Server-Sent Events）取代前端輪詢**
  - **做法**：新增 `GET /api/events` 長連線，當狀態簽章（`stateSignature`）有變化時才推送給瀏覽器，閒置時網路與序列化開銷趨近於零，且維持活躍連線期間伺服器不會誤退場；前端支援 `EventSource` 失敗時自動退回 `/api/state` 輪詢。

### 2. 將面板的 `300ms` 常駐計時器改為按需排程
- [x] **靜止時零喚醒**
  - **現況**：[`main.js`](./mods/office/main.js) 在 `init()` 註冊了 `cx.timer.every(300, ...)`，即使沒有人正在走路（`walking` 為空）、沒有新進人員（`entering` 為空）、也沒有中庭散步行程，仍每秒觸發 3.3 次檢查與 `saveSeats()`。
  - **做法**：改用單次排程函式 `scheduleTick(cx)`，計算 `walking`、`entering`、`courtyardNext` 與未過期 `reserved` 的最近到期時間，只在需要時排程 `cx.timer.after(delay, ...)`；靜止時零背景喚醒。
  - **範圍**：這裡的「零喚醒」只指原本那個 300ms 計時器。有 Agent 在工作時，面板仍每 4.5 秒啟動一次 `node subagents.mjs`，另有 10 秒一次的時鐘。

### 3. 像素 SVG 橫向合併（Run-Length Merging）
- [x] **縮減 SVG 體積與節點數（實測 137 張圖減少約 43.3% 體積，像素 100% 一致）**
  - **現況**：[`mods/office/art/generate.mjs`](./mods/office/art/generate.mjs) 的 `Canvas.map()` 對字元畫的每個像素都輸出一筆 `1x1` 的 `<rect>`，導致每張 `16x21` 角色圖約 10~13 KB，`mods/office/img/` 累積大量重複節點。
  - **做法**：在 `Canvas.map()` 掃描每一列時，將連續相同顏色的像素合併為單一 `<rect x="..." y="..." width="k" height="1" fill="..."/>`。視覺像素 100% 一致，但檔案大小、Git 儲存庫體積與渲染解析速度都會顯著提升。

### 4. 環境變數一致性、原子寫入、長文字貼上防護與 PATH 問題
- [x] **統一支援 `HERDR_APP_HOME`**
  - **現況**：`meeting.mjs` 與 `web/server.mjs` 會讀取 `process.env.HERDR_APP_HOME`，但 [`usage.mjs`](./mods/office/usage.mjs)、[`statusline.mjs`](./mods/office/statusline.mjs) 與 [`skills/herdr-team/scripts/tell.mjs`](./skills/herdr-team/scripts/tell.mjs) 寫死了 `join(homedir(), ".config", "herdr-app")`。
  - **做法**：統一以 `process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app")` 解析資料目錄。
- [x] **`talk.jsonl` 併發寫入保護**
  - **現況**：`main.js` 的 `logTalk()` 與 `tell.mjs` 的 `log()` 在截斷保留最後 100 行時直接覆寫原檔，若多個 Agent 同時傳話可能發生競態遺失紀錄。
  - **做法**：平時僅做 `appendFile`，截斷整理時改用 `.tmp` 寫入後 `rename` 原子替換。
  - **補正**：上面的做法只解決「檔案寫到一半」；三個地方各自「讀取→截斷→改名」，跨程序同時寫入還是會掉紀錄。第五批改成只有 `talk-log.mjs` 負責寫入：一律只附加一行，滿 96 KB 就把整個檔案改名為 `talk.old.jsonl`，讀取時兩個檔案合併。
- [x] **`hc send` 長文字折疊吞 Enter 防護與 `hc` 路徑自動解析**
  - **現況**：Codex CLI、Claude Code、agy 等 TUI 收到長文字貼上時會折疊為 `[Pasted Content N chars]` 並可能吞掉 `hc send` 緊接的 Enter，導致訊息停在輸入框未送出；且子執行環境（如 Codex 沙盒）可能精簡 `PATH` 導致找不到 `hc`。
  - **做法**：在 `tell.mjs`、`meeting.mjs` 與 `main.js` 加入送出後狀態檢查（若原為 `idle`／`done` 且未進入 `working` 或推進 `turn`，自動補送 `hc keys <addr> enter`），並補上 `%LOCALAPPDATA%\Programs\herdr-core\hc.exe` 等預設安裝路徑 fallback。
- [x] **解決 macOS 從 Dock 啟動找不到 `node` 的問題**
  - **現況**：macOS GUI App 不一定繼承 shell（nvm / Homebrew / Volta）的 `PATH`，導致面板 `exec("node", ...)` 或 `exec("hc", ...)` 可能失敗。
  - **做法**：在 `install.sh` / `install.ps1` 安裝時將當下偵測到的 `node` 與 `hc` 絕對路徑寫入 `~/.config/herdr-app/data/office/env.json`（並加入常見路徑 `/opt/homebrew/bin`、`~/.local/bin` fallback），供 `main.js` 與 `server.mjs` 優先呼叫。

---

## P2：多 Agent 協作與觀測功能進化

### 1. 會議系統（`meeting.mjs`）體驗升級
- [x] **第 1 輪平行獨立發言 → 後續輪次交叉討論**
  - **現況**：[`mods/office/meeting.mjs`](./mods/office/meeting.mjs) 全程序列執行（A 講完才換 B），人數多時等待時間長，且第 1 輪容易受第一位發言者錨定。
  - **做法**：第 1 輪同時發送給所有與會者平行撰寫各自觀點，全部完成後彙整進 `transcript.md`，第 2 輪起再針對彼此意見補充或反駁。
- [x] **會議結論「一鍵轉派工」**
  - **現況**：會議結束後產生 `summary.md` 與 `transcript.md`，使用者需自行打開檔案複製任務再逐一派工。
  - **做法**：請總結者在產出 `summary.md` 的同時輸出一份結構化 `actions.json`（包含建議負責的 Agent 與任務描述）；面板點擊「會議紀錄／結論」時可直接顯示勾選清單，按一下即透過 `hc send` 分派給各與會 Agent。
- [x] **會議室即時發言摘要泡泡**
  - **做法**：當某位參與者完成該輪發言檔寫入時，`meeting.mjs` 將單行乾淨摘要前 44 字寫入 `meeting.json` 的 `last_speech`，讓會議室畫面上方浮現剛剛講的重點，不必等整場結束才看得到內容。

### 2. 茶水間「傳話與派工歷史抽屜」
- [x] **保留可回溯的協作時間軸**
  - **現況**：Agent 透過 `tell.mjs` 傳話或使用者派工的泡泡只顯示 10 秒（`TALK_MS = 10000`），視線離開一下就會錯過誰找誰幫忙。
  - **做法**：直接讀取現有的 `data/office/talk.jsonl`（已保留最近 100 筆），在標題列新增「對話紀錄」小按鈕，展開最近傳話時間軸（發話者 → 收話者、時間、內容摘要），點擊即可跳轉至該 Agent。

### 3. 額度燃燒速率預警（Burn Rate）與「沒精神」恢復倒數
- [x] **額度消耗配速（Pacing）提示**
  - **現況**：額度圓環只看絕對剩餘比例（`>40%` 顯示綠色），若 5 小時視窗剛開始 30 分鐘就用掉 50%，雖然仍是綠色但其實即將觸頂。
  - **做法**：比對「視窗已經過時間比例」與「已消耗額度比例」，當消耗速度明顯超前時，在圓環樣式或 Tooltip 提示預估觸頂時間（例如：`依目前速度約 45 分鐘後達上限`）。
- [x] **`tired`（額度耗盡趴桌）狀態顯示恢復時間與重置提醒**
  - **做法**：結合 `status_msg` 解析或 `usage` 的 `resets_at`，在趴桌角色的 Hover 卡片顯示「預計 HH:MM 恢復」，並可選擇在額度重置時發送 `notify()` 提醒。

### 4. 補齊 `agy` 與 `Codex` 內建子代理（實習生）偵測
- [x] **解析本機對話紀錄繪製子代理**
  - **現況**：目前僅支援 `hc run` 子終端機與 Claude Code 的 `subagents/*.meta.json`（且 Claude 需等狀態列回覆過一次才有對應表）。
  - **做法**：
    - **agy（Antigravity CLI）**：可讀取 `~/.gemini/antigravity-cli/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` 中的 `invoke_subagent` 紀錄，追蹤執行中的子代理。
    - **Claude Code fallback**：除了依賴 `statusline.mjs`，也可由終端機 `cwd` 比對 `~/.claude/projects/` 下最新活躍的 `.jsonl`，讓剛啟動第一輪就派發子代理的對話也能即時顯示實習生。

---

## P3：測試防禦與開源發佈準備

- [x] **強化 [`scripts/sidebar.mjs`](./scripts/sidebar.mjs) 的錨點檢查**
  - 目前 `patchTabsSource()` 依賴固定字串替換 Herdr 的 `tabs` Mod；若未來 Herdr 改動原始碼格式找不到 anchor，目前會回傳 `changed: false` 並印出 `already configured` 靜默跳過。應改為「既未包含 `office` 按鈕、又找不到替換錨點時明確拋錯提示」。
- [x] **GitHub Actions 加入 Windows 測試矩陣**
  - 在 [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) 將 `runs-on` 擴充為 `ubuntu-latest` 與 `windows-latest` matrix，自動驗證 `install.ps1`、Windows 路徑處理與目錄連結邏輯。
- [x] **自動產生無敏感資訊的 `preview.png`**
  - 寫一支開發腳本啟動 `demo` 模式與 `web/server.mjs`，透過無頭瀏覽器固定視窗尺寸自動截取乾淨的辦公室預覽圖，方便發佈至 `herdr.dev/mods`。
- [x] **補齊 `LICENSE` 授權條款檔案**

## UI/UX 三批改造

- [x] 五世界（現代／木質／夜間／公會／星際）、分層窗景與石磚／艙板、智慧螢幕、機櫃燈號及排隊標籤修正。
- [x] 深淺色卡片外殼、快速世界切換、工具與動作標籤、名冊與舞台雙向高亮。
- [x] 352px 窄視窗防溢出、固定 DPI 預覽參數、960px 起三欄戰情室、雙景並排、即時終端機檢視器與內嵌派工。

第三批完成本機程式碼與測試；未同步安裝版，352px／440px／寬螢幕實際畫面與真實終端機互動仍待驗收。

### 第四批：`modern` 風格 2.5D 等角場景與玻璃外殼（本機進行中，尚未提交）

> 與下方 P4-0「底部橫條全景」是不同方向：本批把 `modern` 風格的場景改成等角（Isometric）視角並改版外殼；橫條全景尚未開始。

**已寫入本機程式碼（尚未提交、尚未補測試、尚未實機驗收）**

- [x] **等角場景幾何與邏輯（`logic.js`）**：新增 `ISO_*` 常數與 `isoSeatAt`、`isoSpot`、`isoErrandSpot`、`isoQueueLabel`、`isoSceneFootLabels`、`buildIsoSceneFrame`；僅 `modern` 走等角（`isIsoStyle`），其他風格維持原流程。固定 2 個桌島、8 個座位。專案色牌 `RUGS` 換色，避開狀態色。
- [x] **等角素材產線**：`art/iso-modern.mjs`（新增）與 `img/iso/`（新增，245 個檔案：角色、地毯、「你的桌子」、玻璃背景）；`art/generate.mjs` 串接 `writeIsoModernAssets`；額度圓環改為 44×44 viewBox 並重新產出 108 個 SVG。
- [x] **以「待辦」為中心的場景**：「你的桌子」卡片依狀態顯示「等你回覆」／「待驗收」／「無待辦」，只畫佇列第一位並以 `+N` 收合其餘；標頭新增「前往 →」按鈕；工作中改以螢幕 LED 表示，每個桌島最多一個工作泡泡。
- [x] **深藍玻璃外殼（`main.js` 的 `shellTheme`）**：標頭、頁籤、名冊、額度條改版；「中庭」頁籤移到樓層之後；「對話」更名為「傳話紀錄」；名冊欄位寬度固定、任務與專案同名時顯示「—」。
- [x] **額度面板（`usage-view.js`）**：圓環加底色、剩餘 ≤ 40% 閃爍、窄版縮小；`Gem` 顯示為 `Gemini`、`3P` 顯示為「外模」；方案名稱移入提示；長條改顯示「剩 X% · Y% 已用」。
- [x] **網頁端同步（`web/app.js`、`index.html`）**：等角場景、額度與名冊改版、搜尋與世界風格收進頁籤工具鈕（`/` 開搜尋）、「前往」按鈕；新增 Canvas 即時背景（視窗隱藏時停止、閒置降為約 5 fps）；視窗隱藏時暫停輪詢與計時器。
- [x] **預覽截圖**：`scripts/preview.mjs` 新增以 CDP 等待圖片載入後截圖（失敗退回原方式），`preview.png` 重新產生。
- [x] **閒置自動關閉**：`web/server.mjs` 由 5 分鐘縮為 90 秒、檢查間隔 30 秒改 15 秒（配合隱藏即暫停輪詢）。

**待辦與風險**

- [x] 已為等角座位、站位、跑腿、標籤與 `buildIsoSceneFrame` 補 `tests/logic.test.mjs`（2026-12-11）；完整測試通過。
- [ ] 跑完整測試並實機驗收（面板各停靠方向、352px／440px／寬螢幕、淺色主題、日夜與 dusk 素材、超過 2 個桌島的樓層分頁）。
- [x] 主要路徑用 SSE 長連線，視窗隱藏不會被關；退回輪詢時，隱藏狀態每 30 秒 ping 一次保活（`/api/ping` 會更新 `lastSeen`）。90 秒仍需主管確認是否為預期值。
- [ ] 版面高度（`topZoneH = 38+96+14+TABS_H`）為寫死尺寸，標頭或額度條高度一改會錯位，考慮改由實際量測取得。
- [ ] Canvas 即時背景與靜態 `glass-*.svg` 是兩套畫法，需決定保留哪一套或抽共用，避免雙份維護。
- [ ] `preview.png` 由 115 KB 增為 558 KB，評估壓縮（本機無 pngquant／sharp，暫未處理）。
- [x] 已移除 `main.js` 中未使用的 `chattedWith`（`web/app.js` 內的仍有使用）。
- [ ] 本批改動的頁籤順序、「傳話紀錄」、名冊版型為全風格共用，確認其他四種風格的外觀是否可接受。
- [ ] 與 P4-0 的關係：P4-0 描述的「360px 名冊欄、固定長寬比俯視房間」現況已被本批改動，開工前先更新該段現況。

### 第五批：狀態、走路與寫入可靠度重構（本機完成，尚未提交、尚未實機驗收）

依 2026-12-21 架構評分的五項優先順序處理。

- [x] **獨立模式偵測快取（`file-cache.mjs`）**：對話檔的修改時間和大小沒變就沿用上次解析結果，資料夾清單每 5 秒掃一次。
- [x] **狀態防抖（`settleStatuses`）**：同一狀態至少停留 4 秒，`blocked` 立即生效；回合還開著的 Agent 安靜 3 分鐘內仍算工作中。Hook 事件會過期，也不再套到同資料夾的其他對話。
- [x] **狀態持續時間由伺服器提供（`since`）**：重開視窗不歸零；GPUI 面板補上久候、加班、打盹標記，和網頁端共用 `timeBadge`。
- [x] **沿走道走路（`trackWalks`）**：路點圖加最短路徑，不穿桌子；依距離計時；像素角色有上下左右、等角角色有四個斜向的走路圖；兩端共用一份場景合成器（刪除 `buildIsoSceneFrame`）。
- [x] **會議發言與傳話紀錄**：發言檔以 `<!-- done -->` 收尾才算寫完；`talk.jsonl` 見 P1 第 4 項的補正。
- [x] **預覽與示範影片不啟動 `agy`／`codex`**：原本會用假的家目錄執行 `agy`，跳出 Google 登入頁，也可能把真實額度拍進 `preview.png`；現在只讀假資料，並固定用深色拍攝。
- [x] **淺色模式可讀性**：標題列、頁籤列、側欄原本是深色底配深色字，改為淺色玻璃底，狀態字加深。
- [x] **視覺審查修正**：名冊時間標記改短、不再壓字；走路時「做完了」只留 ✓，不蓋住「等你回覆」；椅背縮小，衣服露得出來；你的桌子旁留出一人寬的走道。
- [ ] 在 Herdr 實機確認面板端的走路、標記與傳話紀錄（目前只有以假的 GPUI 介面測過）。
- [ ] 352px 窄視窗下，木質／夜間／公會／星際四種場景被縮得很小且底部裁切（這批之前就有）。
- [ ] 多人同時走同一條走道會疊在一起；現代世界入座時會踩過沙發前緣。
- [ ] 深色模式右側面板太透、專案標籤白字對比不足（這批之前就有）。

---

## 下一階段：底部橫條全景模式、角色生命感與場景資訊化（參考 DustyPolk/herdr-office）

延續「零外部 npm 相依、純邏輯抽離至 `logic.js`、程式化 SVG 產圖（`art/generate.mjs`）、GPUI 面板與獨立桌面視窗雙端同步」原則，依使用者最優先需求（**底部長條全景呈現**）與**實用價值 × 實作成本**排序以下優化方向：

| 優先級 | 項目 | 對應亮點 | 核心價值 |
|---|---|---|---|
| **P4-0（最優先）** | 底部橫條全景模式（Bottom Strip View） | 橫向長條貼底呈現 + `ctrl-shift-i` 一鍵收合 | 在終端機正下方鋪滿全寬的 2D 橫向剖面辦公室，零多餘外殼、不佔水平寬度 |
| **P4-1** | 時間維度的狀態升級 | ① 久候警報、完工慶祝、加班、打盹 | 直接強化 `blocked > done > working > idle` 視覺層級，零額外背景程序 |
| **P4-2** | 場景資訊化（核心道具） | ④ Git Branch 便利貼、工具馬克杯、事故牌、最佳員工 | 把常用資訊自然融入橫條牆面與桌面，不靠堆疊額外 UI 卡片 |
| **P5-1** | 遠端 Agent 視訊牆（REMOTE） | ③ 跨機器 Agent 偵測與牆上視訊格 | 避免遠端 Agent 混佔實體座位，多主機狀態一目了然 |
| **P5-2** | 完整生命週期演出 | ② 收工抱紙箱離場、實習生戴學士帽畢業 | 補齊進場 → 工作 → 離場／畢業敘事，強化角色生命感 |
| **P5-3** | Herdr 原生整合與零計時器動畫 | ⑤ 原生空間配色／圖示、`setAgentOrder` 與 `.frames()`／`.loop()` | 貼合 Herdr 生態體驗、進一步降低背景喚醒頻率 |
| **P6** | 趣味彩蛋與節慶／天氣氛圍 | ④ 披薩派對、⑤ 季節裝飾與選配窗外天氣 | 提升長期陪伴感與記憶點，不影響核心工作流 |

---

### P4-0：底部橫條全景模式（最優先）

- [ ] **全寬橫向剖面場景與設定選單切換（Strip Mode）**
  - **現況**：目前面板停靠底部（`dock === "bottom"`）時，仍保留 38px 頂欄、36px 分頁列與右側 360px 額度＋名冊欄，中央仍是固定長寬比的俯視房間，高度偏高（360px）且兩側留白，無法像橫向長條般緊貼終端機下方鋪滿全寬。
  - **做法**：
    1. **預設維持右側邊欄，於齒輪「設定」彈窗切換**：預設仍維持現有右側邊欄體驗；在齒輪「設定」彈窗中（與「面板位置：左／右／上／下」並列或整合）提供「呈現模式：戰情面板／長條全景」切換（切到「下／上」並選「長條全景」即改為貼底／貼頂全寬長條）。長條模式下隱藏頂欄、分頁列與右側 360px 名冊欄，把 100% 畫布留給像素辦公室；狀態計數融入牆上白板，角落保留齒輪設定鈕以便隨時切回側邊欄，既有左鍵前往、右鍵完整選單（派工／偷看／喊停／收工／取名）與懸停卡片全部保留。
    2. **橫向全景幾何純邏輯（`logic.js`）**：新增 `buildStripFrame(state)` 純函式，依實際寬高（預設高約 220–250px，可拖曳 170–520px）計算等比縮放與由左至右的連續空間配置：**出入口門 → 書桌列（動態增桌，超過 6 人自動排第二排）→ 咖啡吧台／飲水機 → 沙發休息區 → 貓跳台／植栽**；寬螢幕兩側自動填補窗戶與家具，窄視窗依優先序優雅隱藏次要裝飾，確保零重疊、零裁切。
    3. **橫向剖面 SVG 素材（`art/generate.mjs`）**：以現有程式化 SVG 管線新增橫向剖面所需物件（連續護牆板與木地板、側向書桌／轉椅／螢幕、咖啡吧台、飲水機、正面沙發、落地燈／貓跳台／植栽、實習生圓凳），並相容五種世界主題與日夜光影。
    4. **停靠高度與快捷鍵收合**：停靠底部且啟用長條全景時調整 `repositionPanelLayout` 預設尺寸（`px: 250`、`min: 170`、`max: 520`），並在 `scripts/sidebar.mjs` 與安裝腳本補上 `keys.json` 快捷鍵（`layout:office` 下 `ctrl-shift-i` 執行 `layout.toggle:office`）一鍵開關底部辦公室條。
    5. **雙端同步與驗收**：Herdr 面板（`main.js`）與獨立桌面視窗（`web/app.js`，支援扁長視窗或設定切換橫條場景）共用 `buildStripFrame`，補齊 `tests/logic.test.mjs`、`tests/panel.test.mjs`、`tests/web-app.test.mjs` 單元測試與 `preview.png` 視覺檢查。

---

### P4：核心狀態辨識與場景資訊化（高優先）

#### 1. 時間維度的狀態升級
- [ ] **Blocked 久候警報（> 5 分鐘）**（進度：計時由伺服器與 Herdr 的 `since` 提供，兩端名冊的時間標記（久候 `12 分`、加班 `75 分`、打盹 `zZz`）已完成並有測試；場景內的紅燈、冒汗、疊咖啡杯、沙發打盹姿態、慶祝動畫尚未做）
  - **現況**：`blocked` 同事會到你的桌子排隊並顯示閃爍「等你回覆」，但等 10 秒和等 10 分鐘的視覺強度相同。
  - **做法**：在 `logic.js` 依 `spaces()` 的 tab `changed_at` 計算等待時長；超過 5 分鐘觸發警報旗標，於 `main.js` 與 `web/app.js` 加上桌上方閃爍紅燈、微弱紅色脈動提示與加強版氣泡（`HELP!!`）。
- [ ] **Done 完工慶祝（搖鈴 + 彩帶）**
  - **做法**：在 `done` 狀態下於原辦公桌或排隊處補上桌鈴搖晃 `ding!` 與輕量彩帶飄落動畫（GPUI 用原生 `.loop()`，Web 用 CSS keyframe），切過去檢視後自動收起。
- [ ] **Working 加班表現與 Idle 久置打盹**
  - **做法**：依 `working_since` 判斷連續工作超過 30 分鐘顯示冒汗、超過 60 分鐘於桌面疊出額外咖啡杯；閒置超過 10 分鐘於休息區沙發切換為打盹姿態與 `zZz` 輪播泡泡。

#### 2. 場景資訊化（將狀態融入辦公室道具）
- [ ] **桌邊 Git Branch 便利貼與工具馬克杯**
  - **現況**：目前桌面上僅以智慧螢幕配色區分任務類型，尚未直接呈現分支名稱與工具識別小物。
  - **做法**：讀取 `panes()` 的 `branch`（桌面視窗由 `web/server.mjs` 一併帶出），在島桌或 Hover／近景處呈現簡潔的分支便利貼；並於 `art/generate.mjs` 依工具色繪製桌面馬克杯（Claude 橘、Codex 灰白、agy 藍等）。
- [ ] **牆上「零事故天數」與「本月最佳員工」看板**
  - **做法**：在 `shared`／本機設定保存上次出現 `blocked` 的時間戳，牆面掛上 `DAYS SINCE LAST INCIDENT` 指示牌（有人 `blocked` 即歸零閃紅 `0`）；並依 `terminals()` 的 `turn` 次數挑出最活躍同事，在牆上金框顯示頭像與專案名稱。

---

### P5：跨主機場景、角色敘事與 Herdr 原生整合（中優先）

#### 1. 遠端 Agent 的「REMOTE 視訊牆」
- [ ] **偵測跨機器 Agent 並於牆面視訊螢幕呈現**
  - **現況**：目前未區分本機與遠端機器位址，跨機器 Agent 會與本機同事共用島桌座位。
  - **做法**：在 `logic.js` 以 `address.includes("/")` 分離遠端 Agent，於辦公室後牆繪製「REMOTE 視訊牆」格狀頭像（藍框工作、紅閃 blocked、綠勾 done、暗底 `zZz` idle），點擊格子直接跳轉至對應終端機；支援雙端同步與單元測試。

#### 2. 完整生命週期演出（收工離場與實習生畢業）
- [ ] **收工抱紙箱離場**
  - **現況**：新進同事會從玻璃門走進來，但終端機關閉時角色會直接從場景消失。
  - **做法**：在 `logic.js` 記錄上一幀存活名單，當同事離線時產生短暫 `leaving` 走動行程，由原位置抱著盆栽紙箱走到門口並開啟門扇後移除。
- [ ] **實習生畢業儀式**
  - **做法**：當 Claude Code／agy／Codex 或 `hc run` 子代理完成結束時，保留短暫畢業狀態（戴學士帽鞠躬顯示 `🎓 thx!`），隨後走向門口離開。

#### 3. Herdr 原生整合與零計時器動畫優化
- [ ] **整合原生空間配色／圖示與 Agent 排序**
  - **做法**：在 `main.js` 優先讀取 Herdr 的 `shared("space.colors")` 與 `shared("space.icons")` 作為專案地毯與名冊代表色（無值時退回現有 `RUGS` 預設色），並呼叫 `setAgentOrder(...)` 與 Herdr 保持一致。
- [ ] **以 GPUI 原生 `.frames()`／`.loop()` 取代部分輪詢更新**
  - **做法**：將純視覺輪播（如 `z / zZ / zZz`、閒置閒聊泡泡、閃爍燈號）全面改由 GPUI 原生 `.frames()` 與 `.loop()` 驅動，進一步降低背景喚醒頻率。

---

### P6：趣味彩蛋與節慶／天氣氛圍（低優先）

#### 1. 群體成就「披薩派對」
- [ ] **短時間多筆完工觸發休息區派對**
  - **做法**：在 `logic.js` 追蹤滑動時間窗內的完工事件（例如 5 分鐘內累計 3 次 `done`），觸發外送員抱披薩進門放置於休息區，並在接下來 8 分鐘內讓閒置同事聚集享用並輪播慶祝泡泡（`🍕 nom`）。

#### 2. 季節裝飾與可選配窗外天氣
- [ ] **純本機日期驅動的季節限定裝飾**
  - **做法**：零網路、純依系統日期於 `art/generate.mjs` 與場景層疊加季節小物（10 月～11 月初萬聖節南瓜、12 月聖誕樹與閃爍燈串、跨年／情人節橫幅），五種世界主題皆保持視覺協調。
- [ ] **可選配即時窗外天氣（預設關閉）**
  - **做法**：在設定選單提供「窗外即時天氣」開關（預設關閉以守隱私與離線優先原則）；啟用後才低頻查詢 Open-Meteo，於現代／木質主題窗景疊加雨、雪、霧或雷雨動畫，且維持可手動指定天氣供預覽測試。
