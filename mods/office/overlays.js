import { div, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, knownAgents, theme, run, props, openOverlay, closeOverlay, exec, appHome, setShared, readTextFile, notify, layout as currentLayout, window as herdrWindow } from "herdr";
import * as fs from "fs/promises";
import { MEET_SEATS, toolOf, paletteOf, task, menuItems, DISPATCH_TITLE, STYLES, DOCKS, detectPanelDock, repositionPanelLayout, openFileCommand, agoText, parseTalkHistory } from "./logic.js";

import { statusColor, LAYOUTS, DAYNIGHT, styleOf, layoutOf, daynightOf, spaceById, startAgent, logTalk, dialogButton, openDesktop, runHc, nodeBin } from "./view-support.js";

// Mounted on Office.prototype; `this` remains the GPUI View instance.
export const overlays = {
  initTalkHistory(cx) {
    this.history = [];
    this.historyLoading = true;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async (cx) => {
      try { this.history = parseTalkHistory(await readTextFile(`${appHome()}/data/office/talk.jsonl`)); }
      catch { this.historyError = "讀不到對話紀錄"; }
      this.historyLoading = false;
      cx.notify();
    });
  },

  renderTalkHistory() {
    const t = theme(), p = props(), names = this.names();
    const label = (address) => address === "you" ? "你" : names[address] || address || "未知";
    return v_flex().id("office-talk-history").track_focus(this.handle).w_full().p(16).gap(10).bg(t.popover)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().text_size(14).font_semibold().text_color(t.foreground).child("對話紀錄 · 最近 30 筆"))
        .child(dialogButton(t, "history-close", "關閉", false, () => closeOverlay(p.overlay))))
      .child(v_flex().id("talk-history-list").max_h(420).overflow_y_scrollbar().gap(6)
        .when(this.historyLoading || !!this.historyError || !this.history?.length, (el) => el.child(div().p(8).text_size(12).text_color(t.dim)
          .child(this.historyLoading ? "讀取中…" : this.historyError || "還沒有對話紀錄")))
        .children((this.history ?? []).map((entry, i) => v_flex().id(`talk-entry-${i}`).p(10).gap(5).rounded(6).bg(t.raised)
          .hover((el) => el.bg(t.hover))
          .on_click(() => {
            const target = [entry.to, entry.from].find((address) => agents().some((a) => a.address === address));
            if (!target) return notify({ title: "無法前往", body: "這則對話的 Agent 已經收工了", level: "info" });
            run("agent.focus", { terminal: target });
            closeOverlay(p.overlay);
          })
          .child(div().text_size(11).text_color(t.muted).child(`${label(entry.from)} → ${label(entry.to)} · ${agoText(entry.at, Date.now())}`))
          .child(div().text_size(12).text_color(t.foreground).child(entry.text)))));
  },

  menu(a) {
    openOverlay({
      mod: "office", kind: "popup", width: 190,
      props: { menu: a.address, status: a.status, pinned: !!a.pinned, name: this.names()[a.address] ?? "", task: task(a) || a.space_name, demo: !!this.demo },
    });
  },

  internMenu(x) {
    openOverlay({ mod: "office", kind: "popup", width: 190, props: { menu: x.id, intern: true, status: x.status, name: "", task: x.text, demo: !!this.demo } });
  },

  seatMenu(seat) {
    openOverlay({ mod: "office", kind: "popup", width: 210, props: { seatMenu: true, seat, demo: !!this.demo } });
  },

  initMenu(cx) {
    this.at = 0;
    this.known = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props();
    if (p.seatMenu) cx.spawn(async (cx) => {
      const s = spaceById(p.seat.space);
      try { this.known = (await knownAgents({ on: s?.machine ?? null })).filter((k) => k.installed); } catch { this.known = []; }
      cx.notify();
    });
  },

  menuList() {
    const p = props();
    if (p.seatMenu) return [
      ...(this.known ?? []).map((k) => ({ id: "start", label: `開 ${k.name}`, prog: k })),
      { id: "startTask", label: "帶著任務開…" },
    ];
    return menuItems(p);
  },

  choose(i) {
    const p = props();
    const it = this.menuList()[i];
    if (!it) return;
    closeOverlay(p.overlay);
    const terminal = p.menu, who = p.name || p.task || terminal;
    const dialog = (width, extra) => openOverlay({ mod: "office", kind: "dialog", width, props: extra });
    if (it.id === "focus") run("agent.focus", { terminal });
    else if (it.id === "peek") run("terminal.peek", { terminal });
    else if (it.id === "pin") run("terminal.pin", { terminal, pinned: !p.pinned });
    else if (it.id === "rename") dialog(340, { rename: terminal, value: p.name ?? "", task: p.task });
    else if (it.id === "dispatch") dialog(420, { dispatch: terminal, status: p.status, who, demo: p.demo });
    else if (it.id === "interrupt" || it.id === "kill") dialog(380, { confirm: it.id, terminal, who, demo: p.demo });
    else if (it.id === "start") startAgent({ ...p.seat, prog: it.prog, demo: p.demo });
    else if (it.id === "startTask") dialog(420, { startTask: true, seat: p.seat, demo: p.demo });
  },

  renderMenu() {
    const t = theme();
    const p = props();
    const list = this.menuList();
    const head = p.seatMenu ? `在 ${p.seat.name} 開新的 Agent` : p.name || p.task;
    return v_flex().id("office-menu").track_focus(this.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at);
        else if (e.key === "escape") closeOverlay(p.overlay);
        else return;
        cx.notify();
      })
      .when(!!head, (el) => el.child(div().px(8).pt(3).pb(5).text_size(11).text_color(t.dim).truncate().child(head)))
      .when(p.seatMenu && this.known === null, (el) => el.child(div().px(8).h(28).flex().items_center().text_color(t.dim).child("找可以開的 Agent…")))
      .when(p.seatMenu && this.known?.length === 0, (el) => el.child(div().px(8).h(28).flex().items_center().text_color(t.dim).child("沒有偵測到已安裝的 Agent")))
      .children(list.map((it, i) => v_flex()
        .when(it.danger && !list[i - 1]?.danger, (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
        .child(h_flex().id(`om-${i}`).h(30).px(8).rounded(7).items_center()
          .text_color(it.danger ? t.blocked : t.foreground)
          .when(i === this.at, (el) => el.bg(t.selected))
          .hover((st) => st.bg(t.hover))
          .on_click(() => this.choose(i))
          .child(it.label))));
  },

  initSend(cx) {
    const p = props();
    this.error = null;
    this.input = InputState.new({ value: "", placeholder: p.startTask ? "例如：幫我看一下登入的 bug" : "要交代的事，按 Enter 送出" });
    this.input.on("submit", (_e, cx) => this.send(cx));
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    this.handle = cx.focus_handle();
  },

  send(cx) {
    const p = props();
    const text = (this.input.value() ?? "").trim();
    if (!text) { this.error = p.startTask ? "先寫下第一件要做的事" : "先寫下要交代的事"; return cx.notify(); }
    if (p.demo) { this.error = "預覽模式裡的同事是假的，不會真的送出"; return cx.notify(); }
    closeOverlay(p.overlay);
    if (p.startTask) return startAgent({ ...p.seat, task: text });
    cx.spawn(async () => {
      try {
        const r = await runHc(["send", p.dispatch, text]);
        if (r.code !== 0) throw new Error(r.stderr || r.stdout || `hc send 結束碼 ${r.code}`);
        await logTalk({ at: Date.now(), from: "you", to: p.dispatch, text: text.slice(0, 120) });
        // Large pastes in Codex/Claude/agy TUIs can fold into `[Pasted Content ...]` and swallow
        // the immediate Enter of `hc send`; nudge Enter once if an idle/done agent stays resting.
        if (p.status !== "working") {
          for (let k = 0; k < 3; k++) {
            await new Promise((ok) => setTimeout(ok, 450));
            const cur = agents().find((a) => a.address === p.dispatch);
            if (!cur || (cur.status !== "idle" && cur.status !== "done")) break;
            let pasted = false;
            try { pasted = /\[Pasted (?:Content|text)\b/i.test(((await runHc(["read", p.dispatch])).stdout ?? "").split("\n").slice(-15).join("\n")); } catch { /* ignore */ }
            if (pasted || k === 0) await runHc(["keys", p.dispatch, "enter"]);
            if (!pasted) break;
          }
        }
      } catch (e) {
        notify({ title: "沒送出去", body: String(e?.message ?? e).slice(0, 200), level: "error" });
      }
    });
  },

  renderSend() {
    const t = theme();
    const p = props();
    const title = p.startTask ? `在 ${p.seat.name} 開新的 Agent` : `${DISPATCH_TITLE[p.status] ?? "派工"}給「${p.who}」`;
    const hint = p.startTask
      ? "會開一個新分頁跑你最常用的 Agent，這句話是它收到的第一則訊息。它會走進來坐到你點的位子。"
      : p.status === "working"
        ? "它正在工作，這句話會排進它的輸入框，等它看到再處理。"
        : "這句話會貼進它的輸入框並按下 Enter。";
    return v_flex().id("office-send").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().p(18).gap(10).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(14).font_semibold().truncate().child(title))
      .child(div().text_size(11.5).text_color(t.dim).child(hint))
      .child(Input.new(this.input).w_full())
      .when(!!this.error, (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(dialogButton(t, "send-cancel", "取消", false, () => closeOverlay(p.overlay)))
        .child(dialogButton(t, "send-ok", p.startTask ? "開始" : "送出", true, (_e, cx) => this.send(cx))));
  },

  initConfirm(cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.error = null;
  },

  confirmed(cx) {
    const p = props();
    if (p.demo) { this.error = "預覽模式裡的同事是假的，不會真的停下來"; return cx.notify(); }
    closeOverlay(p.overlay);
    if (p.confirm === "kill") return run("terminal.kill", { terminal: p.terminal });
    cx.spawn(async () => {
      try {
        const r = await runHc(["interrupt", p.terminal]);
        if (r.code !== 0) throw new Error(r.stderr || r.stdout || `hc interrupt 結束碼 ${r.code}`);
      } catch (e) {
        notify({ title: "沒喊停成功", body: String(e?.message ?? e).slice(0, 200), level: "error" });
      }
    });
  },

  renderConfirm() {
    const t = theme();
    const p = props();
    const kill = p.confirm === "kill";
    return v_flex().id("office-confirm").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") this.confirmed(cx);
        else if (e.key === "escape") closeOverlay(p.overlay);
        else return;
        cx.stop_propagation();
      })
      .w_full().p(18).gap(10).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(14).font_semibold().truncate().child(kill ? `讓「${p.who}」收工？` : `叫「${p.who}」停下來？`))
      .child(div().text_size(11.5).text_color(t.muted).child(kill
        ? "會結束它的終端機和它開的子代理，正在做的事會中斷，沒辦法復原。"
        : "會在它的終端機按下停止鍵，手上這一步會中斷。之後可以再派工叫它繼續。"))
      .when(!!this.error, (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(dialogButton(t, "confirm-no", "取消", false, () => closeOverlay(p.overlay)))
        .child(dialogButton(t, "confirm-yes", kill ? "收工" : "喊停", true, (_e, cx) => this.confirmed(cx), t.blocked)));
  },

  initMeetingSetup(cx) {
    this.topic = InputState.new({ value: "", placeholder: "例如：這個專案下一步該先做什麼？" });
    this.topic.focus();
    cx.timer.after(300, () => this.topic.focus());
    this.picked = new Set(this.people().filter((a) => a.status !== "blocked" && a.status !== "tired").map((a) => a.address));
    this.rounds = 2;
    this.error = null;
    this.handle = cx.focus_handle();
  },

  startMeeting(cx) {
    const p = props();
    const topic = (this.topic.value() ?? "").trim();
    const list = agents().filter((a) => this.picked.has(a.address));
    if (!topic) { this.error = "請先寫下會議題目"; return cx.notify(); }
    if (list.length < 2) { this.error = "至少要選兩位參加"; return cx.notify(); }
    if (list.length > MEET_SEATS.length) { this.error = `會議室最多 ${MEET_SEATS.length} 位`; return cx.notify(); }
    const names = this.names();
    const d = new Date(), pad = (n) => String(n).padStart(2, "0");
    const id = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const req = { id, topic, rounds: this.rounds, participants: list.map((a) => ({ address: a.address, name: names[a.address] ?? null, tool: toolOf(a) })) };
    cx.spawn(async () => {
      const dir = `${appHome()}/data/office/requests`;
      try {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(`${dir}/${id}.json`, JSON.stringify(req));
        await runHc(["run", "--bg", "--name", `office-meeting-${id}`, await nodeBin(), `${appHome()}/mods/office/meeting.mjs`, `${dir}/${id}.json`], { timeout: 20000 });
      } catch (e) {
        notify({ title: "會議沒開成", body: String(e?.message ?? e).slice(0, 200), level: "error" });
      }
    });
    closeOverlay(p.overlay);
  },

  stopMeeting() {
    const m = this.meeting;
    if (!m) return;
    const base = `${appHome()}/data/office`;
    this.meeting = { ...m, status: "cancelled", speaker: null, updated_at: Date.now() };
    fs.writeFile(`${base}/cancel-${m.id}`, "cancel").catch(() => {});
    fs.writeFile(`${base}/meeting.json`, JSON.stringify(this.meeting)).catch(() => {});
    if (m.runner) runHc(["kill", m.runner]).catch(() => {});
  },

  openMinutes() {
    if (!this.meeting) return;
    openOverlay({ mod: "office", kind: "dialog", width: 480, props: { meetingMinutes: this.meeting, demo: !!this.demo } });
  },

  initMeetingMinutes(cx) {
    this.handle = cx.focus_handle(); this.handle.focus();
    this.minutes = props().meetingMinutes;
    this.selectedActions = new Set((this.minutes.actions ?? []).map((_, i) => i));
    this.minutesResult = ''; this.minutesBusy = false;
  },

  dispatchMinutes(cx) {
    if (this.minutesBusy || props().demo) return;
    const selected = [...this.selectedActions];
    this.minutesBusy = true; cx.notify();
    cx.spawn(async (cx) => {
      const errors = [];
      for (const i of selected) {
        const a = this.minutes.actions[i];
        try {
          if (!a || !this.minutes.participants.includes(a.address) || typeof a.task !== 'string' || !a.task.trim() || a.task.length > 3000) throw new Error('待辦格式錯誤');
          if (!agents().some((x) => x.address === a.address)) throw new Error('Agent 已離開');
          const beforeResult = await runHc(['get', a.address, '--json']);
          const before = JSON.parse(beforeResult.stdout);
          const status = before.status?.state ?? before.status;
          if (before.state !== 'live' || ['blocked', 'error'].includes(status)) throw new Error('Agent 無法接收派工');
          const result = await runHc(['send', a.address, a.task]);
          if (result.code !== 0) throw new Error(result.stderr || '派工失敗');
          if (['idle', 'done'].includes(status)) {
            await new Promise((ok) => setTimeout(ok, 500));
            const after = JSON.parse((await runHc(['get', a.address, '--json'])).stdout);
            if (['idle', 'done'].includes(after.status?.state ?? after.status) && (after.turn ?? 0) <= (before.turn ?? 0)) await runHc(['keys', a.address, 'enter']);
          }
          await logTalk({ at: Date.now(), from: 'you', to: a.address, text: a.task.slice(0, 120) });
          this.selectedActions.delete(i);
        } catch (e) { errors.push(`${a?.address ?? i}：${e.message}`); }
      }
      this.minutesResult = errors.length ? errors.join('\n') : '所選待辦已派送';
      this.minutesBusy = false; cx.notify();
    });
  },

  renderMeetingMinutes() {
    const t = theme(), p = props(), m = this.minutes;
    return v_flex().id('meeting-minutes').track_focus(this.handle).w_full().p(16).gap(10).bg(t.popover)
      .on_key_down((e) => { if (e.key === 'escape') closeOverlay(p.overlay); })
      .child(div().text_size(14).text_color(t.foreground).child(`會議紀錄：${m.topic}`))
      .child(v_flex().id('minutes-content').max_h(380).overflow_y_scrollbar().gap(8)
        .child(div().text_size(12).text_color(t.foreground).child(m.summary || '尚無結論摘要'))
        .children((m.actions ?? []).map((a, i) => div().id(`minutes-action-${i}`).p(8).rounded(5).bg(t.raised).text_size(12).text_color(t.foreground)
          .on_click((_e, cx) => { if (this.minutesBusy) return; if (this.selectedActions.has(i)) this.selectedActions.delete(i); else this.selectedActions.add(i); cx.notify(); })
          .child(`${this.selectedActions.has(i) ? '☑' : '☐'} ${a.address}：${a.task}`))))
      .child(div().text_size(11).text_color(t.dim).child(this.minutesResult))
      .child(h_flex().gap(8)
        .child(dialogButton(t, 'minutes-dispatch', this.minutesBusy ? '派送中…' : '一鍵派工', true, (_e, cx) => this.dispatchMinutes(cx)))
        .child(dialogButton(t, 'minutes-file', '打開完整紀錄檔', false, () => this.openMinutesFile(m)))
        .child(dialogButton(t, 'minutes-close', '關閉', false, () => closeOverlay(p.overlay))));
  },

  openMinutesFile(m) {
    if (!m?.dir) return;
    const [cmd, args] = openFileCommand(herdrWindow().platform, m.dir, "transcript.md");
    exec(cmd, args).catch((e) => notify({ title: "打不開會議紀錄", body: `${m.dir}：${String(e?.message ?? e).slice(0, 160)}`, level: "error" }));
  },

  renderMeetingSetup() {
    const t = theme();
    const p = props();
    const names = this.names();
    const list = this.people();
    const button = (id, text, primary, action) => h_flex().id(id).h(30).px(14).items_center().rounded(7)
      .border(1).border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).hover((st) => st.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("office-meeting-setup").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().p(18).gap(10).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(14).font_semibold().child("開會"))
      .child(div().text_size(11.5).text_color(t.dim).child("參加的 Agent 會走進會議室，輪流發言、回應彼此，最後由一位整理結論。"))
      .child(div().pt(4).text_size(11.5).text_color(t.dim).child("題目"))
      .child(Input.new(this.topic).w_full())
      .child(div().pt(4).text_size(11.5).text_color(t.dim).child("誰參加"))
      .child(v_flex().gap(2).children(list.map((a) => {
        const on = this.picked.has(a.address), busy = a.status === "blocked" || a.status === "tired";
        return h_flex().id(`pick-${a.address}`).h(28).px(6).gap(8).items_center().rounded(6)
          .hover((el) => el.bg(t.hover))
          .on_click((_e, cx) => { if (on) this.picked.delete(a.address); else this.picked.add(a.address); cx.notify(); })
          .child(div().w(14).h(14).rounded(3).border(1).border_color(on ? t.accent : t.input).bg(on ? t.accent : t.raised)
            .flex().items_center().justify_center().text_size(10).text_color(t.accent_foreground).child(on ? "✓" : ""))
          .child(image(`mods/office/img/head-${paletteOf(a.address)}.svg`).w(16).h(14).flex_none())
          .child(div().flex_1().min_w(0).truncate().text_size(12)
            .child(`${names[a.address] ? names[a.address] + " · " : ""}${toolOf(a)} · ${task(a) || a.space_name}`))
          .when(busy, (el) => el.child(div().text_size(10.5).text_color(statusColor(t, a.status))
            .child(a.status === "tired" ? "沒精神中" : "等你回覆中")));
      })))
      .child(h_flex().pt(4).gap(8).items_center()
        .child(div().text_size(11.5).text_color(t.dim).child("發言幾輪"))
        .children([1, 2, 3].map((n) => h_flex().id(`rounds-${n}`).w(30).h(24).rounded(6).justify_center().items_center().text_size(12)
          .border(1).border_color(n === this.rounds ? t.accent : t.input).bg(n === this.rounds ? t.selected : t.raised)
          .on_click((_e, cx) => { this.rounds = n; cx.notify(); })
          .child(String(n)))))
      .when(!!this.error, (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(h_flex().pt(6).gap(8).justify_end()
        .child(button("meeting-cancel", "取消", false, () => closeOverlay(p.overlay)))
        .child(button("meeting-start", "開始開會", true, (_e, cx) => this.startMeeting(cx))));
  },

  rename(a) {
    openOverlay({ mod: "office", kind: "dialog", width: 340, props: { rename: a.address, value: this.names()[a.address] ?? "", task: task(a) || a.space_name } });
  },

  initRename(cx) {
    const p = props();
    this.input = InputState.new({ value: p.value ?? "", placeholder: "例如：小明" });
    if (p.value) this.input.set_selected_range({ start: 0, end: p.value.length });
    this.input.on("submit", (_e, cx) => this.saveName(cx));
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    this.handle = cx.focus_handle();
  },

  saveName(cx) {
    const p = props();
    const name = (this.input.value() ?? "").trim().slice(0, 20);
    cx.spawn(async () => { try { await runHc(["label", p.rename, `office.name=${name}`]); } catch { /* nothing to undo */ } });
    closeOverlay(p.overlay);
  },

  renderRename() {
    const t = theme();
    const p = props();
    const button = (id, text, primary, action) => h_flex().id(id).h(30).px(14).items_center().rounded(7)
      .border(1).border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).hover((s) => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("office-rename").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().p(18).gap(10).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(14).font_semibold().child("幫這位同事取名字"))
      .child(div().text_size(11.5).text_color(t.dim).truncate().child(p.task))
      .child(Input.new(this.input).w_full())
      .child(div().text_size(11).text_color(t.dim).child("留空就會拿掉名字。名字跟著這個終端機，關掉就不見。"))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("rename-cancel", "取消", false, () => closeOverlay(p.overlay)))
        .child(button("rename-save", "儲存", true, (_e, cx) => this.saveName(cx))));
  },

  renderSettings() {
    const t = theme();
    const row = (title, items, current, key) => v_flex().gap(6)
      .child(div().text_size(11).text_color(t.dim).child(title))
      .child(h_flex().gap(4).p(3).rounded(8).bg(t.raised)
        .children(items.map((it) => h_flex().id(`${key}-${it.id}`).flex_1().h(26).rounded(6).justify_center().items_center()
          .text_size(12).text_color(it.id === current ? t.foreground : t.muted)
          .when(it.id === current, (el) => el.bg(t.popover).border(1).border_color(t.border))
          .when(it.id !== current, (el) => el.hover((st) => st.text_color(t.foreground)))
          .on_click(() => setShared(key, it.id))
          .child(it.label))));
    // The floating window stays inside Herdr; the desktop window can go on another screen.
    const windowButton = (id, text, action) => h_flex().id(id).h(28).px(10).rounded(8).justify_center().items_center()
      .bg(t.raised).border(1).border_color(t.border).text_size(12).text_color(t.foreground)
      .hover((st) => st.bg(t.hover))
      .on_click(() => {
        action();
        if (props()?.overlay) closeOverlay(props().overlay);
      })
      .child(text);
    const dockTree = typeof currentLayout === "function" ? currentLayout() : null;
    const currentDock = detectPanelDock(dockTree);
    const moveDock = (dock) => {
      try {
        const tree = typeof currentLayout === "function" ? currentLayout() : null;
        const next = repositionPanelLayout(tree, dock);
        if (!next) return notify({ title: "無法調整位置", body: "目前的版面不支援移動面板，請使用個人版面（如 office 或 spectra-workspace）", level: "info" });
        setShared("office.dock", dock);
        run("layout.set", { layout: next });
        run("layout.resize", { id: "panel", px: dock === "top" || dock === "bottom" ? 360 : 400 });
      } catch (e) {
        notify({ title: "無法調整位置", body: String(e?.message ?? e), level: "error" });
      }
    };
    const dockRow = v_flex().gap(6)
      .child(div().text_size(11).text_color(t.dim).child("面板位置（上下左右）"))
      .child(h_flex().gap(4).p(3).rounded(8).bg(t.raised)
        .children(DOCKS.map((it) => h_flex().id(`office-dock-${it.id}`).flex_1().h(26).rounded(6).justify_center().items_center()
          .text_size(12).text_color(it.id === currentDock ? t.foreground : t.muted)
          .when(it.id === currentDock, (el) => el.bg(t.popover).border(1).border_color(t.border))
          .when(it.id !== currentDock, (el) => el.hover((st) => st.text_color(t.foreground)))
          .on_click(() => moveDock(it.id))
          .child(it.label))));
    return v_flex().size_full().p(12).gap(12).bg(t.popover)
      .child(row("風格", STYLES, styleOf().id, "office.style"))
      .child(row("佈局", LAYOUTS, layoutOf().id, "office.layout"))
      .child(row("日夜", DAYNIGHT, daynightOf().id, "office.daynight"))
      .child(dockRow)
      .child(v_flex().gap(6)
        .child(div().text_size(11).text_color(t.dim).child("視窗"))
        .child(windowButton("office-popout", "以浮動視窗開啟（在 Herdr 裡）", () => run("mod.open", { name: "office" })))
        .child(windowButton("office-desktop", "開成桌面視窗（可拖到其他螢幕）", () => openDesktop())));
  }
};
