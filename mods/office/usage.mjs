// Prints the usage the office shows, as JSON: { providers, codex, claude, claudePlan }.
// `providers`: each tool used in the last week (Claude Code, Codex, agy), most recent first.
// Run by the office mod with node (exec), about once a minute.
//  - codex: the newest `rate_limits` Codex's session logs carry (~/.codex/sessions/YYYY/MM/DD/*.jsonl).
//  - claude: tokens Claude Code used today and in the last 5 hours, summed from its transcripts
//    (~/.claude/projects/*/*.jsonl). Read incrementally: data/office/claude-cache.json remembers
//    how far each file was read and the replies of the last day.
//  - claudePlan: the plan percentages, only if a status line script saved them (claude-usage.json).

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, stat, open, readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const HOME = homedir();
const defaultHerdrHome = join(HOME, ".config", "herdr-app");
const DATA = process.env.OFFICE_DATA_DIR ?? join(process.env.HERDR_APP_HOME ?? (existsSync(defaultHerdrHome) ? defaultHerdrHome : join(HOME, ".config", "agent-office")), "data", "office");
const DAY = 86400000;

async function atomicWriteJson(file, data) {
  await mkdir(DATA, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data));
  await rename(tmp, file);
}

function fmtShortTokens(n) {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(Math.round(n));
}

async function newestDirs(dir, depth) {
  if (depth === 0) return [dir];
  let names = [];
  try { names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
  names.sort().reverse();
  const out = [];
  for (const n of names.slice(0, 3)) out.push(...(await newestDirs(join(dir, n), depth - 1)));
  return out;
}

// Bytes [from, end) of a file.
async function readRange(file, from, end) {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(Math.max(0, end - from));
    await fh.read(buf, 0, buf.length, from);
    return buf;
  } finally { await fh.close(); }
}

async function codex() {
  const days = await newestDirs(join(HOME, ".codex", "sessions"), 3);
  const files = [];
  for (const d of days.slice(0, 5)) {
    let names = [];
    try { names = await readdir(d); } catch { continue; }
    for (const n of names.filter((n) => n.endsWith(".jsonl"))) {
      const f = join(d, n);
      files.push({ f, s: await stat(f) });
    }
  }
  files.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
  let best = null;
  let bestAt = -1;
  for (const { f, s } of files.slice(0, 24)) {
    const lines = (await readRange(f, Math.max(0, s.size - 400_000), s.size)).toString("utf8").split("\n").reverse();
    for (const line of lines) {
      if (!line.includes('"rate_limits"')) continue;
      try {
        const row = JSON.parse(line);
        const rl = row.payload?.rate_limits ?? row.rate_limits;
        if (!rl) continue;
        const win = (w) => w && typeof w.used_percent === "number" && { used: w.used_percent, minutes: w.window_minutes, resets_at: w.resets_at };
        const windows = [win(rl.primary), win(rl.secondary)].filter(Boolean);
        if (!windows.length) continue;
        const ts = row.timestamp ? Date.parse(row.timestamp) : NaN;
        const at = Number.isFinite(ts) ? ts : s.mtimeMs;
        if (at > bestAt) {
          bestAt = at;
          best = { plan: rl.plan_type ?? null, windows, at: row.timestamp ?? null };
        }
        break;
      } catch { /* a cut-off first line */ }
    }
  }
  return best;
}

async function claude() {
  let cache = { files: {}, replies: {} };
  try { cache = JSON.parse(await readFile(join(DATA, "claude-cache.json"), "utf8")); } catch { /* first run */ }
  const now = Date.now();
  const root = join(HOME, ".claude", "projects");
  let projects = [];
  try { projects = await readdir(root, { withFileTypes: true }); } catch { return null; }
  for (const p of projects.filter((d) => d.isDirectory())) {
    let names = [];
    try { names = await readdir(join(root, p.name)); } catch { continue; }
    for (const n of names.filter((n) => n.endsWith(".jsonl"))) {
      const f = join(root, p.name, n);
      const s = await stat(f);
      if (now - s.mtimeMs > DAY) continue;
      const seen = cache.files[f];
      let from = seen && seen.size <= s.size ? seen.offset : 0;
      // A file never seen and bigger than 8 MB: its old part is older than a day anyway.
      if (!seen && s.size > 8_000_000) from = s.size - 8_000_000;
      if (from >= s.size) continue;
      const buf = await readRange(f, from, s.size);
      const lastNl = buf.lastIndexOf(10);
      if (lastNl < 0) continue;
      for (const line of buf.subarray(0, lastNl).toString("utf8").split("\n")) {
        if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
        try {
          const row = JSON.parse(line);
          const u = row.message?.usage;
          if (row.type !== "assistant" || !u) continue;
          const t = Date.parse(row.timestamp);
          if (!(now - t < DAY)) continue;
          // Streaming writes one reply over several lines: the last one counts.
          cache.replies[row.message.id ?? row.uuid] = [t, u.output_tokens ?? 0, (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.cache_read_input_tokens ?? 0];
        } catch { /* a line cut by the first read */ }
      }
      cache.files[f] = { size: s.size, offset: from + lastNl + 1 };
    }
  }
  for (const [k, r] of Object.entries(cache.replies)) if (now - r[0] > DAY) delete cache.replies[k];
  for (const [f, v] of Object.entries(cache.files)) if (!v) delete cache.files[f];
  await mkdir(DATA, { recursive: true });
  await writeFile(join(DATA, "claude-cache.json"), JSON.stringify(cache));

  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const sum = (since) => {
    const out = { replies: 0, output: 0, input: 0, cached: 0 };
    for (const [t, o, i, c] of Object.values(cache.replies)) if (t >= since) { out.replies++; out.output += o; out.input += i; out.cached += c; }
    return out;
  };
  return { today: sum(midnight.getTime()), hours5: sum(now - 5 * 3600000) };
}

async function claudePlan() {
  try { return JSON.parse(await readFile(join(DATA, "claude-usage.json"), "utf8")); } catch { return null; }
}

// agy (Antigravity CLI) keeps no quota on disk: it asks Google each time. What it keeps is a
// history of prompts with timestamps, so the office shows how many it got today.
async function agy() {
  const base = join(HOME, ".gemini", "antigravity-cli");
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const sinceToday = midnight.getTime();
  const since5h = Date.now() - 5 * 3600000;
  let prompts = 0;
  const convs = new Set();
  try {
    const file = join(base, "history.jsonl");
    const s = await stat(file);
    const text = (await readRange(file, Math.max(0, s.size - 2_000_000), s.size)).toString("utf8");
    for (const line of text.split("\n")) {
      try {
        const row = JSON.parse(line);
        if (row.timestamp >= sinceToday) { prompts++; if (row.conversationId) convs.add(row.conversationId); }
      } catch { /* a cut-off first line */ }
    }
  } catch { /* history optional */ }

  // Sum token consumption from today's local brain transcripts (PLANNER_RESPONSE entries).
  const today = { replies: 0, input: 0, output: 0, cached: 0 };
  const hours5 = { replies: 0, input: 0, output: 0, cached: 0 };
  const brain = join(base, "brain");
  try {
    const dirs = await readdir(brain, { withFileTypes: true });
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const tf = join(brain, d.name, ".system_generated", "logs", "transcript.jsonl");
      let s;
      try { s = await stat(tf); } catch { continue; }
      if (s.mtimeMs < Math.min(sinceToday, since5h)) continue;
      const text = (await readRange(tf, Math.max(0, s.size - 2_000_000), s.size)).toString("utf8");
      for (const line of text.split("\n")) {
        if (!line.includes('"PLANNER_RESPONSE"')) continue;
        try {
          const row = JSON.parse(line);
          if (row.type !== "PLANNER_RESPONSE") continue;
          const ts = Date.parse(row.created_at ?? "");
          if (!Number.isFinite(ts)) continue;
          const inp = Number(row.input_tokens) || 0;
          const out = Number(row.output_tokens) || 0;
          const cache = Number(row.cache_read_tokens) || 0;
          if (ts >= sinceToday) { today.replies++; today.input += inp; today.output += out; today.cached += cache; }
          if (ts >= since5h) { hours5.replies++; hours5.input += inp; hours5.output += out; hours5.cached += cache; }
        } catch { /* partial line */ }
      }
    }
  } catch { /* brain dir optional */ }
  return { prompts, conversations: convs.size, today, hours5 };
}

function parseAgyUsageJson(raw) {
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
      // Epoch 0 (1970-01-01) means the window is untouched (100% remaining), not expired.
      const resets_at = Number.isFinite(ts) && ts > 86400000 ? Math.floor(ts / 1000) : null;
      windows.push({
        label: `${prefix} ${isWeekly ? "週" : "5h"}`,
        minutes: isWeekly ? 10080 : 300,
        used,
        resets_at,
      });
    }
  }
  return windows.length ? { windows, at: Date.now() } : null;
}

async function agyQuota(cached) {
  const TTL = 5 * 60000;
  if (cached?.windows?.length && Date.now() - (cached.fetchedAt ?? 0) < TTL) return cached;
  if (process.env.OFFICE_SKIP_AGY_CLI === "1") return null;
  if (!process.env.AGY_USAGE_FILE && !existsSync(join(HOME, ".gemini", "antigravity-cli"))) return null;
  if (process.env.AGY_USAGE_FILE) {
    try {
      const parsed = parseAgyUsageJson(await readFile(process.env.AGY_USAGE_FILE, "utf8"));
      return parsed ? { ...parsed, fetchedAt: Date.now() } : null;
    } catch { return null; }
  }
  const bin = process.env.AGY_BIN || (process.platform === "win32" ? "agy.exe" : "agy");
  try {
    const { stdout } = await execFileAsync(bin, ["-p", "/usage", "--output-format", "json"], {
      timeout: 8000, windowsHide: true, maxBuffer: 2 << 20,
    });
    const parsed = parseAgyUsageJson(stdout);
    return parsed ? { ...parsed, fetchedAt: Date.now() } : null;
  } catch { return null; }
}

// When a tool was last used, from the files it writes; null when it isn't installed.
async function lastUsed(paths) {
  let latest = 0;
  for (const p of paths) {
    try { latest = Math.max(latest, (await stat(p)).mtimeMs); } catch { /* not there */ }
  }
  return latest || null;
}

async function newestCodexFile() {
  const days = await newestDirs(join(HOME, ".codex", "sessions"), 3);
  return days[0] ?? join(HOME, ".codex", "sessions");
}

const WEEK = 7 * DAY;
const now = Date.now();
const quotaCacheFile = join(DATA, "quota-cache.json");
let quotaCache = {};
try { quotaCache = JSON.parse(await readFile(quotaCacheFile, "utf8")); } catch { quotaCache = {}; }

const [cxRaw, cl, planRaw, ag, agQuotaRaw] = await Promise.all([
  codex().catch(() => null), claude().catch(() => null), claudePlan(), agy().catch(() => null), agyQuota(quotaCache.agy).catch(() => null),
]);

// Last-known-good persistence: never drop valid quota rings back to "沒有額度資料"
// on transient empty sessions or partial writes.
let cacheDirty = false;
let cx = cxRaw;
if (cx?.windows?.length) {
  quotaCache.codex = { ...cx, savedAt: now };
  cacheDirty = true;
} else if (quotaCache.codex?.windows?.length && now - (quotaCache.codex.savedAt ?? 0) < WEEK) {
  cx = quotaCache.codex;
}
let plan = planRaw;
if (plan?.windows?.length) {
  quotaCache.claude = { ...plan, savedAt: now };
  cacheDirty = true;
} else if (quotaCache.claude?.windows?.length && now - (quotaCache.claude.savedAt ?? 0) < WEEK) {
  plan = quotaCache.claude;
}
let agPlan = agQuotaRaw;
if (agPlan?.windows?.length) {
  if (agPlan !== quotaCache.agy) {
    quotaCache.agy = { ...agPlan, savedAt: now };
    cacheDirty = true;
  }
} else if (quotaCache.agy?.windows?.length && now - (quotaCache.agy.savedAt ?? 0) < WEEK) {
  agPlan = quotaCache.agy;
}
if (cacheDirty) await atomicWriteJson(quotaCacheFile, quotaCache).catch(() => {});

// After the readers: claude() writes the cache this looks at.
const [seenClaude, seenCodex, seenAgy] = await Promise.all([
  lastUsed([join(DATA, "claude-cache.json"), join(DATA, "claude-usage.json")]),
  newestCodexFile().then((d) => lastUsed([d])),
  lastUsed([join(HOME, ".gemini", "antigravity-cli", "history.jsonl"), join(HOME, ".gemini", "antigravity-cli", "cli.log")]),
]);

// Every tool used in the last week, most recent first.
const resetIfExpired = (w) => (w.resets_at && w.resets_at * 1000 <= now ? { ...w, used: 0 } : w);
const providers = [];
if (seenClaude && now - seenClaude < WEEK) {
  const fresh = plan?.windows?.length && now - (plan.at ?? plan.savedAt ?? 0) < WEEK;
  providers.push({
    id: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: "#d97757", seen: seenClaude,
    windows: fresh ? plan.windows.map((w) => resetIfExpired({ label: w.label.replace("額度", ""), minutes: /週|week/i.test(w.label) ? 10080 : 300, used: w.used, resets_at: w.resets_at })) : [],
    detail: cl?.today?.replies ? `今天 ${cl.today.replies} 次回覆，輸出 ${cl.today.output}、輸入 ${cl.today.input} Token` : null,
  });
}
if (seenCodex && now - seenCodex < WEEK) {
  providers.push({
    id: "codex", name: "Codex", icon: "icons/codex.svg", tint: null, seen: seenCodex, plan: cx?.plan ?? null,
    windows: (cx?.windows ?? []).map((w) => resetIfExpired({ minutes: w.minutes, used: w.used, resets_at: w.resets_at })),
    detail: null,
  });
}
if (seenAgy && now - seenAgy < WEEK) {
  const totalToday = (ag?.today?.input ?? 0) + (ag?.today?.output ?? 0);
  const total5h = (ag?.hours5?.input ?? 0) + (ag?.hours5?.output ?? 0);
  const agWindows = (agPlan?.windows ?? []).map((w) => resetIfExpired(w));
  const counts = ag ? [
    { value: ag.prompts, label: "今天提問" },
    ...(ag.today?.replies ? [{ value: fmtShortTokens(totalToday), label: "今天消耗" }] : []),
  ] : [];
  const tokenSummary = ag?.today?.replies
    ? `；今日 ${ag.today.replies} 次呼叫，輸出 ${ag.today.output}、輸入 ${ag.today.input}、快取 ${ag.today.cached} Token（近 5 小時 ${total5h} Token）`
    : "";
  providers.push({
    id: "agy", name: "agy", icon: "icons/antigravity.svg", tint: null, seen: seenAgy,
    windows: agWindows,
    count: ag ? { value: ag.prompts, label: "今天提問" } : null,
    counts,
    detail: ag ? `今天 ${ag.prompts} 次提問、${ag.conversations} 個對話${tokenSummary}` : null,
  });
}
providers.sort((a, b) => b.seen - a.seen);
console.log(JSON.stringify({ providers, codex: cx, claude: cl, claudePlan: plan, agy: ag, agyPlan: agPlan }));
