// Multi-source quota readers for Codex, Claude Code, and agy.
// Zero external dependencies; uses Node's built-in `node:sqlite` dynamically when available.

import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, open, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const CODEX_APP_SERVER_TTL = 3 * 60000;
const AGY_TTL = 5 * 60000;
const AGY_SIGNED_OUT_COOLDOWN = 30 * 60000;

export function getCodexHome(home) {
  return process.env.CODEX_HOME || join(home, ".codex");
}

function asFiniteNumber(v) {
  if (typeof v === "boolean" || v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseIsoSeconds(v) {
  if (typeof v !== "string" || !v) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

async function readRange(file, from, end) {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(Math.max(0, end - from));
    await fh.read(buf, 0, buf.length, from);
    return buf;
  } finally {
    await fh.close();
  }
}

export async function newestDirs(dir, depth) {
  if (depth === 0) return [dir];
  let names = [];
  try {
    names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
  names.sort().reverse();
  const out = [];
  for (const n of names.slice(0, 3)) out.push(...(await newestDirs(join(dir, n), depth - 1)));
  return out;
}

// ---------- Codex ----------

function normalizeCodexWindows(primary, secondary) {
  const raw = [primary, secondary].filter((w) => w && typeof w.used === "number");
  if (!raw.length) return [];
  const isSession = (w) => typeof w.minutes === "number" && w.minutes <= 600;
  const isLong = (w) => typeof w.minutes === "number" && w.minutes > 600;
  if (raw.length === 2 && isLong(raw[0]) && isSession(raw[1])) {
    return [raw[1], raw[0]];
  }
  return raw;
}

export function parseCodexAppServerResult(raw, now = Date.now()) {
  const doc = typeof raw === "string" ? JSON.parse(raw) : raw;
  const res = doc?.result ?? doc;
  const byId = res?.rateLimitsByLimitId;
  const rl = (byId && typeof byId === "object" ? byId.codex : null) ?? res?.rateLimits;
  if (!rl || typeof rl !== "object") return null;

  const mkWin = (w, fallbackMinutes) => {
    if (!w || typeof w !== "object") return null;
    const used = asFiniteNumber(w.usedPercent ?? w.used_percent);
    if (used === null) return null;
    const minutes = asFiniteNumber(w.windowDurationMins ?? w.window_minutes) ?? fallbackMinutes;
    const resets_at = asFiniteNumber(w.resetsAt ?? w.resets_at ?? w.reset_at);
    return { used, minutes, resets_at };
  };

  const windows = normalizeCodexWindows(mkWin(rl.primary, 300), mkWin(rl.secondary, 10080));
  if (!windows.length) return null;
  return {
    plan: rl.planType ?? rl.plan_type ?? null,
    limitId: rl.limitId ?? rl.limit_id ?? "codex",
    windows,
    at: new Date(now).toISOString(),
    atMs: now,
    fetchedAt: now,
    source: "app-server",
  };
}

function probeCodexAppServer(codexBin, timeoutMs = 6000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill(); } catch { /* already exited */ }
      resolve(val);
    };

    let child;
    try {
      child = spawn(codexBin, ["app-server", "--stdio"], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: process.platform === "win32",
      });
    } catch {
      resolve(null);
      return;
    }

    const timer = setTimeout(() => done(null), timeoutMs);
    let buf = "";
    child.on("error", () => done(null));
    child.on("exit", () => done(null));
    child.stderr?.on("data", () => {});
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      buf += chunk;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 1) {
            child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "initialized", params: {} }) + "\n");
            child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "account/rateLimits/read", params: {} }) + "\n");
          } else if (msg.id === 2) {
            done(parseCodexAppServerResult(msg, Date.now()));
            return;
          }
        } catch { /* ignore non-JSON output */ }
      }
    });

    try {
      child.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { clientInfo: { name: "herdr-office", version: "0.2.0" }, capabilities: {} },
        }) + "\n"
      );
    } catch {
      done(null);
    }
  });
}

async function readCodexAppServer(codexHome, cached, now) {
  if (process.env.CODEX_USAGE_FILE) {
    try {
      const raw = await readFile(process.env.CODEX_USAGE_FILE, "utf8");
      return parseCodexAppServerResult(raw, now);
    } catch {
      return null;
    }
  }
  if (process.env.OFFICE_SKIP_CODEX_CLI === "1") return null;
  if (cached?.windows?.length && now - (cached.fetchedAt ?? 0) < CODEX_APP_SERVER_TTL) {
    return cached;
  }
  if (!existsSync(codexHome)) return null;
  const bin = process.env.CODEX_BIN || "codex";
  return probeCodexAppServer(bin, 6000);
}

function parseSqliteRateLimitsRow(ts, body) {
  if (typeof body !== "string") return null;
  const marker = "websocket event: ";
  const idx = body.indexOf(marker);
  if (idx < 0) return null;
  let ev;
  try {
    ev = JSON.parse(body.slice(idx + marker.length));
  } catch {
    return null;
  }
  if (!ev || typeof ev !== "object") return null;
  const tsNum = asFiniteNumber(ts);
  const atMs = tsNum !== null ? tsNum * 1000 : Date.now();
  const atIso = new Date(atMs).toISOString();

  if (ev.type === "codex.rate_limits") {
    const rl = ev.rate_limits;
    if (!rl || typeof rl !== "object") return null;
    const mkWin = (w, fallbackMinutes) => {
      if (!w || typeof w !== "object") return null;
      const used = asFiniteNumber(w.used_percent);
      if (used === null) return null;
      const minutes = asFiniteNumber(w.window_minutes) ?? fallbackMinutes;
      const resets_at = asFiniteNumber(w.reset_at ?? w.resets_at);
      return { used, minutes, resets_at };
    };
    const windows = normalizeCodexWindows(mkWin(rl.primary, 300), mkWin(rl.secondary, 10080));
    if (!windows.length) return null;
    return {
      plan: rl.plan_type ?? null,
      limitId: typeof rl.limit_id === "string" ? rl.limit_id : "",
      windows,
      at: atIso,
      atMs,
      source: "sqlite",
    };
  }

  if (ev.type === "error") {
    const headers = ev.headers;
    if (!headers || typeof headers !== "object") return null;
    const parseHeaderWin = (prefix, fallbackMinutes) => {
      const used = asFiniteNumber(headers[`X-Codex-${prefix}-Used-Percent`]);
      if (used === null) return null;
      let resets_at = asFiniteNumber(headers[`X-Codex-${prefix}-Reset-At`]);
      if (resets_at === null && tsNum !== null) {
        const after = asFiniteNumber(headers[`X-Codex-${prefix}-Reset-After-Seconds`]);
        if (after !== null) resets_at = tsNum + after;
      }
      return { used, minutes: fallbackMinutes, resets_at };
    };
    const windows = normalizeCodexWindows(
      parseHeaderWin("Primary", 300),
      parseHeaderWin("Secondary", 10080)
    );
    if (!windows.length) return null;
    return {
      plan: null,
      limitId: "",
      windows,
      at: atIso,
      atMs,
      source: "sqlite-error",
    };
  }
  return null;
}

async function readCodexSqlite(codexHome) {
  const dbPath = join(codexHome, "logs_2.sqlite");
  if (!existsSync(dbPath)) return null;
  let sqlite;
  try {
    sqlite = await import("node:sqlite");
  } catch {
    return null;
  }
  let db;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare(`
      SELECT ts, feedback_log_body FROM logs
      WHERE target = 'codex_api::endpoint::responses_websocket'
        AND (feedback_log_body LIKE '%websocket event: {"type":"codex.rate_limits"%'
          OR feedback_log_body LIKE '%websocket event: {"type":"error"%usage_limit_reached%')
      ORDER BY ts DESC, ts_nanos DESC, id DESC LIMIT 50
    `).all();
    let fallback = null;
    for (const r of rows) {
      const parsed = parseSqliteRateLimitsRow(r.ts, r.feedback_log_body);
      if (!parsed) continue;
      if (!parsed.limitId || parsed.limitId === "codex") return parsed;
      if (!fallback) fallback = parsed;
    }
    return fallback;
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

async function readCodexJsonl(codexHome, now) {
  const files = [];
  const days = await newestDirs(join(codexHome, "sessions"), 3);
  for (const d of days.slice(0, 5)) {
    let names = [];
    try { names = await readdir(d); } catch { continue; }
    for (const n of names.filter((x) => x.endsWith(".jsonl"))) {
      const f = join(d, n);
      try { files.push({ f, s: await stat(f) }); } catch { /* skip */ }
    }
  }
  const archivedDir = join(codexHome, "archived_sessions");
  try {
    const archived = await readdir(archivedDir);
    for (const n of archived.filter((x) => x.endsWith(".jsonl"))) {
      const f = join(archivedDir, n);
      try { files.push({ f, s: await stat(f) }); } catch { /* skip */ }
    }
  } catch { /* optional */ }

  files.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);

  let bestGeneral = null;
  let bestAny = null;
  const rejections = new Map(); // limitId -> { tsMs, tsIso }

  for (const { f, s } of files.slice(0, 30)) {
    let text;
    try {
      text = (await readRange(f, Math.max(0, s.size - 1_000_000), s.size)).toString("utf8");
    } catch {
      continue;
    }
    let fileLastLimitId = "";
    let fileBestGeneral = null;
    let fileBestAny = null;

    for (const line of text.split("\n")) {
      if (!line.includes('"rate_limits"') && !line.includes('"usage_limit_exceeded"')) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const payload = row?.payload;
      const tsParsed = row?.timestamp ? Date.parse(row.timestamp) : NaN;
      const atMs = Number.isFinite(tsParsed) ? tsParsed : s.mtimeMs;
      const atIso = row?.timestamp ?? new Date(atMs).toISOString();

      if (payload?.type === "task_complete" && payload?.error?.codex_error_info === "usage_limit_exceeded") {
        const key = fileLastLimitId;
        const prev = rejections.get(key);
        if (!prev || atMs > prev.tsMs) rejections.set(key, { tsMs: atMs, tsIso: atIso });
        continue;
      }

      const rl = payload?.rate_limits ?? row?.rate_limits;
      if (!rl || typeof rl !== "object") continue;
      const limitId = typeof rl.limit_id === "string" ? rl.limit_id : "";
      fileLastLimitId = limitId;
      const mkWin = (w, fallbackMinutes) => {
        if (!w || typeof w !== "object") return null;
        const used = asFiniteNumber(w.used_percent);
        if (used === null) return null;
        const minutes = asFiniteNumber(w.window_minutes) ?? fallbackMinutes;
        const resets_at = asFiniteNumber(w.resets_at ?? w.reset_at);
        return { used, minutes, resets_at };
      };
      const windows = normalizeCodexWindows(mkWin(rl.primary, 300), mkWin(rl.secondary, 10080));
      if (!windows.length) continue;
      const candidate = {
        plan: rl.plan_type ?? null,
        limitId,
        windows,
        at: atIso,
        atMs,
        source: "jsonl",
      };
      if (!fileBestAny || candidate.atMs >= fileBestAny.atMs) fileBestAny = candidate;
      if (!limitId || limitId === "codex") {
        if (!fileBestGeneral || candidate.atMs >= fileBestGeneral.atMs) fileBestGeneral = candidate;
      }
    }

    if (fileBestGeneral && (!bestGeneral || fileBestGeneral.atMs > bestGeneral.atMs)) {
      bestGeneral = fileBestGeneral;
    }
    if (fileBestAny && (!bestAny || fileBestAny.atMs > bestAny.atMs)) {
      bestAny = fileBestAny;
    }
  }

  const selected = bestGeneral ?? bestAny;
  if (!selected) return null;

  // Apply usage_limit_exceeded rejection if newer than selected rate_limits.
  const rej = rejections.get(selected.limitId) ?? rejections.get("");
  if (rej && rej.tsMs > selected.atMs) {
    const activeIndices = selected.windows
      .map((w, i) => ({ w, i }))
      .filter(({ w }) => w.resets_at && w.resets_at * 1000 > rej.tsMs && w.resets_at * 1000 > now);
    if (activeIndices.length) {
      activeIndices.sort((a, b) => b.w.used - a.w.used);
      const targetIdx = activeIndices[0].i;
      const windows = selected.windows.map((w, i) => (i === targetIdx ? { ...w, used: 100 } : w));
      return { ...selected, windows, at: rej.tsIso, atMs: rej.tsMs };
    }
  }
  return selected;
}

function pickCodexSlotWindow(candidates, now) {
  if (!candidates.length) return null;
  // Sort newest first.
  const sorted = [...candidates].sort((a, b) => b.atMs - a.atMs);
  // If any source reports 100% used on an active window, don't let an older/same-cycle reading overwrite it.
  const exhausted = sorted.find(
    (c) => c.w.used >= 100 && (!c.w.resets_at || c.w.resets_at * 1000 > now)
  );
  if (exhausted) {
    const newest = sorted[0];
    const movedToNextCycle =
      newest.w.resets_at &&
      exhausted.w.resets_at &&
      newest.w.resets_at > exhausted.w.resets_at + 60 &&
      newest.atMs > exhausted.atMs;
    if (!movedToNextCycle) return exhausted.w;
  }
  return sorted[0].w;
}

export function mergeCodexSources(sources, now = Date.now()) {
  const valid = sources.filter((s) => s?.windows?.length);
  if (!valid.length) return null;
  valid.sort((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0));

  const sessionCandidates = [];
  const longCandidates = [];
  for (const s of valid) {
    for (const w of s.windows) {
      const entry = { w, atMs: s.atMs ?? 0 };
      if (typeof w.minutes === "number" && w.minutes <= 600) sessionCandidates.push(entry);
      else longCandidates.push(entry);
    }
  }

  const windows = [
    pickCodexSlotWindow(sessionCandidates, now),
    pickCodexSlotWindow(longCandidates, now),
  ].filter(Boolean);
  if (!windows.length) return null;

  const plan = valid.find((s) => s.plan)?.plan ?? null;
  const newest = valid[0];
  return {
    plan,
    windows,
    at: newest.at ?? new Date(newest.atMs ?? now).toISOString(),
    atMs: newest.atMs ?? now,
    source: newest.source,
  };
}

export async function readCodexQuota({ home, cached, now = Date.now() }) {
  const codexHome = getCodexHome(home);
  const [appServerRes, sqliteRes, jsonlRes] = await Promise.all([
    readCodexAppServer(codexHome, cached?.appServer ?? null, now).catch(() => null),
    readCodexSqlite(codexHome).catch(() => null),
    readCodexJsonl(codexHome, now).catch(() => null),
  ]);
  const merged = mergeCodexSources([appServerRes, sqliteRes, jsonlRes], now);
  if (!merged) return null;
  return {
    ...merged,
    ...(appServerRes ? { appServer: appServerRes } : cached?.appServer ? { appServer: cached.appServer } : {}),
  };
}

export function projectNameFromPath(p) {
  if (!p || typeof p !== "string") return null;
  const norm = p.replace(/[\\/]+$/, "");
  const parts = norm.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

export function projectNameFromClaudeDir(dirName) {
  if (!dirName || typeof dirName !== "string") return null;
  // Claude encodes C:\Users\foo\Documents\GitHub\my-app as C--Users-foo-Documents-GitHub-my-app.
  // Prefer the segment after common workspace markers if present.
  const markers = ["-GitHub-", "-github-", "-Projects-", "-projects-", "-repos-", "-workspace-", "-Workspace-"];
  for (const m of markers) {
    const idx = dirName.lastIndexOf(m);
    if (idx >= 0 && idx + m.length < dirName.length) return dirName.slice(idx + m.length);
  }
  const clean = dirName.replace(/^[A-Za-z]--/, "").replace(/^-+/, "");
  return clean || dirName;
}

export async function readCodexTodayProjects({ home, now = Date.now() }) {
  const codexHome = getCodexHome(home);
  const d = new Date(now);
  const sinceToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ymd = [
    String(d.getFullYear()),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ];
  const dayDir = join(codexHome, "sessions", ...ymd);
  let names = [];
  try { names = await readdir(dayDir); } catch { return {}; }

  const byProj = {};
  for (const n of names.filter((x) => x.endsWith(".jsonl"))) {
    const f = join(dayDir, n);
    let s;
    try { s = await stat(f); } catch { continue; }
    if (s.mtimeMs < sinceToday) continue;
    let text;
    try { text = (await readRange(f, Math.max(0, s.size - 2_000_000), s.size)).toString("utf8"); } catch { continue; }
    let proj = "Codex";
    let prevTotal = null;
    for (const line of text.split("\n")) {
      if (!line.includes('"session_meta"') && !line.includes('"token_count"')) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row.type === "session_meta" && row.payload?.cwd) {
        proj = projectNameFromPath(row.payload.cwd) ?? proj;
        continue;
      }
      if (row.payload?.type !== "token_count") continue;
      const ts = row.timestamp ? Date.parse(row.timestamp) : NaN;
      if (Number.isFinite(ts) && ts < sinceToday) continue;
      const info = row.payload?.info;
      const lastU = info?.last_token_usage;
      const totU = info?.total_token_usage;
      let inp = 0, out = 0, cached = 0;
      if (lastU && typeof lastU === "object") {
        inp = asFiniteNumber(lastU.input_tokens) ?? 0;
        out = asFiniteNumber(lastU.output_tokens) ?? 0;
        cached = asFiniteNumber(lastU.cached_input_tokens) ?? 0;
      } else if (totU && typeof totU === "object") {
        const cur = {
          inp: asFiniteNumber(totU.input_tokens) ?? 0,
          out: asFiniteNumber(totU.output_tokens) ?? 0,
          cached: asFiniteNumber(totU.cached_input_tokens) ?? 0,
        };
        if (prevTotal) {
          inp = Math.max(0, cur.inp - prevTotal.inp);
          out = Math.max(0, cur.out - prevTotal.out);
          cached = Math.max(0, cur.cached - prevTotal.cached);
        } else {
          inp = cur.inp; out = cur.out; cached = cur.cached;
        }
        prevTotal = cur;
      } else {
        continue;
      }
      const total = inp + out;
      if (total <= 0) continue;
      const bucket = (byProj[proj] ??= { input: 0, output: 0, cached: 0, replies: 0 });
      bucket.input += Math.max(0, inp - cached);
      bucket.output += out;
      bucket.cached += cached;
      bucket.replies += 1;
    }
  }
  return byProj;
}

// ---------- Claude Code ----------

async function readClaudeOfficeStatus(dataDir) {
  try {
    const d = JSON.parse(await readFile(join(dataDir, "claude-usage.json"), "utf8"));
    if (!Array.isArray(d?.windows) || !d.windows.length) return null;
    const at = asFiniteNumber(d.at) ?? 0;
    return { windows: d.windows, has_rate_limits: d.has_rate_limits ?? true, at, source: "office-hook" };
  } catch {
    return null;
  }
}

async function readClaudeUsageToolStatus(home) {
  for (const name of ["usage-status.json", "usag-status.json"]) {
    const file = join(home, ".claude", name);
    try {
      const [raw, s] = await Promise.all([readFile(file, "utf8"), stat(file)]);
      const d = JSON.parse(raw);
      const rl = d?.rate_limits;
      if (!rl || typeof rl !== "object") continue;
      const windows = [];
      const fiveUsed = asFiniteNumber(rl.five_hour?.used_percentage);
      if (fiveUsed !== null) {
        windows.push({ label: "5 小時額度", used: fiveUsed, resets_at: asFiniteNumber(rl.five_hour?.resets_at) });
      }
      const sevenUsed = asFiniteNumber(rl.seven_day?.used_percentage);
      if (sevenUsed !== null) {
        windows.push({ label: "每週額度", used: sevenUsed, resets_at: asFiniteNumber(rl.seven_day?.resets_at) });
      }
      if (!windows.length) continue;
      const receivedTs = asFiniteNumber(d._received_at_ts);
      const receivedIso = typeof d._received_at === "string" ? Date.parse(d._received_at) : NaN;
      const at = receivedTs !== null ? receivedTs * 1000 : Number.isFinite(receivedIso) ? receivedIso : s.mtimeMs;
      return {
        windows,
        has_rate_limits: true,
        at,
        accountUuid: typeof d._rate_limits_account_uuid === "string" ? d._rate_limits_account_uuid : null,
        source: "usage-status",
      };
    } catch { /* try next */ }
  }
  return null;
}

async function readClaudeJsonCache(home) {
  try {
    const d = JSON.parse(await readFile(join(home, ".claude.json"), "utf8"));
    const currentAccount = typeof d?.oauthAccount?.accountUuid === "string" ? d.oauthAccount.accountUuid : null;
    const cached = d?.cachedUsageUtilization;
    if (!cached || typeof cached !== "object") return { currentAccount, snapshot: null };
    if (cached.accountUuid && currentAccount && cached.accountUuid !== currentAccount) {
      return { currentAccount, snapshot: null };
    }
    const fetchedAtMs = asFiniteNumber(cached.fetchedAtMs);
    if (fetchedAtMs === null) return { currentAccount, snapshot: null };
    const util = cached.utilization;
    if (!util || typeof util !== "object") return { currentAccount, snapshot: null };

    const windows = [];
    const fiveUsed = asFiniteNumber(util.five_hour?.utilization);
    if (fiveUsed !== null) {
      windows.push({ label: "5 小時額度", used: Math.round(fiveUsed), resets_at: parseIsoSeconds(util.five_hour?.resets_at) });
    }
    const sevenUsed = asFiniteNumber(util.seven_day?.utilization);
    if (sevenUsed !== null) {
      windows.push({ label: "每週額度", used: Math.round(sevenUsed), resets_at: parseIsoSeconds(util.seven_day?.resets_at) });
    }
    if (!windows.length) return { currentAccount, snapshot: null };
    return {
      currentAccount,
      snapshot: {
        windows,
        has_rate_limits: true,
        at: fetchedAtMs,
        accountUuid: cached.accountUuid ?? currentAccount,
        source: "claude-json",
      },
    };
  } catch {
    return { currentAccount: null, snapshot: null };
  }
}

async function desktopHistoryPaths(home) {
  const name = "plan-usage-history.json";
  if (process.platform === "win32") {
    const roaming = process.env.APPDATA || join(home, "AppData", "Roaming");
    const local = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
    const paths = [join(roaming, "Claude", name)];
    try {
      const pkgs = await readdir(join(local, "Packages"));
      for (const p of pkgs.filter((x) => x.startsWith("Claude_"))) {
        paths.push(join(local, "Packages", p, "LocalCache", "Roaming", "Claude", name));
      }
    } catch { /* optional */ }
    return paths;
  }
  if (process.platform === "darwin") {
    return [join(home, "Library", "Application Support", "Claude", name)];
  }
  const xdg = process.env.XDG_CONFIG_HOME || join(home, ".config");
  return [join(xdg, "Claude", name)];
}

async function readClaudeDesktopHistory(home) {
  const paths = await desktopHistoryPaths(home);
  let best = null;
  for (const p of paths) {
    try {
      const s = await stat(p);
      if (s.size > 4 * 1024 * 1024) continue;
      const doc = JSON.parse(await readFile(p, "utf8"));
      const entries = Array.isArray(doc) ? doc : Array.isArray(doc?.entries) ? doc.entries : Array.isArray(doc?.history) ? doc.history : [];
      for (const e of entries) {
        if (!e || typeof e !== "object") continue;
        const tsRaw = e.timestamp ?? e.fetchedAt ?? e.polledAt ?? e.at;
        const at = typeof tsRaw === "number"
          ? (tsRaw > 1e12 ? tsRaw : tsRaw * 1000)
          : typeof tsRaw === "string"
            ? Date.parse(tsRaw)
            : NaN;
        if (!Number.isFinite(at)) continue;
        const util = e.utilization ?? e.usage ?? e;
        const windows = [];
        const fiveUsed = asFiniteNumber(util.five_hour?.utilization ?? util.fiveHour?.utilization ?? e.five_hour_pct);
        if (fiveUsed !== null) {
          windows.push({
            label: "5 小時額度",
            used: Math.round(fiveUsed),
            resets_at: parseIsoSeconds(util.five_hour?.resets_at ?? util.fiveHour?.resetsAt) ?? asFiniteNumber(util.five_hour?.resets_at),
          });
        }
        const sevenUsed = asFiniteNumber(util.seven_day?.utilization ?? util.sevenDay?.utilization ?? e.seven_day_pct);
        if (sevenUsed !== null) {
          windows.push({
            label: "每週額度",
            used: Math.round(sevenUsed),
            resets_at: parseIsoSeconds(util.seven_day?.resets_at ?? util.sevenDay?.resetsAt) ?? asFiniteNumber(util.seven_day?.resets_at),
          });
        }
        if (!windows.length) continue;
        if (!best || at > best.at) {
          best = { windows, has_rate_limits: true, at, source: "claude-desktop" };
        }
      }
    } catch { /* skip missing/corrupt */ }
  }
  return best;
}

export async function readClaudeQuota({ home, dataDir, now = Date.now() }) {
  const [officeHook, usageHook, claudeJson, desktop] = await Promise.all([
    readClaudeOfficeStatus(dataDir),
    readClaudeUsageToolStatus(home),
    readClaudeJsonCache(home),
    readClaudeDesktopHistory(home),
  ]);
  const currentAccount = claudeJson.currentAccount;
  const candidates = [officeHook, usageHook, claudeJson.snapshot, desktop].filter((c) => {
    if (!c?.windows?.length) return false;
    if (c.at > now + 60_000) return false;
    if (c.accountUuid && currentAccount && c.accountUuid !== currentAccount) return false;
    return true;
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.at - a.at);
  return candidates[0];
}

// ---------- agy ----------

export function parseAgyUsageJson(raw, now = Date.now()) {
  const doc = typeof raw === "string" ? JSON.parse(raw) : raw;
  const groups = doc?.command?.data?.groups;
  if (!Array.isArray(groups) || !groups.length) return null;
  const windows = [];
  for (const group of groups) {
    const gname = String(group?.name ?? "");
    const prefix = /gemini/i.test(gname) ? "Gem" : /claude|gpt/i.test(gname) ? "3P" : gname.slice(0, 4);
    const buckets = [...(group?.buckets ?? [])].sort((a, b) => (a.window === "5h" ? -1 : b.window === "5h" ? 1 : 0));
    for (const b of buckets) {
      if (typeof b?.remaining_fraction !== "number") continue;
      const isWeekly = b.window === "weekly" || /week/i.test(b.id ?? b.name ?? "");
      const used = Math.max(0, Math.min(100, Math.round((1 - b.remaining_fraction) * 1000) / 10));
      const ts = b.reset_time ? Date.parse(b.reset_time) : NaN;
      const resets_at = Number.isFinite(ts) && ts > 86400000 ? Math.floor(ts / 1000) : null;
      windows.push({
        label: `${prefix} ${isWeekly ? "週" : "5h"}`,
        minutes: isWeekly ? 10080 : 300,
        used,
        resets_at,
      });
    }
  }
  return windows.length ? { windows, at: now } : null;
}

export function carryMissingAgyWindows(probed, cached, now = Date.now()) {
  if (!probed?.windows?.length) return probed;
  if (!cached?.windows?.length) return probed;
  const labels = new Set(probed.windows.map((w) => w.label));
  const merged = [...probed.windows];
  for (const cw of cached.windows) {
    if (labels.has(cw.label)) continue;
    if (cw.resets_at && cw.resets_at * 1000 <= now) continue;
    merged.push(cw);
  }
  // Keep Gem before 3P, and 5h before weekly within each prefix.
  const order = (w) => {
    const g = w.label.startsWith("Gem") ? 0 : w.label.startsWith("3P") ? 1 : 2;
    const t = w.minutes <= 600 ? 0 : 1;
    return g * 10 + t;
  };
  merged.sort((a, b) => order(a) - order(b));
  return { ...probed, windows: merged };
}

function resolveAgyBin(home) {
  if (process.env.AGY_BIN) return process.env.AGY_BIN;
  const isWin = process.platform === "win32";
  const candidates = isWin
    ? [join(home, ".local", "bin", "agy.exe")]
    : [join(home, ".local", "bin", "agy"), "/opt/homebrew/bin/agy", "/usr/local/bin/agy"];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return isWin ? "agy.exe" : "agy";
}

async function readUsageToolAgyCache(home, cachedFetchedAt, now) {
  try {
    const doc = JSON.parse(await readFile(join(home, ".usage", "agy_quota_cache.json"), "utf8"));
    const fetchedMs = Date.parse(doc?.fetched_at ?? "");
    if (!Number.isFinite(fetchedMs) || fetchedMs <= (cachedFetchedAt ?? 0)) return null;
    if (!Array.isArray(doc?.groups) || !doc.groups.length) return null;
    const windows = [];
    for (const g of doc.groups) {
      const gname = String(g?.name ?? "");
      const prefix = /gemini/i.test(gname) ? "Gem" : /claude|gpt/i.test(gname) ? "3P" : gname.slice(0, 4);
      const pushWin = (w, isWeekly) => {
        const rem = asFiniteNumber(w?.remaining_percent);
        if (rem === null) return;
        const mins = asFiniteNumber(w?.resets_in_minutes);
        const resets_at = mins !== null ? Math.floor(fetchedMs / 1000 + mins * 60) : null;
        windows.push({
          label: `${prefix} ${isWeekly ? "週" : "5h"}`,
          minutes: isWeekly ? 10080 : 300,
          used: Math.max(0, Math.min(100, Math.round((100 - rem) * 10) / 10)),
          resets_at,
        });
      };
      pushWin(g.five_hour, false);
      pushWin(g.weekly, true);
    }
    return windows.length ? { windows, at: fetchedMs, fetchedAt: Math.min(now, fetchedMs), source: "usage-cache" } : null;
  } catch {
    return null;
  }
}

export async function readAgyQuota({ home, dataDir, cached, now = Date.now() }) {
  if (cached?.windows?.length && now - (cached.fetchedAt ?? 0) < AGY_TTL) return cached;
  if (process.env.OFFICE_SKIP_AGY_CLI === "1") return null;
  if (!process.env.AGY_USAGE_FILE && !existsSync(join(home, ".gemini", "antigravity-cli"))) return null;

  if (process.env.AGY_USAGE_FILE) {
    try {
      const parsed = parseAgyUsageJson(await readFile(process.env.AGY_USAGE_FILE, "utf8"), now);
      if (!parsed) return null;
      return { ...carryMissingAgyWindows(parsed, cached, now), fetchedAt: now };
    } catch {
      return null;
    }
  }

  if (cached?.signedOutAt && now - cached.signedOutAt < AGY_SIGNED_OUT_COOLDOWN) {
    return readUsageToolAgyCache(home, cached?.fetchedAt ?? 0, now);
  }

  const bin = resolveAgyBin(home);
  const logFile = join(dataDir, "agy-usage-cli.log");
  try {
    await mkdir(dataDir, { recursive: true });
  } catch { /* ignore */ }

  try {
    const { stdout, stderr } = await execFileAsync(
      bin,
      ["-p", "/usage", "--output-format", "json", "--log-file", logFile],
      { timeout: 15000, windowsHide: true, maxBuffer: 2 << 20, env: { ...process.env, BROWSER: "" } }
    );
    if (/Authentication required|not authenticated/i.test(`${stdout}\n${stderr}`)) {
      return { ...(cached ?? {}), windows: cached?.windows ?? [], signedOutAt: now, fetchedAt: cached?.fetchedAt ?? 0 };
    }
    const parsed = parseAgyUsageJson(stdout, now);
    if (parsed) {
      return { ...carryMissingAgyWindows(parsed, cached, now), fetchedAt: now, signedOutAt: null };
    }
  } catch (err) {
    const msg = `${err?.stdout ?? ""}\n${err?.stderr ?? ""}`;
    if (/Authentication required|not authenticated/i.test(msg)) {
      return { ...(cached ?? {}), windows: cached?.windows ?? [], signedOutAt: now, fetchedAt: cached?.fetchedAt ?? 0 };
    }
  }

  return readUsageToolAgyCache(home, cached?.fetchedAt ?? 0, now);
}
