# herdr-office — Agent 開發與驗收規範

Herdr 桌面 App 的像素辦公室面板與獨立桌面戰情室。所有進入本專案的 AI agent（Claude Code、Codex、Antigravity）皆須遵守以下規則。

## 核心架構原則（不可違反）

1. **零外部 npm 相依**：維持純 Node.js 20+ 內建標準庫、原生 HTML/CSS/JS 與 `node --test`。不得引入 bundler 或第三方 npm runtime 依賴。
2. **純邏輯與渲染分離**：幾何座標、座位分配、狀態與場景幀計算（`buildSceneFrame`、`stepErrands` 等）維持在 `mods/office/logic.js` 的純函式，方便單元測試。
3. **雙端同步意識**：Herdr 內建面板（`mods/office/main.js`）與獨立桌面視窗（`mods/office/web/app.js`、`index.html`、`server.mjs`）共用 `logic.js`。改動場景或互動時，需確認兩端同步；若只改其中一端，須明確說明原因。
4. **程式化像素美術**：`mods/office/img/` 由 `mods/office/art/generate.mjs` 產生，不手改單一產出 SVG；修改 `generate.mjs` 後必須執行 `npm run art`，並確認 CI 產圖一致。
5. **去敏與資料隔離**：執行期資料都在 `~/.config/herdr-app/data/office/`，不得寫入真實專案路徑、帳號或本機資料到 repo 或 `preview.png`。

## 品質把關（宣告完成前必做）

不得在未實際執行驗證前宣告完成。每次改動收尾前必跑：

```powershell
npm test        # 全部單元測試通過
npm run check   # 全部腳本語法檢查通過
```

- 修改 `mods/office/art/generate.mjs` 時，必跑 `npm run art`。
- 修改任何 UI、CSS、版面、場景座標或像素圖時，必跑 `npm run preview`，並**實際打開檢視 `preview.png`** 確認畫面。
- 修正 bug 或新增核心邏輯時，同步在 `tests/*.test.mjs` 補上對應測試。
- 若有修改 `mods/office/` 且本機裝有 Herdr，發布或收尾前提醒使用者視需要執行 `npm run sync` 與 `herdr-app check`。

## UI/UX 視覺驗收標準

改動介面後檢視 `preview.png`（以及窄視窗 352px / 寬螢幕 1280px 斷點），須逐項確認：

1. **零重疊、零裁切**：狀態氣泡（「等你回覆」、「✓ 做完了」）、角色名牌、桌牌、按鈕與徽章不得互相覆蓋或超出邊界。
2. **以像素辦公室為視覺主角**：戰情室外殼（側欄、頂欄、終端機檢視器）的色彩、框線、間距與對比須與舞台風格協調，避免生硬的預設深色後台感、過度堆疊卡片框線，或舞台周圍大片無意義空洞。
3. **視覺層級明確**：需使用者介入的狀態（`blocked` 等你回覆 > `done` 做完了 > `working` > `idle`）一眼可辨；次要操作與標籤退居背景，不搶主畫面焦點。
4. **主題與可讀性**：深淺色（`prefers-color-scheme`）及五種世界主題下，文字與標籤對比度皆清楚可讀。

## 常用指令

- `npm test`：執行 `tests/*.test.mjs`
- `npm run check`：以 `node --check` 檢查所有腳本語法
- `npm run art`：重新產生 `mods/office/img/` 像素 SVG
- `npm run preview`：以合成資料無頭截圖產出根目錄 `preview.png`（1280×820）
- `npm run dev`：監看 `mods/office` 並自動同步至 Herdr 熱重載
