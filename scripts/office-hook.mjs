#!/usr/bin/env node
// Lightweight hook receiver for Claude Code (~/.claude/settings.json) and Codex (~/.codex/hooks.json).
// Reads JSON from stdin (with a 1500ms timeout), normalizes the event, persists a rolling log of
// the last 50 events to hook-events.json (atomic write), and best-effort POSTs to the local
// office server's /api/hook endpoint (500ms timeout).
// Iron rule: never throw, never print noise, always exit 0.

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SUPPORTED_EVENTS = new Set([
  "PreToolUse",
  "PostToolUse",
  "PermissionRequest",
  "Notification",
  "Stop",
  "SubagentStop",
  "SessionStart",
  "UserPromptSubmit",
]);

const EVENT_ALIASES = new Map([
  ["pretooluse", "PreToolUse"],
  ["pre_tool_use", "PreToolUse"],
  ["pre-tool-use", "PreToolUse"],
  ["posttooluse", "PostToolUse"],
  ["post_tool_use", "PostToolUse"],
  ["post-tool-use", "PostToolUse"],
  ["permissionrequest", "PermissionRequest"],
  ["permission_request", "PermissionRequest"],
  ["permission-request", "PermissionRequest"],
  ["notification", "Notification"],
  ["stop", "Stop"],
  ["agent-turn-complete", "Stop"],
  ["agent_turn_complete", "Stop"],
  ["turn_complete", "Stop"],
  ["subagentstop", "SubagentStop"],
  ["subagent_stop", "SubagentStop"],
  ["subagent-stop", "SubagentStop"],
  ["sessionstart", "SessionStart"],
  ["session_start", "SessionStart"],
  ["session-start", "SessionStart"],
  ["userpromptsubmit", "UserPromptSubmit"],
  ["user_prompt_submit", "UserPromptSubmit"],
  ["user-prompt-submit", "UserPromptSubmit"],
]);

const MAX_EVENTS = 50;
const STDIN_TIMEOUT_MS = 1500;
const POST_TIMEOUT_MS = 500;

export function getDataDir(env = process.env, home = homedir()) {
  if (env.OFFICE_DATA_DIR) return env.OFFICE_DATA_DIR;
  return join(env.HERDR_APP_HOME ?? join(home, ".config", "herdr-app"), "data", "office");
}

function parseHookCliArgs(argv = []) {
  const out = { tool: null, event: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--tool" && argv[i + 1]) {
      out.tool = argv[++i];
    } else if (a.startsWith("--tool=")) {
      out.tool = a.slice("--tool=".length);
    } else if (a === "--event" && argv[i + 1]) {
      out.event = argv[++i];
    } else if (a.startsWith("--event=")) {
      out.event = a.slice("--event=".length);
    }
  }
  return out;
}

function firstString(...values) {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

function normalizeEventName(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (SUPPORTED_EVENTS.has(trimmed)) return trimmed;
  return EVENT_ALIASES.get(trimmed.toLowerCase()) ?? trimmed;
}

function detectTool(input, cliTool, env = process.env) {
  const explicit = firstString(cliTool, env.OFFICE_HOOK_TOOL, input?.tool, input?.source, input?.client);
  if (explicit) {
    const low = explicit.toLowerCase();
    if (low === "codex" || low.includes("codex")) return "codex";
    if (low === "claude" || low.includes("claude")) return "claude";
  }
  if (
    input &&
    (typeof input.thread_id === "string" ||
      typeof input["thread-id"] === "string" ||
      typeof input["last-assistant-message"] === "string" ||
      typeof input.last_assistant_message === "string" ||
      typeof input.codex_session_id === "string" ||
      input.type === "agent-turn-complete")
  ) {
    return "codex";
  }
  if ((env.CODEX_SESSION_ID || env.CODEX_THREAD_ID) && !env.CLAUDE_SESSION_ID) {
    return "codex";
  }
  return "claude";
}

function extractMessage(input) {
  const direct = firstString(
    input?.message,
    input?.title,
    input?.prompt,
    input?.reason,
    input?.["last-assistant-message"],
    input?.last_assistant_message,
    input?.notification_type,
  );
  if (direct) return direct.slice(0, 500);
  if (input?.tool_input && typeof input.tool_input === "object") {
    const hint = firstString(
      input.tool_input.description,
      input.tool_input.command,
      input.tool_input.file_path,
      input.tool_input.path,
      input.tool_input.pattern,
    );
    if (hint) return hint.slice(0, 500);
  }
  return null;
}

export function normalizeHookEvent(input = {}, { tool: cliTool = null, event: cliEvent = null, env = process.env, now = Date.now() } = {}) {
  const obj = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const tool = detectTool(obj, cliTool, env);
  const rawEvent = firstString(obj.hook_event_name, obj.event, obj.event_name, obj.type, cliEvent);
  const event = normalizeEventName(rawEvent) ?? "Notification";
  const sessionId = firstString(
    obj.session_id,
    obj.sessionId,
    obj.thread_id,
    obj["thread-id"],
    obj.codex_session_id,
    env.CLAUDE_SESSION_ID,
    env.CODEX_SESSION_ID,
  );
  const cwd = firstString(obj.cwd, obj.working_directory, obj.workingDirectory, obj.workdir);
  const toolName = firstString(
    obj.tool_name,
    obj.toolName,
    typeof obj.tool === "string" && obj.tool !== "claude" && obj.tool !== "codex" ? obj.tool : null,
  );
  const message = extractMessage(obj);
  return {
    tool,
    event,
    sessionId,
    cwd,
    toolName,
    message,
    at: now,
  };
}

export function appendHookEvent(event, dataDir = getDataDir(), maxEvents = MAX_EVENTS) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "hook-events.json");
  let list = [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (Array.isArray(parsed)) list = parsed;
  } catch {
    list = [];
  }
  list.push(event);
  if (list.length > maxEvents) list = list.slice(-maxEvents);

  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(list, null, 2) + "\n", "utf8");
    renameSync(tmp, file);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* ignore */ }
    throw err;
  }
  return file;
}

function readHookToken(dataDir, env = process.env) {
  if (env.OFFICE_HOOK_TOKEN) return env.OFFICE_HOOK_TOKEN.trim();
  try {
    const token = readFileSync(join(dataDir, "hook-token"), "utf8").trim();
    return token || null;
  } catch {
    return null;
  }
}

export async function postHookEvent(event, { port = Number(process.env.OFFICE_WEB_PORT) || 7421, dataDir = getDataDir(), env = process.env, timeoutMs = POST_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") return false;
  const headers = { "Content-Type": "application/json" };
  const token = readHookToken(dataDir, env);
  if (token) headers["X-Office-Hook-Token"] = token;
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/api/hook`, {
      method: "POST",
      headers,
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return !!res?.ok;
  } catch {
    return false;
  }
}

export function readStdinWithTimeout(stream = process.stdin, timeoutMs = STDIN_TIMEOUT_MS) {
  return new Promise((done) => {
    if (!stream || stream.isTTY) {
      done("");
      return;
    }
    let raw = "";
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stream.removeListener("data", onData);
      stream.removeListener("end", onEnd);
      stream.removeListener("error", onError);
      try { stream.pause(); } catch { /* ignore */ }
      done(raw);
    };
    const onData = (chunk) => { raw += chunk; };
    const onEnd = () => finish();
    const onError = () => finish();
    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    stream.setEncoding?.("utf8");
    stream.on("data", onData);
    stream.on("end", onEnd);
    stream.on("error", onError);
    stream.resume?.();
  });
}

export async function handleHook({ raw = "", argv = [], env = process.env, dataDir = getDataDir(env), fetchImpl = globalThis.fetch } = {}) {
  let input = {};
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (trimmed) {
    try {
      input = JSON.parse(trimmed);
    } catch {
      input = {};
    }
  }
  const cli = parseHookCliArgs(argv);
  const normalized = normalizeHookEvent(input, { tool: cli.tool, event: cli.event, env });

  try {
    appendHookEvent(normalized, dataDir);
  } catch {
    // Silent fallback — never break caller.
  }

  const port = Number(env.OFFICE_WEB_PORT) || 7421;
  await postHookEvent(normalized, { port, dataDir, env, fetchImpl });
  return normalized;
}

const isMain = !!process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (isMain) {
  (async () => {
    try {
      const raw = await readStdinWithTimeout(process.stdin, STDIN_TIMEOUT_MS);
      await handleHook({ raw, argv: process.argv.slice(2) });
    } catch {
      // Iron rule: swallow all errors silently.
    } finally {
      process.exit(0);
    }
  })();
}
