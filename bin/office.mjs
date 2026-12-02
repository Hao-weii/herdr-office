#!/usr/bin/env node
// Standalone CLI entry for herdr-office.
// Starts the local pixel office web server without requiring Herdr, or manages Claude Code hooks.

import { spawn } from "node:child_process";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setupHooks } from "../scripts/setup-hooks.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const SERVER_PATH = join(ROOT, "mods", "office", "web", "server.mjs");

export function formatHelp() {
  return [
    "herdr-office — 獨立啟動像素辦公室戰情室",
    "",
    "用法：",
    "  node bin/office.mjs [選項]",
    "",
    "選項：",
    "  --port <n>            指定伺服器連接埠（設定 OFFICE_WEB_PORT，預設 7421）",
    "  --demo                啟用示範戰情室模式（設定 OFFICE_DEMO=1）",
    "  --no-open             僅啟動伺服器，不自動開啟瀏覽器視窗",
    "  --claude-dir <path>   指定 Claude Code 資料夾（可重複多次，設定 OFFICE_CLAUDE_DIRS）",
    "  --codex-dir <path>    指定 Codex 資料夾（可重複多次，設定 OFFICE_CODEX_DIRS）",
    "  --setup-hooks         將 office-hook.mjs 註冊到 ~/.claude/settings.json",
    "  --remove-hooks        從 ~/.claude/settings.json 移除 office-hook.mjs",
    "  --dry-run             搭配 --setup-hooks / --remove-hooks 預覽變更不寫檔",
    "  --home <dir>          搭配 --setup-hooks / --remove-hooks 指定使用者家目錄",
    "  -h, --help            顯示此說明訊息",
    "",
    "範例：",
    "  node bin/office.mjs --demo",
    "  node bin/office.mjs --port 8080 --no-open",
    "  node bin/office.mjs --claude-dir ~/.claude --codex-dir ~/.codex",
    "  node bin/office.mjs --setup-hooks",
  ].join("\n");
}

function readValue(argv, index, flag) {
  const value = argv[index + 1];
  if (!value || value.startsWith("-")) {
    throw new Error(`參數 ${flag} 缺少值`);
  }
  return value;
}

export function parseArgs(argv = []) {
  const result = {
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
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      result.help = true;
    } else if (arg === "--demo") {
      result.demo = true;
    } else if (arg === "--no-open") {
      result.noOpen = true;
    } else if (arg === "--setup-hooks") {
      result.setupHooks = true;
    } else if (arg === "--remove-hooks") {
      result.removeHooks = true;
    } else if (arg === "--dry-run") {
      result.dryRun = true;
    } else if (arg === "--port" || arg.startsWith("--port=")) {
      const raw = arg === "--port" ? readValue(argv, i++, "--port") : arg.slice("--port=".length);
      const port = Number(raw);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`無效的連接埠：${raw}（必須為 1-65535 的整數）`);
      }
      result.port = port;
    } else if (arg === "--claude-dir" || arg.startsWith("--claude-dir=")) {
      const val = arg === "--claude-dir" ? readValue(argv, i++, "--claude-dir") : arg.slice("--claude-dir=".length);
      if (!val.trim()) throw new Error("參數 --claude-dir 不可為空");
      result.claudeDirs.push(val);
    } else if (arg === "--codex-dir" || arg.startsWith("--codex-dir=")) {
      const val = arg === "--codex-dir" ? readValue(argv, i++, "--codex-dir") : arg.slice("--codex-dir=".length);
      if (!val.trim()) throw new Error("參數 --codex-dir 不可為空");
      result.codexDirs.push(val);
    } else if (arg === "--home" || arg.startsWith("--home=")) {
      const val = arg === "--home" ? readValue(argv, i++, "--home") : arg.slice("--home=".length);
      if (!val.trim()) throw new Error("參數 --home 不可為空");
      result.home = val;
    } else {
      throw new Error(`未知參數：${arg}（請使用 --help 查看說明）`);
    }
  }

  if (result.setupHooks && result.removeHooks) {
    throw new Error("--setup-hooks 與 --remove-hooks 不可同時使用");
  }

  return result;
}

export function buildServerEnv(parsed, baseEnv = process.env, pathDelimiter = delimiter) {
  const env = { ...baseEnv };
  if (parsed.port != null) env.OFFICE_WEB_PORT = String(parsed.port);
  if (parsed.demo) env.OFFICE_DEMO = "1";
  if (parsed.claudeDirs.length > 0) env.OFFICE_CLAUDE_DIRS = parsed.claudeDirs.join(pathDelimiter);
  if (parsed.codexDirs.length > 0) env.OFFICE_CODEX_DIRS = parsed.codexDirs.join(pathDelimiter);
  return env;
}

export function runCli(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    console.error(`錯誤：${err.message}`);
    process.exit(1);
  }

  if (parsed.help) {
    console.log(formatHelp());
    return;
  }

  if (parsed.setupHooks || parsed.removeHooks) {
    try {
      setupHooks({
        home: parsed.home ?? undefined,
        dryRun: parsed.dryRun,
        remove: parsed.removeHooks,
      });
    } catch (err) {
      console.error(`錯誤：${err.message}`);
      process.exit(1);
    }
    return;
  }

  const serverArgs = parsed.noOpen ? [SERVER_PATH] : [SERVER_PATH, "--open"];
  const env = buildServerEnv(parsed);
  const child = spawn(process.execPath, serverArgs, {
    env,
    stdio: "inherit",
  });

  const forwardSignal = (sig) => {
    if (!child.killed) child.kill(sig);
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("exit", (code, signal) => {
    if (signal) process.exit(1);
    process.exit(code ?? 0);
  });
  child.on("error", (err) => {
    console.error(`無法啟動伺服器：${err.message}`);
    process.exit(1);
  });
}

const isMain = !!process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (isMain) {
  runCli();
}
