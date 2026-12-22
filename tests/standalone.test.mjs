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
  transcriptStatus,
} from "../mods/office/providers/standalone.mjs";
import { createFileCache } from "../mods/office/file-cache.mjs";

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

const iso = (at) => new Date(at).toISOString();
const asked = (cwd, at, content = "修登入") => ({ type: "user", cwd, timestamp: iso(at), message: { role: "user", content } });
const toolUse = (at, id = "t1") => ({ type: "assistant", timestamp: iso(at), message: { role: "assistant", stop_reason: "tool_use", content: [{ type: "tool_use", id, name: "Bash", input: { command: "npm test" } }] } });
const toolResult = (at, id = "t1") => ({ type: "user", timestamp: iso(at), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
const answered = (at) => ({ type: "assistant", timestamp: iso(at), message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "修好了" }] } });

test("an agent that is thinking stays working; an interrupted or untouched one does not", () => {
  const now = Date.parse("2026-12-02T10:00:00Z"), quiet = now - 70 * 1000;
  const status = (rows, mtimeMs = quiet) => parseClaudeTranscript(jsonl(rows), { now, mtimeMs }).status;
  const turn = [asked("/r", quiet - 9000), toolUse(quiet - 5000), toolResult(quiet)];
  assert.equal(status(turn), "working", "70 quiet seconds after a tool result is thinking, not idling");
  assert.equal(status(turn, now - 4 * 60000), "idle", "an open turn that stays quiet runs out");
  const stop = { type: "user", timestamp: iso(quiet), message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user for tool use]" }] } };
  assert.equal(status([...turn.slice(0, 2), stop], now - 2000), "idle");
  // Slash commands are logged as user messages, but ask nothing and name nothing.
  const command = parseClaudeTranscript(jsonl([{ ...asked("/r", quiet), isMeta: true }, asked("/r", quiet, "<command-name>/clear</command-name>"), asked("/r", quiet, "<local-command-stdout></local-command-stdout>")]), { now, mtimeMs: quiet });
  assert.equal(command.status, "idle");
  assert.equal(command.title, null);

  const codex = (rows) => parseCodexTranscript(jsonl(rows), { now, mtimeMs: quiet }).status;
  const item = (payload) => ({ type: "event_msg", timestamp: iso(quiet), payload });
  assert.equal(codex([item({ type: "task_started" })]), "working");
  assert.equal(codex([item({ type: "task_started" }), item({ type: "turn_aborted" })]), "idle");
  assert.equal(codex([{ type: "response_item", timestamp: iso(quiet), payload: { type: "message", role: "user", content: [{ text: "<environment_context> cwd" }] } }]), "idle");
});

test("the time in a status comes from the transcript: when the question was asked, or answered", () => {
  const now = Date.parse("2026-12-02T10:00:00Z"), at = now - 8 * 60000;
  const parsed = parseClaudeTranscript(jsonl([asked("/r", at), toolUse(at + 1000), toolResult(at + 2000), asked("/r", at + 3000, "順便改文件")]), { now, mtimeMs: now });
  assert.deepEqual([parsed.status, parsed.since], ["working", at], "a follow-up does not restart the clock");
  const done = parseClaudeTranscript(jsonl([asked("/r", at), answered(at + 5000)]), { now, mtimeMs: at + 5000 });
  assert.deepEqual([done.status, done.since], ["done", at + 5000]);
  assert.deepEqual(transcriptStatus(done, { now: now + 60 * 60000, mtimeMs: at + 5000 }), { status: "idle", since: at + 5000 });
});

test("discovery parses a transcript once until it changes, yet ages its status by the clock", async () => {
  const { root, put, cleanup } = makeTmp("office-cache-");
  const now = Date.now(), cache = createFileCache();
  const at = (ms) => discoverStandaloneAgents({ home: root, now: ms, cache });
  const log = ".claude/projects/p/s1.jsonl";
  try {
    const original = jsonl([asked("/r", now - 5000, "AAAA"), answered(now - 4000)]);
    put(log, original, now - 4000);
    assert.equal((await at(now)).agents[0].title, "AAAA");
    // Same size and mtime: the kept reading is used, so this edit goes unseen.
    put(log, original.replace("AAAA", "BBBB"), now - 4000);
    let [agent] = (await at(now + 1000)).agents;
    assert.deepEqual([agent.title, agent.status], ["AAAA", "done"]);
    [agent] = (await at(now + 11 * 60000)).agents;
    assert.deepEqual([agent.title, agent.status], ["AAAA", "idle"], "a kept reading still grows old");
    put(log, original.replace("AAAA", "CCCC") + "\n" + JSON.stringify(asked("/r", now, "再來")), now);
    [agent] = (await at(now + 2000)).agents;
    assert.deepEqual([agent.title, agent.status], ["CCCC", "working"]);

    // A new conversation shows at the next folder scan, or at once when a hook reports it.
    put(".claude/projects/p/s2.jsonl", jsonl([asked("/r", now)]), now);
    assert.equal((await at(now + 3000)).agents.length, 1);
    cache.forgetScans();
    assert.equal((await at(now + 3000)).agents.length, 2);
    put(".claude/projects/p/s3.jsonl", jsonl([asked("/r", now)]), now);
    assert.equal((await at(now + 9000)).agents.length, 3);
  } finally { cleanup(); }
});

test("file cache drops what is no longer used and never remembers a failed read", async () => {
  const cache = createFileCache({ keepMs: 1000 }), st = { mtimeMs: 1, size: 1 };
  await assert.rejects(cache.read("k", "a", st, 0, async () => { throw new Error("locked"); }));
  assert.equal(await cache.read("k", "a", st, 0, async () => "read"), "read");
  assert.equal(await cache.read("other", "a", st, 0, async () => "parsed differently"), "parsed differently");
  cache.prune(900);
  assert.equal(cache.size, 2);
  cache.prune(1001);
  assert.equal(cache.size, 0);
});

test("hook events run out, give way to a newer transcript, and stay with their own session", async () => {
  const { root, put, cleanup } = makeTmp("office-hooks-");
  const now = Date.now(), minute = 60000;
  let n = 0;
  // One Claude session in its own home folder, with one event reported for it.
  const seen = async (rows, mtime, event, key = "s1") => {
    const home = join(root, `h${++n}`);
    put(`h${n}/.claude/projects/p/s1.jsonl`, jsonl(rows), mtime);
    const { agents: [a] } = await discoverStandaloneAgents({ home, now, hookEvents: new Map([[key, event]]) });
    return a;
  };
  const status = async (...args) => (await seen(...args)).status;
  try {
    const old = now - 20 * minute, waiting = [asked("/r", old), toolUse(old + 1000)];
    // A tool that reported its start and nothing more: believed for ten minutes, not for thirty.
    assert.equal(await status(waiting, old, { event: "PreToolUse", at: now - 9 * minute }), "working");
    assert.equal(await status(waiting, old, { event: "PreToolUse", at: now - 11 * minute }), "idle");
    assert.equal(await status(waiting, old, { event: "PostToolUse", at: now - 4 * minute }), "idle");
    // A permission prompt waits for the person, and says which tool asked and since when.
    const asks = await seen(waiting, old, { event: "PermissionRequest", tool: "claude", toolName: "Bash", at: old + 1500 });
    assert.deepEqual([asks.status, asks.status_msg, asks.activeTool, asks.since], ["blocked", "等待核准 Bash", "Bash", old + 1500]);
    // Answered (the tool's result is in the transcript), with no hook to say so.
    assert.equal(await status([...waiting, toolResult(now - 1000)], now - 1000, { event: "PermissionRequest", at: old + 1500 }), "working");
    // "Claude is waiting for your input" a minute after the answer is still an answer.
    const finished = [asked("/r", now - 3 * minute), answered(now - 2 * minute)];
    assert.equal(await status(finished, now - 2 * minute, { event: "Notification", message: "Claude is waiting for your input", at: now - minute }), "done");
    // A subagent that finished leaves its parent working; a missed Stop is read from the transcript.
    const busy = [asked("/r", now - minute), toolUse(now - 50000), toolResult(now - 40000)];
    assert.equal(await status(busy, now - 40000, { event: "SubagentStop", at: now - 30000 }), "working");
    assert.equal(await status(finished, now - 2 * minute, { event: "PreToolUse", at: now - 150000 }), "done");
    assert.equal(await status([...finished, asked("/r", now - 5000)], now - 5000, { event: "Stop", at: now - 2 * minute }), "working");
    // By folder: only an event of the same app.
    const quiet = [asked("/r", old)];
    assert.equal(await status(quiet, old, { event: "PreToolUse", tool: "claude", cwd: "/r", at: now }, "/r"), "working");
    assert.equal(await status(quiet, old, { event: "PreToolUse", tool: "codex", cwd: "/r", at: now }, "/r"), "idle");

    // Two sessions in one folder: the event belongs to the one it names, or to nobody.
    const home = join(root, "two"), event = { event: "PermissionRequest", tool: "claude", cwd: "/r", at: now };
    put("two/.claude/projects/p/s1.jsonl", jsonl(quiet), old);
    put("two/.claude/projects/p/s2.jsonl", jsonl(quiet), old);
    const both = async (hookEvents) => (await discoverStandaloneAgents({ home, now, hookEvents })).agents.map((a) => a.status).sort();
    assert.deepEqual(await both({ s1: { ...event, sessionId: "s1" }, "/r": { ...event, sessionId: "s1" } }), ["blocked", "idle"]);
    assert.deepEqual(await both({ "/r": event }), ["idle", "idle"]);
  } finally { cleanup(); }
});
