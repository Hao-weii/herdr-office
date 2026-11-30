# herdr-office

Herdr 桌面 App 的像素辦公室面板。每個在 Herdr 裡跑的 coding agent（Claude Code、Codex、agy）都是辦公室裡的一個人：工作中的坐在位子上打字，等你回覆或做完的走到你的桌子排隊，閒置的去休息區。面板上方顯示各工具的剩餘額度，也可以讓 Agent 互相傳話、開會。

## 功能

![辦公室示範預覽（使用虛構資料）](preview.png)

| 功能 | 說明 |
|---|---|
| 辦公室場景 | 開放式辦公區、你的桌子、休息區，開會時多一間會議室。狀態一變，人會走到對應的區域 |
| 島型桌 | 每張島桌 4 個座位，兩人背對、兩人面向你。新的 Agent 從門口走進來，自己挑位子：先坐自己專案的島桌，沒空位就占一張空島桌。坐下就不換，別人進出不會讓大家重新洗牌 |
| 專案分組 | 每張島桌屬於一個 Space（專案），鋪上那個專案的顏色；牆上的色牌標出顏色對應哪個專案，滑過島桌也看得到 |
| 多間辦公室 | 一間坐滿（以看得清楚的大小為準）就開下一間，上方出現「1F · 2F」標籤；有人等你回覆的樓層會亮紅點。同一個專案盡量待在同一間 |
| 操作 Agent | 左鍵前往；右鍵開選單，項目依狀態變：等你回覆的「前往回覆／偷看」，工作中的「偷看／補充交代／喊停」，閒置的「派工」，做完的「前往驗收／交代下一件事」，另有釘選、取名、收工。喊停和收工會先確認 |
| 派工 | 從選單送一句話給 Agent（貼進它的輸入框並按 Enter），你的桌子上會冒出「你 → 誰：內容」的泡泡 |
| 開新 Agent | 點空位就在那個專案開一個你最常用的 Agent，它會走進來坐到你點的位子；右鍵空位可以選要開哪一個，或帶著第一件任務開 |
| 你的桌子 | 點「你的桌子」標籤，前往等最久的那一位（等你回覆優先） |
| 閒置走動 | 閒置一陣子的 Agent 會起身去倒水、看窗外、摸貓，或走到工作中的同事旁邊聊天，過一會兒再回沙發 |
| 中庭 | 在 Herdr 辦公室點「中庭」可以看果園、池塘與露台。點果樹可澆水，會出現水滴動畫，滑過可查看上次澆水時間，重新開啟後仍會保留紀錄。閒置的 Agent 會從玻璃門出去散步或休息，開始工作時回到室內。 |
| 日夜 | 牆上掛著現在的時間；窗外白天是藍天，17 點起是黃昏，19 點起入夜，燈和螢幕會亮。設定裡可改成固定白天 |
| 實習生 | Agent 開的子代理畫成小一號的人，跟在它旁邊。支援 Claude Code 內建的子代理和 `hc run` 開的子 Agent |
| 用量 | 自動偵測最近一週用過的工具。Claude Code、Codex 顯示剩餘額度圓環，agy 顯示今天的提問次數 |
| 傳話 | 裝了 `herdr-team` Skill 的 Agent 可以互相派工、回報，辦公室畫出誰在跟誰說話 |
| 會議 | 給一個題目，選幾位 Agent 輪流發言，最後整理結論，紀錄存成 Markdown |
| 取名 | 右鍵選單的「取名…」或成員清單的鉛筆，幫 Agent 取名字 |
| 風格與佈局 | 現代／木質／夜間／公會／星際五種世界主題；佈局可自動、上下或左右 |
| 桌面視窗 | 獨立視窗可拖到第二個螢幕，支援派工、選單、開 Agent、取名與澆水 |
| 對話紀錄 | 面板與桌面視窗都可查看最近 30 筆傳話、派工與相對時間，點紀錄前往相關 Agent |

## 需求

- Herdr 桌面 App（`herdr-app`）。Windows 實機測過；macOS、Linux 有安裝腳本和自動測試，還沒在實機上跑過
- Node.js 20 以上（讀用量、主持會議、產圖、測試都用到）
- 要顯示 Claude Code 的方案額度，需要另外設定狀態列（見下方）

## 在新電腦建起來

需求：Git（已設定 GitHub SSH 金鑰並有此儲存庫權限）、Node.js 20 以上、Herdr Desktop。先開啟 Herdr；確認 `node --version` 與 `herdr-app --help` 可以執行。缺少工具或版本太舊時，安裝腳本會印出提示並停止。

Windows（PowerShell）：

```powershell
git clone git@github.com:Hao-weii/herdr-office.git
cd herdr-office
npm test
npm run check
.\install.ps1 -StatusLine -Sidebar
herdr-app do mod.open --name office
```

macOS、Linux（終端機）：

```bash
git clone git@github.com:Hao-weii/herdr-office.git
cd herdr-office
npm test
npm run check
./install.sh --statusline --sidebar
herdr-app do mod.open --name office
```

專案使用 Node.js 內建功能，沒有需要另外安裝的 npm 相依套件。GitHub SSH 權限、模型登入與個人設定需在新電腦各自準備。

## 安裝

```powershell
git clone git@github.com:Hao-weii/herdr-office.git $HOME\Documents\GitHub\herdr-office
cd $HOME\Documents\GitHub\herdr-office
.\install.ps1
```

macOS、Linux 把最後一行換成 `./install.sh`。兩支腳本的選項對照：

| Windows（`install.ps1`） | macOS、Linux（`install.sh`） | 作用 |
|---|---|---|
| `-StatusLine` | `--statusline` | 設定 Claude Code 狀態列 |
| `-Sidebar` | `--sidebar` | 加入右側邊欄的「辦公室」按鈕 |
| `-DryRun` | `--dry-run` | 只印出計畫，不改任何檔案 |
| `-Force` | `--force` | 已有不同的狀態列時，強制換掉 |

安裝腳本會做以下動作：

1. 把 `mods/office` 複製到 `~/.config/herdr-app/mods/office`
2. 把 `skills/herdr-team` 接到 Claude Code、Codex、agy 的 Skill 資料夾（Windows 用目錄連結，macOS、Linux 用符號連結）
3. 有指定狀態列選項時，備份並設定 Claude Code 狀態列（兩個平台共用 `scripts/setup-statusline.mjs`）
4. 有指定側邊欄選項時，從 Herdr 原生的 `main` 版面與 `tabs` Mod 各自 clone 出 `office` 與 `tabs-office`，在右上角加入與 `Files`、`Changes` 並列的「辦公室」右側邊欄切換按鈕並切到該版面（因為 Herdr 原生版面與 Mod 在啟動／更新時會被覆蓋，必須使用 clone 才會保留）

### 打開辦公室

- **右側邊欄**：安裝時加上 `.\install.ps1 -Sidebar`，右上角會多出「辦公室」按鈕，點一下即可像 `Changes` 一樣展開／收合。
- **浮動視窗**：齒輪選單的「以浮動視窗開啟（在 Herdr 裡）」，或直接執行 `mod.open`。它蓋在 Herdr 版面上方，只能在 Herdr 視窗範圍內拖動，拖不到其他螢幕：

```powershell
herdr-app do mod.open --name office
```

- **桌面視窗（雙螢幕用）**：齒輪選單的「開成桌面視窗（可拖到其他螢幕）」。`web/server.mjs` 在本機 `127.0.0.1:7421` 開小伺服器，以瀏覽器 App 模式（沒有分頁和網址列）顯示辦公室。Windows 用 Edge；macOS、Linux 依序找 Chrome、Edge、Chromium、Brave，都沒裝就用預設瀏覽器。場景、樓層分頁、中庭、日夜與座位表和面板共用。

  桌面視窗支援右鍵選單（派工、補充交代、釘選、偷看、喊停、收工）、鉛筆取名、點空位開 Agent，或右鍵空位帶著第一件任務開；選單可用方向鍵、Enter、Esc 操作，喊停與收工會先確認。點小人、桌牌或成員清單可切到該 Agent；中庭果樹可直接澆水。標題列的「對話」顯示最近 30 筆傳話與派工，點紀錄可前往相關 Agent。開會仍從 Herdr 面板操作。

  所有操作 API 都使用每次啟動產生的 Session Token 驗證。狀態優先由 SSE 更新，連線失敗時改用輪詢。關掉所有視窗約 5 分鐘後伺服器會自己結束。也可以手動開：

```powershell
node $HOME\.config\herdr-app\mods\office\web\server.mjs --open
```

  埠號被占用時，用環境變數 `OFFICE_WEB_PORT` 換一個。

如果要放進自己既有的客製版面（`~/.config/herdr-app/layouts/<名稱>.json`），可加一個 block：

```json
{ "id": "office", "type": "block", "content": { "mod": "office" } }
```

### Claude Code 的方案額度

執行 `.\install.ps1 -StatusLine`（macOS、Linux 是 `./install.sh --statusline`），會將 Claude Code 的 `statusLine` 指向本機安裝的 `office/statusline.mjs`。家目錄使用正斜線，路徑有空格時會加引號。

修改前會將 `~/.claude/settings.json` 備份為 `settings.json.bak-<時間>`，並保留其他設定。已有不同的狀態列時只警告；確定要替換才加上 `-Force`（`--force`）。加上 `-DryRun`（`--dry-run`）只印出計畫，不複製 Mod、建立連結、備份或寫入設定。

狀態列提供 Claude Code 的 5 小時和每週額度，也記錄 Herdr 終端機與 Claude 對話的對應，讓辦公室找到 Claude 的子代理。

## 開發

repo 是唯一的原始碼，Herdr 裡那份是複製過去的。不用目錄連結的原因是：Windows 上，經過目錄連結的存檔不會觸發 Herdr 的熱重載。

```powershell
npm run dev     # 監看 mods/office，存檔就同步到 Herdr，Herdr 會自動重載
npm test        # 單元測試
npm run check   # 每支程式的語法檢查
npm run art     # 重新產生 mods/office/img 的像素圖
herdr-app check $HOME\.config\herdr-app\mods\office   # 在 Herdr 裡實際載入一次，只能在本機跑
```

改了 `mods/office/art/generate.mjs` 之後要跑 `npm run art`，並把產生的圖一起提交。Herdr 安裝 Mod 是直接複製資料夾，不會幫你產圖。

預覽模式：在 `~/.config/herdr-app/data/office/` 建一個名為 `demo` 的檔案，面板會改畫一間有三個專案、九位 Agent 的假辦公室，方便檢查分組、走動和日夜。刪掉檔案就回到真實狀態。`herdr-app check` 也是用這間假辦公室畫一次。檔案內容可以寫（用空白分開）：

- `hour=18`：固定時間，例如看黃昏
- `agents=30`：假辦公室的人數，用來看多間辦公室
- `floor=2`：切到第二間辦公室
- `show=menu-working`：打開某個選單或對話框來看（`menu-blocked`、`menu-idle`、`menu-done`、`dispatch`、`confirm-kill`、`confirm-interrupt`、`seat`、`task`）

預覽模式裡的同事是假的：派工、喊停、收工、點空位開 Agent 都不會真的執行。

## 檔案

```
mods/office/
  main.js          面板：場景、用量、成員清單、對話框
  logic.js         不依賴 Herdr 的計算：位置、佈局、格式化（測試用這個）
  usage.mjs        讀各工具的用量，每分鐘由面板執行一次
  statusline.mjs   Claude Code 狀態列：存額度、記錄對話對應
  meeting.mjs      會議主持，在背景的 hc 終端機裡跑
  web/             桌面視窗：server.mjs（本機伺服器與啟動器）、index.html、app.js（在瀏覽器裡畫辦公室）
  art/generate.mjs 用程式畫所有像素圖
  img/             產生出來的圖（五種世界主題的房間、角色、圓環）
skills/herdr-team/ 讓 Agent 學會互相傳話的 Skill，scripts/tell.mjs 負責送訊息和記錄
scripts/           sync.mjs（同步到 Herdr）、check.mjs（語法檢查）、preview.mjs（乾淨示範預覽）、setup-statusline.mjs（設定狀態列）、sidebar.mjs（右側邊欄）
install.ps1        Windows 安裝腳本
install.sh         macOS、Linux 安裝腳本
tests/             單元測試，usage 和 web 的測試用假的家目錄
ROADMAP.md         架構盤點與後續優化藍圖
```

## 執行時的資料

都放在 `~/.config/herdr-app/data/office/`，不在 repo 裡：用量快取、Claude 額度、對話對應、傳話紀錄（`talk.jsonl`）、會議進度和會議紀錄（`meetings/`）。

## CI

GitHub Actions（`.github/workflows/ci.yml`）在 Ubuntu 與 Windows 執行語法檢查、單元測試，並重新產圖確認 `img/` 跟產圖程式一致。安裝測試依平台分別驗證 `install.sh` 與 `install.ps1`。`herdr-app check` 需要 Herdr 桌面 App 和畫面，沒辦法在 CI 裡跑，發布前在本機跑。

## 寬螢幕戰情室

獨立桌面視窗小於 960px 時維持單欄，支援 352px CSS 寬度（Windows 125% DPI 的窄視窗）；樓層與五世界切換列可自動換行。現代／木質跟隨日夜，夜間／公會／星際保留自己的窗景。智慧螢幕依任務呈現指令、檢索、規劃或程式配色，機櫃以呼吸燈與 Tooltip 提醒待回覆及額度耗盡人數。

寬度達 960px 後自動展開三欄：左側額度與名冊、中央舞台、右側即時檢視／對話時間軸。點同事可選取檢視目標，提供前往、改名、釘選、喊停與收工；「雙景並排」可同時看室內與中庭。終端機只在寬版即時分頁每 2.5 秒讀取最後 28 行純文字，窄版與時間軸分頁不額外輪詢；示範模式使用合成輸出。下方可直接派工，Enter 送出、Shift+Enter 換行。喊停與收工沿用確認彈窗。

舞台可直接拖動辦公室或中庭背景，自由排列兩張場景卡片；拖曳空白處或按住中鍵可平移畫布，滾輪與右下角按鈕可縮放至 55%～220%。點「重置位置」或雙擊舞台空白處可恢復預設排列；卡片偏移會保存在本機。角色、空位與果樹仍保留原本點擊操作。

角色共收錄 12 款人類與簡約奇幻／玄幻靈獸剪影（轉生史萊姆、栗子毛球精、黑魔導法師、暖爐火惡魔、閃電雷氣鼠、紫影壞壞鬼、粉紅星噗噗、楓葉菇菇精、假面無臉靈、森林灰毛怪、九尾小靈狐、金角小神龍，致敬知名奇幻 IP），同辦公室內優先不重複分配（12 人內零撞造型）；離開辦公桌到沙發、主管桌佇列或中庭時，前景層會在腳下附上緊湊防切邊微名牌。名冊預設依終端機目前工作子資料夾（`foreground.cwd`）或專案自動分組並標上地毯代表色，也可一鍵切換為平鋪清單。

## 產生乾淨預覽

執行 `npm run preview`，由 `scripts/preview.mjs` 自動尋找 Chrome、Edge 或 Chromium，以無頭模式輸出專案根目錄的三欄戰情室預覽圖 `preview.png`（1280 × 820，固定 device scale factor 為 1）。不需安裝 npm 套件。

產圖使用暫存的假 HOME、HERDR_APP_HOME 與獨立瀏覽器設定檔，內含九位假同事、示範額度、傳話與簡易工具圖示，不讀取真實專案或帳號資料。完成後會清除暫存資料並驗證 PNG 格式與大小。若環境禁止啟動瀏覽器，腳本會明確報錯；請在可啟動瀏覽器的環境重新執行。

## 已知限制

- agy 的額度只存在 Google 的伺服器，本機讀不到，所以只顯示提問次數
- 子代理偵測共用 `subagents.mjs`：Claude 優先用狀態列對應，沒有對應時依 cwd 找近期 session；agy 讀取近期 transcript 的 invoke_subagent 與結束回報；Codex 讀取今天與昨天的 session_meta 及結束事件。`hc run` 的子代理仍以 parent 關係顯示。
- 檔案偵測只接受最近 20 分鐘有更新的紀錄與執行中的父 Agent；同工具多個終端機共用 cwd 時，無明確歸屬的子代理不顯示，避免誤認。日誌格式改變、缺少 cwd、超過讀取範圍或子代理長時間未寫日誌時可能漏判，並非程序層級的存活保證。
- 只在 Windows 實機測過。macOS、Linux 的安裝腳本、桌面視窗和開會議紀錄都有處理，`install.sh` 也在 CI 的 Linux 上自動測試，但還沒在實機的 Herdr 上跑過
- 安裝時需要 `herdr-app`、`hc`、`node` 在 PATH 上。`install.ps1` 與 `install.sh` 會透過 `scripts/setup-env.mjs` 將執行檔絕對路徑寫入 `data/office/env.json`（並由 `mods/office/bins.js` 提供 `/opt/homebrew/bin` 等常見安裝路徑保底），降低 macOS／Linux 從圖形介面啟動 Herdr 時遺失終端機 PATH 的影響

## 授權

本專案採用 [MIT License](LICENSE)，Copyright (c) 2026 Hao-weii。
