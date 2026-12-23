import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deliver, resolveHc } from "../skills/herdr-team/scripts/tell.mjs";

test("deliver nudges Enter when an idle TUI folds a paste and swallows hc send's Enter", () => {
  const calls = [];
  let state = "idle", turn = 1;
  const fakeHc = (args) => {
    calls.push(args);
    if (args[0] === "get") return JSON.stringify({ state: "live", status: { app: "codex", state }, turn });
    if (args[0] === "send") return ""; // TUI folded `[Pasted Content N chars]` and stayed idle
    if (args[0] === "keys" && args[2] === "enter") { state = "working"; return ""; }
    return "";
  };
  const nudged = deliver("t1w", "long pasted spec", fakeHc, () => {});
  assert.equal(nudged, true);
  assert.deepEqual(calls.filter((c) => c[0] !== "get" && c[0] !== "read"), [
    ["send", "t1w", "long pasted spec"],
    ["keys", "t1w", "enter"],
  ]);
});

test("deliver nudges Enter even when startup bumps turn 0 -> 1 if [Pasted Content] remains on screen", () => {
  const calls = [];
  let state = "idle", turn = 0, pasted = true;
  const fakeHc = (args) => {
    calls.push(args);
    if (args[0] === "get") return JSON.stringify({ state: "live", foreground: { name: "node.exe" }, status: { app: "codex", state }, turn });
    if (args[0] === "send") { turn = 1; return ""; } // startup turn 0 -> 1 race while still idle
    if (args[0] === "read") return pasted ? "\n› [Pasted Content 2067 chars]\n" : "";
    if (args[0] === "keys" && args[2] === "enter") { pasted = false; state = "working"; return ""; }
    return "";
  };
  assert.equal(deliver("t1x", "batch 4 spec", fakeHc, () => {}), true);
  assert.deepEqual(calls.filter((c) => c[0] === "keys"), [["keys", "t1x", "enter"]]);
});

test("deliver refuses to paste agent messages into an exited raw shell", () => {
  const fakeHc = () => JSON.stringify({ state: "live", foreground: { name: "powershell.exe" }, status: { app: "codex", state: "working" }, turn: 3 });
  assert.throws(() => deliver("t1w", "spec", fakeHc, () => {}), /exited back to its shell/);
});

test("deliver does not send an extra Enter when hc send starts the turn right away", () => {
  const calls = [];
  let state = "idle";
  const fakeHc = (args) => {
    calls.push(args);
    if (args[0] === "get") return JSON.stringify({ state: "live", status: { app: "claude-code", state }, turn: 1 });
    if (args[0] === "send") { state = "working"; return ""; }
    return "";
  };
  const nudged = deliver("t1m", "short message", fakeHc, () => {});
  assert.equal(nudged, false);
  assert.deepEqual(calls.filter((c) => c[0] !== "get"), [["send", "t1m", "short message"]]);
});

test("deliver leaves an already-working agent's queued input untouched", () => {
  const calls = [];
  const fakeHc = (args) => {
    calls.push(args);
    if (args[0] === "get") return JSON.stringify({ state: "live", status: { app: "antigravity", state: "working" }, turn: 3 });
    return "";
  };
  const nudged = deliver("t1n", "queued follow-up", fakeHc, () => {});
  assert.equal(nudged, false);
  assert.deepEqual(calls.filter((c) => c[0] !== "get"), [["send", "t1n", "queued follow-up"]]);
});

test("resolveHc falls back to Herdr's Windows install location when PATH is stripped", () => {
  const winBin = "C:\\Users\\oright\\AppData\\Local\\Programs\\herdr-core\\hc.exe";
  const found = resolveHc({ PATH: "C:\\Windows\\System32", LOCALAPPDATA: "C:\\Users\\oright\\AppData\\Local" }, "win32", (p) => p === winBin);
  assert.equal(found, winBin);
});

// install.ps1 / install.sh link the skill folder into each tool, so agents run the script through a link.
test("tell.mjs runs when started through a linked skill folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "herdr-team-link-"));
  const link = join(dir, "herdr-team");
  try {
    symlinkSync(fileURLToPath(new URL("../skills/herdr-team", import.meta.url)), link, "junction");
    // A target without a message fails before Herdr is contacted, so nothing is sent.
    const run = spawnSync(process.execPath, [join(link, "scripts", "tell.mjs"), "codex"], { encoding: "utf8" });
    assert.match(run.stderr, /nothing to say/);
    assert.equal(run.status, 1);
  } finally {
    rmSync(link, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
