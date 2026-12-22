// The office as a web page, so it can sit in its own desktop window on another screen
// (Herdr draws mods only inside its one window). Same art and logic as the mod.
//   node server.mjs           serve http://127.0.0.1:7421 (OFFICE_WEB_PORT picks another)
//   node server.mjs --open    start the server if it isn't running, then open the window
// The server reads what the mod reads: `herdr-app ls` (agents and status), `hc get` (titles,
// names, parents), data/office (talk, meetings, Claude sessions), usage.mjs and shared.json.
// A `demo` file in data/office swaps in the made-up office (logic.js DEMO), as in the panel.
// It stops on its own once no window has asked for the office in a few minutes.

import { execFile, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile, readdir, writeFile, rename, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { delimiter, dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from 'node:util';
import { DEMO, TALK_MS, TOOL_NAMES, demoAgents, isQuotaError, ORCHARD, parseTalkHistory, settleStatuses, toolOf } from "../logic.js";
import { createBinResolver, executableCandidates } from "../bins.js";
import { createFileCache } from "../file-cache.mjs";
import { discoverSubagents } from "../subagents.mjs";
import { discoverStandaloneAgents, readStandalonePeek } from "../providers/standalone.mjs";
import { openFileCommand } from "../logic.js";
import { appendTalk, readTalk } from "../talk-log.mjs";
import { createOfficeActions } from "./actions.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MOD = join(HERE, "..");
const defaultHerdrHome = join(homedir(), ".config", "herdr-app");
const HOME = process.env.HERDR_APP_HOME ?? (existsSync(defaultHerdrHome) ? defaultHerdrHome : join(homedir(), ".config", "agent-office"));
const DATA = process.env.OFFICE_DATA_DIR ?? join(HOME, "data", "office");
const PORT = Number(process.env.OFFICE_WEB_PORT) || 7421;
const URL_BASE = `http://127.0.0.1:${PORT}`;
const IDLE_MS = 90 * 1000;
const TOKEN = process.env.OFFICE_WEB_TOKEN || randomBytes(24).toString("hex");
const escapeAttr = (value) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const splitDirs = (value) => String(value ?? "").split(delimiter).map((s) => s.trim()).filter(Boolean);
const normPath = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// Parsed transcripts, kept between readings.
const transcriptCache = createFileCache();

// In-memory ring of recent hook events (merged with hook-events.json on disk).
const liveHookEvents = new Map();
function recordHookEvent(ev) {
  if (!ev || typeof ev !== "object") return;
  const at = Number(ev.at) || Date.now();
  const normalized = { ...ev, at };
  if (ev.sessionId) liveHookEvents.set(String(ev.sessionId), normalized);
  if (ev.cwd) liveHookEvents.set(normPath(ev.cwd), normalized);
  // A new conversation's file isn't in the last folder scan yet.
  if (["SessionStart", "UserPromptSubmit"].includes(ev.event)) transcriptCache.forgetScans();
  // Prune entries older than 30 minutes.
  const cutoff = Date.now() - 30 * 60000;
  for (const [k, v] of liveHookEvents) if ((v.at ?? 0) < cutoff) liveHookEvents.delete(k);
}

async function readHookEventsMap() {
  const map = new Map();
  const cutoff = Date.now() - 30 * 60000;
  const disk = await readJson(join(DATA, "hook-events.json"), []);
  if (Array.isArray(disk)) {
    for (const ev of disk) {
      if (!ev || (ev.at ?? 0) < cutoff) continue;
      if (ev.sessionId) map.set(String(ev.sessionId), ev);
      if (ev.cwd) map.set(normPath(ev.cwd), ev);
    }
  }
  for (const [k, v] of liveHookEvents) {
    if ((v.at ?? 0) < cutoff) continue;
    const prev = map.get(k);
    if (!prev || (v.at ?? 0) >= (prev.at ?? 0)) map.set(k, v);
  }
  return map;
}

function run(cmd, args, timeout = 8000) {
  return new Promise((ok, fail) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 16 << 20 }, (err, stdout) => (err ? fail(err) : ok(stdout)));
  });
}

const readJson = async (path, fallback) => {
  try { return JSON.parse((await readFile(path, "utf8")).replace(/^﻿/, "")); } catch { return fallback; }
};

const bin = createBinResolver({ readConfig: () => readJson(join(DATA, "env.json"), {}),
  exists: (path) => statSync(path).isFile(), platform: process.platform, home: homedir(),
  localAppData: process.env.LOCALAPPDATA, path: (process.env.PATH ?? "").split(delimiter), execPath: process.execPath });
const runHc = async (args) => run(await bin("hc"), args);
const runHerdrApp = async (args) => run(await bin("herdr-app"), args);

export function discoverKnownAgents({ platform = process.platform, env = process.env, home = homedir(), exists = (path) => statSync(path).isFile() } = {}) {
  const pathSep = platform === "win32" ? ";" : ":";
  const joinSlash = (dir, sub) => `${dir.replace(/[\\/]$/, "")}/${sub}`;
  const pathDirs = [...(env.PATH ?? "").split(pathSep), ...(platform === "win32" ? [env.APPDATA && joinSlash(env.APPDATA, "npm"), home && joinSlash(home, "AppData/Roaming/npm")] : [])].filter(Boolean);
  return [{ key: "claude", name: "Claude Code" }, { key: "codex", name: "Codex" }, { key: "agy", name: "agy" }].flatMap((program) => {
    const candidates = executableCandidates(program.key, { platform, home, localAppData: env.LOCALAPPDATA, path: pathDirs });
    if (platform === "win32") candidates.push(...candidates.map((path) => path.replace(/\.exe$/, ".cmd")));
    const command = candidates.find((path) => { try { return exists(path); } catch { return false; } });
    return command ? [{ ...program, run: [command] }] : [];
  });
}

// Only changed terminals are refreshed. Keep the full get response, including titles,
// labels and parents absent from ls, until a status signal changes or the TTL expires.
export function createTerminalCache(fetchTerminal, ttl = 15000) {
  const entries = new Map();
  return {
    entries,
    async getAll(live, ls, now = Date.now()) {
      const panel = new Map();
      for (const space of ls.spaces ?? []) for (const tab of space.tabs ?? []) for (const t of tab.terminals ?? []) {
        panel.set(t.terminal, { status: t.status, title: t.title, app: t.app });
      }
      const addresses = new Set(live.map((t) => t.address));
      for (const address of entries.keys()) if (!addresses.has(address)) entries.delete(address);
      const results = await Promise.all(live.map(async (t) => {
        const signature = JSON.stringify({ status: t.status, title: t.title, labels: t.labels, parent: t.parent, state: t.state, panel: panel.get(t.address) });
        const old = entries.get(t.address);
        if (old && old.signature === signature && now - old.fetchedAt < ttl) return old.pending ?? old.value;
        const entry = { signature, fetchedAt: now, status: t.status, title: old?.title, labels: old?.labels, parent: old?.parent };
        entries.set(t.address, entry);
        entry.pending = Promise.resolve().then(() => fetchTerminal(t.address)).then((value) => {
          Object.assign(entry, { value, title: value?.title, labels: value?.labels, parent: value?.parent });
          return value;
        }).catch(() => {
          // Retry failures next time, while still displaying the last usable metadata.
          if (entries.get(t.address) === entry) entries.delete(t.address);
          return old?.value ?? null;
        }).finally(() => { delete entry.pending; });
        return entry.pending;
      }));
      return Object.fromEntries(results.filter(Boolean).map((g) => [g.address, g]));
    },
  };
}

const terminalCache = createTerminalCache((address) => runHc(["get", address, "--json"]).then(JSON.parse));
export function stateSignature(value) {
  const { at, ...content } = value;
  return JSON.stringify(content);
}
export const shouldExitIdle = (activeStreams, lastSeen, now = Date.now()) => !activeStreams && now - lastSeen > IDLE_MS;

export function terminalLines(text) {
  const plain = stripVTControlCharacters(String(text)).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trimEnd();
  return plain ? plain.split('\n').slice(-28) : [];
}

export async function readPeek(terminal, snapshot, hc) {
  const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };
  if (typeof terminal !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(terminal)) fail('bad terminal', 400);
  const agent = snapshot.agents.find((a) => a.address === terminal);
  const allowed = [...snapshot.agents.map((a) => a.address), ...Object.values(snapshot.interns ?? {}).flat().filter((a) => a.kind === 'hc').map((a) => a.id)];
  if (!allowed.includes(terminal)) fail('找不到這個 Agent', 404);
  if (snapshot.demo) {
    const output = `[示範終端機 ${terminal}]\n$ npm test\n✓ 登入流程驗證通過\n✓ 介面測試通過\n12 tests passed\n\n等待下一項工作…`;
    return { ok: true, terminal, lines: terminalLines(output) };
  }
  if (agent?.source === 'standalone' && agent.transcriptPath) {
    const lines = await readStandalonePeek(agent.transcriptPath, agent.app);
    return { ok: true, terminal, lines: lines.length ? lines : ['（此對話尚無可顯示的文字或工具紀錄）'] };
  }
  const output = await hc(['read', terminal]);
  return { ok: true, terminal, lines: terminalLines(output) };
}

const STATUSES = new Set(["working", "blocked", "done", "tired", "idle"]);
const statusOf = (s, term = null) => (isQuotaError(term) ? "tired" : s === "error" ? "blocked" : STATUSES.has(s) ? s : "idle");

// ---------- what the office shows ----------

let usage = null, usageAt = 0, usageRunning = false;
function refreshUsage() {
  if (usageRunning || Date.now() - usageAt < 60000) return;
  usageRunning = true;
  bin("node").then((node) => run(node, [join(MOD, "usage.mjs")], 20000))
    .then((out) => { usage = JSON.parse(out); usageAt = Date.now(); })
    .catch(() => { usageAt = Date.now(); /* keep the last reading */ })
    .finally(() => { usageRunning = false; });
}

// The shown statuses and how long they have lasted (see settleStatuses).
let statusTracks = {};
function settled(agents, now) {
  const shown = settleStatuses(statusTracks, agents, now);
  statusTracks = shown.tracks;
  return shown.agents;
}

async function collect() {
  const shared = await readJson(join(HOME, "shared.json"), {});
  // The panel's look, and its seat map (one per office size) so both show the same seats.
  const settings = {
    style: shared["office.style"] ?? null, layout: shared["office.layout"] ?? null, daynight: shared["office.daynight"] ?? null,
    seats: shared["office.seats"] ?? {}, reserved: shared["office.reserved"] ?? [],
    watered: shared["office.orchard.watered"] ?? {},
    rosterGroup: shared['office.rosterGroup'] === 'flat' ? 'flat' : 'project',
  };
  refreshUsage();
  const history = parseTalkHistory(readTalk(DATA), 100);
  const talkHistory = history.slice(0, 30);
  // A file named `demo` in the data folder (or OFFICE_DEMO=1) swaps in the made-up office.
  let demo = /^(1|true|yes)$/i.test(process.env.OFFICE_DEMO ?? "") ? "" : null;
  if (demo === null) {
    try { demo = await readFile(join(DATA, "demo"), "utf8"); } catch { /* not previewing */ }
  }
  if (demo !== null) {
    const hour = demo.match(/hour=(\d+)/)?.[1], floor = demo.match(/floor=(\d+)/)?.[1];
    const size = Math.min(60, Number(demo.match(/agents=(\d+)/)?.[1] ?? DEMO.length));
    return {
      agents: settled(demoAgents(size), Date.now()), spaces: [], names: {}, interns: {}, talks: [], talkHistory, meeting: null, usage, ...settings, demo: true, mode: "demo",
      demoHour: hour === undefined ? null : Number(hour) % 24, demoFloor: floor === undefined ? null : Number(floor), at: Date.now(),
    };
  }

  const claudeDirs = [...splitDirs(process.env.OFFICE_CLAUDE_DIRS), ...(process.env.CLAUDE_CONFIG_DIR ? [process.env.CLAUDE_CONFIG_DIR] : [])];
  const codexDirs = [...splitDirs(process.env.OFFICE_CODEX_DIRS), ...(process.env.CODEX_HOME ? [process.env.CODEX_HOME] : [])];
  const hookEvents = await readHookEventsMap();
  const sessionMap = await readJson(join(DATA, "claude-sessions.json"), {});

  let ls = null, live = [], herdrAvailable = false;
  try {
    [ls, live] = await Promise.all([
      runHerdrApp(["ls"]).then(JSON.parse),
      runHc(["ls", "--json"]).then((out) => JSON.parse(out).terminals ?? []).catch(() => []),
    ]);
    herdrAvailable = true;
  } catch {
    herdrAvailable = false;
  }

  const agents = [];
  const names = { ...(shared["office.names"] ?? {}) };
  const interns = {};
  const spaces = [];
  const spaceSet = new Set();

  if (herdrAvailable && ls) {
    const info = await terminalCache.getAll(live, ls);
    for (const space of ls.spaces ?? []) {
      spaceSet.add(space.id);
      spaces.push({ id: space.id, name: space.name, active: !!space.active, folder: space.folder });
      for (const tab of space.tabs ?? []) {
        for (const t of tab.terminals ?? []) {
          if (!t.app) continue;
          const g = info[t.terminal];
          const status = statusOf(t.status, g);
          agents.push({
            address: t.terminal,
            cwd: g?.foreground?.cwd || g?.cwd || space.folder,
            status,
            status_msg: status === "tired" ? (g?.report?.msg ?? g?.status?.msg ?? "") : "",
            app: t.app,
            program: { name: TOOL_NAMES[t.app] ?? t.app },
            title: g?.title ?? null,
            tab_name: tab.name,
            space: space.id,
            space_name: space.name,
            focused: !!(space.active && tab.active),
            pinned: !!(g?.pinned ?? t.pinned),
            seq: g?.created_ms ?? 0,
            since: g?.status_ms ?? null,
            source: "herdr",
          });
        }
      }
    }
    const known = new Set(agents.map((a) => a.address));
    for (const g of Object.values(info)) if (g.labels?.["office.name"]) names[g.address] = g.labels["office.name"];
    const discovered = await discoverSubagents({ agents, sessionMap, cache: transcriptCache }).catch(() => ({}));
    Object.assign(interns, discovered);
    for (const g of Object.values(info)) {
      if (!g.parent || g.state !== "live" || !g.status || !known.has(g.parent)) continue;
      const app = g.status.app ?? g.agent;
      (interns[g.parent] ??= []).push({
        id: g.address, kind: "hc", type: TOOL_NAMES[app] ?? app ?? "agent", text: g.name ?? g.address,
        status: statusOf(g.status.state, g),
      });
    }
  }

  // Always discover standalone sessions (Claude Code, Codex, VS Code, t3code, Orca, agy)
  // and merge non-duplicate external agents alongside Herdr (or run standalone without Herdr).
  const standalone = await discoverStandaloneAgents({ home: homedir(), claudeDirs, codexDirs, hookEvents, cache: transcriptCache }).catch(() => ({ agents: [], interns: {}, spaces: [] }));
  const mappedTranscripts = new Set(Object.values(sessionMap ?? {}).map((v) => normPath(v?.transcript)).filter(Boolean));
  let standaloneAdded = 0;
  for (const ext of standalone.agents ?? []) {
    const extTranscript = normPath(ext.transcriptPath);
    const dupByTranscript = extTranscript && mappedTranscripts.has(extTranscript);
    const dupByCwd = agents.find((a) => a.source === "herdr" && toolOf(a) === toolOf(ext) && normPath(a.cwd) && normPath(a.cwd) === normPath(ext.cwd));
    if (dupByTranscript || dupByCwd) {
      if (dupByCwd) {
        if (!dupByCwd.activeTool && ext.activeTool) dupByCwd.activeTool = ext.activeTool;
        if (!dupByCwd.worktree && ext.worktree) dupByCwd.worktree = ext.worktree;
      }
      continue;
    }
    agents.push(ext);
    standaloneAdded++;
    if (standalone.interns?.[ext.address]?.length) {
      interns[ext.address] = standalone.interns[ext.address];
    }
    if (ext.space && !spaceSet.has(ext.space)) {
      spaceSet.add(ext.space);
      const sp = standalone.spaces?.find((s) => s.id === ext.space);
      spaces.push(sp ?? { id: ext.space, name: ext.space_name, active: false, folder: ext.cwd });
    }
  }

  const now = Date.now();
  const talks = history.filter((x) => now - x.at < TALK_MS).reverse();
  const meeting = await readJson(join(DATA, "meeting.json"), null);
  const mode = herdrAvailable ? (standaloneAdded > 0 ? "hybrid" : "herdr") : "standalone";
  return { agents: settled(agents, now), spaces, names, interns, talks, talkHistory, meeting, usage, ...settings, demo: false, mode, demoHour: null, demoFloor: null, at: now };
}

// Several windows polling at once share one reading.
let last = null, lastAt = 0, pending = null;
function state() {
  if (last && Date.now() - lastAt < 1000) return Promise.resolve(last);
  pending ??= collect().then((s) => { last = s; lastAt = Date.now(); return s; }).finally(() => { pending = null; });
  return pending;
}

// ---------- server ----------

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8" };

// A file under `root`, never outside it.
function inside(root, rel) {
  const full = resolve(root, "." + sep + decodeURIComponent(rel));
  return full.startsWith(resolve(root) + sep) ? full : null;
}

// Pictures are used straight from the cache and refreshed behind the scenes: asking again at every change of pose
// leaves a walking figure blank for a moment. Everything else is checked each time.
const PICTURE_CACHE = "max-age=60, stale-while-revalidate=604800";

async function sendFile(res, path) {
  if (!path) return send(res, 404, "not found");
  try {
    const body = await readFile(path);
    res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": extname(path) === ".svg" ? PICTURE_CACHE : "no-cache" });
    res.end(body);
  } catch { send(res, 404, "not found"); }
}

function send(res, code, body, type = "text/plain; charset=utf-8") {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function readBody(req) {
  return new Promise((ok, fail) => {
    let text = "";
    let tooLarge = false;
    req.on("data", (c) => {
      if (tooLarge) return;
      text += c;
      if (text.length > 16384) { tooLarge = true; fail(Object.assign(new Error("body too large"), { status: 413 })); }
    });
    req.on("error", fail);
    req.on("end", () => ok(text));
  });
}

let lastSeen = Date.now();
let sharedQueue = Promise.resolve();

function updateShared(update) {
  const task = sharedQueue.then(async () => {
    const path = join(HOME, "shared.json");
    await mkdir(HOME, { recursive: true });
    // A malformed file must not erase unrelated settings.
    let shared;
    try { shared = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, "")); }
    catch (e) { if (e.code !== "ENOENT") throw e; shared = {}; }
    update(shared);
    await atomicWrite(path, JSON.stringify(shared) + "\n");
    last = null;
    return shared;
  });
  sharedQueue = task.catch(() => {});
  return task;
}

async function atomicWrite(path, content) {
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, path);
}

// The message has been sent by then: a log that fails must not make it look otherwise.
const writeTalk = async (entry) => { try { appendTalk(DATA, entry); } catch { /* only the log */ } };

const officeAction = createOfficeActions({ hc: runHc, herdr: runHerdrApp, readState: state,
  knownAgents: async () => discoverKnownAgents(), updateShared, writeTalk,
  openFolder: async (folder) => {
    const target = resolve(folder);
    if (!existsSync(target)) throw Object.assign(new Error("找不到該資料夾"), { status: 404 });
    const [cmd, args] = process.platform === "win32" ? ["explorer.exe", [target]]
      : process.platform === "darwin" ? ["open", [target]] : ["xdg-open", [target]];
    spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
  },
  startMeeting: async ({ topic, rounds, participants, state: current }) => {
    const id = `m-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const names = current.names ?? {};
    const req = {
      id, topic, rounds,
      participants: participants.map((address) => {
        const a = current.agents.find((x) => x.address === address);
        return { address, name: names[address] ?? "", tool: toolOf(a ?? {}) };
      }),
    };
    const node = await bin("node");
    const reqFile = join(DATA, `meeting-req-${id}.json`);
    await mkdir(DATA, { recursive: true });
    await atomicWrite(reqFile, JSON.stringify(req));
    await runHc(["run", "--bg", "--name", `office-meeting-${id}`, "--", node, join(MOD, "meeting.mjs"), reqFile]);
  },
  stopMeeting: async (meeting) => {
    if (!meeting?.id || !/^[\w-]+$/.test(meeting.id)) throw Object.assign(new Error("Invalid meeting id"), { status: 400 });
    await mkdir(DATA, { recursive: true });
    await writeFile(join(DATA, `cancel-${meeting.id}`), "cancel\n");
  },
  openMinutes: async (meeting) => {
    const platform = { win32: "windows", darwin: "macos" }[process.platform] ?? "linux";
    const directory = join(DATA, "meetings", meeting.id);
    if (!/^[\w-]+$/.test(meeting.id)) throw new Error("Invalid meeting id");
    const [cmd, args] = openFileCommand(platform, directory, "transcript.md");
    await run(cmd, args);
  },
  // Preference actions have no terminal; invalidating the snapshot makes the next
  // SSE publication include the atomically saved world selection for every window.
  invalidate: (terminal) => { if (terminal) terminalCache.entries.delete(terminal); last = null; } });

function serve() {
  const streams = new Map();
  let publishing = false;
  async function publish() {
    if (publishing || !streams.size) return;
    publishing = true;
    try {
      const value = await state(), signature = stateSignature(value), now = Date.now();
      for (const [res, client] of streams) {
        if (client.signature !== signature) {
          res.write(`data: ${JSON.stringify(value)}\n\n`);
          client.signature = signature;
        }
        if (now - client.keptAt >= 15000) { res.write(": keepalive\n\n"); client.keptAt = now; }
      }
    } catch {
      // Closing the stream lets the browser switch to the polling error/recovery path.
      for (const res of streams.keys()) res.end();
    } finally { publishing = false; }
  }
  const server = createServer(async (req, res) => {
    // Only this machine's own pages: refuse other hosts (DNS rebinding) and other origins.
    const host = req.headers.host ?? "";
    if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(res, 403, "forbidden");
    const url = new URL(req.url, URL_BASE);
    const p = url.pathname;
    try {
      if (p === "/api/hook" && req.method === "POST") {
        // Local-only hook receiver for Claude Code / Codex lifecycle events (no browser Origin).
        if (req.headers.origin) return send(res, 403, "forbidden");
        let body;
        try { body = JSON.parse((await readBody(req)) || "{}"); } catch { return send(res, 400, "bad JSON"); }
        recordHookEvent(body);
        last = null;
        void publish();
        return send(res, 200, JSON.stringify({ ok: true }), TYPES[".json"]);
      }
      if (p.startsWith("/api/") && req.method === "POST") {
        const origin = req.headers.origin;
        if (origin && origin !== URL_BASE && origin !== `http://localhost:${PORT}`) return send(res, 403, "forbidden");
        if (req.headers["x-office-token"] !== TOKEN) return send(res, 403, "forbidden");
        lastSeen = Date.now();
      }
      if (p === "/api/ping") { lastSeen = Date.now(); return send(res, 200, "office"); }
      if (p === '/api/peek' && req.method === 'GET') {
        const origin = req.headers.origin;
        if (req.headers['x-office-token'] !== TOKEN || origin && origin !== URL_BASE && origin !== `http://localhost:${PORT}`) return send(res, 403, 'forbidden');
        if (url.searchParams.getAll('terminal').length !== 1) return send(res, 400, 'bad terminal');
        lastSeen = Date.now();
        return send(res, 200, JSON.stringify(await readPeek(url.searchParams.get('terminal'), await state(), runHc)), TYPES['.json']);
      }
      if (p === "/api/known-agents" && req.method === "GET") return send(res, 200, JSON.stringify(discoverKnownAgents()), TYPES[".json"]);
      if (p === "/api/events" && req.method === "GET") {
        const origin = req.headers.origin;
        if (origin && origin !== URL_BASE && origin !== `http://localhost:${PORT}`) return send(res, 403, "forbidden");
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
        res.write(": keepalive\n\n");
        streams.set(res, { signature: null, keptAt: Date.now() });
        res.on("close", () => { streams.delete(res); lastSeen = Date.now(); });
        lastSeen = Date.now();
        void publish();
        return;
      }
      if (p === "/api/state") {
        lastSeen = Date.now();
        return send(res, 200, JSON.stringify(await state()), TYPES[".json"]);
      }
      if (p.startsWith("/api/") && req.method === "POST") {
        let body;
        try { body = JSON.parse((await readBody(req)) || "{}"); }
        catch { return send(res, 400, "bad JSON"); }
        if (p === "/api/water") {
          const tree = body?.tree;
          if (typeof tree !== "string" || !ORCHARD.some(([x, y]) => tree === `${x},${y}`)) return send(res, 400, "bad tree");
          const shared = await updateShared((shared) => { shared["office.orchard.watered"] = { ...shared["office.orchard.watered"], [tree]: Date.now() }; });
          return send(res, 200, JSON.stringify({ watered: shared["office.orchard.watered"] }), TYPES[".json"]);
        }
        return send(res, 200, JSON.stringify(await officeAction(p === '/api/action/dispatch' ? 'dispatch' : p.slice(5), body)), TYPES[".json"]);
      }
      if (p === "/" || p === "/index.html") {
        const html = await readFile(join(HERE, "index.html"), "utf8");
        return send(res, 200, html.replace("</head>", `<meta name="office-token" content="${escapeAttr(TOKEN)}">\n</head>`), TYPES[".html"]);
      }
      if (p === "/app.js") return sendFile(res, join(HERE, "app.js"));
      if (p === "/logic.js") return sendFile(res, join(MOD, "logic.js"));
      if (p === "/favicon.svg") return sendFile(res, join(MOD, "icon.svg"));
      if (p.startsWith("/img/")) return sendFile(res, inside(join(MOD, "img"), p.slice(5)));
      if (p.startsWith("/herdr/icons/")) {
        const rel = p.slice(13);
        const herdrIcon = inside(join(HOME, "icons"), rel);
        if (herdrIcon && existsSync(herdrIcon)) return sendFile(res, herdrIcon);
        return sendFile(res, inside(join(MOD, "img", "icons"), rel));
      }
      return send(res, 404, "not found");
    } catch (e) {
      return send(res, e.status ?? 500, String(e?.message ?? e));
    }
  });
  server.listen(PORT, "127.0.0.1", () => console.log(`[office] ${URL_BASE}`));
  // Close the last window and the server goes too.
  setInterval(() => { void publish(); }, 1000).unref();
  setInterval(() => { if (shouldExitIdle(streams.size, lastSeen)) process.exit(0); }, 15000).unref();
}

// ---------- --open ----------

async function alive() {
  try {
    const r = await fetch(`${URL_BASE}/api/ping`, { signal: AbortSignal.timeout(800) });
    return r.ok && (await r.text()) === "office";
  } catch { return false; }
}

// Chromium-based browsers open a page as an app: a window of its own, no tabs or address bar.
// Windows always has Edge; on macOS and Linux the first one installed is used, and without
// any of them the page opens in the default browser as an ordinary tab.
const MAC_APPS = ["Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser"];
const LINUX_BINS = ["google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable", "chromium", "chromium-browser", "brave-browser"];

export function windowCommand(platform, url, has) {
  const app = [`--app=${url}`, "--window-size=1180,820"];
  if (platform === "win32") return ["cmd", ["/c", "start", "", "msedge", ...app]];
  if (platform === "darwin") {
    const name = MAC_APPS.find(has);
    return name ? ["open", ["-na", name, "--args", ...app]] : ["open", [url]];
  }
  const bin = LINUX_BINS.find(has);
  return bin ? [bin, app] : ["xdg-open", [url]];
}

function installed(name) {
  if (process.platform === "darwin") return spawnSync("open", ["-Ra", name], { stdio: "ignore" }).status === 0;
  return (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, name)));
}

function openWindow() {
  const [cmd, args] = windowCommand(process.platform, `${URL_BASE}/`, installed);
  spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

async function open() {
  if (!(await alive())) {
    spawn(process.execPath, [fileURLToPath(import.meta.url)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    for (let i = 0; i < 40 && !(await alive()); i++) await new Promise((r) => setTimeout(r, 200));
    if (!(await alive())) throw new Error(`office server did not start on ${URL_BASE}`);
  }
  openWindow();
}

// Run directly (not imported by the tests).
const isMain = !!process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (isMain && process.argv.includes("--open")) {
  open().catch((e) => { console.error(e.message); process.exit(1); });
} else if (isMain) {
  serve();
}
