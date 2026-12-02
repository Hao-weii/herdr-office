#!/usr/bin/env node
// Registers (or removes) office-hook.mjs in Claude Code's ~/.claude/settings.json.
// Keeps every other setting and user hook intact, backs up settings.json before modifying,
// and is fully idempotent.
//   node scripts/setup-hooks.mjs [--home <dir>] [--dry-run] [--remove]

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const HOOK_EVENTS = [
  "PermissionRequest",
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "Notification",
];

const MATCHER_EVENTS = new Set(["PermissionRequest", "PreToolUse", "PostToolUse"]);
const HOOK_MARKER = "office-hook.mjs";

const DEFAULT_SCRIPT_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "office-hook.mjs");

export function hookCommand(event, scriptPath = DEFAULT_SCRIPT_PATH) {
  const normalized = scriptPath.replaceAll("\\", "/");
  const quoted = /\s/.test(normalized) ? `"${normalized}"` : normalized;
  return `node ${quoted} --tool claude --event ${event}`;
}

function isOfficeHook(entry) {
  return typeof entry?.command === "string" && entry.command.includes(HOOK_MARKER);
}

const stamp = () => {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
};

function createHookGroup(event, command) {
  const hook = { type: "command", command };
  return MATCHER_EVENTS.has(event) ? { matcher: "*", hooks: [hook] } : { hooks: [hook] };
}

function readSettingsObject(file) {
  const settings = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new Error(`${file} 必須是 JSON 物件，未做任何修改。`);
  }
  return settings;
}

export function setupHooks({
  home = homedir(),
  dryRun = false,
  remove = false,
  scriptPath = DEFAULT_SCRIPT_PATH,
  log = console.log,
} = {}) {
  const file = join(home, ".claude", "settings.json");
  const exists = existsSync(file);

  if (remove) {
    if (!exists) {
      log("[hooks] 找不到 settings.json，無需移除。");
      return { status: "unchanged", file, backup: null, events: [] };
    }
    const settings = readSettingsObject(file);
    if (!settings.hooks || typeof settings.hooks !== "object" || Array.isArray(settings.hooks)) {
      log("[hooks] 未設定任何 hooks，無需移除。");
      return { status: "unchanged", file, backup: null, events: [] };
    }

    const removedEvents = [];
    for (const [event, groups] of Object.entries(settings.hooks)) {
      if (!Array.isArray(groups)) continue;
      let eventChanged = false;
      const nextGroups = [];
      for (const group of groups) {
        if (group && Array.isArray(group.hooks)) {
          const kept = group.hooks.filter((h) => !isOfficeHook(h));
          if (kept.length !== group.hooks.length) {
            eventChanged = true;
            if (kept.length > 0) nextGroups.push({ ...group, hooks: kept });
          } else {
            nextGroups.push(group);
          }
        } else if (isOfficeHook(group)) {
          eventChanged = true;
        } else {
          nextGroups.push(group);
        }
      }
      if (eventChanged) {
        removedEvents.push(event);
        if (nextGroups.length > 0) settings.hooks[event] = nextGroups;
        else delete settings.hooks[event];
      }
    }

    if (removedEvents.length === 0) {
      log("[hooks] 未找到 office-hook.mjs 項目，無需移除。");
      return { status: "unchanged", file, backup: null, events: [] };
    }

    if (Object.keys(settings.hooks).length === 0) {
      delete settings.hooks;
    }

    const backup = `${file}.bak-${stamp()}`;
    if (dryRun) {
      log(`[hooks] [dry-run] 將備份 ${file} -> ${backup}`);
      log(`[hooks] [dry-run] 將移除事件 hooks：${removedEvents.join(", ")}`);
      return { status: "dry-run", file, backup, events: removedEvents };
    }

    copyFileSync(file, backup);
    writeFileSync(file, JSON.stringify(settings, null, 2) + "\n", "utf8");
    log(`[hooks] 已從 ${file} 移除 office-hook.mjs（事件：${removedEvents.join(", ")}）`);
    return { status: "removed", file, backup, events: removedEvents };
  }

  // Install / update path
  const settings = exists ? readSettingsObject(file) : {};
  if (settings.hooks !== undefined && (typeof settings.hooks !== "object" || settings.hooks === null || Array.isArray(settings.hooks))) {
    throw new Error(`${file} 中的 hooks 欄位必須是 JSON 物件，未做任何修改。`);
  }
  const hooks = settings.hooks ? { ...settings.hooks } : {};
  const changedEvents = [];

  for (const event of HOOK_EVENTS) {
    const command = hookCommand(event, scriptPath);
    const groups = Array.isArray(hooks[event]) ? hooks[event].map((g) => (g && Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.map((h) => ({ ...h })) } : g)) : [];

    let foundExact = false;
    let updatedExisting = false;
    for (const group of groups) {
      if (!group || !Array.isArray(group.hooks)) continue;
      for (const h of group.hooks) {
        if (isOfficeHook(h)) {
          if (h.type === "command" && h.command === command) {
            foundExact = true;
          } else {
            h.type = "command";
            h.command = command;
            updatedExisting = true;
          }
        }
      }
    }

    if (!foundExact && !updatedExisting) {
      groups.push(createHookGroup(event, command));
      changedEvents.push(event);
    } else if (updatedExisting) {
      changedEvents.push(event);
    }

    hooks[event] = groups;
  }

  if (changedEvents.length === 0) {
    log("[hooks] 已完成設定，無需變更。");
    return { status: "unchanged", file, backup: null, events: [] };
  }

  settings.hooks = hooks;
  const backup = exists ? `${file}.bak-${stamp()}` : null;
  if (dryRun) {
    log(exists ? `[hooks] [dry-run] 將備份 ${file} -> ${backup}` : `[hooks] [dry-run] 將建立 ${file}`);
    log(`[hooks] [dry-run] 將註冊事件 hooks：${changedEvents.join(", ")}`);
    return { status: "dry-run", file, backup, events: changedEvents };
  }

  if (exists) copyFileSync(file, backup);
  else mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n", "utf8");
  log(`[hooks] 已設定 ${file}（事件：${changedEvents.join(", ")}）`);
  return { status: "configured", file, backup, events: changedEvents };
}

const isMain = !!process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (isMain) {
  const args = process.argv.slice(2);
  const homeIdx = args.indexOf("--home");
  const homeArg = homeIdx >= 0 && args[homeIdx + 1] ? args[homeIdx + 1] : undefined;
  try {
    setupHooks({
      home: homeArg,
      dryRun: args.includes("--dry-run"),
      remove: args.includes("--remove"),
    });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
