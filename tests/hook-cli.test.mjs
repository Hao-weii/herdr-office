import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildServerEnv, formatHelp, parseArgs } from "../bin/office.mjs";
import { SUPPORTED_EVENTS, appendHookEvent, normalizeHookEvent } from "../scripts/office-hook.mjs";
import { HOOK_EVENTS, hookCommand, setupHooks } from "../scripts/setup-hooks.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const HOOK_SCRIPT = join(ROOT, "scripts", "office-hook.mjs");

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("bin/office.mjs parseArgs", () => {
  it("returns defaults when no arguments are passed", () => {
    const parsed = parseArgs([]);
    assert.deepEqual(parsed, {
      port: null,
      demo: false,
      noOpen: false,
      claudeDirs: [],
      codexDirs: [],
      setupHooks: false,
      removeHooks: false,
      dryRun: false,
      home: null,
      help: false,
    });
  });

  it("parses all flags including repeated directories and --flag=value syntax", () => {
    const parsed = parseArgs([
      "--port", "8899",
      "--demo",
      "--no-open",
      "--claude-dir", "/tmp/c1",
      "--claude-dir=/tmp/c2",
      "--codex-dir", "/tmp/x1",
      "--codex-dir=/tmp/x2",
    ]);
    assert.equal(parsed.port, 8899);
    assert.equal(parsed.demo, true);
    assert.equal(parsed.noOpen, true);
    assert.deepEqual(parsed.claudeDirs, ["/tmp/c1", "/tmp/c2"]);
    assert.deepEqual(parsed.codexDirs, ["/tmp/x1", "/tmp/x2"]);

    const env = buildServerEnv(parsed, {});
    assert.equal(env.OFFICE_WEB_PORT, "8899");
    assert.equal(env.OFFICE_DEMO, "1");
    assert.equal(env.OFFICE_CLAUDE_DIRS, ["/tmp/c1", "/tmp/c2"].join(delimiter));
    assert.equal(env.OFFICE_CODEX_DIRS, ["/tmp/x1", "/tmp/x2"].join(delimiter));
  });

  it("parses --setup-hooks, --remove-hooks, --help, and -h", () => {
    assert.equal(parseArgs(["--setup-hooks"]).setupHooks, true);
    assert.equal(parseArgs(["--remove-hooks"]).removeHooks, true);
    assert.equal(parseArgs(["--help"]).help, true);
    assert.equal(parseArgs(["-h"]).help, true);
    assert.match(formatHelp(), /--demo/);
    assert.match(formatHelp(), /--setup-hooks/);
  });

  it("rejects invalid ports, conflicting hook flags, and unknown flags", () => {
    assert.throws(() => parseArgs(["--port", "0"]), /無效的連接埠/);
    assert.throws(() => parseArgs(["--port", "abc"]), /無效的連接埠/);
    assert.throws(() => parseArgs(["--setup-hooks", "--remove-hooks"]), /不可同時使用/);
    assert.throws(() => parseArgs(["--unknown"]), /未知參數/);
  });
});

describe("scripts/office-hook.mjs", () => {
  it("normalizes Claude Code and Codex hook payloads", () => {
    for (const ev of SUPPORTED_EVENTS) {
      const n = normalizeHookEvent(
        {
          hook_event_name: ev,
          session_id: "sess-1",
          cwd: "C:/repo",
          tool_name: "Bash",
          tool_input: { command: "npm test" },
        },
        { now: 1700000000000 },
      );
      assert.deepEqual(n, {
        tool: "claude",
        event: ev,
        sessionId: "sess-1",
        cwd: "C:/repo",
        toolName: "Bash",
        message: "npm test",
        at: 1700000000000,
      });
    }

    const codex = normalizeHookEvent(
      {
        type: "agent-turn-complete",
        "thread-id": "thr-42",
        cwd: "/work/app",
        "last-assistant-message": "All checks passed",
      },
      { now: 1700000001234 },
    );
    assert.deepEqual(codex, {
      tool: "codex",
      event: "Stop",
      sessionId: "thr-42",
      cwd: "/work/app",
      toolName: null,
      message: "All checks passed",
      at: 1700000001234,
    });
  });

  it("reads stdin JSON via CLI, writes hook-events.json, caps at 50, and always exits 0", () => {
    const dataDir = makeTempDir("office-hook-test-");
    try {
      const env = {
        ...process.env,
        OFFICE_DATA_DIR: dataDir,
        OFFICE_WEB_PORT: "1", // unreachable port to verify silent fallback
      };

      // Claude Code event via stdin
      execFileSync(process.execPath, [HOOK_SCRIPT, "--tool", "claude"], {
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          session_id: "claude-123",
          cwd: "C:/proj",
          tool_name: "Edit",
          message: "editing app.js",
        }),
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      // Codex event via stdin
      execFileSync(process.execPath, [HOOK_SCRIPT, "--tool", "codex"], {
        input: JSON.stringify({
          event: "PermissionRequest",
          thread_id: "codex-99",
          cwd: "C:/proj",
          tool_name: "shell",
          message: "Needs approval",
        }),
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      // Malformed JSON should still exit 0 without throwing
      execFileSync(process.execPath, [HOOK_SCRIPT], {
        input: "{not valid json",
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      const eventsFile = join(dataDir, "hook-events.json");
      assert.equal(existsSync(eventsFile), true);
      const events = JSON.parse(readFileSync(eventsFile, "utf8"));
      assert.equal(events.length, 3);
      assert.equal(events[0].tool, "claude");
      assert.equal(events[0].event, "PreToolUse");
      assert.equal(events[0].sessionId, "claude-123");
      assert.equal(events[0].toolName, "Edit");
      assert.equal(events[1].tool, "codex");
      assert.equal(events[1].event, "PermissionRequest");
      assert.equal(events[1].sessionId, "codex-99");

      // Verify 50-event rolling cap
      for (let i = 0; i < 60; i++) {
        appendHookEvent({ tool: "claude", event: "PostToolUse", sessionId: `s-${i}`, cwd: null, toolName: null, message: null, at: i }, dataDir);
      }
      const capped = JSON.parse(readFileSync(eventsFile, "utf8"));
      assert.equal(capped.length, 50);
      assert.equal(capped[0].sessionId, "s-10");
      assert.equal(capped[49].sessionId, "s-59");
    } finally {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});

describe("scripts/setup-hooks.mjs", () => {
  it("installs idempotently, preserves user hooks & settings, creates backups, and removes cleanly", () => {
    const home = makeTempDir("office-setup-hooks-");
    const claudeDir = join(home, ".claude");
    const settingsFile = join(claudeDir, "settings.json");
    const silent = () => {};

    try {
      // Seed existing user settings and user hooks
      mkdirSync(claudeDir, { recursive: true });
      const initial = {
        statusLine: { type: "command", command: "node custom-status.mjs" },
        hooks: {
          PreToolUse: [
            { matcher: "Bash", hooks: [{ type: "command", command: "echo user-pre-hook" }] },
          ],
          SessionStart: [
            { hooks: [{ type: "command", command: "echo user-session-start" }] },
          ],
        },
      };
      writeFileSync(settingsFile, JSON.stringify(initial, null, 2) + "\n", "utf8");

      // Dry-run does not alter file or create backups
      const dry = setupHooks({ home, dryRun: true, log: silent });
      assert.equal(dry.status, "dry-run");
      assert.equal(readdirSync(claudeDir).filter((f) => f.includes(".bak-")).length, 0);

      // First install
      const first = setupHooks({ home, log: silent });
      assert.equal(first.status, "configured");
      assert.deepEqual(first.events, HOOK_EVENTS);
      assert.ok(first.backup && existsSync(first.backup));

      const afterInstall = JSON.parse(readFileSync(settingsFile, "utf8"));
      assert.deepEqual(afterInstall.statusLine, initial.statusLine);
      assert.deepEqual(afterInstall.hooks.SessionStart, initial.hooks.SessionStart);
      // PreToolUse keeps the user's hook and adds ours
      assert.equal(afterInstall.hooks.PreToolUse.length, 2);
      assert.equal(afterInstall.hooks.PreToolUse[0].hooks[0].command, "echo user-pre-hook");
      assert.equal(afterInstall.hooks.PreToolUse[1].hooks[0].command, hookCommand("PreToolUse"));
      for (const ev of HOOK_EVENTS) {
        assert.ok(Array.isArray(afterInstall.hooks[ev]), `missing ${ev}`);
      }

      // Second install is idempotent (no changes, no new backup)
      const backupCountBefore = readdirSync(claudeDir).filter((f) => f.includes(".bak-")).length;
      const second = setupHooks({ home, log: silent });
      assert.equal(second.status, "unchanged");
      assert.equal(second.backup, null);
      assert.equal(readdirSync(claudeDir).filter((f) => f.includes(".bak-")).length, backupCountBefore);

      // Remove cleanly removes only our hooks and preserves user's
      const removed = setupHooks({ home, remove: true, log: silent });
      assert.equal(removed.status, "removed");
      assert.deepEqual(removed.events.sort(), [...HOOK_EVENTS].sort());
      assert.ok(removed.backup && existsSync(removed.backup));

      const afterRemove = JSON.parse(readFileSync(settingsFile, "utf8"));
      assert.deepEqual(afterRemove.statusLine, initial.statusLine);
      assert.deepEqual(afterRemove.hooks.PreToolUse, initial.hooks.PreToolUse);
      assert.deepEqual(afterRemove.hooks.SessionStart, initial.hooks.SessionStart);
      assert.equal(afterRemove.hooks.Stop, undefined);
      assert.equal(afterRemove.hooks.Notification, undefined);
      assert.equal(afterRemove.hooks.PostToolUse, undefined);
      assert.equal(afterRemove.hooks.PermissionRequest, undefined);

      // Second remove is idempotent
      const secondRemove = setupHooks({ home, remove: true, log: silent });
      assert.equal(secondRemove.status, "unchanged");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("built-in tool SVG icons", () => {
  it("provides clean 16x16 currentColor SVGs for claude, codex, and antigravity", () => {
    for (const name of ["claude", "codex", "antigravity"]) {
      const svgPath = join(ROOT, "mods", "office", "img", "icons", `${name}.svg`);
      assert.equal(existsSync(svgPath), true, `missing ${name}.svg`);
      const content = readFileSync(svgPath, "utf8");
      assert.match(content, /viewBox="0 0 16 16"/);
      assert.match(content, /fill="currentColor"/);
    }
  });
});
