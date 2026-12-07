// Prints the usage the office shows, as JSON: { providers, codex, claude, claudePlan }.
// `providers`: each tool used in the last week (Claude Code, Codex, agy), most recent first.
// Run by the office mod with node (exec), about once a minute.
//  - codex: merges Codex app-server (3m TTL), logs_2.sqlite websocket events, and session/archived JSONL.
//  - claude: tokens Claude Code used today and in the last 5 hours, summed from its transcripts
//    (~/.claude/projects/*/*.jsonl). Read incrementally: data/office/claude-cache.json remembers
//    how far each file was read and the replies of the last day.
//  - claudePlan: plan percentages from statusline (claude-usage.json / ~/.claude/usage-status.json),
//    ~/.claude.json cachedUsageUtilization, or Claude Desktop history.

import { existsSync } from "node:fs";
import { readdir, stat, open, readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  getCodexHome,
  newestDirs,
  projectNameFromClaudeDir,
  projectNameFromPath,
  readAgyQuota,
  readClaudeQuota,
  readCodexQuota,
  readCodexTodayProjects,
} from "./usage-providers.mjs";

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

// Bytes [from, end) of a file.
async function readRange(file, from, end) {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(Math.max(0, end - from));
    await fh.read(buf, 0, buf.length, from);
    return buf;
  } finally { await fh.close(); }
}

async function claude() {
  let cache = { v: 2, files: {}, replies: {} };
  try {
    const loaded = JSON.parse(await readFile(join(DATA, "claude-cache.json"), "utf8"));
    if (loaded?.v === 2 && loaded.files && loaded.replies) cache = loaded;
  } catch { /* first run or schema upgrade */ }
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
          const proj = projectNameFromPath(row.cwd) ?? projectNameFromClaudeDir(p.name) ?? "Claude";
          // Streaming writes one reply over several lines: the last one counts.
          cache.replies[row.message.id ?? row.uuid] = [t, u.output_tokens ?? 0, (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.cache_read_input_tokens ?? 0, proj];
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
  const sinceToday = midnight.getTime();
  const sum = (since) => {
    const out = { replies: 0, output: 0, input: 0, cached: 0 };
    for (const [t, o, i, c] of Object.values(cache.replies)) if (t >= since) { out.replies++; out.output += o; out.input += i; out.cached += c; }
    return out;
  };
  const todayByProject = {};
  for (const [t, o, i, c, proj] of Object.values(cache.replies)) {
    if (t < sinceToday) continue;
    const name = proj || "Claude";
    const b = (todayByProject[name] ??= { input: 0, output: 0, cached: 0, replies: 0 });
    b.replies++; b.output += o; b.input += i; b.cached += c;
  }
  return { today: sum(sinceToday), hours5: sum(now - 5 * 3600000), todayByProject };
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
  const convProject = new Map();
  try {
    const file = join(base, "history.jsonl");
    const s = await stat(file);
    const text = (await readRange(file, Math.max(0, s.size - 2_000_000), s.size)).toString("utf8");
    for (const line of text.split("\n")) {
      try {
        const row = JSON.parse(line);
        if (row.conversationId) {
          const pName = projectNameFromPath(row.cwd ?? row.workspace ?? row.projectPath ?? row.project);
          if (pName) convProject.set(row.conversationId, pName);
        }
        if (row.timestamp >= sinceToday) { prompts++; if (row.conversationId) convs.add(row.conversationId); }
      } catch { /* a cut-off first line */ }
    }
  } catch { /* history optional */ }

  // Sum token consumption from today's local brain transcripts (PLANNER_RESPONSE entries).
  const today = { replies: 0, input: 0, output: 0, cached: 0 };
  const hours5 = { replies: 0, input: 0, output: 0, cached: 0 };
  const todayByProject = {};
  const brain = join(base, "brain");
  try {
    const dirs = await readdir(brain, { withFileTypes: true });
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const tf = join(brain, d.name, ".system_generated", "logs", "transcript.jsonl");
      let s;
      try { s = await stat(tf); } catch { continue; }
      if (s.mtimeMs < Math.min(sinceToday, since5h)) continue;
      const proj = convProject.get(d.name) ?? "Antigravity";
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
          if (ts >= sinceToday) {
            today.replies++; today.input += inp; today.output += out; today.cached += cache;
            const b = (todayByProject[proj] ??= { input: 0, output: 0, cached: 0, replies: 0 });
            b.replies++; b.input += inp; b.output += out; b.cached += cache;
          }
          if (ts >= since5h) { hours5.replies++; hours5.input += inp; hours5.output += out; hours5.cached += cache; }
        } catch { /* partial line */ }
      }
    }
  } catch { /* brain dir optional */ }
  return { prompts, conversations: convs.size, today, hours5, todayByProject };
}

// When a tool was last used, from the files it writes; null when it isn't installed.
async function lastUsed(paths) {
  let latest = 0;
  for (const p of paths) {
    try { latest = Math.max(latest, (await stat(p)).mtimeMs); } catch { /* not there */ }
  }
  return latest || null;
}

async function codexSeenPaths() {
  const codexHome = getCodexHome(HOME);
  const days = await newestDirs(join(codexHome, "sessions"), 3);
  return [
    days[0] ?? join(codexHome, "sessions"),
    join(codexHome, "archived_sessions"),
    join(codexHome, "logs_2.sqlite"),
    join(codexHome, "logs_2.sqlite-wal"),
    join(codexHome, "state_5.sqlite"),
    join(codexHome, "sqlite", "codex.db"),
    join(codexHome, "sqlite", "codex.db-wal"),
  ];
}

const WEEK = 7 * DAY;
const now = Date.now();
const quotaCacheFile = join(DATA, "quota-cache.json");
let quotaCache = {};
try { quotaCache = JSON.parse(await readFile(quotaCacheFile, "utf8")); } catch { quotaCache = {}; }

const [cxRaw, cl, planRaw, ag, agQuotaRaw, cxProjects] = await Promise.all([
  readCodexQuota({ home: HOME, cached: quotaCache.codex, now }).catch(() => null),
  claude().catch(() => null),
  readClaudeQuota({ home: HOME, dataDir: DATA, now }).catch(() => null),
  agy().catch(() => null),
  readAgyQuota({ home: HOME, dataDir: DATA, cached: quotaCache.agy, now }).catch(() => null),
  readCodexTodayProjects({ home: HOME, now }).catch(() => ({})),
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
} else {
  if (agQuotaRaw?.signedOutAt) {
    quotaCache.agy = { ...(quotaCache.agy ?? {}), signedOutAt: agQuotaRaw.signedOutAt };
    cacheDirty = true;
  }
  if (quotaCache.agy?.windows?.length && now - (quotaCache.agy.savedAt ?? 0) < WEEK) {
    agPlan = quotaCache.agy;
  }
}
if (cacheDirty) await atomicWriteJson(quotaCacheFile, quotaCache).catch(() => {});

// After the readers: claude() writes the cache this looks at.
const [seenClaudeFiles, seenCodexFiles, seenAgy] = await Promise.all([
  lastUsed([join(DATA, "claude-cache.json"), join(DATA, "claude-usage.json"), join(HOME, ".claude", "usage-status.json")]),
  codexSeenPaths().then((paths) => lastUsed(paths)),
  lastUsed([join(HOME, ".gemini", "antigravity-cli", "history.jsonl"), join(HOME, ".gemini", "antigravity-cli", "cli.log")]),
]);
const seenClaude = Math.max(seenClaudeFiles ?? 0, planRaw?.at ?? 0) || null;
const seenCodex = Math.max(seenCodexFiles ?? 0, cxRaw?.atMs ?? 0) || null;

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

// Merge today's per-project token usage across Claude Code, Codex, and agy.
const mergedProjects = new Map();
const addProjectMap = (map, source) => {
  if (!map || typeof map !== "object") return;
  for (const [name, b] of Object.entries(map)) {
    const total = (b.input ?? 0) + (b.output ?? 0) + (b.cached ?? 0);
    if (total <= 0) continue;
    const entry = mergedProjects.get(name) ?? { name, tokens: 0, input: 0, output: 0, cached: 0, replies: 0, sources: [] };
    entry.tokens += total;
    entry.input += b.input ?? 0;
    entry.output += b.output ?? 0;
    entry.cached += b.cached ?? 0;
    entry.replies += b.replies ?? 0;
    if (!entry.sources.includes(source)) entry.sources.push(source);
    mergedProjects.set(name, entry);
  }
};
addProjectMap(cl?.todayByProject, "claude");
addProjectMap(cxProjects, "codex");
addProjectMap(ag?.todayByProject, "agy");
const todayProjects = [...mergedProjects.values()].sort((a, b) => b.tokens - a.tokens).slice(0, 8);
const projectUsage = {
  today: todayProjects,
  totalToday: todayProjects.reduce((sum, p) => sum + p.tokens, 0),
};

const codexToday = Object.values(cxProjects ?? {}).reduce(
  (acc, b) => ({
    input: acc.input + (b.input ?? 0),
    output: acc.output + (b.output ?? 0),
    cached: acc.cached + (b.cached ?? 0),
    replies: acc.replies + (b.replies ?? 0),
  }),
  { input: 0, output: 0, cached: 0, replies: 0 }
);
const todayTools = [
  { id: "claude", name: "Claude Code", ...(cl?.today ?? { input: 0, output: 0, cached: 0, replies: 0 }) },
  { id: "codex", name: "Codex", ...codexToday },
  { id: "agy", name: "agy", ...(ag?.today ?? { input: 0, output: 0, cached: 0, replies: 0 }) },
]
  .map((x) => ({ ...x, tokens: (x.input ?? 0) + (x.output ?? 0) + (x.cached ?? 0) }))
  .filter((x) => x.tokens > 0)
  .sort((a, b) => b.tokens - a.tokens);
const toolUsage = {
  today: todayTools,
  totalToday: todayTools.reduce((sum, x) => sum + x.tokens, 0),
};

console.log(JSON.stringify({ providers, projectUsage, toolUsage, codex: cx, claude: cl, claudePlan: plan, agy: ag, agyPlan: agPlan }));
