// Records a clean, presentation-ready demo video (demo.mp4 / demo.webm) using local Chrome CDP + MediaRecorder.
// Zero external npm dependencies and no ffmpeg required.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { preparePreview } from "./preview.mjs";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const OUT_BASE = join(ROOT, "demo");
const WIDTH = 1280;
const HEIGHT = 800;

function findBrowser() {
  const candidates = process.platform === "win32"
    ? [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      ]
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
      : ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error("找不到 Chrome 或 Edge 瀏覽器");
  return found;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.ready = new Promise((ok, fail) => {
      this.ws.addEventListener("open", ok);
      this.ws.addEventListener("error", fail);
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { ok, fail } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) fail(new Error(msg.error.message));
        else ok(msg.result);
      } else if (msg.method && this.handlers.has(msg.method)) {
        for (const fn of this.handlers.get(msg.method)) fn(msg.params);
      }
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.seq;
    return new Promise((ok, fail) => {
      this.pending.set(id, { ok, fail });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function waitForJson(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(800) });
      if (r.ok) return r.json();
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function main() {
  const temp = mkdtempSync(join(tmpdir(), "office-demo-rec-"));
  const now = Date.now();
  const fixture = await preparePreview(temp, now);
  writeFileSync(join(fixture.data, "talk.jsonl"), [
    { at: now - 420000, from: "you", to: "demo0", text: "請先修復登入頁的 OAuth 驗證重試流程並補上測試" },
    { at: now - 260000, from: "demo0", to: "demo3", text: "API 端點已調整完成，請協助驗證資料庫遷移腳本" },
    { at: now - 110000, from: "demo4", to: "you", text: "整合測試 12 項已全部通過，等待您最後驗收" },
    { at: now - 35000, from: "you", to: "demo1", text: "refactor api 完成後請順便檢查錯誤碼格式" },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");

  const port = 7488;
  const debugPort = 9333;
  const server = spawn(process.execPath, [join(ROOT, "mods", "office", "web", "server.mjs")], {
    env: { ...process.env, HOME: fixture.home, USERPROFILE: fixture.home, HERDR_APP_HOME: fixture.app, OFFICE_WEB_PORT: String(port) },
    stdio: "ignore",
    windowsHide: true,
  });

  const browserBin = findBrowser();
  const browser = spawn(browserBin, [
    "--headless=new",
    `--remote-debugging-port=${debugPort}`,
    "--remote-allow-origins=*",
    `--user-data-dir=${fixture.profile}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--autoplay-policy=no-user-gesture-required",
    "about:blank",
  ], { stdio: "ignore", windowsHide: true });

  try {
    console.log("[record] starting server & browser...");
    // Wait for office server & Chrome DevTools
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(500) });
        if (r.ok) break;
      } catch { /* retry */ }
      await sleep(200);
    }
    console.log("[record] office server ready, connecting CDP...");

    const targets = await waitForJson(`http://127.0.0.1:${debugPort}/json/list`);
    const demoTarget = targets.find((t) => t.type === "page");
    if (!demoTarget?.webSocketDebuggerUrl) throw new Error("無法取得 Chrome 頁面目標");

    const page = new CDP(demoTarget.webSocketDebuggerUrl);
    await page.ready;
    console.log("[record] demo tab ws open, navigating...");

    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });

    const evalPage = async (expression) => {
      const r = await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "eval error");
      return r.result?.value;
    };

    // Wait for initial render & usage rings
    for (let i = 0; i < 40; i++) {
      const ready = await evalPage(`!!document.querySelector('#actors .char') && !!document.querySelector('#usage .provider')`);
      if (ready) break;
      await sleep(250);
    }
    console.log("[record] page rendered, starting choreography & capture...");

    // Inject sleek presentation caption bar
    await evalPage(`(() => {
      const style = document.createElement('style');
      style.textContent = \`
        #demo-caption {
          position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%);
          z-index: 9999; padding: 10px 22px; border-radius: 999px;
          background: rgba(13, 16, 23, 0.9); color: #f4f7ff;
          border: 1px solid rgba(99, 140, 255, 0.5);
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
          backdrop-filter: blur(12px);
          font: 600 14px/1.35 "Segoe UI", "Microsoft JhengHei UI", system-ui, sans-serif;
          letter-spacing: 0.02em; white-space: nowrap;
          transition: opacity 260ms ease, transform 260ms ease;
        }
        #demo-caption.fade { opacity: 0; transform: translateX(-50%) translateY(6px); }
      \`;
      document.head.appendChild(style);
      const cap = document.createElement('div');
      cap.id = 'demo-caption';
      cap.textContent = '多 Agent 像素戰情室 · 支援 Claude Code、Codex、VS Code、t3code、Orca 與 Herdr';
      document.body.appendChild(cap);
      window.__setCaption = (text) => {
        cap.classList.add('fade');
        setTimeout(() => { cap.textContent = text; cap.classList.remove('fade'); }, 180);
      };
    })()`);
    await sleep(400);

    // Prepare frame capture at 12 FPS (smooth and crisp)
    const frames = [];
    const FPS = 12;
    const INTERVAL = Math.round(1000 / FPS);
    let recording = true;

    const captureLoop = (async () => {
      while (recording) {
        const t0 = Date.now();
        try {
          const { data: b64 } = await page.send("Page.captureScreenshot", { format: "jpeg", quality: 92 });
          frames.push(b64);
        } catch { /* ignore late frame */ }
        const wait = INTERVAL - (Date.now() - t0);
        if (wait > 0) await sleep(wait);
      }
    })();

    // ---- Demo Choreography (~26 seconds, all real UI interactions) ----

    // Scene 1: Overview (3.5s)
    await sleep(3500);

    // Scene 2: Roster filter & search (4.5s)
    await evalPage(`window.__setCaption('即時篩選與搜尋 · 多專案並行也能一眼掌握待處理任務')`);
    await sleep(600);
    await evalPage(`document.querySelector('[data-roster-filter="attention"]')?.click()`);
    await sleep(1600);
    await evalPage(`document.querySelector('[data-roster-filter="all"]')?.click()`);
    await sleep(500);
    await evalPage(`(() => {
      const inp = document.getElementById('roster-search');
      if (inp) { inp.value = 'api'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    })()`);
    await sleep(1500);
    await evalPage(`(() => {
      const inp = document.getElementById('roster-search');
      if (inp) { inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    })()`);
    await sleep(500);

    // Scene 3: Inspector & Conversation Timeline (4.5s)
    await evalPage(`window.__setCaption('能力感知檢視器 · 即時查看終端機、外部對話紀錄與協作時間軸')`);
    await sleep(400);
    await evalPage(`document.querySelector('#roster .agent[data-addr="demo2"]')?.click()`);
    await sleep(1400);
    await evalPage(`document.querySelector('[data-inspector-tab="history"]')?.click()`);
    await sleep(1800);
    await evalPage(`document.querySelector('[data-inspector-tab="live"]')?.click()`);
    await evalPage(`document.querySelector('#roster .agent[data-addr="demo0"]')?.click()`);
    await sleep(800);

    // Scene 4: Five World Themes (6.5s) - real clicks on world switcher buttons
    await evalPage(`window.__setCaption('五種世界主題與日夜光影 · 隨心情一鍵切換')`);
    for (const [styleId, waitMs] of [["cozy", 1300], ["night", 1700], ["guild", 1300], ["space", 1400], ["modern", 900]]) {
      await evalPage(`document.querySelector('.world-switcher button[data-style="${styleId}"]')?.click()`);
      await sleep(waitMs);
    }

    // Scene 5: Dual Scene (Office + Courtyard) & Watering Orchard Tree (5.0s)
    await evalPage(`window.__setCaption('雙景並排與中庭果園 · 閒置同事戶外散步，還能順手幫果樹澆水')`);
    await evalPage(`document.getElementById('dual-toggle')?.click()`);
    await sleep(1400);
    await evalPage(`document.querySelector('#courtyard-scene .orchard')?.click()`);
    await sleep(2600);

    // Scene 6: Shortcuts & Clean Finale (3.5s)
    await evalPage(`document.getElementById('dual-toggle')?.click()`);
    await evalPage(`window.__setCaption('零外部相依 · 一行 npm start 即可獨立啟動')`);
    await sleep(600);
    await evalPage(`document.getElementById('help-button')?.click()`);
    await sleep(1800);
    await evalPage(`document.getElementById('help-close')?.click()`);
    await sleep(1000);

    recording = false;
    await captureLoop;
    console.log(`[record] captured ${frames.length} frames (${(frames.length / FPS).toFixed(1)}s @ ${FPS}fps)`);

    // ---- Encode frames to MP4 (or WebM fallback) inside Encoder Chrome Tab ----
    const encRes = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" });
    const encTarget = await encRes.json();
    const encoder = new CDP(encTarget.webSocketDebuggerUrl);
    await encoder.ready;
    await encoder.send("Runtime.enable");
    const initResult = await encoder.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(() => {
        const canvas = document.createElement('canvas');
        canvas.width = ${WIDTH};
        canvas.height = ${HEIGHT};
        document.body.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        const candidates = [
          'video/mp4;codecs=avc1.42E01E',
          'video/mp4',
          'video/webm;codecs=vp9',
          'video/webm;codecs=vp8',
          'video/webm',
        ];
        const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
        const stream = canvas.captureStream(${FPS});
        const rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 6000000 } : { videoBitsPerSecond: 6000000 });
        const chunks = [];
        rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
        const done = new Promise((ok) => { rec.onstop = ok; });
        window.__enc = {
          ctx, rec, chunks, done, mimeType,
          async draw(b64) {
            const img = new Image();
            await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/jpeg;base64,' + b64; });
            ctx.drawImage(img, 0, 0, ${WIDTH}, ${HEIGHT});
          },
        };
        rec.start(250);
        return mimeType;
      })()`,
    });
    const mimeType = initResult.result?.value || "video/webm";
    const ext = mimeType.includes("mp4") ? "mp4" : "webm";
    console.log(`[record] encoding with ${mimeType} -> demo.${ext}`);

    const frameDelay = Math.round(1000 / FPS);
    for (let i = 0; i < frames.length; i++) {
      const t0 = Date.now();
      await encoder.send("Runtime.evaluate", {
        awaitPromise: true,
        expression: `window.__enc.draw(${JSON.stringify(frames[i])})`,
      });
      const wait = frameDelay - (Date.now() - t0);
      if (wait > 0) await sleep(wait);
    }

    const encoded = await encoder.send("Runtime.evaluate", {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        window.__enc.rec.stop();
        await window.__enc.done;
        const blob = new Blob(window.__enc.chunks, { type: window.__enc.mimeType || 'video/webm' });
        const buf = await blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        const step = 0x8000;
        for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
        return btoa(bin);
      })()`,
    });

    const outPath = `${OUT_BASE}.${ext}`;
    const videoBuf = Buffer.from(encoded.result.value, "base64");
    writeFileSync(outPath, videoBuf);
    console.log(`[record] saved ${(videoBuf.length / (1024 * 1024)).toFixed(2)} MB -> ${outPath}`);

    page.close();
    encoder.close();
  } finally {
    try { browser.kill(); } catch { /* ignore */ }
    try { server.kill(); } catch { /* ignore */ }
    await sleep(500);
    try { rmSync(temp, { recursive: true, force: true }); } catch { /* Windows browser lock */ }
  }
}

main().catch((err) => {
  console.error("[record] failed:", err);
  process.exit(1);
});
