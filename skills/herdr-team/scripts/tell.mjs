#!/usr/bin/env node
// Talk to the other coding agents running in Herdr (herdr-core terminals).
//
//   node tell.mjs who                     list teammates: address, tool, name, status, where
//   node tell.mjs <to> <message...>       send a message; <to> is t7, a name, or a tool
//                                         (claude, codex, agy) when only one of it runs
//
// Each send is also logged to ~/.config/herdr-app/data/office/talk.jsonl, so the Herdr office
// panel can show who is talking to whom. hc tags the message with the sender, so the receiver
// knows where to reply.

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { join, posix, win32 } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOLS = { "claude-code": "Claude Code", codex: "Codex", antigravity: "agy" };
const ALIASES = { claude: "claude-code", "claude-code": "claude-code", codex: "codex", agy: "antigravity", antigravity: "antigravity" };
const APP_HOME = process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app");

// Finds `hc` even inside agent subshells (e.g. Codex on Windows) that strip user PATH entries.
export function resolveHc(env = process.env, platform = process.platform, exists = existsSync) {
  if (env.HC_BIN && exists(env.HC_BIN)) return env.HC_BIN;
  const p = platform === "win32" ? win32 : posix;
  const names = platform === "win32" ? ["hc.exe", "hc.cmd", "hc"] : ["hc"];
  for (const dir of (env.PATH ?? "").split(p.delimiter)) {
    if (!dir) continue;
    for (const n of names) if (exists(p.join(dir, n))) return p.join(dir, n);
  }
  const home = env.USERPROFILE || env.HOME || homedir();
  const candidates = platform === "win32"
    ? [p.join(env.LOCALAPPDATA || p.join(home, "AppData", "Local"), "Programs", "herdr-core", "hc.exe")]
    : [p.join(home, ".local", "bin", "hc"), "/opt/homebrew/bin/hc", "/usr/local/bin/hc"];
  return candidates.find((c) => exists(c)) ?? "hc";
}

const HC_BIN = resolveHc();
const hc = (args) => execFileSync(HC_BIN, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const PASTED_CHIP = /\[Pasted (?:Content|text)\b/i;
const BARE_SHELL = /^(?:powershell|pwsh|cmd|bash|zsh|sh|fish|nu)(?:\.exe)?$/i;

// Sends text to a terminal and ensures the turn actually starts. Modern agent TUIs (Codex CLI,
// Claude Code, agy) fold large bracketed pastes into `[Pasted Content N chars]` and can swallow
// the immediate trailing Enter sent by `hc send`; newly booted terminals can also bump `turn`
// from 0 -> 1 while still sitting idle with `[Pasted Content ...]` in the prompt box.
export function deliver(address, text, runHc = hc, pause = sleepSync) {
  let before = null;
  try { before = JSON.parse(runHc(["get", address, "--json"])); } catch { /* fall through */ }
  const fg = before?.foreground?.name ?? "";
  if (fg && BARE_SHELL.test(fg)) {
    throw new Error(`${address} has exited back to its shell (${fg}); start or resume the agent first`);
  }
  const beforeState = before?.status?.state ?? before?.status ?? null;
  const wasResting = beforeState === "idle" || beforeState === "done";
  const beforeTurn = before?.turn ?? 0;

  runHc(["send", address, text]);
  if (!wasResting) return false;

  let nudged = false;
  for (let i = 0; i < 6; i++) {
    pause(350);
    let after = null;
    try { after = JSON.parse(runHc(["get", address, "--json"])); } catch { break; }
    const state = after?.status?.state ?? after?.status ?? null;
    if (state === "working" || state === "blocked") return nudged;
    let pasted = false;
    try {
      const screen = String(runHc(["read", address]) ?? "");
      pasted = PASTED_CHIP.test(screen.split("\n").slice(-15).join("\n"));
    } catch { /* optional screen check */ }
    if (!pasted && (after?.turn ?? 0) > beforeTurn) return nudged;
    if (pasted || (i === 1 && !nudged)) {
      runHc(["keys", address, "enter"]);
      nudged = true;
    }
  }
  return nudged;
}

function teammates() {
  const all = JSON.parse(hc(["ls", "--json"]));
  const list = (all.terminals ?? all).filter((t) => t.state === "live" && t.agent && t.status); // agents report a status; plain shells don't
  return list.map((t) => {
    let labels = {};
    try { labels = JSON.parse(hc(["get", t.address, "--json"])).labels ?? {}; } catch { /* keep going */ }
    return { address: t.address, tool: TOOLS[t.agent] ?? t.agent, agent: t.agent, name: labels["office.name"] ?? null, status: t.status ?? "unknown", where: t.where ?? "" };
  });
}

function resolveTarget(to, list) {
  const key = to.toLowerCase();
  const exact = list.find((t) => t.address === to || (t.name && t.name.toLowerCase() === key));
  if (exact) return exact;
  const tool = ALIASES[key];
  if (tool) {
    const same = list.filter((t) => t.agent === tool && t.address !== process.env.HC_TERMINAL_ID);
    if (same.length === 1) return same[0];
    if (same.length > 1) throw new Error(`more than one ${TOOLS[tool]} is running (${same.map((t) => t.address).join(", ")}): pick one by address or name`);
  }
  throw new Error(`no teammate called "${to}". Run: node tell.mjs who`);
}

// The office's talk-log.mjs does the writing. Where the office isn't installed, just add the line:
// never rewrite the file, or lines other agents are adding at that moment get lost.
export async function log(entry, appHome = APP_HOME) {
  const directory = join(appHome, "data", "office");
  try {
    const office = await import(pathToFileURL(join(appHome, "mods", "office", "talk-log.mjs"))).catch(() => null);
    if (office) return office.appendTalk(directory, entry);
    mkdirSync(directory, { recursive: true });
    appendFileSync(join(directory, "talk.jsonl"), JSON.stringify(entry) + "\n");
  } catch { /* the message itself matters more than the log */ }
}

// Each tool reaches this skill through a link, so argv[1] can be the link while import.meta.url is the
// real file. Compare real paths, or the script would exit silently without sending anything.
function startedDirectly() {
  const real = (path) => realpathSync(path).toLowerCase();
  try { return real(process.argv[1]) === real(fileURLToPath(import.meta.url)); } catch { return false; }
}

const isMain = startedDirectly();
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (!cmd || cmd === "who") {
      const me = process.env.HC_TERMINAL_ID;
      for (const t of teammates()) {
        console.log(`${t.address}${t.address === me ? " (you)" : ""}\t${t.tool}\t${t.name ?? "-"}\t${t.status}\t${t.where}`);
      }
    } else {
      const text = rest.join(" ").trim();
      if (!text) throw new Error("nothing to say: node tell.mjs <to> <message>");
      const target = resolveTarget(cmd, teammates());
      if (target.status === "blocked") throw new Error(`${target.address} is waiting for the person (blocked); don't interrupt it`);
      deliver(target.address, text);
      await log({ at: Date.now(), from: process.env.HC_TERMINAL_ID ?? null, to: target.address, text: text.slice(0, 120) });
      console.log(`sent to ${target.address} (${target.tool}${target.name ? `, ${target.name}` : ""})`);
    }
  } catch (e) {
    console.error(String(e.stderr || e.message || e).trim());
    process.exit(1);
  }
}
