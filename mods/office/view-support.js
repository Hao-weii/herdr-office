import { h_flex } from "gpui-base";
import { spaces, panes, knownAgents, run, exec, hc, home, appHome, shared, setShared, readTextFile, notify, window as herdrWindow } from "herdr";
import * as fs from "fs/promises";
import { STYLES, joinTalk, phaseAt, task, toolOf } from "./logic.js";
import { createBinResolver } from "./bins.js";

let resolver;
function bin(name) {
  resolver ??= createBinResolver({
    readConfig: async () => JSON.parse((await readTextFile(`${appHome()}/data/office/env.json`)) ?? "{}"),
    exists: async (path) => (await fs.stat(path)).isFile(),
    platform: herdrWindow().platform,
    home: home(),
  });
  return resolver(name);
}
export const runNode = async (args, options) => exec(await bin("node"), args, options);
export const runHc = async (args, options) => {
  if (!options) {
    try { return await hc(args); } catch { /* fall back to resolved binary */ }
  }
  return exec(await bin("hc"), args, options);
};
export const nodeBin = () => bin("node");

export const statusColor = (t, s) => t[s] ?? (s === "tired" ? "#a68bd4" : t.muted);

// Looks the person can pick (art in img/<id>/), and how the room is laid out. Saved in shared state.
export const LAYOUTS = [
  { id: "auto", label: "自動" },
  { id: "tall", label: "上下" },
  { id: "wide", label: "左右" },
];
// Whether the window follows the clock (sunset, night) or stays at daytime.
export const DAYNIGHT = [
  { id: "auto", label: "跟著時間" },
  { id: "off", label: "固定白天" },
];
export const styleOf = () => STYLES.find((x) => x.id === shared("office.style")) ?? STYLES[0];
export const layoutOf = () => LAYOUTS.find((x) => x.id === shared("office.layout")) ?? LAYOUTS[0];
export const daynightOf = () => DAYNIGHT.find((x) => x.id === shared("office.daynight")) ?? DAYNIGHT[0];
// The night style is always night; the others follow the clock unless the person turned it off.
// `hour` pins the clock for previews (data/office/demo with "hour=18").
export const phaseNow = (hour = null) => styleOf().id === "night" ? "night"
  : daynightOf().id !== "auto" ? "day"
  : phaseAt(hour === null ? new Date() : new Date(2000, 0, 1, hour));
// Rug colors, one per space in turn, so neighbours never match: a see-through fill and a stronger edge.
// The roster at its tallest (five rows, then it scrolls), and the office tabs row.

// Herdr draws mods only inside its one window, so the desktop window is a browser page
// (web/server.mjs) that shows the office and can go on another screen.
export function openDesktop() {
  runNode([`${appHome()}/mods/office/web/server.mjs`, "--open"], { timeout: 20000 })
    .catch((e) => notify({ title: "桌面視窗沒開成", body: String(e?.message ?? e).slice(0, 200), level: "error" }));
}

// ---------- actions, shared by the panel and its menus and dialogs ----------

export const spaceById = (id) => spaces().find((x) => x.id === id) ?? null;
// An unnamed agent, for people: what it is on, else its tool.
export const whoIs = (a) => (a ? task(a) || toolOf(a) : "");

// Where a space's new terminals should start: its first terminal's live folder, else where the
// space was made (as Herdr's own space menu does).
export function placeOf(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || undefined;
}

// Starts an agent in a new tab of `space`, and holds `seat` (in offices of `cap` pods) for it for
// a minute, so it walks in and sits where it was clicked. `prog`: which agent (default: the one
// picked most, installed); `task`: its first message. Not in the made-up preview office.
export async function startAgent({ space, seat, cap, prog, task, demo }) {
  if (demo) return notify({ title: "預覽模式", body: "預覽模式裡的辦公室是假的，點空位不會開新的 Agent。", level: "info" });
  const s = spaceById(space);
  if (!s) return notify({ title: "沒開成", body: "找不到這個 Space，可能已經關掉了。", level: "error" });
  try {
    const p = prog ?? (await knownAgents({ on: s.machine })).find((k) => k.installed);
    if (!p) return notify({ title: "沒開成", body: "這台電腦沒有偵測到已安裝的 Agent（Claude Code、Codex…）。", level: "error" });
    const now = Date.now();
    setShared("office.reserved", [...(shared("office.reserved") ?? []).filter((r) => r.until > now), { space: s.id, seat, cap, until: now + 60000 }]);
    run("tab.new", { space: s.id, folder: placeOf(s), argv: p.run, ...(task ? { task } : {}), focus: true });
  } catch (e) {
    notify({ title: "沒開成", body: String(e?.message ?? e).slice(0, 200), level: "error" });
  }
}

// The log of who said what to whom: written by talk-log.mjs alone. The message itself has been sent by
// then and matters more, so a log that fails is no reason to stop.
export async function logTalk(entry) {
  try { await runNode([`${appHome()}/mods/office/talk-log.mjs`, `${appHome()}/data/office`, JSON.stringify(entry)]); } catch { /* only the log */ }
}
export async function readTalk() {
  const read = async (name) => { try { return (await readTextFile(`${appHome()}/data/office/${name}`)) ?? ""; } catch { return ""; } };
  const now = await read("talk.jsonl");
  return joinTalk(await read("talk.old.jsonl"), now);
}

// A dialog's button: plain, or filled (`primary`, in `color` when given, e.g. red to stop work).
export function dialogButton(t, id, text, primary, action, color) {
  const bg = primary ? color ?? t.solid : t.raised;
  return h_flex().id(id).h(30).px(14).items_center().rounded(7)
    .border(1).border_color(primary ? bg : t.input).bg(bg)
    .text_color(primary ? (color ? "#ffffff" : t.solid_foreground) : t.foreground).text_size(12.5)
    .hover((st) => st.opacity(0.88)).on_click(action).child(text);
}

