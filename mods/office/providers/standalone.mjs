// Zero-dependency standalone multi-tool discovery engine for herdr-office.
// Detects Claude Code, Codex, and agy sessions directly from their local transcripts,
// resolves Git Worktrees (t3code / Orca) into shared project spaces, fuses optional
// hook events, and provides clean transcript peek lines when Herdr is absent.

import { createHash } from "node:crypto";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { agyPending, codexChild, jsonRows } from "../subagents.mjs";

const TAIL_BYTES = 256 * 1024;
const HEAD_BYTES = 16 * 1024;
const MAX_PEEK_LINES = 28;
const WORKING_TOOL_MS = 3 * 60000;
const WORKING_MTIME_MS = 25 * 1000;
const DONE_WINDOW_MS = 10 * 60000;
const DEFAULT_ACTIVE_MS = 30 * 60000;

const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const hash8 = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 8);

function cleanLine(text, maxLen = 140) {
  const plain = stripVTControlCharacters(String(text ?? ""))
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return "";
  return plain.length > maxLen ? `${plain.slice(0, maxLen - 1)}…` : plain;
}

function parseTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  if (typeof value === "string") {
    const t = Date.parse(value);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

function safeJson(value, fallback = null) {
  if (typeof value !== "string") return value ?? fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

function toolTarget(input) {
  const obj = typeof input === "string" ? safeJson(input, null) : input;
  if (!obj || typeof obj !== "object") return "";
  const raw =
    obj.file_path ?? obj.path ?? obj.Path ?? obj.command ?? obj.CommandLine ??
    obj.pattern ?? obj.query ?? obj.description ?? obj.Prompt ?? obj.prompt ?? obj.url ?? "";
  const decoded = typeof raw === "string" ? safeJson(raw, raw) : raw;
  return cleanLine(typeof decoded === "string" ? decoded : "", 80);
}

function inferOrigin(cwd) {
  const low = String(cwd ?? "").toLowerCase();
  if (!low) return null;
  if (low.includes(".t3") || low.includes("t3code")) return "t3code";
  if (low.includes("orca")) return "Orca";
  return null;
}

function fallbackDirName(cwd) {
  const trimmed = String(cwd ?? "").replace(/[\\/]+$/, "");
  if (!trimmed) return "";
  return basename(trimmed) || trimmed;
}

/**
 * Inspect `cwd` (walking up at most 5 parent levels) for `.git`.
 * Handles both standard repositories (`.git` directory) and Git Worktrees
 * (`.git` file with `gitdir: ...`, common in t3code / Orca).
 */
export async function resolveGitWorktree(cwd) {
  const origin = inferOrigin(cwd);
  const fallbackName = fallbackDirName(cwd);
  if (!cwd || typeof cwd !== "string") {
    return { repoName: fallbackName, worktreeName: null, gitRoot: null, origin };
  }

  let current = cwd;
  for (let depth = 0; depth <= 5; depth++) {
    const gitPath = join(current, ".git");
    try {
      const st = await stat(gitPath);
      if (st.isDirectory()) {
        return {
          repoName: fallbackDirName(current) || fallbackName,
          worktreeName: null,
          gitRoot: current,
          origin,
        };
      }
      if (st.isFile()) {
        const content = await readFile(gitPath, "utf8");
        const match = content.match(/^\s*gitdir:\s*(.+?)\s*$/mi);
        if (match) {
          const rawDir = match[1].trim();
          const resolvedGitDir = resolve(current, rawDir);
          const normalized = resolvedGitDir.replace(/\\/g, "/");
          const wtMatch = normalized.match(/^(.*)\/\.git\/worktrees\/([^/]+)\/?$/i);
          if (wtMatch) {
            const mainRoot = wtMatch[1].replace(/\//g, resolvedGitDir.includes("\\") ? "\\" : "/");
            return {
              repoName: fallbackDirName(mainRoot) || fallbackName,
              worktreeName: wtMatch[2],
              gitRoot: mainRoot,
              origin,
            };
          }
          const bareWtMatch = normalized.match(/^(.*)\/worktrees\/([^/]+)\/?$/i);
          if (bareWtMatch) {
            const mainRoot = bareWtMatch[1].replace(/\//g, resolvedGitDir.includes("\\") ? "\\" : "/");
            const repoName = fallbackDirName(mainRoot).replace(/\.git$/i, "") || fallbackName;
            return {
              repoName,
              worktreeName: bareWtMatch[2],
              gitRoot: mainRoot,
              origin,
            };
          }
        }
        return {
          repoName: fallbackDirName(current) || fallbackName,
          worktreeName: null,
          gitRoot: current,
          origin,
        };
      }
    } catch {
      // No `.git` at this level; walk up.
    }
    const parent = dirname(current);
    if (!parent || parent === current) break;
    current = parent;
  }

  return { repoName: fallbackName, worktreeName: null, gitRoot: null, origin };
}

function classifyStatus({ hasPendingTool, lastTurnDone, updatedAt, mtimeMs, now }) {
  const ref = Number.isFinite(mtimeMs) ? mtimeMs : (Number.isFinite(updatedAt) ? updatedAt : null);
  const age = ref != null ? Math.max(0, now - ref) : 0;

  if (hasPendingTool && age < WORKING_TOOL_MS) return "working";
  if (lastTurnDone && age < DONE_WINDOW_MS) return "done";
  if (Number.isFinite(mtimeMs) && age < WORKING_MTIME_MS) return "working";
  if (!Number.isFinite(mtimeMs) && !lastTurnDone && age < WORKING_MTIME_MS && ref != null) return "working";
  if (age < DEFAULT_ACTIVE_MS) return "idle";
  return "idle";
}

function parseRowsBounded(text) {
  const str = String(text ?? "");
  if (str.length <= TAIL_BYTES + HEAD_BYTES) return jsonRows(str);
  const head = str.slice(0, HEAD_BYTES);
  const tail = str.slice(-TAIL_BYTES);
  const headPart = head.slice(0, Math.max(0, head.lastIndexOf("\n")));
  const tailPart = tail.slice(tail.indexOf("\n") + 1);
  return jsonRows(`${headPart}\n${tailPart}`);
}

/**
 * Parse a Claude Code JSONL transcript (tail up to 256KB).
 */
export function parseClaudeTranscript(text, { now = Date.now(), mtimeMs = null } = {}) {
  const rows = parseRowsBounded(text);
  let cwd = null;
  let title = null;
  let tool = null;
  let lastText = "";
  let updatedAt = null;
  let lastTurnDone = false;

  const pendingTools = new Map();
  const subagents = new Map();
  const lines = [];

  for (const row of rows) {
    if (row.cwd && typeof row.cwd === "string") cwd = row.cwd;
    const ts = parseTimestamp(row.timestamp ?? row.ts);
    if (ts != null) updatedAt = ts;

    if (row.type === "summary" && typeof row.summary === "string" && row.summary.trim()) {
      title = cleanLine(row.summary, 80);
      continue;
    }

    const msg = row.message ?? row;
    const role = row.type === "user" || row.type === "assistant" ? row.type : msg?.role;
    const content = msg?.content;

    if (role === "user") {
      if (typeof content === "string") {
        const line = cleanLine(content);
        if (line) {
          lines.push(`[你] ${line}`);
          if (!title) title = cleanLine(content, 60);
          lastTurnDone = false;
        }
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          if (block.type === "tool_result") {
            const id = block.tool_use_id ?? block.id;
            if (id) {
              pendingTools.delete(id);
              subagents.delete(id);
            }
            lastTurnDone = false;
          } else if (block.type === "text" && block.text) {
            const line = cleanLine(block.text);
            if (line) {
              lines.push(`[你] ${line}`);
              if (!title) title = cleanLine(block.text, 60);
              lastTurnDone = false;
            }
          }
        }
      }
      continue;
    }

    if (role === "assistant") {
      let hasToolUse = false;
      let assistantText = "";

      if (typeof content === "string") {
        assistantText = cleanLine(content);
        if (assistantText) lines.push(`[助理] ${assistantText}`);
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          if (block.type === "tool_use" && block.name) {
            hasToolUse = true;
            tool = block.name;
            const id = block.id ?? `tu-${pendingTools.size}`;
            pendingTools.set(id, block.name);
            const target = toolTarget(block.input);
            lines.push(`[工具] ${block.name}${target ? ` ${target}` : ""}`);
            if (block.name === "Task" || block.name === "Agent") {
              subagents.set(id, {
                id,
                kind: "claude",
                type: block.input?.subagent_type ?? "subagent",
                text: cleanLine(block.input?.description ?? block.input?.prompt ?? "", 80),
                status: "working",
              });
            }
            lastTurnDone = false;
          } else if (block.type === "text" && block.text) {
            const line = cleanLine(block.text);
            if (line) {
              assistantText = line;
              lines.push(`[助理] ${line}`);
            }
          }
        }
      }

      if (assistantText) lastText = assistantText;
      const stopReason = msg?.stop_reason ?? row.stop_reason;
      if (!hasToolUse && (stopReason === "end_turn" || stopReason === "stop_sequence" || stopReason === "stop")) {
        pendingTools.clear();
        lastTurnDone = true;
      }
      continue;
    }

    if (row.type === "tool_result") {
      const id = row.tool_use_id ?? row.id;
      if (id) {
        pendingTools.delete(id);
        subagents.delete(id);
      }
      lastTurnDone = false;
    }
  }

  const status = classifyStatus({
    hasPendingTool: pendingTools.size > 0,
    lastTurnDone,
    updatedAt,
    mtimeMs,
    now,
  });

  return {
    cwd,
    title,
    status,
    tool,
    lastText,
    updatedAt,
    subagents: [...subagents.values()],
    lines: lines.slice(-MAX_PEEK_LINES),
  };
}

/**
 * Parse a Codex CLI JSONL transcript (tail up to 256KB).
 */
export function parseCodexTranscript(text, { now = Date.now(), mtimeMs = null } = {}) {
  const rows = parseRowsBounded(text);
  let cwd = null;
  let title = null;
  let tool = null;
  let lastText = "";
  let updatedAt = null;
  let lastTurnDone = false;

  const pendingTools = new Map();
  const lines = [];

  for (const row of rows) {
    const ts = parseTimestamp(row.timestamp ?? row.payload?.timestamp ?? row.ts);
    if (ts != null) updatedAt = ts;

    if (row.type === "session_meta" && row.payload) {
      if (row.payload.cwd) cwd = row.payload.cwd;
      continue;
    }
    if (row.cwd && typeof row.cwd === "string") cwd = row.cwd;

    const item = row.type === "response_item" || row.type === "event_msg" ? row.payload : row;
    if (!item || typeof item !== "object") continue;

    if (item.type === "user_message" && item.message) {
      const line = cleanLine(item.message);
      if (line) {
        lines.push(`[你] ${line}`);
        if (!title) title = cleanLine(item.message, 60);
        lastTurnDone = false;
      }
      continue;
    }

    if (item.type === "agent_message" && item.message) {
      const line = cleanLine(item.message);
      if (line) {
        lastText = line;
        lines.push(`[助理] ${line}`);
      }
      continue;
    }

    if (item.type === "task_complete" || item.type === "turn_complete" || item.type === "stop" || item.type === "end_turn") {
      pendingTools.clear();
      lastTurnDone = true;
      if (item.last_agent_message) {
        const line = cleanLine(item.last_agent_message);
        if (line && line !== lastText) {
          lastText = line;
          lines.push(`[助理] ${line}`);
        }
      }
      continue;
    }

    if (item.type === "task_started" || item.type === "turn_started") {
      lastTurnDone = false;
      continue;
    }

    if (item.type === "function_call" || item.type === "custom_tool_call") {
      const name = item.name ?? "tool";
      const id = item.call_id ?? item.id ?? `fc-${pendingTools.size}`;
      tool = name;
      pendingTools.set(id, name);
      const target = toolTarget(item.arguments ?? item.input);
      lines.push(`[工具] ${name}${target ? ` ${target}` : ""}`);
      lastTurnDone = false;
      continue;
    }

    if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
      const id = item.call_id ?? item.id;
      if (id) pendingTools.delete(id);
      lastTurnDone = false;
      continue;
    }

    if (item.type === "message") {
      const role = item.role;
      const parts = Array.isArray(item.content) ? item.content : typeof item.content === "string" ? [{ text: item.content }] : [];
      const combined = parts.map((p) => p?.text ?? "").filter(Boolean).join(" ");
      const line = cleanLine(combined);
      if (!line) continue;
      if (role === "user") {
        lines.push(`[你] ${line}`);
        if (!title) title = cleanLine(combined, 60);
        lastTurnDone = false;
      } else if (role === "assistant") {
        lastText = line;
        lines.push(`[助理] ${line}`);
        if (item.status === "completed" && pendingTools.size === 0) {
          lastTurnDone = true;
        }
      }
    }
  }

  const status = classifyStatus({
    hasPendingTool: pendingTools.size > 0,
    lastTurnDone,
    updatedAt,
    mtimeMs,
    now,
  });

  return {
    cwd,
    title,
    status,
    tool,
    lastText,
    updatedAt,
    subagents: [],
    lines: lines.slice(-MAX_PEEK_LINES),
  };
}

function extractAgyCwd(rows) {
  for (const r of rows) {
    if (r.cwd && typeof r.cwd === "string") return r.cwd;
    if (r.payload?.cwd && typeof r.payload.cwd === "string") return r.payload.cwd;
    if (r.type === "GENERIC" && typeof r.content === "string") {
      const uri = r.content.match(/"workspaceUris"\s*:\s*\[\s*"([^"]+)"/)?.[1];
      if (uri) {
        try { return fileURLToPath(uri); } catch { /* ignore invalid uri */ }
      }
    }
    if (typeof r.content === "string") {
      const wd = r.content.match(/Command Working Directory:\s*([^\r\n]+)/)?.[1]?.trim();
      if (wd) return wd;
    }
  }
  return null;
}

/**
 * Parse an agy (Antigravity CLI) JSONL transcript (tail up to 256KB).
 */
export function parseAgyTranscript(text, { now = Date.now(), mtimeMs = null } = {}) {
  const rows = parseRowsBounded(text);
  const cwd = extractAgyCwd(rows);
  let title = null;
  let tool = null;
  let lastText = "";
  let updatedAt = null;
  let lastTurnDone = false;

  const pendingTools = new Map();
  const unlinkedTools = [];
  const lines = [];

  for (const row of rows) {
    const ts = parseTimestamp(row.timestamp ?? row.created_at ?? row.ts);
    if (ts != null) updatedAt = ts;

    const role = String(row.role ?? "").toLowerCase();
    const type = String(row.type ?? "").toUpperCase();

    if (role === "user" || type === "USER" || type === "USER_INPUT") {
      const raw = typeof row.content === "string" ? row.content : (row.parts ?? []).map((p) => p?.text ?? "").join(" ");
      const line = cleanLine(raw);
      if (line) {
        lines.push(`[你] ${line}`);
        if (!title) title = cleanLine(raw, 60);
        lastTurnDone = false;
      }
      continue;
    }

    let rowHadToolCall = false;
    if (Array.isArray(row.tool_calls) && row.tool_calls.length > 0) {
      rowHadToolCall = true;
      for (const [idx, call] of row.tool_calls.entries()) {
        if (!call?.name) continue;
        tool = call.name;
        const id = call.id ?? `agy-${row.step_index ?? rows.indexOf(row)}-${idx}`;
        pendingTools.set(id, call.name);
        if (!call.id) unlinkedTools.push(id);
        const target = toolTarget(call.args ?? call.arguments);
        lines.push(`[工具] ${call.name}${target ? ` ${target}` : ""}`);
        lastTurnDone = false;
      }
    }

    if (Array.isArray(row.parts)) {
      for (const part of row.parts) {
        if (!part || typeof part !== "object") continue;
        if (part.functionCall?.name) {
          rowHadToolCall = true;
          const call = part.functionCall;
          tool = call.name;
          const id = call.id ?? `fc-${pendingTools.size}`;
          pendingTools.set(id, call.name);
          const target = toolTarget(call.args ?? call.arguments);
          lines.push(`[工具] ${call.name}${target ? ` ${target}` : ""}`);
          lastTurnDone = false;
        } else if (part.functionResponse) {
          const id = part.functionResponse.id ?? part.id;
          if (id) pendingTools.delete(id);
          else if (unlinkedTools.length) pendingTools.delete(unlinkedTools.shift());
          lastTurnDone = false;
        } else if (part.text && (role === "model" || role === "assistant" || !role)) {
          const line = cleanLine(part.text);
          if (line) {
            lastText = line;
            lines.push(`[助理] ${line}`);
          }
        }
      }
    }

    if (type === "TOOL_RESULT" || type === "FUNCTION_RESPONSE" || type === "GENERIC" || row.type === "tool_result" || row.type === "function_call_output") {
      const id = row.tool_use_id ?? row.call_id ?? row.id;
      if (id && pendingTools.has(id)) pendingTools.delete(id);
      else if (unlinkedTools.length) pendingTools.delete(unlinkedTools.shift());
      lastTurnDone = false;
      continue;
    }

    if (typeof row.content === "string" && (role === "assistant" || role === "model" || type === "ASSISTANT" || type === "PLANNER_RESPONSE" || type === "FINAL_RESPONSE")) {
      const line = cleanLine(row.content);
      if (line) {
        lastText = line;
        lines.push(`[助理] ${line}`);
      }
    }

    const stopReason = String(row.stop_reason ?? row.finish_reason ?? "").toLowerCase();
    if (!rowHadToolCall && (
      stopReason === "stop" || stopReason === "end_turn" || stopReason === "task_complete" ||
      type === "FINAL_RESPONSE" ||
      ((role === "assistant" || role === "model" || type === "ASSISTANT" || type === "PLANNER_RESPONSE") && lastText && pendingTools.size === 0)
    )) {
      pendingTools.clear();
      unlinkedTools.length = 0;
      lastTurnDone = true;
    }
  }

  const status = classifyStatus({
    hasPendingTool: pendingTools.size > 0,
    lastTurnDone,
    updatedAt,
    mtimeMs,
    now,
  });

  return {
    cwd,
    title,
    status,
    tool,
    lastText,
    updatedAt,
    subagents: agyPending(rows),
    lines: lines.slice(-MAX_PEEK_LINES),
  };
}

async function readHeadAndTail(filePath, tailBytes = TAIL_BYTES) {
  const fh = await open(filePath, "r");
  try {
    const { size } = await fh.stat();
    if (size <= tailBytes) {
      return await fh.readFile("utf8");
    }
    const head = Buffer.alloc(HEAD_BYTES);
    const tail = Buffer.alloc(tailBytes);
    await fh.read(head, 0, HEAD_BYTES, 0);
    await fh.read(tail, 0, tailBytes, size - tailBytes);
    const headText = head.toString("utf8").split("\n").slice(0, -1).join("\n");
    const tailText = tail.toString("utf8").split("\n").slice(1).join("\n");
    return `${headText}\n${tailText}`;
  } finally {
    await fh.close();
  }
}

async function safeReaddir(dir, opts) {
  try { return await readdir(dir, opts); } catch { return []; }
}

function findHookEvent(hookEvents, { sessionId, cwd }) {
  if (!hookEvents) return null;
  const entries = hookEvents instanceof Map ? [...hookEvents.entries()] : Object.entries(hookEvents);
  if (sessionId) {
    for (const [k, v] of entries) {
      if (k === sessionId) return v;
    }
  }
  if (cwd) {
    const target = normPath(cwd);
    for (const [k, v] of entries) {
      if (k === cwd || normPath(k) === target) return v;
    }
  }
  return null;
}

function applyHookEvent(agent, hookEvent, now, activeWindowMs) {
  if (!hookEvent) return;
  const ev = typeof hookEvent === "string" ? { event: hookEvent } : hookEvent;
  const ts = parseTimestamp(ev.updatedAt ?? ev.timestamp ?? ev.at);
  if (ts != null && now - ts > activeWindowMs) return;

  const name = ev.event ?? ev.hook_event_name ?? ev.type ?? "";
  const tool = ev.tool ?? ev.tool_name ?? null;

  if (name === "PermissionRequest" || ev.status === "blocked") {
    agent.status = "blocked";
    agent.status_msg = cleanLine(ev.message ?? (tool ? `等待核准 ${tool}` : "等待授權確認"), 100);
    if (tool) agent.activeTool = tool;
    return;
  }
  if (name === "Stop" || name === "SubagentStop" || ev.status === "done") {
    agent.status = "done";
    if (ev.message) agent.status_msg = cleanLine(ev.message, 100);
    return;
  }
  if (name === "PreToolUse" || name === "UserPromptSubmit" || ev.status === "working") {
    agent.status = "working";
    if (tool) agent.activeTool = tool;
    if (ev.message) agent.status_msg = cleanLine(ev.message, 100);
    return;
  }
  if (name === "PostToolUse") {
    if (agent.status !== "blocked") agent.status = "working";
    if (tool) agent.activeTool = tool;
    return;
  }
  if (name === "Notification" && /permission|approve|confirm|waiting|授權|核准/i.test(ev.message ?? "")) {
    agent.status = "blocked";
    agent.status_msg = cleanLine(ev.message, 100);
  }
}

function codexDayPaths(now) {
  const days = new Set();
  for (const at of [now, now - 86400000]) {
    const d = new Date(at);
    days.add(`${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`);
    days.add(`${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}`);
  }
  return [...days];
}

const STANDALONE_CAPABILITIES = Object.freeze({
  focus: false,
  peek: true,
  dispatch: false,
  interrupt: false,
  kill: false,
  rename: true,
  pin: false,
  openFolder: true,
});

/**
 * Discover active Claude Code, Codex, and agy sessions from local files without Herdr.
 */
export async function discoverStandaloneAgents({
  home = homedir(),
  claudeDirs = [],
  codexDirs = [],
  hookEvents = null,
  now = Date.now(),
  activeWindowMs = DEFAULT_ACTIVE_MS,
} = {}) {
  const agents = [];
  const interns = {};
  const transcripts = {};
  const spacesMap = new Map();
  const wtCache = new Map();

  const getWorktree = async (cwd) => {
    const key = cwd || "";
    if (!wtCache.has(key)) wtCache.set(key, await resolveGitWorktree(cwd));
    return wtCache.get(key);
  };

  const registerAgent = async ({ prefix, app, programName, filePath, sessionId, parsed, st }) => {
    const address = `${prefix}-${hash8(filePath)}`;
    const cwd = parsed.cwd || "";
    const wt = await getWorktree(cwd);
    const spaceRoot = wt.gitRoot || cwd || filePath;
    const space = `sp-${hash8(normPath(spaceRoot))}`;
    const spaceName = wt.repoName || fallbackDirName(cwd) || "未分類";

    if (!spacesMap.has(space)) {
      spacesMap.set(space, { id: space, name: spaceName, active: false, folder: spaceRoot });
    }

    const agent = {
      address,
      cwd,
      status: parsed.status,
      status_msg: "",
      app,
      program: { name: programName },
      title: parsed.title || null,
      tab_name: wt.worktreeName || parsed.title || spaceName,
      space,
      space_name: spaceName,
      focused: false,
      pinned: false,
      seq: Math.floor(st.birthtimeMs || st.mtimeMs || now),
      source: "standalone",
      origin: wt.origin,
      worktree: wt.worktreeName,
      activeTool: parsed.tool || null,
      transcriptPath: filePath,
      capabilities: { ...STANDALONE_CAPABILITIES },
    };

    applyHookEvent(agent, findHookEvent(hookEvents, { sessionId, cwd }), now, activeWindowMs);
    agents.push(agent);
    transcripts[address] = { path: filePath, app, lines: parsed.lines };

    if (parsed.subagents?.length) {
      interns[address] = parsed.subagents.map((s) => ({ ...s, id: `${address}:${s.id}` }));
    }
    return agent;
  };

  // 1. Claude Code: <dir>/projects/*/*.jsonl (skip subagents/ subdirectories)
  const claudeRoots = [...new Set([join(home, ".claude"), ...claudeDirs].filter(Boolean))];
  for (const root of claudeRoots) {
    const projectsDir = join(root, "projects");
    const projects = await safeReaddir(projectsDir, { withFileTypes: true });
    for (const proj of projects) {
      if (!proj.isDirectory()) continue;
      const projPath = join(projectsDir, proj.name);
      const entries = await safeReaddir(projPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
        const filePath = join(projPath, entry.name);
        let st;
        try { st = await stat(filePath); } catch { continue; }
        if (now - st.mtimeMs > activeWindowMs) continue;

        try {
          const text = await readHeadAndTail(filePath);
          const parsed = parseClaudeTranscript(text, { now, mtimeMs: st.mtimeMs });
          const sessionId = entry.name.replace(/\.jsonl$/, "");
          const agent = await registerAgent({
            prefix: "ext-cl",
            app: "claude-code",
            programName: "Claude Code",
            filePath,
            sessionId,
            parsed,
            st,
          });

          // Also pick up Claude Code's native subagents/*.meta.json files.
          const subDir = join(projPath, sessionId, "subagents");
          for (const subFile of await safeReaddir(subDir)) {
            if (!subFile.endsWith(".meta.json")) continue;
            try {
              const subPath = join(subDir, subFile);
              const subStat = await stat(subPath);
              if (now - subStat.mtimeMs > activeWindowMs) continue;
              const meta = safeJson((await readFile(subPath, "utf8")).replace(/^\uFEFF/, ""), null);
              if (meta && !meta.finished) {
                (interns[agent.address] ??= []).push({
                  id: `${agent.address}:${subFile.replace(/\.meta\.json$/, "")}`,
                  kind: "claude",
                  type: meta.agentType ?? "subagent",
                  text: cleanLine(meta.description ?? "", 80),
                  status: "working",
                });
              }
            } catch { /* partial or unreadable meta */ }
          }
        } catch { /* partial or unreadable transcript */ }
      }
    }
  }

  // 2. Codex: <dir>/sessions/YYYY/MM/DD/*.jsonl (today and yesterday; skip subagent files)
  const codexRoots = [...new Set([join(home, ".codex"), ...codexDirs].filter(Boolean))];
  const codexParentsById = new Map();
  const codexParentsByCwd = new Map();
  const codexChildren = [];
  const days = codexDayPaths(now);

  for (const root of codexRoots) {
    for (const day of days) {
      const dayDir = join(root, "sessions", day);
      const entries = await safeReaddir(dayDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
        const filePath = join(dayDir, entry.name);
        let st;
        try { st = await stat(filePath); } catch { continue; }
        if (now - st.mtimeMs > activeWindowMs) continue;

        try {
          const text = await readHeadAndTail(filePath);
          const rows = jsonRows(text);
          const meta = rows.find((r) => r.type === "session_meta")?.payload;
          if (meta && (meta.source?.subagent || meta.source === "subagent")) {
            const child = codexChild(rows);
            if (child) codexChildren.push(child);
            continue;
          }
          const parsed = parseCodexTranscript(text, { now, mtimeMs: st.mtimeMs });
          const sessionId = meta?.id ?? entry.name.replace(/\.jsonl$/, "");
          const agent = await registerAgent({
            prefix: "ext-cx",
            app: "codex",
            programName: "Codex",
            filePath,
            sessionId,
            parsed,
            st,
          });
          if (sessionId) codexParentsById.set(sessionId, agent.address);
          if (agent.cwd) {
            const key = normPath(agent.cwd);
            (codexParentsByCwd.get(key) ?? codexParentsByCwd.set(key, []).get(key)).push(agent.address);
          }
        } catch { /* partial or unreadable transcript */ }
      }
    }
  }

  for (const child of codexChildren) {
    let parentAddr = child.parent ? codexParentsById.get(child.parent) : null;
    if (!parentAddr && child.cwd) {
      const matches = codexParentsByCwd.get(normPath(child.cwd)) ?? [];
      if (matches.length === 1) parentAddr = matches[0];
    }
    if (parentAddr) {
      (interns[parentAddr] ??= []).push({
        id: child.id,
        kind: "codex",
        type: child.type,
        text: child.text,
        status: child.status,
      });
    }
  }

  // 3. agy: ~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl
  const brainDir = join(home, ".gemini", "antigravity-cli", "brain");
  for (const conv of await safeReaddir(brainDir, { withFileTypes: true })) {
    if (!conv.isDirectory()) continue;
    const filePath = join(brainDir, conv.name, ".system_generated", "logs", "transcript.jsonl");
    let st;
    try { st = await stat(filePath); } catch { continue; }
    if (now - st.mtimeMs > activeWindowMs) continue;

    try {
      const text = await readHeadAndTail(filePath);
      const parsed = parseAgyTranscript(text, { now, mtimeMs: st.mtimeMs });
      await registerAgent({
        prefix: "ext-ag",
        app: "agy",
        programName: "agy",
        filePath,
        sessionId: conv.name,
        parsed,
        st,
      });
    } catch { /* partial or unreadable transcript */ }
  }

  agents.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.address.localeCompare(b.address));

  return {
    agents,
    interns,
    spaces: [...spacesMap.values()],
    transcripts,
  };
}

/**
 * Read the tail of a transcript file and return up to 28 clean, readable lines
 * compatible with `readPeek`.
 */
export async function readStandalonePeek(transcriptPath, app = null) {
  if (!transcriptPath || typeof transcriptPath !== "string") return [];
  try {
    const text = await readHeadAndTail(transcriptPath, TAIL_BYTES);
    const kind = String(app ?? "").toLowerCase();
    const lowPath = transcriptPath.toLowerCase().replace(/\\/g, "/");

    let parsed;
    if (kind === "claude-code" || kind === "claude" || (!kind && lowPath.includes("/.claude/"))) {
      parsed = parseClaudeTranscript(text);
    } else if (kind === "codex" || (!kind && lowPath.includes("/.codex/"))) {
      parsed = parseCodexTranscript(text);
    } else if (kind === "agy" || kind === "antigravity" || (!kind && lowPath.includes("/antigravity-cli/"))) {
      parsed = parseAgyTranscript(text);
    } else {
      parsed = parseClaudeTranscript(text);
    }
    return parsed.lines.slice(-MAX_PEEK_LINES);
  } catch {
    return [];
  }
}
