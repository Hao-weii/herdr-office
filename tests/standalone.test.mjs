import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  resolveGitWorktree,
  parseClaudeTranscript,
  parseCodexTranscript,
  parseAgyTranscript,
  discoverStandaloneAgents,
  readStandalonePeek,
} from "../mods/office/providers/standalone.mjs";

const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n");

function makeTmp(prefix = "office-standalone-") {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const put = (rel, content, mtimeMs = null) => {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content, "utf8");
    if (mtimeMs != null) {
      const d = new Date(mtimeMs);
      utimesSync(p, d, d);
    }
    return p;
  };
  const cleanup = () => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  return { root, put, cleanup };
}

test("parseClaudeTranscript classifies working, done, and idle accurately", () => {
  const now = Date.parse("2026-12-02T10:00:00Z");

  // Pending tool_use within 3 minutes -> working
  const workingText = jsonl([
    { type: "user", cwd: "/repo/app", timestamp: "2026-12-02T09:58:00Z", message: { role: "user", content: "請幫我修改 src/app.js" } },
    {
      type: "assistant",
      timestamp: "2026-12-02T09:59:10Z",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id: "tu-1", name: "Edit", input: { file_path: "src/app.js" } }],
        stop_reason: "tool_use",
      },
    },
  ]);
  const w = parseClaudeTranscript(workingText, { now, mtimeMs: now - 50 * 1000 });
  assert.equal(w.status, "working");
  assert.equal(w.tool, "Edit");
  assert.equal(w.cwd, "/repo/app");
  assert.ok(w.lines.some((l) => l.includes("[工具] Edit src/app.js")));

  // Completed assistant text reply (end_turn) within 10 minutes -> done
  const doneText = jsonl([
    { type: "user", cwd: "/repo/app", timestamp: "2026-12-02T09:55:00Z", message: { role: "user", content: "請檢查設定" } },
    {
      type: "assistant",
      timestamp: "2026-12-02T09:57:00Z",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "已完成修改並驗證通過。" }],
        stop_reason: "end_turn",
      },
    },
  ]);
  const d = parseClaudeTranscript(doneText, { now, mtimeMs: now - 3 * 60000 });
  assert.equal(d.status, "done");
  assert.equal(d.lastText, "已完成修改並驗證通過。");
  assert.ok(d.lines.some((l) => l.includes("[助理] 已完成修改並驗證通過。")));

  // Completed reply older than 10 minutes (< 30 min) -> idle
  const idle = parseClaudeTranscript(doneText, { now, mtimeMs: now - 15 * 60000 });
  assert.equal(idle.status, "idle");
});

test("parseCodexTranscript classifies working, done, and idle accurately", () => {
  const now = Date.parse("2026-12-02T10:00:00Z");

  const workingText = jsonl([
    { type: "session_meta", payload: { id: "cx-1", cwd: "/work/api", source: "cli" } },
    { type: "event_msg", timestamp: "2026-12-02T09:58:00Z", payload: { type: "user_message", message: "跑測試" } },
    { type: "response_item", timestamp: "2026-12-02T09:59:00Z", payload: { type: "function_call", call_id: "call-1", name: "Bash", arguments: JSON.stringify({ command: "npm test" }) } },
  ]);
  const w = parseCodexTranscript(workingText, { now, mtimeMs: now - 40 * 1000 });
  assert.equal(w.status, "working");
  assert.equal(w.tool, "Bash");
  assert.equal(w.cwd, "/work/api");
  assert.ok(w.lines.some((l) => l.includes("[工具] Bash npm test")));

  const doneText = jsonl([
    { type: "session_meta", payload: { id: "cx-1", cwd: "/work/api", source: "cli" } },
    { type: "response_item", timestamp: "2026-12-02T09:56:00Z", payload: { type: "function_call", call_id: "call-1", name: "Bash", arguments: "{\"command\":\"npm test\"}" } },
    { type: "response_item", timestamp: "2026-12-02T09:56:10Z", payload: { type: "function_call_output", call_id: "call-1", output: "ok" } },
    { type: "event_msg", timestamp: "2026-12-02T09:57:00Z", payload: { type: "task_complete", last_agent_message: "所有測試皆通過" } },
  ]);
  assert.equal(parseCodexTranscript(doneText, { now, mtimeMs: now - 3 * 60000 }).status, "done");
  assert.equal(parseCodexTranscript(doneText, { now, mtimeMs: now - 18 * 60000 }).status, "idle");
});

test("parseAgyTranscript classifies working, done, idle and extracts pending subagents", () => {
  const now = Date.parse("2026-12-02T10:00:00Z");

  const workingText = jsonl([
    { type: "USER", cwd: "/work/office", timestamp: "2026-12-02T09:58:00Z", content: "建立 standalone provider" },
    {
      step_index: 1,
      timestamp: "2026-12-02T09:59:00Z",
      tool_calls: [{ name: "invoke_subagent", args: { Role: "\"Codebase Researcher\"", Prompt: "\"inspect files\"" } }],
    },
    { type: "GENERIC", timestamp: "2026-12-02T09:59:05Z", content: "Created the following subagent:\n{\"conversationId\":\"sub-42\"}" },
  ]);
  const w = parseAgyTranscript(workingText, { now, mtimeMs: now - 10 * 1000 });
  assert.equal(w.status, "working");
  assert.equal(w.cwd, "/work/office");
  assert.equal(w.tool, "invoke_subagent");
  assert.equal(w.subagents.length, 1);
  assert.equal(w.subagents[0].id, "sub-42");

  const doneText = jsonl([
    { type: "USER", cwd: "/work/office", timestamp: "2026-12-02T09:55:00Z", content: "整理摘要" },
    { type: "FINAL_RESPONSE", timestamp: "2026-12-02T09:57:00Z", content: "整理完畢。", stop_reason: "stop" },
  ]);
  assert.equal(parseAgyTranscript(doneText, { now, mtimeMs: now - 2 * 60000 }).status, "done");
  assert.equal(parseAgyTranscript(doneText, { now, mtimeMs: now - 20 * 60000 }).status, "idle");
});

test("resolveGitWorktree resolves main repo, worktree .git file, and t3code/Orca origin", async () => {
  const { root, put, cleanup } = makeTmp("office-wt-");
  try {
    const mainRepo = join(root, "herdr-office");
    mkdirSync(join(mainRepo, ".git", "worktrees", "feat-x"), { recursive: true });
    mkdirSync(join(mainRepo, "src", "nested"), { recursive: true });

    // Standard repo (walking up from nested dir)
    const std = await resolveGitWorktree(join(mainRepo, "src", "nested"));
    assert.equal(std.repoName, "herdr-office");
    assert.equal(std.worktreeName, null);
    assert.equal(std.gitRoot, mainRepo);
    assert.equal(std.origin, null);

    // Worktree under .t3/worktrees/feat-x pointing to mainRepo/.git/worktrees/feat-x
    const wtT3 = join(root, ".t3", "worktrees", "feat-x");
    put(".t3/worktrees/feat-x/.git", `gitdir: ${join(mainRepo, ".git", "worktrees", "feat-x")}\n`);
    const resolvedT3 = await resolveGitWorktree(wtT3);
    assert.equal(resolvedT3.repoName, "herdr-office");
    assert.equal(resolvedT3.worktreeName, "feat-x");
    assert.equal(resolvedT3.gitRoot, mainRepo);
    assert.equal(resolvedT3.origin, "t3code");

    // Worktree under orca/feat-y
    const wtOrca = join(root, "orca", "feat-y");
    put("orca/feat-y/.git", `gitdir: ${join(mainRepo, ".git", "worktrees", "feat-y")}\n`);
    const resolvedOrca = await resolveGitWorktree(wtOrca);
    assert.equal(resolvedOrca.repoName, "herdr-office");
    assert.equal(resolvedOrca.worktreeName, "feat-y");
    assert.equal(resolvedOrca.gitRoot, mainRepo);
    assert.equal(resolvedOrca.origin, "Orca");

    // Non-git fallback
    const plain = join(root, "plain-folder");
    mkdirSync(plain, { recursive: true });
    const fallback = await resolveGitWorktree(plain);
    assert.equal(fallback.repoName, "plain-folder");
    assert.equal(fallback.worktreeName, null);
    assert.equal(fallback.gitRoot, null);
  } finally {
    cleanup();
  }
});

test("discoverStandaloneAgents groups worktrees into same space, fuses hookEvents, and validates addresses", async () => {
  const { root, put, cleanup } = makeTmp("office-discover-");
  const now = Date.now();
  try {
    const mainRepo = join(root, "my-project");
    mkdirSync(join(mainRepo, ".git", "worktrees", "feat-x"), { recursive: true });
    mkdirSync(join(mainRepo, ".git", "worktrees", "feat-y"), { recursive: true });

    const wtX = join(root, ".t3", "worktrees", "feat-x");
    const wtY = join(root, "orca", "feat-y");
    put(".t3/worktrees/feat-x/.git", `gitdir: ${join(mainRepo, ".git", "worktrees", "feat-x")}\n`);
    put("orca/feat-y/.git", `gitdir: ${join(mainRepo, ".git", "worktrees", "feat-y")}\n`);

    // 1. Claude Code session in wtX (will be overridden to blocked by hookEvents)
    put(
      ".claude/projects/proj-x/sess-claude.jsonl",
      jsonl([
        { type: "user", cwd: wtX, timestamp: new Date(now - 60000).toISOString(), message: { role: "user", content: "實作功能 X" } },
        { type: "assistant", timestamp: new Date(now - 5000).toISOString(), message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "rm -rf tmp" } }] } },
      ]),
      now - 5000,
    );
    // Claude native subagent meta
    put(".claude/projects/proj-x/sess-claude/subagents/sub1.meta.json", JSON.stringify({ agentType: "Explore", description: "scan repo" }), now - 4000);

    // Stale Claude session (> 30 min) should be ignored
    put(
      ".claude/projects/proj-x/stale.jsonl",
      jsonl([{ type: "user", cwd: wtX, message: { role: "user", content: "old" } }]),
      now - 60 * 60000,
    );

    // 2. Codex session in wtY + Codex subagent file
    const d = new Date(now);
    const day = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
    put(
      `.codex/sessions/${day}/sess-codex.jsonl`,
      jsonl([
        { type: "session_meta", payload: { id: "cx-parent", cwd: wtY, source: "cli" } },
        { type: "event_msg", timestamp: new Date(now - 2 * 60000).toISOString(), payload: { type: "task_complete", last_agent_message: "完成功能 Y" } },
      ]),
      now - 2 * 60000,
    );
    put(
      `.codex/sessions/${day}/sess-codex-child.jsonl`,
      jsonl([
        { type: "session_meta", payload: { id: "cx-sub-1", cwd: wtY, agent_role: "reviewer", agent_nickname: "check Y", source: { subagent: { thread_spawn: { parent_thread_id: "cx-parent" } } } } },
      ]),
      now - 10000,
    );

    // 3. agy session in mainRepo
    put(
      ".gemini/antigravity-cli/brain/conv-agy/.system_generated/logs/transcript.jsonl",
      jsonl([
        { type: "USER", cwd: mainRepo, timestamp: new Date(now - 30000).toISOString(), content: "檢查整體架構" },
        { type: "FINAL_RESPONSE", timestamp: new Date(now - 20000).toISOString(), content: "檢查完成", stop_reason: "stop" },
      ]),
      now - 20000,
    );

    const hookEvents = new Map([
      ["sess-claude", { event: "PermissionRequest", tool: "Bash", message: "請確認執行指令", updatedAt: now - 1000 }],
    ]);

    const result = await discoverStandaloneAgents({ home: root, hookEvents, now });
    assert.equal(result.agents.length, 3);

    // Every address must match /^[A-Za-z0-9_-]{1,32}$/
    for (const a of result.agents) {
      assert.match(a.address, /^[A-Za-z0-9_-]{1,32}$/);
      assert.equal(a.source, "standalone");
      assert.equal(a.capabilities.peek, true);
      assert.equal(a.capabilities.focus, false);
    }

    const cl = result.agents.find((a) => a.app === "claude-code");
    const cx = result.agents.find((a) => a.app === "codex");
    const ag = result.agents.find((a) => a.app === "agy");
    assert.ok(cl && cx && ag);

    // Hook override: PermissionRequest -> blocked
    assert.equal(cl.status, "blocked");
    assert.equal(cl.status_msg, "請確認執行指令");
    assert.equal(cl.activeTool, "Bash");
    assert.equal(cl.worktree, "feat-x");
    assert.equal(cl.origin, "t3code");

    // Codex worktree Y + agy mainRepo all share the exact same project space!
    assert.equal(cx.worktree, "feat-y");
    assert.equal(cx.origin, "Orca");
    assert.equal(cx.status, "done");
    assert.equal(cl.space, cx.space);
    assert.equal(cl.space, ag.space);
    assert.equal(cl.space_name, "my-project");
    assert.equal(result.spaces.length, 1);

    // Interns attached to both Claude and Codex parents
    assert.equal(result.interns[cl.address]?.length, 1);
    assert.equal(result.interns[cl.address][0].type, "Explore");
    assert.equal(result.interns[cx.address]?.length, 1);
    assert.equal(result.interns[cx.address][0].id, "cx-sub-1");
  } finally {
    cleanup();
  }
});

test("readStandalonePeek returns clean readable lines capped at 28", async () => {
  const { put, cleanup } = makeTmp("office-peek-");
  try {
    const rows = [];
    for (let i = 1; i <= 40; i++) {
      rows.push({
        type: "assistant",
        message: {
          role: "assistant",
          content: [{ type: "text", text: `\x1b[32m步驟 ${i}\x1b[0m 完成` }],
        },
      });
    }
    const file = put(".claude/projects/p/long.jsonl", jsonl(rows));
    const lines = await readStandalonePeek(file, "claude-code");
    assert.equal(lines.length, 28);
    assert.equal(lines[0], "[助理] 步驟 13 完成");
    assert.equal(lines[27], "[助理] 步驟 40 完成");
    assert.ok(lines.every((l) => !/\x1b/.test(l)));

    // Missing file returns empty array safely
    assert.deepEqual(await readStandalonePeek(join(dirname(file), "missing.jsonl"), "claude-code"), []);
  } finally {
    cleanup();
  }
});
