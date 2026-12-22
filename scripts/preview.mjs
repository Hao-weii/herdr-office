// Generate a shareable screenshot from synthetic data only, with no npm dependencies.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const execute = promisify(execFile);

export function browserCandidates(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const roots = [...new Set([env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, 'C:\\Program Files', 'C:\\Program Files (x86)', env.LOCALAPPDATA].filter(Boolean))];
    return roots.flatMap((root) => ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe', 'Chromium/Application/chrome.exe'].map((rel) => join(root, rel)));
  }
  if (platform === 'darwin') return ['Google Chrome', 'Microsoft Edge', 'Chromium'].map((name) => `/Applications/${name}.app/Contents/MacOS/${name}`);
  const dirs = [...new Set([...(env.PATH ?? '').split(delimiter).filter(Boolean), '/usr/bin', '/usr/local/bin', '/snap/bin'])];
  return dirs.flatMap((dir) => ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable', 'chromium', 'chromium-browser'].map((name) => join(dir, name)));
}

export function screenshotArgs({ url, screenshot, profile }) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') throw new Error('Preview URL must be a local HTTP server');
  return ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--run-all-compositor-stages-before-draw', '--window-size=1280,820', '--virtual-time-budget=6000',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    `--user-data-dir=${profile}`, `--screenshot=${screenshot}`, url];
}

export const validPreviewPng = (bytes) => bytes.length > 5120 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

export function previewFixture(base, now = Date.now()) {
  const home = join(base, 'home'), app = join(home, '.config', 'herdr-app'), d = new Date(now);
  const day = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  const data = join(app, 'data', 'office');
  const json = (value) => JSON.stringify(value) + '\n';
  const icon = (letter, color) => `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><text x="16" y="22" text-anchor="middle" font-family="sans-serif" font-size="20" fill="white">${letter}</text></svg>`;
  return { home, app, data, profile: join(base, 'browser-profile'), files: [
    [join(data, 'demo'), 'agents=9\nhour=14\nfloor=1\n'],
    [join(app, 'shared.json'), json({ 'office.style': 'modern', 'office.layout': 'tall', 'office.daynight': 'auto' })],
    [join(data, 'env.json'), json({ node: process.execPath })],
    [join(data, 'claude-usage.json'), json({ at: now, windows: [{ label: '5 小時額度', used: 28, resets_at: now / 1000 + 7200 }, { label: '每週額度', used: 36, resets_at: now / 1000 + 259200 }] })],
    [join(home, '.claude', 'projects', 'demo', 'session.jsonl'), json({ type: 'assistant', timestamp: new Date(now).toISOString(), message: { id: 'demo-reply', usage: { output_tokens: 1200, input_tokens: 4000 } } })],
    [join(home, '.codex', 'sessions', day, 'demo.jsonl'), json({ timestamp: new Date(now).toISOString(), payload: { rate_limits: { plan_type: 'plus', primary: { used_percent: 42, window_minutes: 300, resets_at: now / 1000 + 7200 }, secondary: { used_percent: 24, window_minutes: 10080, resets_at: now / 1000 + 345600 } } } })],
    [join(home, '.gemini', 'antigravity-cli', 'history.jsonl'), json({ display: 'Review the demo', timestamp: now, conversationId: 'demo-conversation' })],
    [join(data, 'agy-usage.json'), json({ command: { data: { groups: [
      { name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.81, reset_time: new Date(now + 7200000).toISOString() }, { window: 'weekly', remaining_fraction: 0.57, reset_time: new Date(now + 259200000).toISOString() }] },
      { name: 'Claude and GPT models', buckets: [{ window: '5h', remaining_fraction: 0.93, reset_time: new Date(now + 7200000).toISOString() }, { window: 'weekly', remaining_fraction: 0.68, reset_time: new Date(now + 345600000).toISOString() }] },
    ] } } })],
    [join(data, 'talk.jsonl'), json({ at: now, from: 'demo0', to: 'demo1', text: '登入流程已完成，請幫忙驗證' }) + json({ at: now + 1, from: 'you', to: 'demo3', text: '請檢查測試結果' })],
    [join(app, 'icons', 'claude.svg'), icon('C', '#d97757')],
    [join(app, 'icons', 'codex.svg'), icon('O', '#529b86')],
    [join(app, 'icons', 'antigravity.svg'), icon('A', '#588cd4')],
  ] };
}

export async function preparePreview(base, now) {
  const fixture = previewFixture(base, now);
  for (const [path, content] of fixture.files) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, content, 'utf8'); }
  for (const path of [fixture.profile, join(base, 'tmp'), join(fixture.home, 'AppData', 'Local'), join(fixture.home, 'AppData', 'Roaming')]) await mkdir(path, { recursive: true });
  return fixture;
}

async function freePort() {
  const server = createServer();
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const port = server.address().port;
  await new Promise((ok) => server.close(ok));
  return port;
}

async function captureWithCdp(browserPath, { url, screenshot, profile, width = 1280, height = 820, scheme = 'dark' }) {
  if (typeof WebSocket !== 'function') throw new Error('WebSocket unavailable');
  const cdpPort = await freePort();
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    `--window-size=${width},${height}`, `--remote-debugging-port=${cdpPort}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    `--user-data-dir=${profile}`, 'about:blank',
  ];
  const proc = spawn(browserPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
  let ws;
  try {
    let targetWsUrl = null;
    for (let i = 0; i < 80; i++) {
      if (proc.exitCode !== null) throw new Error(`browser exited (${proc.exitCode})`);
      try {
        const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, { signal: AbortSignal.timeout(400) });
        const pages = await res.json();
        const page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
        if (page) { targetWsUrl = page.webSocketDebuggerUrl; break; }
      } catch { /* wait for CDP */ }
      await new Promise((ok) => setTimeout(ok, 100));
    }
    if (!targetWsUrl) throw new Error('CDP endpoint timed out');
    ws = new WebSocket(targetWsUrl);
    await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }); });
    let seq = 0;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { ok, fail } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) fail(new Error(msg.error.message ?? 'CDP error'));
        else ok(msg.result);
      }
    });
    const send = (method, params = {}) => new Promise((ok, fail) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); fail(new Error(`CDP timeout: ${method}`)); }, 12000);
      pending.set(id, { ok: (v) => { clearTimeout(timer); ok(v); }, fail: (e) => { clearTimeout(timer); fail(e); } });
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // Always the same scheme, whatever this computer is set to.
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await send('Page.navigate', { url });
    // Wait until scene SVGs and characters have fully loaded and decoded (real wall-clock, no rushed virtual time).
    const expr = `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const raf = () => new Promise((r) => requestAnimationFrame(r));
      for (let i = 0; i < 60; i++) {
        const imgs = [...document.querySelectorAll('#scene img')];
        if (imgs.length >= 10 && imgs.every((im) => im.complete && im.naturalWidth > 0)) break;
        await sleep(100);
      }
      await Promise.all([...document.images].filter((im) => im.offsetParent !== null || im.closest('#scene')).map((im) => im.decode?.().catch(() => {})));
      await raf(); await raf(); await sleep(350); await raf(); await raf();
      return document.querySelectorAll('#scene img').length;
    })()`;
    await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(screenshot, Buffer.from(data, 'base64'));
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    if (proc.exitCode === null) {
      const closed = new Promise((ok) => proc.once('close', ok));
      proc.kill();
      await Promise.race([closed, new Promise((ok) => { setTimeout(ok, 1500).unref(); })]);
    }
  }
}

// Everything a demo server may read or start points into the fixture. The usage check starts neither codex nor agy: that would show the person's real quota in the picture or, with no sign-in in the made-up home, open a
// Google sign-in page in their own browser.
export function previewEnv(fixture, port, base = process.env) {
  const temp = join(fixture.home, '..', 'tmp');
  return { ...base, HOME: fixture.home, USERPROFILE: fixture.home, HERDR_APP_HOME: fixture.app,
    LOCALAPPDATA: join(fixture.home, 'AppData', 'Local'), APPDATA: join(fixture.home, 'AppData', 'Roaming'),
    XDG_CONFIG_HOME: join(fixture.home, '.config'), XDG_CACHE_HOME: join(fixture.home, '.cache'),
    TMPDIR: temp, TEMP: temp, TMP: temp, OFFICE_WEB_PORT: String(port), OFFICE_SKIP_CODEX_CLI: '1', CODEX_USAGE_FILE: '',
    CODEX_HOME: join(fixture.home, '.codex'), OFFICE_SKIP_AGY_CLI: '', AGY_USAGE_FILE: join(fixture.data, 'agy-usage.json') };
}

export async function generatePreview({ output = join(ROOT, 'preview.png'), browser, log = console.log } = {}) {
  const browsers = [];
  if (browser) browsers.push(browser);
  else for (const path of browserCandidates()) {
    try { await access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK); browsers.push(path); } catch { /* try next installation */ }
  }
  if (!browsers.length) throw new Error('找不到 Chrome、Edge 或 Chromium。請安裝其中一種瀏覽器後執行 npm run preview。');
  const base = await mkdtemp(join(tmpdir(), 'herdr-office-preview-'));
  let server, serverError, stderr = '';
  try {
    const fixture = await preparePreview(base), port = await freePort(), url = `http://127.0.0.1:${port}/`;
    server = spawn(process.execPath, [join(ROOT, 'mods/office/web/server.mjs')], { env: previewEnv(fixture, port), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    server.on('error', (err) => { serverError = err; });
    server.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (serverError || server.exitCode !== null) throw serverError ?? new Error(`預覽伺服器無法啟動：${stderr}`);
      try {
        const response = await fetch(`${url}api/state`, { signal: AbortSignal.timeout(500) });
        const state = await response.json();
        if (state.demo && state.agents?.length === 9 && state.usage?.providers?.length >= 2) { ready = true; break; }
      } catch { /* wait for startup and synthetic usage */ }
      await new Promise((ok) => setTimeout(ok, 100));
    }
    if (!ready) throw new Error('預覽示範資料未能載入');
    const screenshot = join(base, 'preview.png');
    let lastErr = null, captured = false;
    for (let i = 0; i < browsers.length; i++) {
      const profile = join(fixture.profile, String(i));
      await mkdir(profile, { recursive: true });
      try {
        try {
          await captureWithCdp(browsers[i], { url: `${url}?snapshot=1`, screenshot, profile });
        } catch {
          await execute(browsers[i], screenshotArgs({ url: `${url}?snapshot=1`, screenshot, profile }), { windowsHide: true, timeout: 20000, maxBuffer: 4 << 20 });
        }
        const bytes = await readFile(screenshot);
        if (validPreviewPng(bytes)) { captured = true; break; }
      } catch (err) { lastErr = err; }
    }
    if (!captured) throw new Error(`無頭瀏覽器無法啟動或產圖（可能受沙盒限制）；請在可啟動瀏覽器的環境執行 npm run preview。${String(lastErr?.message ?? '').slice(0, 300)}`);
    const bytes = await readFile(screenshot);
    if (!validPreviewPng(bytes)) throw new Error('預覽圖驗證失敗：必須為 PNG 且大於 5KB');
    await copyFile(screenshot, output);
    log(`[preview] ${bytes.length} bytes -> ${output}`);
    return output;
  } finally {
    if (server && server.exitCode === null && !serverError) {
      const closed = new Promise((ok) => server.once('close', ok)); server.kill();
      await Promise.race([closed, new Promise((ok) => { setTimeout(ok, 2000).unref(); })]);
    }
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  generatePreview().catch((err) => { console.error(`[preview] ${err.message}`); process.exitCode = 1; });
}
