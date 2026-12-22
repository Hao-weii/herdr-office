// A pixel office for the side panel. Each zone means one thing:
//   work area  — working agents type at their own desk;
//   your desk  — agents that need you queue there: waiting for a reply on the left, finished
//                work to hand in on the right (their own desk stays empty, nameplate on it);
//   lounge     — idle agents rest on the sofas;
//   meeting    — a glass room that opens while a meeting runs (meeting.mjs): participants sit
//                at the table and take turns.
// Subagents show up as small interns beside whoever started them: Claude Code's own (found
// through statusline.mjs's session map and the session's subagents/*.meta.json) and agents
// started with `hc run` (terminals with a parent).
// Agents talking through the herdr-team skill (tell.mjs logs talk.jsonl) walk over to whoever
// they talk to, with what they said in a bubble.
// Each space (project) gets its own rug under its desks; idle agents run errands (water, the
// window, the cat, a chat); the window and the lights follow the clock.
// Status changes slide the character to its new zone. The rooms stack (narrow panel) or sit
// side by side (wide panel), whichever lets them be bigger. Above the room: plan usage.
// Art: art/generate.mjs. Usage: usage.mjs.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, spaces, theme, run, props, openOverlay, closeOverlay, appHome, checking, shared, setShared, readTextFile, notify, layout as currentLayout } from "herdr";
import * as fs from "fs/promises";
import {
  SCENE_W, WALL_H, LOUNGE_H, FILL_H, MEET_H, TALK_MS, TOOL_NAMES, toolOf, meetingOn, POSE_H,
  STATUS, ORDER, ARCHETYPES, assignDefaultNames, detectPanelDock, sceneFootLabels, footLabelBox, assignPalettes, projectGroupOf, groupRoster, footText, offDesk, paletteOf, task, POD_W, POD_H, PODS_PER_ROW, SEATS_PER_POD, DESK_PAD, tagWidth,
  packTags, seatAt, podRect, assignSeats, podsPerOffice, demoAgents, ERRANDS, clockText, DEMO,
  inferActivity, rackStatus, RACK, queueLabel, skySuffix, worldArt, seasonalWorld, recoveryText, nextInQueue, isQuotaError, RUGS, stepErrands, buildSceneFrame,
  ISO_W, ISO_H, ISO_POD_W, ISO_POD_H, ISO_CHAR_SCALE, ISO_RACK, ISO_DESK_CARD, isIsoStyle, isoPodRect, isoSeatAt, isoInternOffset, isoQueueLabel, isoSceneFootLabels, isoBehindPods,
  trackWalks, walkStep, walkDue, settleStatuses, timeBadge, badgeSignature,
} from "./logic.js";
import { statusColor, styleOf, layoutOf, phaseNow, whoIs, startAgent, readTalk, runNode } from "./view-support.js";
import { overlays } from "./overlays.js";
import { usageView } from "./usage-view.js";
import { courtyardView } from "./courtyard-view.js";

const ROSTER_MAX = 5 * 30 + 12, TABS_H = 36;
const FS = { cap: 10, body: 11.5, row: 12.5, head: 14 };

// Deep slate-blue glass palette matching the redesigned mockup for dark Herdr themes,
// while preserving light themes cleanly.
function isDarkColor(hex) {
  const m = typeof hex === "string" && hex.match(/^#([0-9a-f]{6})/i);
  if (!m) return true;
  const v = parseInt(m[1], 16);
  const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

function shellTheme(base) {
  if (!isDarkColor(base.surface)) return base;
  return {
    ...base,
    darkGlass: true,
    surface: "#1a2838",
    background: "#203144",
    glassHeader: "#1a293a66",
    glassCard: "#223448b0",
    glassRoster: "#1b2a3bc4",
    glassTabBar: "#1b2a3bd4",
    glassTabOn: "#334b66d8",
    glassBorder: "#ffffff3c",
    glassSep: "#ffffff2c",
    glassHi: "#ffffff34",
    ringTrack: "#0f172a7a",
    popover: "#1d2d40f0",
    raised: "#ffffff14",
    hover: "#ffffff24",
    selected: "#ffffff2a",
    border: "#ffffff24",
    foreground: "#f4f8fd",
    muted: "#cad9ea",
    dim: "#a9bdd4",
    accent: "#5b9bff",
    done: "#60a5fa",
    working: "#f59e0b",
    blocked: "#ef5350",
    tired: "#c4b5fd",
    idle: "#b6cae0",
    mid: "#cbd5e1",
  };
}

export default class Office extends View {
  init(_props, cx) {
    this.stageW = 380;
    this.stageH = 640;
    this.hovered = null;
    this.usage = null;
    // Who is on their way (trackWalks), and where this render draws them (address -> walkStep).
    this.tracks = {};
    this.walking = {};
    this.tickCx = cx;
    if (props()?.talkHistory) return this.initTalkHistory(cx);
    if (props()?.rename) return this.initRename(cx);
    if (props()?.settings) return;
    if (props()?.meetingMinutes) return this.initMeetingMinutes(cx);
    if (props()?.meetingSetup) return this.initMeetingSetup(cx);
    if (props()?.menu || props()?.seatMenu) return this.initMenu(cx);
    if (props()?.dispatch || props()?.startTask) return this.initSend(cx);
    if (props()?.confirm) return this.initConfirm(cx);
    this.talks = [];
    this.meeting = null;
    this.subs = {};
    this.doneMeta = new Set();
    // Idle agents' errands (address -> { kind, with, until }) and since when each has rested.
    this.errands = {};
    this.rested = {};
    this.showCourtyard = props()?.scene === "courtyard";
    this.showUsage = props()?.scene === "usage";
    // Newcomers standing in the doorway (address -> since).
    this.entering = {};
    this.clock = clockText();
    // A check draws a made-up office, so every part of the room gets drawn once.
    this.demo = checking() ? DEMO : null;
    if (checking()) return;
    this.poll(cx);
    cx.timer.every(1500, (cx) => this.poll(cx));
    this.refresh(cx);
    cx.timer.every(60000, (cx) => this.refresh(cx));
    cx.timer.every(2000, (cx) => this.errandTick(cx));
    // The wall clock, the sky when the hour turns, and the marks of a long wait in the roster.
    cx.timer.every(10000, (cx) => {
      const c = clockText(), marks = badgeSignature(this.people(), Date.now());
      if (c !== this.clock || marks !== this.marks) { this.clock = c; this.marks = marks; cx.notify(); }
    });
  }

  // The agents to draw: the real ones, or the made-up office while previewing.
  // Quota/rate-limit errors arrive from Herdr as `blocked`, so cross-check `terminals()` to
  // mark them as `tired` (slumped at their own desk) instead of waiting for a reply.
  // `since` comes from Herdr; a status that just changed may be held for a moment (settleStatuses).
  people() {
    const shown = settleStatuses(this.statusTracks, this.demo ?? this.reported(), Date.now());
    this.statusTracks = shown.tracks;
    this.statusNext = shown.nextAt;
    return shown.agents;
  }

  reported() {
    const byAddr = Object.fromEntries(terminals().map((t) => [t.address, t]));
    return agents().map((a) => {
      const term = byAddr[a.address];
      const person = { ...a, cwd: term?.foreground?.cwd || term?.cwd || a.cwd, title: a.title || term?.title || null };
      return isQuotaError(term) ? { ...person, status: "tired", status_msg: term.report?.msg ?? term.status?.msg ?? "" } : person;
    });
  }

  // ---------- actions ----------
  // The free seats in the shown office, each a spot to click: start your usual agent there
  // (right-click: pick one, or give it a first task). A seat on a space's island starts it in that
  // space; one on an empty island, in the space Herdr shows.
  seatSpots(npods, taken, owner, spaceNames, base, cap, s, t, iso = false) {
    const active = spaces().find((x) => x.active);
    const px = (v) => Math.round(v * s);
    const maxPods = iso ? Math.min(npods, 2) : npods;
    const out = [];
    for (let seat = 0; seat < maxPods * SEATS_PER_POD; seat++) {
      if (taken.has(seat)) continue;
      const pod = Math.floor(seat / SEATS_PER_POD);
      const space = owner[pod] ?? active?.id;
      if (!space) continue;
      const name = owner[pod] ? spaceNames[owner[pod]] ?? owner[pod] : active?.name ?? "";
      const at = { space, seat: base + seat, cap, name };
      if (iso) {
        const q = isoSeatAt(seat);
        out.push(div().id(`seat-${seat}`).absolute()
          .left(px(q.x - 14)).top(px(q.y + 4)).w(px(28)).h(px(22)).rounded(px(5))
          .hover((st) => st.bg(`${t.accent}55`))
          .tooltip(`在 ${name} 開新的 Agent（右鍵：選擇要開哪個）`)
          .on_click(() => startAgent({ ...at, demo: !!this.demo }))
          .on_mouse_down("right", (_e, cx) => { this.seatMenu(at); cx.stop_propagation(); }));
      } else {
        const q = seatAt(seat);
        out.push(div().id(`seat-${seat}`).absolute()
          .left(px(q.x - 12)).top(px(q.north ? q.top + 2 : q.top + 56)).w(px(24)).h(px(q.north ? 12 : 16)).rounded(px(4))
          .hover((st) => st.bg(`${t.accent}55`))
          .tooltip(`在 ${name} 開新的 Agent（右鍵：選擇要開哪個）`)
          .on_click(() => startAgent({ ...at, demo: !!this.demo }))
          .on_mouse_down("right", (_e, cx) => { this.seatMenu(at); cx.stop_propagation(); }));
      }
    }
    return out;
  }

  // What you just sent from the office: a bubble over your desk, "你 → name：text".
  yourBubbles(list, lo, names, t, s) {
    const here = new Set(list.map((a) => a.address));
    const mine = (this.talks ?? []).filter((x) => x.from === "you" && here.has(x.to)).slice(-2);
    return mine.map((x, i) => h_flex().absolute().left(Math.round((lo.x + 40) * s)).top(Math.round((lo.y + 4) * s) + i * 22)
      .w(Math.round(158 * s)).justify_end()
      .child(this.bubble(`你 → ${names[x.to] ?? whoIs(list.find((a) => a.address === x.to))}：${x.text}`, t)));
  }

  // Your desk's label: click it to go to whoever has waited longest there.
  deskLabel(list, lo, s) {
    const next = nextInQueue(list);
    const ui = styleOf().ui;
    return div().id("your-desk").absolute().left(Math.round((lo.x + 144) * s)).top(Math.round((lo.y + 114) * s)).px(7).h(17).rounded(9)
      .bg(ui.label).border(1).border_color(ui.labelBorder).text_color(ui.text).text_size(10).font_semibold().flex().items_center()
      .when(!!next, (el) => el.tooltip("前往下一位：等最久的「等你回覆」優先").hover((st) => st.opacity(0.85))
        .on_click(() => run("agent.focus", { terminal: next.address })))
      .child("你的桌子");
  }

  // ---------- errands ----------

  // Every couple of seconds: send errands home when they're over (or the agent got busy), and
  // now and then send an idle agent that has rested a while on a new one. A few at a time.
  errandTick(cx) {
    const { changed, errands, rested } = stepErrands({ agents: this.people(), errands: this.errands, rested: this.rested, officeOf: this.officeOf, now: Date.now() });
    this.errands = errands;
    this.rested = rested;
    if (changed) cx.notify();
  }

  speechBubble(box, tailColor) {
    return v_flex().items_center()
      .child(box)
      .child(div().text_size(8).text_color(tailColor).mt(-3).child("▾"));
  }

  // Clean 3-line white working/thinking bubble shown over active coding agents in 2.5D mode.
  workBubble() {
    return v_flex().items_center()
      .loop("opacity", { from: 0.78, to: 1, period: 1400 })
      .child(v_flex().w(26).h(17).px(5).gap(2).justify_center().rounded(7).bg("#fffffff2").border(1).border_color("#243042")
        .child(div().w_full().h(2).rounded(1).bg("#94a3b8"))
        .child(div().w(12).h(2).rounded(1).bg("#64748b"))
        .child(div().w(9).h(2).rounded(1).bg("#94a3b8")))
      .child(div().text_size(8).text_color("#243042").mt(-3).child("▾"));
  }

  // What an agent on an errand is up to, over its head once it gets there.
  doing(text) {
    return this.speechBubble(
      div().h(17).px(6).rounded(9).bg("#fffdf7").border(1).border_color("#5a544a")
        .text_color("#2b2620").text_size(10).flex().items_center().child(text),
      "#5a544a",
    );
  }

  // ---------- talk and meetings ----------

  // Recent messages between agents (tell.mjs) and the meeting in progress (meeting.mjs).
  poll(cx) {
    cx.spawn(async (cx) => {
      const base = `${appHome()}/data/office`;
      let changed = false;
      const current = this.people();
      if (!this.demo) for (const a of current) if (this.tiredBefore?.has(a.address) && a.status !== "tired") notify({ title: "Agent 恢復精神", body: a.address + " 已恢復，可以繼續工作", level: "info" });
      this.tiredBefore = new Set(current.filter((a) => a.status === "tired").map((a) => a.address));
      // A file named `demo` in the data folder swaps in the made-up office, for previews.
      try {
        const text = await readTextFile(`${base}/demo`);
        const hour = text?.match(/hour=(\d+)/)?.[1];
        const demoHour = hour === undefined ? null : Number(hour) % 24;
        const size = Math.min(60, Number(text?.match(/agents=(\d+)/)?.[1] ?? DEMO.length));
        // "floor=2" shows the second office (once, when the line changes).
        const floor = text?.match(/floor=(\d+)/)?.[1];
        if (floor !== this.demoFloor) { this.demoFloor = floor; if (floor) { this.floor = Number(floor) - 1; changed = true; } }
        // "show=menu-working" (or menu-idle, dispatch, confirm-kill, confirm-interrupt, seat, task)
        // opens that menu or dialog once, for a made-up agent: to look at them without clicking.
        const show = text?.match(/show=([\w-]+)/)?.[1];
        if (show !== this.demoShow && this.demo) {
          this.demoShow = show;
          const of = (st) => this.demo.find((a) => a.status === st) ?? this.demo[0];
          const seat = { space: "web", seat: 3, cap: 2, name: "web" };
          if (show?.startsWith("menu-")) this.menu(of(show.slice(5)));
          else if (show === "dispatch") openOverlay({ mod: "office", kind: "dialog", width: 420, props: { dispatch: of("idle").address, status: "idle", who: task(of("idle")), demo: true } });
          else if (show?.startsWith("confirm-")) openOverlay({ mod: "office", kind: "dialog", width: 380, props: { confirm: show.slice(8), terminal: of("working").address, who: task(of("working")), demo: true } });
          else if (show === "seat") this.seatMenu(seat);
          else if (show === "task") openOverlay({ mod: "office", kind: "dialog", width: 420, props: { startTask: true, seat, demo: true } });
        }
        if ((text !== null) !== !!this.demo || demoHour !== this.demoHour || (this.demo && size !== this.demo.length)) {
          this.demo = text !== null ? demoAgents(size) : null;
          this.demoHour = this.demo ? demoHour : null;
          changed = true;
        }
      } catch { /* no data folder yet */ }
      try {
        const now = Date.now();
        const talks = (await readTalk()).trim().split("\n")
          .map((l) => { try { return JSON.parse(l); } catch { return null; } })
          .filter((x) => x && now - x.at < TALK_MS);
        const sig = talks.map((x) => x.at).join(",");
        if (sig !== this.talkSig) { this.talkSig = sig; this.talks = talks; changed = true; }
      } catch { /* no talk yet */ }
      try {
        const text = await readTextFile(`${base}/meeting.json`);
        const m = text ? JSON.parse(text) : null;
        const sig = JSON.stringify(m);
        if (sig !== this.meetSig) {
          if (meetingOn(this.meeting) && m && !meetingOn(m) && m.id === this.meeting.id) {
            notify({ title: m.status === "done" ? "會議結束" : "會議停止", body: `${m.topic}：紀錄在 ${m.dir}`, level: "info" });
          }
          this.meetSig = sig; this.meeting = m; changed = true;
        }
      } catch { /* no meeting yet */ }
      // Subagents running per Herdr terminal (Claude, agy, Codex), scanned off-thread when active.
      try {
        const roster = this.people().map((a) => ({ ...a, cwd: a.cwd || spaces().find((s) => s.id === a.space)?.folder }));
        const hasActive = roster.some((a) => a.status === "working" || a.status === "blocked");
        if (!hasActive) {
          if (this.subSig && this.subSig !== "{}") { this.subSig = "{}"; this.subs = {}; changed = true; }
        } else if (!this.subBusy && Date.now() - (this.subAt ?? 0) >= 4500) {
          this.subBusy = true;
          try {
            const sessionMap = JSON.parse((await readTextFile(`${base}/claude-sessions.json`)) ?? "{}");
            const result = await runNode([`${appHome()}/mods/office/subagents.mjs`, "--scan", JSON.stringify({ agents: roster, sessionMap })]);
            const subs = JSON.parse(result.stdout || "{}");
            this.subAt = Date.now();
            const sig = JSON.stringify(subs);
            if (sig !== this.subSig) { this.subSig = sig; this.subs = subs; changed = true; }
          } finally { this.subBusy = false; }
        }
      } catch { /* no session map yet */ }
      if (changed) cx.notify();
    });
  }

  // Every agent's subagents: Claude Code's own (polled above) and hc children.
  interns(list) {
    const out = {};
    for (const [parent, subs] of Object.entries(this.subs ?? {})) for (const x of subs) (out[parent] ??= []).push({ ...x, status: "working" });
    for (const term of terminals()) {
      if (!term.parent || term.state !== "live" || !term.status || !list.some((a) => a.address === term.parent)) continue;
      const app = term.report?.app ?? term.agent;
      (out[term.parent] ??= []).push({
        id: term.address, kind: "hc", type: TOOL_NAMES[app] ?? app ?? "agent", text: term.name ?? term.address,
        status: isQuotaError(term) ? "tired" : term.status === "error" ? "blocked" : term.status,
      });
    }
    return out;
  }

  // An intern: a smaller character beside its parent, posed by its own status; hover for its task.
  // `s` is scene coordinate scale; `spriteScale` is character visual scale (larger in 2.5D iso).
  // It keeps up with a parent who is on their way.
  intern(x, i, parentPlace, s, key, parent, spriteScale = s, iso = false) {
    const step = this.walking[parent?.address];
    parentPlace = step?.place ?? parentPlace;
    const k = 0.72, ks = spriteScale * k;
    const w = Math.round(16 * ks), h = Math.round(21 * ks);
    const OFF = [[-19, 0], [19, 0], [-28, 6], [28, 6]];
    const [dx, dy] = iso ? isoInternOffset(parentPlace, i) : OFF[i % OFF.length];
    const [px, py, ppose] = parentPlace;
    const scaleRatio = spriteScale / s;
    const parentH = (POSE_H[ppose] ?? 21) * scaleRatio;
    const top = py + parentH - 21 * k * scaleRatio + dy;
    const pal = paletteOf(x.id);
    const figure = x.status === "blocked"
      ? this.flip(this.internSprite("waveA", pal, ks, iso), this.internSprite("waveB", pal, ks, iso), w, h, 600)
      : x.status === "done"
        ? this.internSprite("cheer", pal, ks, iso)
        : div().relative().w(w).h(h).child(div().absolute().left(0)
          .loop("top", { from: 0, to: x.status === "working" ? -1.5 * s : 0, period: 700 }).child(this.internSprite("stand", pal, ks, iso)));
    const tip = x.kind !== "hc" ? `子代理（${x.type}）：${x.text}\n點一下前往主代理` : `子 Agent（${x.type}）：${x.text}`;
    return div().id(`in-${x.id}-${key}`).absolute()
      .left(Math.round((px + dx) * s - w / 2)).top(Math.round(top * s)).w(w).h(h)
      .map((el) => this.slide(el, step))
      .tooltip(tip)
      .when(x.kind === "hc", (el) => el.on_click(() => run("terminal.peek", { terminal: x.id }))
        .on_mouse_down("right", (_e, cx) => { this.internMenu(x); cx.stop_propagation(); }))
      .when(x.kind !== "hc" && !!parent, (el) => el.on_click(() => run("agent.focus", { terminal: parent.address }))
        .on_mouse_down("right", (_e, cx) => { this.menu(parent); cx.stop_propagation(); }))
      .child(figure);
  }

  // "+3" when an agent has more interns than fit beside it.
  moreInterns(n, parentPlace, s) {
    const [px, py] = parentPlace;
    return div().absolute().left(Math.round((px + 30) * s)).top(Math.round((py - 2) * s)).px(4).h(14).rounded(7)
      .bg(styleOf().ui.label).border(1).border_color(styleOf().ui.labelBorder).text_color(styleOf().ui.text)
      .text_size(9.5).flex().items_center().child(`+${n}`);
  }

  // A speech bubble: what a character says right now.
  bubble(text, t) {
    return this.speechBubble(
      div().h(19).px(7).rounded(10).bg("#ffffff").border(1).border_color("#3a3a3c").text_color("#1c1c1e")
        .text_size(10.5).flex().items_center().max_w(190).truncate().child(text),
      "#3a3a3c",
    );
  }

  // ---------- names ----------
  // A name lives on the agent's terminal as the label `office.name`, so it goes with that
  // terminal and never passes to a new one that reuses its address.

  names(list = null) {
    const out = {};
    for (const term of terminals()) {
      const n = term.labels?.["office.name"];
      if (n) out[term.address] = n;
    }
    return assignDefaultNames(list ?? this.people(), out);
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await runNode([`${appHome()}/mods/office/usage.mjs`], { timeout: 25000 });
        this.usage = JSON.parse(r.stdout);
      } catch { /* keep the last reading */ }
      cx.notify();
    });
  }

  // ---------- room ----------

  sprite(pose, pal, s, iso = false) {
    return image(`mods/office/img/${iso ? "iso/" : ""}${pose}-${pal}.svg`).w(Math.round(16 * s)).h(Math.round(POSE_H[pose] * s));
  }

  internSprite(pose, pal, s, iso = false) {
    return image(`mods/office/img/${iso ? "iso/" : ""}intern-${pose}-${pal}.svg`).w(Math.round(16 * s)).h(Math.round(POSE_H[pose] * s));
  }

  // Two frames, the top one blinking in and out: the loop swings far past 0..1, so the
  // clamped opacity is almost always fully on or off.
  flip(a, b, w, h, period) {
    return div().relative().w(w).h(h)
      .child(div().absolute().top(0).left(0).child(a))
      .child(div().absolute().top(0).left(0).loop("opacity", { from: -8, to: 9, period, easing: "linear" }).child(b));
  }

  // Slides an element along the walker's current stretch of the aisle, else puts it there at once.
  slide(el, step) {
    const policy = { duration: step?.ms || 1, easing: "linear" };
    return el.transition("left", policy).transition("top", policy);
  }

  figure(pose, pal, s, iso = false) {
    const w = Math.round(16 * s);
    if (pose.startsWith("walk")) return div().relative().w(w).h(Math.round(21 * s))
      .child(div().absolute().left(0).loop("top", { from: 0, to: -1.5 * s, period: 240 })
        .child(this.flip(this.sprite(`${pose}A`, pal, s, iso), this.sprite(`${pose}B`, pal, s, iso), w, Math.round(21 * s), 240)));
    if (pose === "type") return this.flip(this.sprite("typeA", pal, s, iso), this.sprite("typeB", pal, s, iso), w, Math.round(16 * s), 500);
    if (pose === "typeFront") return div().relative().w(w).h(Math.round(16 * s))
      .child(div().absolute().left(0).loop("top", { from: 0, to: -0.7 * s, period: 520 }).child(this.sprite("typeFront", pal, s, iso)));
    if (pose === "slumpFront" || pose === "slumpBack") return div().relative().w(w).h(Math.round(16 * s))
      .child(div().absolute().left(0).loop("top", { from: 0, to: 0.6 * s, period: 2200 }).child(this.sprite(pose, pal, s, iso)));
    if (pose === "wave") return this.flip(this.sprite("waveA", pal, s, iso), this.sprite("waveB", pal, s, iso), w, Math.round(21 * s), 600);
    if (pose === "cheer") return div().relative().w(w).h(Math.round(21 * s))
      .child(div().absolute().left(0).loop("top", { from: 0, to: -3 * s, period: 600 }).child(this.sprite("cheer", pal, s, iso)));
    return this.sprite(pose, pal, s, iso);
  }

  // Only what needs the person gets a sign: a waiting or a finished agent.
  // `onTheWay`: "done" is only its mark then, so it can't cover someone else's "waiting for you".
  sign(a, t, onTheWay = false) {
    const st = STATUS[a.status];
    if (!st?.mark) return null;
    const short = onTheWay && a.status !== "blocked";
    const color = t[a.status];
    const el = this.speechBubble(
      h_flex().h(19).px(7).gap(3).rounded(10).items_center().bg(color).text_color(t.background)
        .text_size(11).font_semibold().child(st.mark).when(!short, (el) => el.child(st.label)),
      color,
    );
    return a.status === "blocked" ? el.loop("opacity", { from: 0.75, to: 1, period: 900 }) : el;
  }

  rackLight(list, lo, s, iso = false) {
    const state = rackStatus(list), px = (n) => Math.round(n * s);
    const rk = iso ? ISO_RACK : RACK;
    const ox = iso ? 0 : lo.x, oy = iso ? 0 : lo.y;
    return div().id('rack-status').absolute().left(px(ox + rk.x)).top(px(oy + rk.y)).w(px(rk.w)).h(px(rk.h))
      .tooltip(state.text)
      .when(state.alert, (el) => el.child(div().id('rack-halo').absolute().left(px(rk.ledX - rk.x - 3)).top(px(rk.ledY - rk.y - 3)).w(Math.max(7, px(7))).h(Math.max(7, px(7))).rounded(8).bg('#f16d6538')
        .loop('opacity', { from: 0.25, to: 0.8, period: 1000 })))
      .child(div().absolute().left(px(rk.ledX - rk.x - 1)).top(px(rk.ledY - rk.y - 1)).w(Math.max(3, px(3))).h(Math.max(3, px(3))).rounded(3).bg(state.color)
        .loop('opacity', { from: state.alert ? 0.2 : 0.65, to: 1, period: state.alert ? 800 : 2200 }));
  }

  // `key` changes with the layout and scale, so a resize starts the characters afresh where
  // they belong; within one layout the same element moves, and the move is animated.
  character(a, place, s, t, key, name, extra, queue = null, palette = paletteOf(a.address), spriteScale = s, iso = false) {
    const step = this.walking[a.address];
    const [x, y, pose] = step?.place ?? place;
    if (step) queue = null; // its sign is placed for where it is going
    const pal = palette;
    const h = Math.round((POSE_H[pose] ?? 21) * spriteScale);
    const w = Math.round(16 * spriteScale);
    const hovered = this.hovered === a.address;
    const isoHideQueueSign = iso && !hovered && !extra && (queue || step);
    const label = hovered || extra === false || isoHideQueueSign || queue && !queue.show
      ? null
      : extra ?? this.sign(a, t, !!step);
    const picked = a.focused && !hovered;
    return div().id(`ag-${a.address}-${key}`).absolute()
      .left(Math.round(x * s - w / 2)).top(Math.round(y * s)).w(w).h(h)
      .map((el) => this.slide(el, step))
      .on_click(() => run("agent.focus", { terminal: a.address }))
      .on_mouse_down("right", (_e, cx) => { this.menu(a); cx.stop_propagation(); })
      .on_hover((on, cx) => { this.hovered = on ? a.address : this.hovered === a.address ? null : this.hovered; cx.notify(); })
      .when(picked, (el) => el.child(div().absolute().left(-3).bottom(-2).w(w + 6).h(Math.max(3, Math.round(3 * s))).rounded(4).bg(`${t.accent}88`)))
      .child(this.figure(pose, pal, spriteScale, iso))
      .when(hovered, (el) => el.child(div().id(`linked-${a.address}`).absolute().left(-3).top(-3).w(w + 6).h(h + 6).rounded(5).border(1).border_color(t.accent)))
      .when(!!label, (el) => el.child(h_flex().id(`label-${a.address}`).absolute()
        .top(hovered ? -36 : queue?.top ?? (iso ? -28 : -22))
        .left(!hovered && queue ? Math.round(queue.x - (x * s - w / 2)) : -60)
        .w(!hovered && queue ? queue.width : w + 120).justify_center().child(label)))
      .when(picked, (el) => el.child(h_flex().absolute().top(label ? -36 : -14).left(-20).w(w + 40).justify_center()
        .child(div().text_size(11).text_color(t.accent).child("▼"))));
  }

  footName(a, place, s, name, minX, maxX, layoutBox) {
    if (!offDesk(place[2]) || this.walking[a.address] || this.hovered === a.address) return null;
    const poseH = POSE_H[place[2]] ?? 21;
    const box = layoutBox ?? footLabelBox({ place, poseH, scale: s, minX, maxX, width: Math.max(0, Math.min(62, maxX - minX - 6)) });
    return div().id(`foot-${a.address}`).absolute().left(box.left).top(box.top).w(box.width).flex().justify_center()
      .when(!!box.leader, (el) => el.child(div().id(`leader-${a.address}`).absolute().left(box.leader.x-box.left).top(box.leader.top-box.top).w(1).h(box.leader.height).bg(styleOf().ui.labelBorder)))
      .child(div().max_w(box.width).h(16).flex().items_center().px(5).rounded(4)
        .bg(styleOf().ui.plate).border(1).border_color(styleOf().ui.labelBorder).text_size(9.5).text_color(styleOf().ui.text).truncate().child(footText(a, name)));
  }

  hoverName(a, place, s, t, name, maxX, palette) {
    const width = Math.max(0, Math.min(220, maxX - 6));
    return v_flex().id(`hover-${a.address}`).absolute().left(Math.max(3, Math.min(place[0] * s - width / 2, maxX - width - 3)))
      .top(Math.max(0, place[1] * s - 44)).w(width).px(6).py(3).rounded(5).bg(t.popover).border(1).border_color(statusColor(t, a.status))
      .child(div().text_size(11).text_color(t.foreground).truncate().child(`${name || task(a) || projectGroupOf(a).label}（${ARCHETYPES[palette]}）`))
      .when(a.status === 'working', (el) => el.child(div().text_size(10).text_color(t.dim).child(inferActivity(a).label)))
      .when(a.status === 'tired' && !!recoveryText(a, this.usage), (el) => el.child(div().text_size(10).text_color(t.dim).child(recoveryText(a, this.usage))))
      .child(div().text_size(9).text_color(t.dim).child('左鍵前往 · 右鍵更多'));
  }

  // The name on a desk, so an empty chair still says whose it is: under a near seat, on the back
  // of the monitor for a far one.
  plate(a, seat, s, name, iso = false) {
    const p = iso ? isoSeatAt(seat) : seatAt(seat);
    const w = Math.round((iso ? 46 : 40) * s);
    const left = iso ? Math.round(p.plateX * s - w / 2) : Math.round(p.x * s - w / 2);
    const top = iso ? Math.round(p.plateY * s) : Math.round((p.top + (p.north ? 15 : 71)) * s);
    return div().absolute().left(left).top(top).w(w)
      .flex().justify_center()
      .child(div().id(`plate-${a.address}`).max_w(w).px(5).rounded(4).bg(styleOf().ui.plate).border(1).border_color(styleOf().ui.labelBorder)
        .text_color(styleOf().ui.text).text_size(9.5).truncate().when(!!name, (el) => el.font_semibold())
        .on_mouse_down("right", (_e, cx) => { this.menu(a); cx.stop_propagation(); })
        .child(name || task(a) || a.space_name));
  }

  screen(a, seat, s, iso = false) {
    if (a.status !== "working") return null;
    const p = iso ? isoSeatAt(seat) : seatAt(seat);
    if (p.north) return null;
    const activity = inferActivity(a);
    // In 2.5D iso mode, pod.svg already draws crisp angled monitors; GPUI doesn't support CSS skewY,
    // so show a subtle glowing activity status LED on the monitor corner instead of a flat rectangle.
    if (iso) {
      return div().id(`screen-${a.address}`).absolute().left(Math.round((p.sx + 2) * s)).top(Math.round((p.sy - 2) * s))
        .w(Math.max(4, Math.round(4 * s))).h(Math.max(4, Math.round(4 * s))).rounded(4)
        .bg(activity.colors[0]).tooltip(activity.label)
        .loop("opacity", { from: 0.45, to: 1, period: 1100 });
    }
    const W = Math.round(18 * s), H = Math.round(9 * s), u = Math.max(1, Math.round(s));
    const COLORS = activity.colors;
    const seed = paletteOf(a.address);
    const lines = Array.from({ length: 12 }, (_, i) => {
      const k = (i * 7 + seed * 3) % 10;
      return h_flex().h(u).gap(u)
        .child(div().w(u * (1 + (k % 3))).h(u))
        .child(div().w(Math.round(W * (0.25 + (k % 5) * 0.11))).h(u).bg(COLORS[(i + seed) % COLORS.length]))
        .when(k % 2 === 0, (el) => el.child(div().w(Math.round(W * 0.15)).h(u).bg(COLORS[(i + seed + 3) % COLORS.length])));
    });
    return div().id(`screen-${a.address}`).absolute().left(Math.round((p.x - 9) * s)).top(Math.round((p.top + 28) * s))
      .w(W).h(H).bg(activity.bg).tooltip(activity.label).overflow_hidden()
      .child(v_flex().absolute().left(u).top(0).gap(u)
        .loop("top", { from: 0, to: -12 * 2 * u + H - u, period: 5200 + seed * 400, easing: "linear" })
        .children(lines))
      .child(div().absolute().right(u * 2).bottom(u).w(u * 2).h(u * 2).bg("#e6edf3")
        .loop("opacity", { from: -8, to: 9, period: 900, easing: "linear" }));
  }

  speaking(text, t) {
    return this.speechBubble(
      h_flex().h(19).px(7).gap(3).rounded(10).items_center().bg(t.accent).text_color(t.accent_foreground)
        .text_size(11).font_semibold().child("●").child(text),
      t.accent,
    ).loop("opacity", { from: 0.55, to: 1, period: 1100 });
  }

  zone(text, x, y, s) {
    return div().absolute().left(Math.round(x * s)).top(Math.round(y * s)).px(7).h(17).rounded(9)
      .bg(styleOf().ui.label).border(1).border_color(styleOf().ui.labelBorder).text_color(styleOf().ui.text).text_size(10).font_semibold().flex().items_center().child(text);
  }


  // The room's floor plan: walls (with the sky of the hour), the floor under the desks, the
  // meeting room and the lounge. The desks themselves go on top, after the rugs (deskLayer).
  room(L, rows, s, phase) {
    const px = (n) => Math.round(n * s);
    const img = (name, h) => image(`mods/office/img/${styleOf().id}/${name}.svg`).w(px(SCENE_W)).h(px(h)).flex_none();
    const sky = skySuffix(styleOf().id, phase);
    const desks = v_flex().w(px(SCENE_W)).flex_none()
      .child(img(`wall${sky}`, WALL_H))
      .children(Array.from({ length: rows }, () => img("floor", POD_H)))
      .child(div().w(px(SCENE_W)).h(px(DESK_PAD)).flex_none().overflow_hidden().child(img("floor", POD_H)))
      .when(!!L.meet, (el) => el.child(img("meeting", MEET_H)));
    if (!L.wide) return desks.child(img("lounge", LOUNGE_H));
    const fills = Math.max(0, Math.ceil((L.h - WALL_H - LOUNGE_H) / FILL_H));
    const lounge = v_flex().w(px(SCENE_W)).h(px(L.h)).flex_none().overflow_hidden()
      .child(img(`wall-lounge${sky}`, WALL_H))
      .child(img("lounge-open", LOUNGE_H))
      .children(Array.from({ length: fills }, () => img("lounge-fill", FILL_H)));
    return h_flex().child(desks).child(lounge);
  }

  // ---------- seats ----------

  // Who sits where in `cap`-pod offices, kept across reloads in shared state (one map per office
  // size, so the side panel and a floating window don't fight over it). Saved after the render.
  seating(list, cap) {
    const key = `${this.demo ? "demo:" : ""}${Number.isFinite(cap) ? cap : "all"}`;
    const store = shared("office.seats") ?? {};
    // Seats someone clicked to start an agent at, for this office size, not yet expired.
    const reserve = (shared("office.reserved") ?? []).filter((r) => r.cap === cap && r.until > Date.now());
    const A = assignSeats(list, store[key] ?? {}, cap, reserve);
    if (JSON.stringify(A.seats) !== JSON.stringify(store[key] ?? {})) this.pendingSeats = { key, seats: A.seats };
    return A;
  }

  // One wake-up at the next visual/seat deadline. An earlier new deadline supersedes
  // the old callback; no recurring animation timer remains once everything is still.
  scheduleTick(cx = this.tickCx) {
    if (!cx || checking()) return;
    const now = Date.now(), held = shared("office.reserved") ?? [];
    const due = Math.min(this.pendingSeats ? now : Infinity, this.walkAt ?? Infinity,
      ...Object.values(this.entering).map((since) => since + 300), this.courtyardNext ?? Infinity, this.statusNext ?? Infinity,
      ...held.map((r) => r.until));
    if (!Number.isFinite(due) || (this.tickAt != null && this.tickAt <= due)) return;
    const token = this.tickToken = (this.tickToken ?? 0) + 1;
    this.tickAt = due;
    cx.timer.after(Math.max(1, Math.ceil(due - now)), (cx) => {
      if (token !== this.tickToken) return;
      this.tickAt = null;
      this.tickCx = cx;
      const now = Date.now();
      let changed = false;
      if (this.walkAt <= now) { this.walkAt = Infinity; changed = true; } // the next stretch, or they are there
      for (const [id, since] of Object.entries(this.entering)) if (since + 300 <= now) { delete this.entering[id]; changed = true; }
      if (this.courtyardNext <= now) { this.courtyardNext = Infinity; changed = true; }
      if (this.statusNext <= now) { this.statusNext = Infinity; changed = true; }
      if ((shared("office.reserved") ?? []).some((r) => r.until <= now)) changed = true;
      this.saveSeats();
      if (changed) cx.notify();
      this.scheduleTick(cx);
    });
  }

  saveSeats() {
    if (checking()) return;
    const held = shared("office.reserved") ?? [];
    if (held.some((r) => r.until <= Date.now())) setShared("office.reserved", held.filter((r) => r.until > Date.now()));
    const p = this.pendingSeats;
    if (!p) return;
    this.pendingSeats = null;
    setShared("office.seats", { ...(shared("office.seats") ?? {}), [p.key]: p.seats });
  }


  // Each claimed pod's rug, in its space's color (drawn before the pods).
  rugs(owner, colors, s) {
    const px = (n) => Math.round(n * s);
    return Object.entries(owner).map(([pod, space]) => {
      const r = podRect(Number(pod)), c = colors[space] ?? RUGS[0];
      return div().id(`rug-${pod}`).absolute().left(px(r.x)).top(px(r.y)).w(px(r.w)).h(px(r.h)).rounded(px(4))
        .bg(`${c}40`).border(Math.max(1, Math.round(s))).border_color(`${c}aa`);
    });
  }

  // Which rug is which space: a tag per space, in its rug's color, on the wall left of the door.
  // At most two lines; the rest fold into a "+N" chip that lists them (each island also names its
  // space on hover).
  spaceLegend(spaces, colors, counts, s) {
    const width = Math.round(82 * s);
    const shown = packTags(spaces.map(([, name]) => tagWidth(name)), width);
    const rest = spaces.slice(shown);
    return h_flex().absolute().left(Math.round(4 * s)).top(Math.round(6 * s)).max_w(width).flex_wrap().gap(4)
      .children(spaces.slice(0, shown).map(([space, name]) => div().id(`rug-tag-${space}`).h(16).px(6).rounded(5).max_w(width)
        .bg(colors[space]).border(1).border_color("#00000026").text_color("#ffffff").text_size(10).font_semibold()
        .truncate().flex().items_center().tooltip(`${name} · ${counts[space] ?? 0} 位（點一下輪流前往）`)
        .on_click((_e, cx) => this.cycleSpace(space, cx)).child(name)))
      .when(rest.length > 0, (el) => el.child(div().id("rug-tag-more").h(16).px(6).rounded(5)
        .bg(styleOf().ui.label).border(1).border_color(styleOf().ui.labelBorder).text_color(styleOf().ui.text)
        .text_size(10).font_semibold().flex().items_center()
        .tooltip(rest.map(([space, name]) => `${name} · ${counts[space] ?? 0} 位`).join("\n"))
        .child(`+${rest.length}`)));
  }

  // The pods, `n` of them: the islands (under everyone) or the far monitors' backs (`front`,
  // drawn over the people sitting behind them).
  // `label`: pod -> its space's name, shown on hover over the island.
  pods(n, s, front = false, label = {}) {
    const px = (v) => Math.round(v * s);
    return Array.from({ length: n }, (_, pod) => {
      const r = podRect(pod);
      return div().id(`pod-${front ? "f" : "b"}-${pod}`).absolute().left(px(r.x)).top(px(r.y - 1))
        .when(!front && !!label[pod], (el) => el.tooltip(label[pod]))
        .child(image(`mods/office/img/${styleOf().id}/${front ? "podfront" : "pod"}.svg`).w(px(POD_W)).h(px(POD_H)));
    });
  }

  // Evening light: a warm tint at sunset; at night (day styles only, the night style is drawn
  // dark already) the room dims. In the dark the floor lamp and working monitors glow.
  light(L, phase, s, placed) {
    const px = (n) => Math.round(n * s);
    const out = [];
    const dim = seasonalWorld(styleOf().id);
    if (phase === "dusk" && dim) out.push(div().absolute().left(0).top(0).w(px(L.w)).h(px(L.h)).bg("#ff8a3d14"));
    if (phase === "night" && dim) out.push(div().absolute().left(0).top(0).w(px(L.w)).h(px(L.h)).bg("#0a123048"));
    if (phase !== "night") return out;
    if (dim) for (const [r, a] of [[26, "14"], [16, "1c"]]) {
      out.push(div().absolute().left(px(L.lo.x + 123 - r)).top(px(L.lo.y + 30 - r)).w(px(r * 2)).h(px(r * 2)).rounded(px(r)).bg(`#ffe39a${a}`));
    }
    for (const p of placed) {
      if (p.a.status !== "working" || p.meeting || p.talk || p.seat == null) continue;
      const q = seatAt(p.seat);
      // A near screen lights the desk; a far one lights its reader's face.
      out.push(q.north
        ? div().absolute().left(px(q.x - 14)).top(px(q.top)).w(px(28)).h(px(24)).rounded(px(10)).bg("#79c0ff1a")
        : div().absolute().left(px(q.x - 17)).top(px(q.top + 22)).w(px(34)).h(px(22)).rounded(px(10)).bg("#79c0ff1f"));
    }
    return out;
  }

  // A clock on the wall: the real time, a sun or a moon by it.
  wallClock(phase, s) {
    const mark = phase === "night" ? "☾" : "☀";
    return div().absolute().left(Math.round(158 * s)).top(Math.round(6 * s)).px(6).h(17).gap(3).rounded(9)
      .bg(styleOf().ui.label).border(1).border_color(styleOf().ui.labelBorder).text_color(styleOf().ui.text)
      .text_size(10).font_semibold().flex().items_center()
      .child(div().text_color(phase === "night" ? "#8aa0d6" : phase === "dusk" ? "#e07a3a" : "#e0a020").child(mark))
      .child(this.demoHour != null ? `${String(this.demoHour).padStart(2, "0")}:00` : this.clock ?? clockText());
  }

  // The wall between the two rooms when they sit side by side, with a door.
  divider(L, s) {
    const seg = (y, h) => div().absolute().left(Math.round((SCENE_W - 3) * s)).top(Math.round(y * s))
      .w(Math.round(5 * s)).h(Math.round(h * s)).bg(styleOf().ui.wall).border(1).border_color(styleOf().ui.wallBorder);
    const door = WALL_H + 64, gap = 30;
    return [seg(WALL_H - 2, door - WALL_H + 2), seg(door + gap, L.h - door - gap + 2)];
  }

  // Newcomers walk in through the door: on the first render they stand in the doorway, a moment
  // later at their seat (or wherever their status sends them). Whoever is in when the panel opens
  // is simply there.
  arrivals(list) {
    const now = Date.now();
    if (!this.seen) { this.seen = new Set(list.map((a) => a.address)); return; }
    for (const a of list) if (!this.seen.has(a.address)) { this.seen.add(a.address); this.entering[a.address] = now; }
  }

  // ---------- offices ----------

  isHorizontalDock() {
    if (props()?.overlay) return false;
    const dock = typeof currentLayout === "function" ? detectPanelDock(currentLayout()) : "right";
    return dock === "top" || dock === "bottom";
  }

  // The height the office size is worked out for: the stage as if the roster were full and the
  // navigation row shown, so a newcomer doesn't change the office size and reshuffle everyone.
  capHeight(n) {
    if (this.isHorizontalDock()) return this.stageH;
    const roster = n > 0 ? Math.min(n * 28 + 12, ROSTER_MAX) : ROSTER_MAX;
    return this.stageH - (ROSTER_MAX - roster);
  }

  // Who is in which office, and which office is shown.
  plan(list) {
    const cap = isIsoStyle(styleOf().id) ? 2 : podsPerOffice({ stageW: this.stageW, stageH: this.capHeight(list.length), pref: layoutOf().id });
    const A = this.seating(list, cap);
    const per = cap * SEATS_PER_POD;
    const officeOf = {};
    for (const a of list) officeOf[a.address] = Math.floor(A.seats[a.address] / per);
    const offices = Math.max(1, ...Object.values(officeOf).map((o) => o + 1));
    const meeting = meetingOn(this.meeting) ? this.meeting : null;
    const trips = this.courtyardTrips(list, meeting);
    // Follow a newly selected agent once, so the person can browse afterwards.
    const focus = list.find((a) => a.focused)?.address ?? null;
    if (focus !== this.lastFocus) {
      if (focus && this.lastFocus !== undefined) this.showCourtyard = !!trips[focus]?.place;
      this.lastFocus = focus;
      if (focus) this.floor = meeting?.participants.includes(focus) ? 0 : officeOf[focus] ?? this.floor;
    }
    this.floor = Math.max(0, Math.min(this.floor ?? 0, offices - 1));
    this.officeOf = officeOf;
    return { cap, A, per, officeOf, offices, floor: this.floor, trips, meeting };
  }

  // Go to the scene someone is in.
  goTo(address, P, cx) {
    const f = P.meeting?.participants.includes(address) ? 0 : P.officeOf[address];
    if (f == null) return;
    this.floor = f;
    if (this.showUsage) this.showUsage = false;
    this.showCourtyard = !!P.trips[address]?.place;
    cx?.notify();
  }

  // Each floor and the shared courtyard have a tab. Floors with waiting agents keep their red dot.
  officeTabs(list, P, t) {
    const by = Array.from({ length: P.offices }, () => ({ n: 0, blocked: 0 }));
    for (const a of list) { const o = by[P.officeOf[a.address]]; if (!o) continue; o.n++; if (a.status === "blocked") o.blocked++; }
    const tab = (id, label, on) => h_flex().id(id).h(29).px(12).gap(5).items_center().rounded_t(8).flex_none()
      .when(on, (el) => el.bg(t.glassTabOn ?? t.selected).border_t(1).border_l(1).border_r(1).border_color(t.glassBorder ?? t.border))
      .text_size(FS.row).text_color(on ? t.foreground : t.muted)
      .when(!on, (el) => el.hover((st) => st.bg(t.hover).text_color(t.foreground)))
      .child(div().font_semibold().whitespace_nowrap().child(label));
    const outside = Object.values(P.trips).filter((step) => step.place).length;
    return h_flex().id("office-tabs").flex_none().h(TABS_H).px(10).pt(6).gap(6).items_end()
      .when(!!t.glassTabBar, (el) => el.bg(t.glassTabBar))
      .border_b(1).border_color(t.border).overflow_x_scroll()
      .children(by.map((o, i) => tab(`office-tab-${i}`, P.offices === 1 ? "辦公室" : `${i + 1}F`, !this.showCourtyard && !this.showUsage && i === P.floor)
        .on_click((_e, cx) => { this.floor = i; this.showCourtyard = false; this.showUsage = false; cx.notify(); })
        .child(div().text_color(t.muted).child(`(${o.n})`))
        .when(o.blocked > 0, (el) => el.child(div().w(7).h(7).rounded(4).bg(t.blocked)
          .tooltip(`${o.blocked} 位等你回覆`).loop("opacity", { from: 0.25, to: 1, period: 900 })))))
      .child(tab("office-tab-courtyard", "中庭", this.showCourtyard && !this.showUsage)
        .on_click((_e, cx) => { this.showCourtyard = true; this.showUsage = false; cx.notify(); })
        .when(outside > 0, (el) => el.child(div().text_color(t.muted).child(`(${outside})`))))
      .child(tab("office-tab-usage", "用量", this.showUsage)
        .on_click((_e, cx) => { this.showUsage = true; this.showCourtyard = false; cx.notify(); }));
  }

  sendWalkers(people, { unit = 1, ...options }) {
    const now = Date.now();
    this.tracks = trackWalks(this.tracks, people, { ...options, unit, now });
    this.walking = {};
    for (const { a } of people) {
      const step = walkStep(this.tracks[a.address], now, unit);
      if (step) this.walking[a.address] = step;
    }
    this.walkAt = walkDue(this.tracks, now);
  }

  scene(all, t, P) {
    const { A, floor } = P;
    const m = P.meeting;
    const style = styleOf().id;
    const iso = isIsoStyle(style);
    const frame = buildSceneFrame({
      all, floor, per: P.per, cap: P.cap, seatsMap: A.seats, ownerMap: A.owner, meeting: m, trips: P.trips, iso,
      talks: this.talks, errands: this.errands, entering: this.entering, stageW: this.stageW, stageH: this.stageH, pref: layoutOf().id,
    });
    const { list, owner, rows, L, placed, inside, colors, counts, legend, spaceNames, at, base, gateOpen, farPlates } = frame;
    const s = L.s, lo = L.lo, mo = L.mo, phase = phaseNow(this.demoHour ?? null);
    const charScale = iso ? s * ISO_CHAR_SCALE : s;
    const key = `${floor}-${iso ? "iso" : (L.wide ? "w" : "t")}${Math.round(s * 100)}`;
    this.sendWalkers(inside, { view: key, net: frame.net, unit: frame.unit, iso });
    const names = this.names(), palettes = assignPalettes(all);
    const interns = this.interns(list);
    const extra = (p) => {
      if (p.meeting && m.speakers?.includes(p.a.address)) return this.speaking("思考中", t);
      if (p.meeting && m.speaker === p.a.address) return this.speaking(m.status === "summarizing" ? "整理結論中" : "發言中", t);
      if (p.meeting) return false;
      if (p.talk) return this.bubble(`→ ${names[p.talk.to] ?? toolOf(at[p.talk.to].a)}：${p.talk.text}`, t);
      if (p.errand) { const label = ERRANDS[p.errand.kind].label; return label && !this.walking[p.a.address] ? this.doing(label) : false; }
      // In 2.5D mode, glowing monitor screens indicate active coding without covering heads with ambiguous bubbles.
      if (iso && p.a.status === "working") return false;
      return null;
    };
    const npods = iso ? Math.min(2, Math.max(2, rows * PODS_PER_ROW)) : rows * PODS_PER_ROW;
    const footBoxes = iso
      ? isoSceneFootLabels(inside, { scale: s, maxX: L.w * s, maxY: L.h * s, names, walking: this.walking })
      : sceneFootLabels(inside, { scale: s, maxX: L.w * s, maxY: L.h * s, lo, names, walking: this.walking });
    // Where each one is drawn now: on their way, or where they belong.
    const placeNow = (p) => this.walking[p.a.address]?.place ?? p.place;
    // Among people on the move, nobody covers the one who is coming to ask you something.
    const asking = (p) => this.walking[p.a.address] && p.a.status === "blocked" ? 1000 : 0;
    const depth = (p) => { const [, y, pose] = placeNow(p); return y + (POSE_H[pose] ?? 21) * frame.unit + asking(p); };
    const byDepth = [...inside].sort((p, q) => depth(p) - depth(q));
    const px = (n) => Math.round(n * s);
    const sky = skySuffix(style, phase);
    const hasBlocked = list.some((a) => a.status === "blocked");
    const hasDone = list.some((a) => a.status === "done");
    const next = nextInQueue(list);
    const dc = ISO_DESK_CARD;

    if (iso) {
      const isoRugs = Object.entries(owner).filter(([pod]) => Number(pod) < 2).map(([pod, space]) => {
        const r = isoPodRect(Number(pod)), c = colors[space] ?? RUGS[0];
        const idx = Math.max(0, RUGS.indexOf(c));
        return div().id(`rug-${pod}`).absolute().left(px(r.x - 10)).top(px(r.y + 6))
          .child(image(`mods/office/img/iso/rug-${idx}.svg`).w(px(166)).h(px(116)));
      });
      const isoPodsBack = Array.from({ length: npods }, (_, pod) => {
        const r = isoPodRect(pod), sp = owner[pod];
        return div().id(`pod-b-${pod}`).absolute().left(px(r.x)).top(px(r.y))
          .when(!!sp, (el) => el.tooltip(`${spaceNames[sp] ?? sp} · ${counts[sp] ?? 0} 位`))
          .child(image("mods/office/img/modern/pod.svg").w(px(ISO_POD_W)).h(px(ISO_POD_H)));
      });
      const isoPodsFront = Array.from({ length: npods }, (_, pod) => {
        const r = isoPodRect(pod);
        return div().id(`pod-f-${pod}`).absolute().left(px(r.x)).top(px(r.y))
          .child(image("mods/office/img/modern/podfront.svg").w(px(ISO_POD_W)).h(px(ISO_POD_H)));
      });
      const isoPodTags = Object.entries(owner).filter(([pod]) => Number(pod) < 2).map(([pod, space]) => {
        const r = isoPodRect(Number(pod)), c = colors[space] ?? RUGS[0], name = spaceNames[space] ?? space;
        const maxW = Number(pod) === 0 ? px(112) : px(100);
        return div().id(`rug-tag-${space}`).absolute().left(px(r.tagX)).top(px(r.tagY)).h(20).px(8).max_w(maxW).rounded(10)
          .bg(c).border(1).border_color("#ffffff66").text_color("#ffffff")
          .text_size(FS.cap).font_semibold().truncate().flex().items_center()
          .tooltip(`${name} · ${counts[space] ?? 0} 位（點一下輪流前往）`)
          .on_click((_e, cx) => this.cycleSpace(space, cx)).child(name);
      });
      const deskActive = hasBlocked || hasDone;
      const deskCard = deskActive
        ? div().id("iso-desk-card").absolute().left(px(dc.x)).top(px(dc.y)).w(px(dc.w)).h(px(dc.h))
            .rounded(12).overflow_hidden().bg("#efe9df").border(2).border_color(hasBlocked ? "#f87171" : "#60a5fa")
            .child(image("mods/office/img/iso/your-desk.svg").w(px(dc.w)).h(px(dc.h - 24)))
        : null;
      const badgeColor = hasBlocked ? "#ef4444" : "#3b82f6";
      const badgeText = hasBlocked ? "等你回覆" : "待驗收";
      const footerText = hasBlocked ? "你的桌子 · 等你回覆" : "你的桌子 · 待驗收";
      const queuedList = list.filter((a) => ["blocked", "done"].includes(a.status));
      const moreQ = Math.max(0, queuedList.length - 1);
      const moreQTip = queuedList.map((a) => `${names[a.address] ?? footText(a)}（${STATUS[a.status]?.label ?? a.status}）`).join("、");
      const deskBadge = deskActive
        ? v_flex().id("iso-desk-badge").absolute().left(px(dc.x)).top(px(dc.y - 11)).w(px(dc.w)).items_center()
            .child(div().h(21).px(10).rounded(10).bg(badgeColor).border(1).border_color("#ffffff66")
              .text_color("#ffffff").text_size(FS.cap).font_semibold().whitespace_nowrap().flex().items_center().child(badgeText))
            .child(div().mt(-4).text_size(FS.body).text_color(badgeColor).child("▾"))
        : null;
      const deskName = deskActive && next
        ? h_flex().id("iso-desk-name").absolute().left(px(dc.x + 6)).top(px(dc.y + 11)).h(22).px(7).gap(4).items_center()
            .rounded(8).bg("#fffffff6").border(1).border_color("#1e293b38").shadow_sm()
            .tooltip(moreQTip).on_click(() => run("agent.focus", { terminal: next.address }))
            .child(div().text_size(FS.cap).font_semibold().text_color("#1e293b").whitespace_nowrap().child(names[next.address] ?? footText(next)))
            .when(moreQ > 0, (el) => el.child(div().h(15).px(4).rounded(8).bg("#3b82f6").text_color("#ffffff").text_size(FS.cap).font_semibold()
              .flex().items_center().child(`+${moreQ}`)))
        : null;
      const deskFooter = deskActive
        ? div().id("your-desk").absolute().left(px(dc.x + 2)).top(px(dc.y + dc.h - 25)).w(px(dc.w - 4)).h(px(23))
            .rounded_b(10).bg("#fffffff8").border_t(1).border_color("#0f172a20").text_color("#1e293b")
            .text_size(FS.cap).font_semibold().whitespace_nowrap().flex().items_center().justify_center()
            .when(!!next, (el) => el.tooltip("前往下一位：等最久的「等你回覆」優先").hover((st) => st.opacity(0.92))
              .on_click(() => run("agent.focus", { terminal: next.address })))
            .child(footerText)
        : h_flex().id("your-desk").absolute().right(px(8)).bottom(px(8)).h(22).px(9).gap(5).items_center()
            .rounded(11).bg("#ffffffeb").border(1).border_color("#1e293b28").shadow_sm()
            .tooltip("目前沒有同事等待回覆或驗收")
            .child(div().w(6).h(6).rounded(3).bg("#4ade80"))
            .child(div().text_size(FS.cap).font_semibold().text_color("#334155").whitespace_nowrap().child("你的桌子 · 無待辦"));
      const alertBang = hasBlocked
        ? div().id("iso-alert-bang").absolute().left(px(dc.x + dc.w) - 34).top(px(dc.y + 22)).w(24).h(21).rounded(6)
            .bg("#ef4444").border(1).border_color("#ffffff").text_color("#ffffff").text_size(FS.head).font_semibold()
            .flex().items_center().justify_center().loop("opacity", { from: 0.65, to: 1, period: 900 }).child("!")
        : null;
      const visibleActors = byDepth.filter((p) => !(["blocked", "done"].includes(p.a.status) && !p.meeting && !this.walking[p.a.address] && next && p.a.address !== next.address));
      const actor = (p) => this.character(p.a, p.place, s, t, key, names[p.a.address], extra(p), p.meeting ? null : isoQueueLabel(p.a.status, p.place, s, p.isQueueHead), palettes[p.a.address], charScale, true);
      const deskFront = deskActive && next
        ? div().id("iso-desk-front").absolute().left(px(dc.x)).top(px(dc.y))
            .child(image("mods/office/img/iso/your-desk-front.svg").w(px(dc.w)).h(px(dc.h - 24)))
        : null;

      return div().relative().w(px(ISO_W)).h(px(ISO_H)).overflow_hidden()
        .child(image(`mods/office/img/modern/wall${sky}.svg`).w(px(ISO_W)).h(px(ISO_H)))
        .when(gateOpen, (el) => el.child(div().absolute().left(px(300)).top(px(10))
          .child(image("mods/office/img/modern/door-open.svg").w(px(100)).h(px(120)))))
        .children(isoRugs)
        .children(isoPodsBack)
        .when(!!deskCard, (el) => el.child(deskCard))
        .children(isoPodTags)
        .child(this.rackLight(list, lo, s, true))
        .children(this.yourBubbles(list, { x: 186, y: 84 }, names, t, s))
        .when(!!m?.last_speech && Date.now() - m.last_speech.at < TALK_MS, (el) => el.child(div().absolute().left(px(180)).top(px(52)).child(this.bubble(`${names[m.last_speech.speaker] ?? m.last_speech.speaker}：${m.last_speech.text}`, t))))
        .children(inside.filter((p) => !p.meeting && !p.talk && p.seat != null && p.seat < npods * SEATS_PER_POD).map((p) => this.screen(p.a, p.seat, s, true)).filter(Boolean))
        .children(this.seatSpots(npods, new Set(all.filter((a) => P.officeOf[a.address] === floor).map((a) => A.seats[a.address] - base)), owner, spaceNames, base, P.cap, s, t, true))
        .children(visibleActors.filter((p) => isoBehindPods(placeNow(p))).map(actor))
        .children(isoPodsFront)
        .when(!!deskFront, (el) => el.child(deskFront))
        .children(visibleActors.filter((p) => !isoBehindPods(placeNow(p))).map(actor))
        .children(inside.flatMap((p) => (interns[p.a.address] ?? []).slice(0, 4).map((x, i) => this.intern(x, i, p.place, s, key, p.a, charScale, true))))
        .children(inside.filter((p) => !this.walking[p.a.address] && (interns[p.a.address] ?? []).length > 4).map((p) => this.moreInterns(interns[p.a.address].length - 4, p.place, s)))
        .children(inside.filter((p) => p.meeting || !["blocked", "done"].includes(p.a.status)).map((p) => this.footName(p.a, p.place, s, names[p.a.address], 4, L.w * s - 4, footBoxes[p.a.address])).filter(Boolean))
        // Paint Your Desk chrome overlays above actors & chair front so nothing clips the focal card chrome.
        .when(!!deskBadge, (el) => el.child(deskBadge))
        .when(!!deskName, (el) => el.child(deskName))
        .child(deskFooter)
        .when(!!alertBang, (el) => el.child(alertBang))
        .children(inside.filter((p) => this.hovered === p.a.address).map((p) => this.hoverName(p.a, p.place, s, t, names[p.a.address], L.w * s, palettes[p.a.address])));
    }

    return div().relative().w(Math.round(L.w * s)).h(Math.round(L.h * s)).overflow_hidden()
      .child(this.room(L, rows, s, phase))
      .when(gateOpen, (el) => el.child(div().absolute().left(Math.round(89 * s)).top(Math.round(4 * s))
        .child(image(`mods/office/img/${worldArt(style, phase)}/door-open.svg`).w(Math.round(22 * s)).h(Math.round(40 * s)))))
      .children(this.rugs(owner, colors, s))
      .children(this.pods(npods, s, false, Object.fromEntries(Object.entries(owner).map(([pod, space]) => [pod, `${spaceNames[space] ?? space} · ${counts[space] ?? 0} 位`]))))
      .when(L.wide, (el) => el.children(this.divider(L, s)))
      .children(this.light(L, phase, s, inside))
      .child(this.wallClock(phase, s))
      .child(legend.length ? this.spaceLegend(legend, colors, counts, s) : this.zone("工作區", 4, 6, s))
      .child(this.zone("休息區", lo.x + 8, lo.y + 112, s))
      .child(this.deskLabel(list, lo, s))
      .child(this.rackLight(list, lo, s, false))
      .children(this.yourBubbles(list, lo, names, t, s))
      .when(!!m?.last_speech && Date.now() - m.last_speech.at < TALK_MS, (el) => el.child(div().absolute().left(Math.round(mo.x * s)).top(Math.round((mo.y - 12) * s)).child(this.bubble(`${names[m.last_speech.speaker] ?? m.last_speech.speaker}：${m.last_speech.text}`, t))))
      .when(!!L.meet, (el) => el.child(this.zone("會議室", mo.x + 150, mo.y + 47, s)))
      .children(inside.filter((p) => !p.meeting && !p.talk && p.seat != null).map((p) => this.screen(p.a, p.seat, s, false)).filter(Boolean))
      .children(placed.filter((p) => p.seat != null && !seatAt(p.seat).north).map((p) => this.plate(p.a, p.seat, s, names[p.a.address], false)))
      .children(this.seatSpots(npods, new Set(all.filter((a) => P.officeOf[a.address] === floor).map((a) => A.seats[a.address] - base)), owner, spaceNames, base, P.cap, s, t, false))
      .children(byDepth.map((p) => this.character(p.a, p.place, s, t, key, names[p.a.address], extra(p), p.meeting ? null : queueLabel(p.a.status, p.place, lo, s), palettes[p.a.address])))
      .children(this.pods(npods, s, true))
      .children([...new Set([...farPlates, ...inside.filter((p) => p.seat != null && seatAt(p.seat).north && this.walking[p.a.address])])].map((p) => this.plate(p.a, p.seat, s, names[p.a.address], false)))
      .children(inside.flatMap((p) => (interns[p.a.address] ?? []).slice(0, 4).map((x, i) => this.intern(x, i, p.place, s, key, p.a))))
      .children(inside.filter((p) => !this.walking[p.a.address] && (interns[p.a.address] ?? []).length > 4).map((p) => this.moreInterns(interns[p.a.address].length - 4, p.place, s)))
      .children(inside.map((p) => this.footName(p.a, p.place, s, names[p.a.address], p.place[0] >= lo.x + 141 ? (lo.x + 141) * s : 0, p.place[0] >= lo.x + 141 ? (lo.x + SCENE_W) * s : L.w * s, footBoxes[p.a.address])).filter(Boolean))
      .children(inside.filter((p) => this.hovered === p.a.address).map((p) => this.hoverName(p.a, p.place, s, t, names[p.a.address], L.w * s, palettes[p.a.address])));
  }

  roster(list, t, P, fill = false) {
    const sorted = [...list].sort((x, y) => (ORDER[x.status] ?? 9) - (ORDER[y.status] ?? 9) || y.seq - x.seq);
    const names = this.names(), palettes = assignPalettes(list);
    const interns = this.interns(list);
    const locations = P.offices > 1 || Object.values(P.trips).some((step) => step.place);
    const colors = {};
    for (const a of list) colors[a.space] ??= RUGS[Object.keys(colors).length % RUGS.length];
    const groups = groupRoster(sorted, colors), mode = shared('office.rosterGroup') === 'flat' ? 'flat' : 'project';
    const isoModern = isIsoStyle(styleOf().id);
    const now = Date.now();
    const row = (a, groupLabel = null) => {
          const mark = timeBadge(a, now);
          const color = statusColor(t, a.status);
          const name = names[a.address];
          const outside = !!P.trips[a.address]?.place;
          const here = outside ? this.showCourtyard : !this.showCourtyard && P.officeOf[a.address] === P.floor;
          const rawTask = task(a) || a.space_name || "";
          const dupTask = !!groupLabel && !!rawTask && rawTask.toLowerCase() === String(groupLabel).toLowerCase();
          const shownTask = dupTask ? "—" : rawTask;
          const tip = [a.space_name, a.program?.name ?? a.app ?? "", a.status === "working" ? inferActivity(a).label : "", a.status_msg, "右鍵可改名或派工"].filter(Boolean).join(" · ");
          return h_flex().id(`row-${a.address}`).h(30).px(7).gap(7).items_center().rounded(8)
            .tooltip(tip)
            .when(a.focused || this.hovered === a.address, (el) => el.bg(t.raised))
            .hover((el) => el.bg(t.hover))
            .on_hover((on, cx) => { this.hovered = on ? a.address : this.hovered === a.address ? null : this.hovered; cx.notify(); })
            .on_click((_e, cx) => { run("agent.focus", { terminal: a.address }); this.goTo(a.address, P, cx); })
            .on_mouse_down("right", (_e, cx) => { this.menu(a); cx.stop_propagation(); })
            .child(image(`mods/office/img/${isoModern ? "iso/" : ""}head-${palettes[a.address]}.svg`).w(20).h(18).flex_none())
            .when(locations, (el) => el.child(div().flex_none().w(24).text_size(FS.cap).font_semibold()
              .tooltip(here ? "位於目前顯示的樓層" : "位於其他樓層，點一下前往")
              .text_color(here ? t.foreground : t.dim).child(outside ? "中庭" : `${P.officeOf[a.address] + 1}F`)))
            .child(div().id(`tool-${a.address}`).flex_none().w(46).py(2).rounded(10).bg("#ffffff0c").border(1).border_color("#ffffff34")
              .text_size(FS.cap).text_color(t.muted).flex().justify_center().child(toolOf(a).replace(" Code", "")))
            .child(h_flex().flex_1().min_w(0).gap(6).items_center()
              .when(!!name, (el) => el.child(div().flex_none().text_size(FS.row).font_semibold().text_color(t.foreground).child(name)))
              .child(div().flex_1().min_w(0).text_size(FS.row).text_color(dupTask ? t.dim : name ? t.muted : t.foreground).truncate().child(shownTask))
              .when(!isoModern && a.status === "working", (el) => el.child(div().id(`activity-${a.address}`).flex_none().max_w(64).text_size(FS.cap).text_color(t.dim).truncate().child(inferActivity(a).label)))
              .when((interns[a.address] ?? []).length > 0, (el) => el.child(div().flex_none().px(5).rounded(6).bg("#ffffff14").border(1).border_color("#ffffff28")
                .text_size(FS.cap).text_color(t.muted).tooltip((interns[a.address] ?? []).map((x) => `${x.type}：${x.text}`).join("\n"))
                .child(`子代理 ${interns[a.address].length}`))))
            .when(!isoModern, (el) => el.child(div().id(`rename-${a.address}`).flex_none().p(3).rounded(4).tooltip(name ? "改名字" : "取名字")
              .hover((st) => st.bg(t.raised))
              .on_click((_e, cx) => { this.rename(a); cx.stop_propagation(); })
              .child(svg("mods/workspace-chrome/square-pen.svg").size(12).text_color(t.muted))))
            .when(!!mark, (el) => el.child(div().id(`mark-${a.address}`).flex_none().px(5).rounded(8).tooltip(mark.tip)
              .text_size(FS.cap).font_semibold().whitespace_nowrap()
              .bg(mark.kind === "alarm" ? t.blocked : "#00000000")
              .text_color(mark.kind === "alarm" ? "#ffffff" : mark.kind === "overtime" ? t.working : t.dim)
              .when(mark.kind === "alarm", (el) => el.loop("opacity", { from: 0.8, to: 1, period: 1200 }))
              .child(mark.text)))
            .child(h_flex().w(62).flex_none().justify_end().gap(5).items_center().text_size(FS.body).font_semibold().text_color(color)
              .child(div().w(6).h(6).rounded(3).bg(color))
              .child(STATUS[a.status]?.label ?? a.status));
    };
    const entries = mode === 'flat' ? sorted.map((a) => row(a, null)) : groups.map((g, gi) => v_flex().gap(3).pb(7).pt(gi ? 4 : 0)
      .when(gi < groups.length - 1, (el) => el.border_b(1).border_color("#ffffff1c"))
      .child(h_flex().id(`group-${g.key}`).h(26).px(7).gap(7).items_center()
        .child(div().w(4).h(15).rounded(2).bg(g.color ?? RUGS[0]))
        .child(div().text_size(FS.row).font_semibold().text_color(t.foreground).truncate().child(g.label))
        .when(!!g.spaceName && g.spaceName !== g.label, (el) => el.child(div().text_size(FS.cap).text_color(t.dim).truncate().child(`· ${g.spaceName}`)))
        .child(div().px(5).rounded(6).bg("#ffffff12").text_size(FS.cap).text_color(t.dim).child(String(g.agents.length))))
      .children(g.agents.map((a) => row(a, g.label))));
    const box = v_flex().id('office-roster').relative().mx(10).mt(8).mb(10).rounded(12)
      .bg(t.glassRoster ?? t.background).border(1).border_color(t.glassBorder ?? t.border).shadow_md().overflow_hidden()
      .when(!!t.glassHi, (el) => el.child(div().absolute().top(0).left(0).right(0).h(1).bg(t.glassHi)));
    const scroll = v_flex().id('office-roster-scroll').w_full().px(6).py(7).overflow_y_scrollbar().children(entries);
    const footer = h_flex().flex_none().px(10).h(24).gap(6).items_center().border_t(1).border_color("#ffffff18")
      .child(div().flex_1().text_size(FS.cap).text_color(t.dim).child(`${groups.length} 組 · ${list.length} 位（右鍵可取名）`))
      .children([['project','分組'],['flat','平鋪']].map(([value,label]) => div().id(`roster-${value}`).px(6).py(1).rounded(6).bg(mode === value ? "#ffffff1e" : "#00000000").text_size(FS.cap).text_color(mode === value ? t.foreground : t.dim)
        .on_click((_e,cx) => { setShared('office.rosterGroup',value); cx.notify(); }).child(label)));
    return (fill ? box.flex_1().min_h(0) : box.flex_none())
      .child(fill ? scroll.flex_1().min_h(0) : scroll.max_h(ROSTER_MAX))
      .child(footer);
  }

  // Start a meeting; while one runs, its progress and a stop button; after, its minutes.
  meetingControl(t) {
    const m = this.meeting;
    const chip = (id, text, tip, action, color) => h_flex().id(id).h(24).px(9).gap(4).items_center().rounded(12).flex_none()
      .bg(t.raised).border(1).border_color(color ?? t.border).text_size(11.5).text_color(t.foreground)
      .hover((st) => st.bg(t.hover)).when(!!tip, (el) => el.tooltip(tip)).on_click(action).child(text);
    if (meetingOn(m)) {
      const where = m.status === "summarizing" ? "整理結論" : `第 ${m.round}/${m.rounds} 輪`;
      return h_flex().gap(4).flex_none()
        .child(chip("meeting-progress", `會議中 · ${where}`, m.topic, () => this.openMinutes(), t.accent))
        .child(chip("meeting-stop", "結束", "停止這場會議", () => this.stopMeeting()));
    }
    const recent = m && m.finished_at && Date.now() - m.finished_at < 12 * 3600000;
    return h_flex().gap(4).flex_none()
      .when(!!recent, (el) => el.child(chip("meeting-minutes", "會議紀錄", m?.topic, () => this.openMinutes())))
      .child(chip("meeting-new", "開會", "請幾位 Agent 一起討論一個題目",
        () => openOverlay({ mod: "office", kind: "dialog", width: 420, props: { meetingSetup: true } })));
  }

  cycleSpace(space, cx) {
    const list = this.people();
    const matches = list.filter((a) => a.space === space).sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || (b.seq ?? 0) - (a.seq ?? 0));
    if (!matches.length) return;
    this.spaceCursor ??= {};
    const idx = (this.spaceCursor[space] ?? 0) % matches.length;
    this.spaceCursor[space] = (idx + 1) % matches.length;
    const target = matches[idx];
    this.hovered = target.address;
    this.goTo(target.address, this.plan(list), cx);
    if (!this.demoMode) run("agent.focus", { terminal: target.address });
  }

  cycleStatus(status, list, P, cx) {
    const matches = list.filter((a) => a.status === status).sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0) || String(a.address).localeCompare(String(b.address)));
    if (!matches.length) return;
    this.statusCursor ??= {};
    const idx = (this.statusCursor[status] ?? 0) % matches.length;
    this.statusCursor[status] = (idx + 1) % matches.length;
    const target = matches[idx];
    this.hovered = target.address;
    this.goTo(target.address, P, cx);
    if (!this.demoMode) run("agent.focus", { terminal: target.address });
  }

  header(list, t, P) {
    const count = (s) => list.filter((a) => a.status === s).length;
    const next = nextInQueue(list);
    const overlay = props()?.overlay;
    const pendingStatuses = ["blocked", "done"].filter((s) => count(s));
    const displayStatuses = pendingStatuses.length ? pendingStatuses : ["working", "tired", "idle"].filter((s) => count(s));
    return h_flex().h(38).px(10).gap(6).items_center().flex_none()
      .when(!!t.glassHeader, (el) => el.bg(t.glassHeader))
      .border_b(1).border_color(t.darkGlass ? "#ffffff18" : t.border)
      .child(h_flex().flex_1().min_w(0).gap(5).items_center()
        .child(h_flex().min_w(0).overflow_hidden().gap(5).items_center()
          .children(displayStatuses.map((s) =>
            h_flex().id(`count-${s}`).h(24).gap(5).px(8).rounded(12).flex_none()
              .bg(s === "blocked" ? "#ef53503d" : s === "done" ? "#60a5fa2e" : t.raised)
              .border(1).border_color(s === "blocked" ? "#f8717188" : s === "done" ? "#60a5fa66" : t.border)
              .items_center().text_size(FS.body).text_color(s === "blocked" ? "#fecaca" : s === "done" ? "#dbeafe" : t.muted)
              .hover((st) => st.bg(t.hover).text_color(t.foreground))
              .tooltip(`點一下輪流前往「${STATUS[s].label}」的同事（共 ${count(s)} 位）`)
              .on_click((_e, cx) => this.cycleStatus(s, list, P, cx))
              .child(div().w(6).h(6).rounded(3).bg(statusColor(t, s)).when(s === "blocked", (el) => el.loop("opacity", { from: 0.35, to: 1, period: 900 })))
              .child(`${STATUS[s].label} ${count(s)}`))))
        .when(!!next, (el) => el.child(h_flex().id("header-next").h(24).px(9).rounded(12).flex_none()
          .bg(next.status === "blocked" ? "#ef4444" : "#3b82f6").border(1).border_color("#ffffff44")
          .items_center().text_size(FS.body).font_semibold().text_color("#ffffff")
          .tooltip("前往下一位待處理同事（等最久的優先）")
          .hover((st) => st.opacity(0.9))
          .on_click((_e, cx) => { this.goTo(next.address, P, cx); if (!this.demoMode) run("agent.focus", { terminal: next.address }); })
          .child("前往 →"))))
      .child(this.meetingControl(t))
      .child(h_flex().id("office-history").h(24).px(9).items_center().rounded(12).bg(t.raised).border(1).border_color(t.border)
        .text_size(FS.body).text_color(t.foreground).tooltip("最近 30 筆傳話與派工紀錄")
        .hover((st) => st.bg(t.hover))
        .on_click(() => openOverlay({ mod: "office", kind: "dialog", width: 440, props: { talkHistory: true } }))
        .child("傳話紀錄"))
      .child(h_flex().id("office-settings").w(24).h(24).items_center().justify_center().rounded(12).bg(t.raised).border(1).border_color(t.border)
        .tooltip("設定")
        .hover((st) => st.bg(t.hover))
        .on_click(() => openOverlay({ mod: "office", kind: "popup", width: 304, height: 396, props: { settings: true } }))
        .child(svg("mods/workspace-chrome/settings.svg").size(13).text_color(t.muted)))
      .when(!!overlay, (el) => el.child(h_flex().id("office-close").w(24).h(24).items_center().justify_center().rounded(12).text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => closeOverlay(overlay))
        .child("✕")));
  }

  render() {
    if (props()?.talkHistory) return this.renderTalkHistory();
    if (props()?.rename) return this.renderRename();
    if (props()?.settings) return this.renderSettings();
    if (props()?.meetingMinutes) return this.renderMeetingMinutes();
    if (props()?.meetingSetup) return this.renderMeetingSetup();
    if (props()?.menu || props()?.seatMenu) return this.renderMenu();
    if (props()?.dispatch || props()?.startTask) return this.renderSend();
    if (props()?.confirm) return this.renderConfirm();
    const t = shellTheme(theme());
    const list = this.people();
    this.arrivals(list);
    const P = this.plan(list);
    const horizontal = this.isHorizontalDock();
    const isoFit = !horizontal && !this.showUsage && !this.showCourtyard && isIsoStyle(styleOf().id);
    const maxIsoH = this.panelH > 320 ? Math.max(180, Math.floor(this.panelH * 0.46)) : 320;
    const isoHeight = Math.min(maxIsoH, Math.round(Math.max(220, this.stageW) * ISO_H / ISO_W));
    const stage = h_flex().id("office-stage").w_full().justify_center().items_center().overflow_hidden()
      .when(isoFit, (el) => el.flex_none().h(isoHeight).border_t(1).border_b(1).border_color(t.border))
      .when(!isoFit, (el) => el.flex_1().min_h(0).px(10).pt(8))
      .on_size_change((size, cx) => {
        const w = Math.floor(size.width) - (isoFit ? 0 : 20);
        const h = isoFit ? Math.min(maxIsoH, Math.round(w * ISO_H / ISO_W)) : Math.floor(size.height) - 8;
        if (w > 40 && (w !== this.stageW || h !== this.stageH)) { this.stageW = w; this.stageH = h; cx.notify(); }
      })
      .child(this.showUsage
        ? div().size_full().rounded(8).overflow_hidden().border(1).border_color(t.border).bg(t.surface).child(this.usageBoard(t))
        : isoFit
          ? div().overflow_hidden().child(this.scene(list, t, P))
          : div().rounded(8).overflow_hidden().border(1).border_color(t.border)
              .child(this.showCourtyard ? this.courtyard(list, t, P) : this.scene(list, t, P)));
    const emptyState = v_flex().flex_none().p(16).gap(4).items_center().text_size(12).text_color(t.muted)
      .child("辦公室還沒有人上班")
      .child("在 Herdr 裡開一個 Claude Code 或 Codex，就會有人坐進來");
    const phase = phaseNow(this.demoHour ?? null);
    const useGlassBg = !!t.darkGlass && isIsoStyle(styleOf().id);
    // In top/bottom dock (wide, short strip), split side-by-side so the room keeps full height.
    const bgW = Math.max(220, this.panelW || 0, this.stageW || 380);
    const bgTopH = Math.max(194, Math.round(bgW * 180 / 400));
    const topZoneH = 38 + 96 + 14 + TABS_H; // header(38) + usageStrip(96+14) + officeTabs(36)
    const botStartY = topZoneH + (isoFit ? isoHeight : 0);
    const botNeedH = Math.max(460, (this.panelH || 960) - botStartY + 80);
    const bgBotW = Math.max(bgW, Math.round(botNeedH * 400 / 420));
    const bgBotH = Math.max(botNeedH, Math.round(bgBotW * 420 / 400));
    const view = v_flex().relative().size_full().overflow_hidden().bg(t.surface)
      .on_size_change((size, cx) => {
        const w = Math.floor(size.width), h = Math.floor(size.height);
        if ((w > 100 && w !== this.panelW) || (h > 100 && h !== this.panelH)) {
          if (w > 100) this.panelW = w;
          if (h > 100) this.panelH = h;
          cx.notify();
        }
      })
      // Real frosted-glass office continuation: edge-to-edge full coverage above & below the office so there are zero side/bottom gaps or dark bands.
      .when(useGlassBg && !horizontal, (el) => el
        .child(div().id("iso-glass-top").absolute().top(0).left(0).right(0).h(topZoneH + 8).overflow_hidden()
          .child(div().absolute().left(0).bottom(0).w(bgW).h(bgTopH)
            .child(image(`mods/office/img/iso/glass-top-${phase}.svg`).w(bgW).h(bgTopH))))
        .child(div().id("iso-glass-bottom").absolute().top(botStartY).left(0).right(0).bottom(0).overflow_hidden()
          .child(div().absolute().left(Math.round((bgW - bgBotW) / 2)).top(0).w(bgBotW).h(bgBotH)
            .child(image(`mods/office/img/iso/glass-bottom-${phase}.svg`).w(bgBotW).h(bgBotH)))))
      .when(useGlassBg && horizontal, (el) => el.child(div().id("iso-glass-bg").absolute().top(0).left(0).size_full().overflow_hidden()
        .child(image(`mods/office/img/iso/glass-bg-${phase}.svg`).w(Math.max(820, bgW + 400)).h(Math.max(1600, (this.panelH ?? 800) + 200)))))
      .child(this.header(list, t, P))
      .when(horizontal, (el) => el.child(h_flex().id("office-horizontal-body").flex_1().min_h(0).w_full().overflow_hidden()
        .child(v_flex().flex_1().min_w(0).h_full().pb(8)
          .child(this.officeTabs(list, P, t))
          .child(stage))
        .child(v_flex().w(360).flex_none().h_full().border_l(1).border_color(t.border)
          .child(this.usageStrip(t))
          .child(list.length > 0 ? this.roster(list, t, P, true) : emptyState))))
      .when(!horizontal, (el) => el
        .child(this.usageStrip(t))
        .child(this.officeTabs(list, P, t))
        .child(stage)
        .child(list.length > 0 ? this.roster(list, t, P, isoFit) : emptyState));
    this.scheduleTick();
    return view;
  }
}

Object.assign(Office.prototype, overlays, usageView, courtyardView);
