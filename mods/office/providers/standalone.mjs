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
import { createFileCache } from "../file-cache.mjs";
import { agyPending, codexChild, jsonRows } from "../subagents.mjs";

const TAIL_BYTES = 256 * 1024;
const HEAD_BYTES = 16 * 1024;
const MAX_PEEK_LINES = 28;
const WORKING_TOOL_MS = 3 * 60000;
// An open turn writes nothing while the model thinks, so a quiet file is not an idle agent yet.
const WORKING_TURN_MS = 3 * 60000;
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

// `turn` is where the conversation stands: "open" (asked, not answered yet), "done" (answered),
// "aborted" (the person interrupted it), or null when the transcript doesn't say.
function classifyStatus({ hasPendingTool, turn, updatedAt, mtimeMs, now }) {
  const ref = Number.isFinite(mtimeMs) ? mtimeMs : (Number.isFinite(updatedAt) ? updatedAt : null);
  if (ref == null) return hasPendingTool ? "working" : turn === "done" ? "done" : "idle";
  const age = Math.max(0, now - ref);
  if (hasPendingTool && age < WORKING_TOOL_MS) return "working";
  if (turn === "done") return age < DONE_WINDOW_MS ? "done" : "idle";
  if (turn === "aborted") return "idle";
  return age < (turn === "open" ? WORKING_TURN_MS : WORKING_MTIME_MS) ? "working" : "idle";
}

// What a transcript says, apart from the clock: the same reading gives a different status later,
// so discovery keeps the parsed transcript and asks again with the current time.
export function transcriptStatus(parsed, { now = Date.now(), mtimeMs = null } = {}) {
  const status = classifyStatus({ ...parsed, mtimeMs, now });
  const since = status === "working" ? parsed.turnAt ?? parsed.updatedAt : parsed.updatedAt;
  return { status, since: since ?? mtimeMs };
}

// Follows a conversation's turns: how the latest one stands and when it began.
function turnTracker() {
  const t = {
    state: null,
    at: null,
    open(ts) { if (t.state !== "open") t.at = ts; t.state = "open"; },
    end(state = "done") { t.state = state; },
  };
  return t;
}

// The person pressed Esc; Claude Code notes it as a user message.
const INTERRUPTED_RE = /^\[Request interrupted by user/;
// Slash commands and their output are logged as user messages, but nobody has to answer them.
const LOCAL_COMMAND_RE = /^<(?:command-|local-command-)/;
// Codex sends its setup (folder, AGENTS.md) as a user message before the first question.
const CODEX_CONTEXT_RE = /^(?:<[a-z_]+>|# AGENTS\.md instructions)/;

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
  const turn = turnTracker();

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
    const said = (value) => {
      const line = cleanLine(value);
      if (!line) return;
      lines.push(`[你] ${line}`);
      if (INTERRUPTED_RE.test(line)) {
        pendingTools.clear();
        subagents.clear();
        turn.end("aborted");
        return;
      }
      if (row.isMeta || LOCAL_COMMAND_RE.test(line)) return;
      if (!title) title = cleanLine(value, 60);
      turn.open(ts);
    };

    if (role === "user") {
      if (typeof content === "string") {
        said(content);
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          if (block.type === "tool_result") {
            const id = block.tool_use_id ?? block.id;
            if (id) {
              pendingTools.delete(id);
              subagents.delete(id);
            }
            turn.open(ts);
          } else if (block.type === "text" && block.text) {
            said(block.text);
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
        turn.end();
      } else if (hasToolUse || assistantText) {
        turn.open(ts);
      }
      continue;
    }

    if (row.type === "tool_result") {
      const id = row.tool_use_id ?? row.id;
      if (id) {
        pendingTools.delete(id);
        subagents.delete(id);
      }
      turn.open(ts);
    }
  }

  const parsed = {
    cwd,
    title,
    tool,
    lastText,
    updatedAt,
    hasPendingTool: pendingTools.size > 0,
    turn: turn.state,
    turnAt: turn.at,
    subagents: [...subagents.values()],
    lines: lines.slice(-MAX_PEEK_LINES),
  };
  return { ...parsed, ...transcriptStatus(parsed, { now, mtimeMs }) };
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
  const turn = turnTracker();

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
        turn.open(ts);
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
      turn.end();
      if (item.last_agent_message) {
        const line = cleanLine(item.last_agent_message);
        if (line && line !== lastText) {
          lastText = line;
          lines.push(`[助理] ${line}`);
        }
      }
      continue;
    }

    if (item.type === "turn_aborted") {
      pendingTools.clear();
      turn.end("aborted");
      continue;
    }

    if (item.type === "task_started" || item.type === "turn_started") {
      turn.open(ts);
      continue;
    }

    if (item.type === "function_call" || item.type === "custom_tool_call") {
      const name = item.name ?? "tool";
      const id = item.call_id ?? item.id ?? `fc-${pendingTools.size}`;
      tool = name;
      pendingTools.set(id, name);
      const target = toolTarget(item.arguments ?? item.input);
      lines.push(`[工具] ${name}${target ? ` ${target}` : ""}`);
      turn.open(ts);
      continue;
    }

    if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
      const id = item.call_id ?? item.id;
      if (id) pendingTools.delete(id);
      turn.open(ts);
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
        if (CODEX_CONTEXT_RE.test(line)) continue;
        if (!title) title = cleanLine(combined, 60);
        turn.open(ts);
      } else if (role === "assistant") {
        lastText = line;
        lines.push(`[助理] ${line}`);
        if (item.status === "completed" && pendingTools.size === 0) {
          turn.end();
        }
      }
    }
  }

  const parsed = {
    cwd,
    title,
    tool,
    lastText,
    updatedAt,
    hasPendingTool: pendingTools.size > 0,
    turn: turn.state,
    turnAt: turn.at,
    subagents: [],
    lines: lines.slice(-MAX_PEEK_LINES),
  };
  return { ...parsed, ...transcriptStatus(parsed, { now, mtimeMs }) };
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
  const turn = turnTracker();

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
        turn.open(ts);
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
        turn.open(ts);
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
          turn.open(ts);
        } else if (part.functionResponse) {
          const id = part.functionResponse.id ?? part.id;
          if (id) pendingTools.delete(id);
          else if (unlinkedTools.length) pendingTools.delete(unlinkedTools.shift());
          turn.open(ts);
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
      turn.open(ts);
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
      turn.end();
    }
  }

  const parsed = {
    cwd,
    title,
    tool,
    lastText,
    updatedAt,
    hasPendingTool: pendingTools.size > 0,
    turn: turn.state,
    turnAt: turn.at,
    subagents: agyPending(rows),
    lines: lines.slice(-MAX_PEEK_LINES),
  };
  return { ...parsed, ...transcriptStatus(parsed, { now, mtimeMs }) };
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

// How long a hook event speaks for its agent. Events can go missing (a crash, a closed terminal),
// so each runs out and the transcript decides again. A tool may run for ten minutes; a permission
// prompt waits for as long as the person takes.
const HOOK_TTL = { blocked: DEFAULT_ACTIVE_MS, done: DONE_WINDOW_MS, tool: 10 * 60000, turn: WORKING_TURN_MS };
const TOOL_APPS = new Set(["claude", "claude-code", "codex", "agy", "antigravity"]);

function readHookEvent(hookEvent) {
  const ev = typeof hookEvent === "string" ? { event: hookEvent } : hookEvent;
  const name = ev.event ?? ev.hook_event_name ?? ev.type ?? "";
  // office-hook.mjs reports the agent's app in `tool` and the tool it runs in `toolName`.
  const tool = ev.toolName ?? ev.tool_name ?? (TOOL_APPS.has(String(ev.tool).toLowerCase()) ? null : ev.tool) ?? null;
  const asks = /permission|approve|confirm|waiting|授權|核准/i.test(ev.message ?? "");
  const at = parseTimestamp(ev.updatedAt ?? ev.timestamp ?? ev.at);
  const as = (status, ttl) => ({ status, ttl, name, tool, at, message: ev.message ?? "" });
  if (name === "PermissionRequest" || ev.status === "blocked") return as("blocked", HOOK_TTL.blocked);
  if (name === "Notification" && asks) return as("blocked", HOOK_TTL.blocked);
  if (name === "Stop" || ev.status === "done") return as("done", HOOK_TTL.done);
  if (name === "PreToolUse") return as("working", HOOK_TTL.tool);
  // A finished subagent hands back to its parent, which goes on working.
  if (["PostToolUse", "UserPromptSubmit", "SubagentStop"].includes(name) || ev.status === "working") return as("working", HOOK_TTL.turn);
  return null;
}

// The transcript has moved on since the event, so the event no longer counts.
function hookOutdated(hook, parsed) {
  if (hook.at == null || parsed.updatedAt == null) return false;
  // After an answer: "waiting for your input", or a background subagent that ended later.
  if (["Notification", "SubagentStop"].includes(hook.name) && parsed.turn === "done") return true;
  if (parsed.updatedAt <= hook.at) return false;
  if (hook.status === "blocked") return !parsed.hasPendingTool;
  if (hook.status === "done") return parsed.turn === "open" && parsed.updatedAt - hook.at > 1000;
  return parsed.turn === "done" || parsed.turn === "aborted";
}

function applyHookEvent(agent, hookEvent, parsed, now) {
  const hook = hookEvent ? readHookEvent(hookEvent) : null;
  if (!hook || (hook.at != null && now - hook.at > hook.ttl) || hookOutdated(hook, parsed)) return;
  if (agent.status !== hook.status) agent.since = hook.status === "working" ? parsed.turnAt ?? hook.at : hook.at;
  agent.status = hook.status;
  if (hook.tool) agent.activeTool = hook.tool;
  if (hook.status === "blocked") agent.status_msg = cleanLine(hook.message || (hook.tool ? `等待核准 ${hook.tool}` : "等待授權確認"), 100);
  else if (hook.message) agent.status_msg = cleanLine(hook.message, 100);
}

// A session's own event, else one reported for its folder. The folder only counts when it can't
// be anyone else's: one agent of that app works there, and the event names no other known session.
function hookEventFinder(hookEvents, sessions) {
  const entries = hookEvents instanceof Map ? [...hookEvents.entries()] : Object.entries(hookEvents ?? {});
  const bySession = new Map(entries), byFolder = new Map(entries.map(([k, v]) => [normPath(k), v]));
  const known = new Set(sessions.map((x) => x.sessionId).filter(Boolean));
  const place = ({ agent }) => `${agent.app}\0${normPath(agent.cwd)}`;
  const crowd = new Map();
  for (const x of sessions) crowd.set(place(x), (crowd.get(place(x)) ?? 0) + 1);
  return (x) => {
    if (x.sessionId && bySession.has(x.sessionId)) return bySession.get(x.sessionId);
    if (!x.agent.cwd || crowd.get(place(x)) > 1) return null;
    const ev = byFolder.get(normPath(x.agent.cwd));
    if (!ev || known.has(ev.sessionId)) return null;
    const app = String(ev.tool ?? "").toLowerCase();
    return TOOL_APPS.has(app) && !x.agent.app.startsWith(app) ? null : ev;
  };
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

const statOf = (path) => stat(path).catch(() => null);

// Where each tool keeps its conversations: the files that could be one, as { path, sessionId }.
async function claudeTranscripts(roots) {
  const found = [];
  for (const root of roots) {
    const projectsDir = join(root, "projects");
    for (const proj of await safeReaddir(projectsDir, { withFileTypes: true })) {
      if (!proj.isDirectory()) continue;
      const dir = join(projectsDir, proj.name);
      for (const entry of await safeReaddir(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue; // subagents/ are read with their parent
        found.push({ path: join(dir, entry.name), sessionId: entry.name.slice(0, -".jsonl".length) });
      }
    }
  }
  return found;
}

async function codexTranscripts(roots, now) {
  const found = [];
  for (const root of roots) for (const day of codexDayPaths(now)) {
    const dir = join(root, "sessions", day);
    for (const entry of await safeReaddir(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".jsonl")) found.push({ path: join(dir, entry.name), sessionId: entry.name.slice(0, -".jsonl".length) });
    }
  }
  return found;
}

async function agyTranscripts(home) {
  const brainDir = join(home, ".gemini", "antigravity-cli", "brain");
  return (await safeReaddir(brainDir, { withFileTypes: true })).filter((conv) => conv.isDirectory())
    .map((conv) => ({ path: join(brainDir, conv.name, ".system_generated", "logs", "transcript.jsonl"), sessionId: conv.name }));
}

function parseCodexFile(text) {
  const rows = jsonRows(text);
  const meta = rows.find((r) => r.type === "session_meta")?.payload;
  if (meta && (meta.source?.subagent || meta.source === "subagent")) return { child: codexChild(rows) };
  return { sessionId: meta?.id ?? null, parsed: parseCodexTranscript(text) };
}

// Claude Code notes its native subagents beside the transcript, in <session>/subagents/*.meta.json.
async function claudeSubagents(transcript, { cache, now, activeWindowMs }) {
  const dir = join(transcript.path.slice(0, -".jsonl".length), "subagents"), found = [];
  for (const file of await safeReaddir(dir)) {
    if (!file.endsWith(".meta.json")) continue;
    const path = join(dir, file), st = await statOf(path);
    if (!st || now - st.mtimeMs > activeWindowMs) continue;
    const meta = await cache.read("claude-meta", path, st, now,
      async () => safeJson((await readFile(path, "utf8")).replace(/^\uFEFF/, ""), null)).catch(() => null);
    if (!meta || meta.finished) continue;
    found.push({ id: file.slice(0, -".meta.json".length), kind: "claude", type: meta.agentType ?? "subagent", text: cleanLine(meta.description ?? "", 80), status: "working" });
  }
  return found;
}

/**
 * Discover active Claude Code, Codex, and agy sessions from local files without Herdr.
 * Pass the same `cache` (createFileCache) each time to only parse transcripts that changed.
 */
export async function discoverStandaloneAgents({
  home = homedir(),
  claudeDirs = [],
  codexDirs = [],
  hookEvents = null,
  now = Date.now(),
  activeWindowMs = DEFAULT_ACTIVE_MS,
  cache = createFileCache(),
} = {}) {
  const sessions = [], interns = {}, spacesMap = new Map();
  const roots = (own, extra) => [...new Set([join(home, own), ...extra].filter(Boolean))];
  const addInterns = (address, list) => { if (list?.length) (interns[address] ??= []).push(...list); };

  // The transcripts touched lately. Folders are listed every few seconds; the recent files are
  // checked every time.
  const recent = async (tool, list) => {
    const withStat = async (files) => (await Promise.all(files.map(async (f) => ({ ...f, st: await statOf(f.path) }))))
      .filter((f) => f.st && now - f.st.mtimeMs <= activeWindowMs);
    return withStat(await cache.scan(`${tool}\0${home}`, now, async () => withStat(await list())));
  };
  const load = (kind, f, parse) => cache.read(kind, f.path, f.st, now, async () => parse(await readHeadAndTail(f.path))).catch(() => null);

  const addAgent = async ({ prefix, app, programName }, f, parsed) => {
    const cwd = parsed.cwd || "";
    const wt = await cache.scan(`worktree\0${cwd}`, now, () => resolveGitWorktree(cwd), 60000);
    const spaceRoot = wt.gitRoot || cwd || f.path;
    const space = `sp-${hash8(normPath(spaceRoot))}`;
    const spaceName = wt.repoName || fallbackDirName(cwd) || "未分類";
    if (!spacesMap.has(space)) spacesMap.set(space, { id: space, name: spaceName, active: false, folder: spaceRoot });
    const agent = {
      address: `${prefix}-${hash8(f.path)}`,
      cwd,
      ...transcriptStatus(parsed, { now, mtimeMs: f.st.mtimeMs }),
      status_msg: "",
      app,
      program: { name: programName },
      title: parsed.title || null,
      tab_name: wt.worktreeName || parsed.title || spaceName,
      space,
      space_name: spaceName,
      focused: false,
      pinned: false,
      seq: Math.floor(f.st.birthtimeMs || f.st.mtimeMs || now),
      source: "standalone",
      origin: wt.origin,
      worktree: wt.worktreeName,
      activeTool: parsed.tool || null,
      transcriptPath: f.path,
      capabilities: { ...STANDALONE_CAPABILITIES },
    };
    sessions.push({ agent, parsed, sessionId: f.sessionId });
    addInterns(agent.address, parsed.subagents?.map((s) => ({ ...s, id: `${agent.address}:${s.id}` })));
    return agent;
  };

  // 1. Claude Code: <dir>/projects/*/*.jsonl
  for (const f of await recent("claude", () => claudeTranscripts(roots(".claude", claudeDirs)))) {
    const parsed = await load("claude", f, parseClaudeTranscript);
    if (!parsed) continue;
    const agent = await addAgent({ prefix: "ext-cl", app: "claude-code", programName: "Claude Code" }, f, parsed);
    const subs = await claudeSubagents(f, { cache, now, activeWindowMs });
    addInterns(agent.address, subs.map((s) => ({ ...s, id: `${agent.address}:${s.id}` })));
  }

  // 2. Codex: <dir>/sessions/YYYY/MM/DD/*.jsonl, today's and yesterday's. Subagents have files of
  // their own, matched to a parent by id, else by a folder only one parent works in.
  const codexAgents = [], codexChildren = [];
  for (const f of await recent("codex", () => codexTranscripts(roots(".codex", codexDirs), now))) {
    const file = await load("codex", f, parseCodexFile);
    if (file?.child) codexChildren.push(file.child);
    if (!file?.parsed) continue;
    const session = { ...f, sessionId: file.sessionId ?? f.sessionId };
    codexAgents.push({ id: session.sessionId, agent: await addAgent({ prefix: "ext-cx", app: "codex", programName: "Codex" }, session, file.parsed) });
  }
  for (const child of codexChildren) {
    const sameFolder = child.cwd ? codexAgents.filter((x) => normPath(x.agent.cwd) === normPath(child.cwd)) : [];
    const parent = codexAgents.find((x) => child.parent && x.id === child.parent) ?? (sameFolder.length === 1 ? sameFolder[0] : null);
    if (parent) addInterns(parent.agent.address, [{ id: child.id, kind: "codex", type: child.type, text: child.text, status: child.status }]);
  }

  // 3. agy: ~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl
  for (const f of await recent("agy", () => agyTranscripts(home))) {
    const parsed = await load("agy", f, parseAgyTranscript);
    if (parsed) await addAgent({ prefix: "ext-ag", app: "agy", programName: "agy" }, f, parsed);
  }

  const hookEventOf = hookEventFinder(hookEvents, sessions);
  for (const x of sessions) applyHookEvent(x.agent, hookEventOf(x), x.parsed, now);
  cache.prune(now);

  const agents = sessions.map((x) => x.agent).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.address.localeCompare(b.address));
  return { agents, interns, spaces: [...spacesMap.values()] };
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
