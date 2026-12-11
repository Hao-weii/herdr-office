import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

import { quotaPacing, windowName, tokens, resetsIn } from "./logic.js";

const FS = { cap: 10, body: 11.5, row: 12.5, head: 14 };
const displayWindowLabel = (label) => String(label ?? "")
  .replace(/^Gem\b/, "Gemini")
  .replace(/^3P\b/, "外模");

// Mounted on Office.prototype; `this` remains the GPUI View instance.
export const usageView = {
  gauge(id, label, used, resetsAt, t, minutes) {
    const u = resetsAt && resetsAt * 1000 <= Date.now() ? 0 : used;
    const rest = Math.max(0, Math.min(100, 100 - Math.round(u)));
    const color = rest <= 15 ? t.blocked : rest <= 40 ? t.working : rest < 70 ? (t.mid ?? "#cbd5e1") : "#4ade80";
    const numColor = rest <= 15 ? t.blocked : rest <= 40 ? "#fbbf24" : t.foreground;
    const trackColor = t.ringTrack ?? t.raised;
    const warning = quotaPacing({ used: u, minutes, resetsAt });
    const fullName = /^3P\b/.test(label) ? label.replace(/^3P/, "Claude / GPT") : /^Gem\b/.test(label) ? label.replace(/^Gem/, "Gemini") : label;
    const tip = `${fullName}：剩餘 ${rest}%（已用 ${Math.round(u)}%）${warning ? ` · ⚡ ${warning}` : ""}${resetsAt ? ` · ${resetsIn(resetsAt)}` : ""}`;
    const narrow = (this.stageW ?? 380) < 400;
    const D = narrow ? 29 : 34;
    const arc = svg(`mods/office/img/ring-${rest}.svg`).size(D).text_color(color);
    return v_flex().id(id).gap(2).items_center().flex_none().tooltip(tip)
      .child(div().relative().w(D).h(D).rounded(Math.round(D / 2)).bg("#0f172a5c")
        .child(div().absolute().top(0).left(0).child(svg("mods/office/img/ring-track.svg").size(D).text_color(trackColor)))
        .child(div().absolute().top(0).left(0)
          .when(rest <= 40, (el) => el.loop("opacity", { from: 0.65, to: 1, period: rest <= 15 ? 900 : 1500 }))
          .child(arc))
        .child(div().absolute().top(0).left(0).w(D).h(D).flex().items_center().justify_center()
          .text_size(narrow ? 9 : FS.cap).font_semibold().text_color(numColor).child(`${rest}%`)))
      .child(div().text_size(narrow ? 9 : FS.cap).text_color(warning ? "#fbbf24" : t.muted).whitespace_nowrap().child(displayWindowLabel(label)));
  },

  provider(key, icon, tint, name, gauges, tip, t) {
    const narrow = (this.stageW ?? 380) < 400;
    return v_flex().id(`quota-${key}`).gap(3).flex_none()
      .when(!!tip, (el) => el.tooltip(tip))
      .child(h_flex().gap(4).items_center()
        .child(tint ? svg(icon).size(12).flex_none().text_color(tint) : image(icon).w(12).h(12).flex_none())
        .child(div().text_size(narrow ? 11 : FS.body).font_semibold().text_color(t.foreground).whitespace_nowrap().child(name)))
      .child(h_flex().gap(narrow ? 3 : 5).children(gauges));
  },

  counter(id, value, label, tip, t) {
    const narrow = (this.stageW ?? 380) < 400;
    const D = narrow ? 29 : 34;
    const trackColor = t.ringTrack ?? t.raised;
    return v_flex().id(id).gap(2).items_center().flex_none().when(!!tip, (el) => el.tooltip(tip))
      .child(div().relative().w(D).h(D).rounded(Math.round(D / 2)).bg("#0f172a5c")
        .child(div().absolute().top(0).left(0).child(svg("mods/office/img/ring-track.svg").size(D).text_color(trackColor)))
        .child(div().absolute().top(0).left(0).w(D).h(D).flex().items_center().justify_center()
          .text_size(narrow ? 9 : FS.cap).font_semibold().text_color(t.muted).child(String(value))))
      .child(div().text_size(narrow ? 9 : FS.cap).text_color(t.muted).whitespace_nowrap().child(label));
  },

  usageStrip(t) {
    const u = this.usage;
    const list = u?.providers ?? [];
    const narrow = (this.stageW ?? 380) < 400;
    const groups = list.map((p) => {
      const planLabel = p.plan ? `${p.plan[0].toUpperCase()}${p.plan.slice(1)}` : "";
      const tip = [planLabel ? `${p.name} · ${planLabel}` : "", p.detail?.replace(/(\d{4,})/g, (n) => tokens(Number(n)))].filter(Boolean).join(" — ") || null;
      const counters = p.counts?.length ? p.counts : p.count ? [p.count] : [];
      const figures = p.windows?.length
        ? p.windows.map((w, i) => this.gauge(`${p.id}-${i}`, w.label ?? windowName(w.minutes), w.used, w.resets_at, t, w.minutes))
        : counters.length
          ? counters.map((c, i) => this.counter(`${p.id}-count-${i}`, c.value, c.label, tip, t))
          : [div().h(36).flex().items_center().text_size(11).text_color(t.dim).child("沒有額度資料")];
      return this.provider(p.id, p.icon, p.tint, p.name, figures, p.windows?.length ? tip : null, t);
    });
    const caption = h_flex().w_full().h(14).px(8).pt(3).justify_end().items_center().flex_none()
      .child(div().text_size(9.5).text_color(t.dim).child("剩餘額度"));
    const scroll = h_flex().id("office-usage-scroll").w_full().flex_1().px(8).pb(5).gap(narrow ? 5 : 6).items_center().overflow_x_scrollbar();
    const box = v_flex().id("office-usage").relative().flex_none().h(96).mx(10).mt(8).mb(6)
      .rounded(10).bg(t.glassCard ?? t.background).border(1).border_color(t.glassBorder ?? t.border).shadow_lg().overflow_hidden()
      .when(!!t.glassHi, (el) => el.child(div().absolute().top(0).left(0).right(0).h(1).bg(t.glassHi)))
      .child(caption);
    if (!u) return box.child(scroll.child(div().h(48).flex().items_center().text_size(11.5).text_color(t.muted).child("讀取用量中…")));
    if (!groups.length) return box.child(scroll.child(div().h(48).flex().items_center().text_size(11).text_color(t.muted).child("最近一週沒有偵測到 Claude Code、Codex 或 agy 的使用紀錄")));
    return box.child(scroll.children(groups.flatMap((g, i) => (i ? [div().w(1).h(54).bg(t.glassSep ?? t.border), g] : [g]))));
  },

  usageBarRow(id, label, used, resetsAt, minutes, accent, t) {
    const u = resetsAt && resetsAt * 1000 <= Date.now() ? 0 : Math.max(0, Math.min(100, Math.round(used)));
    const barColor = u >= 85 ? t.blocked : u >= 60 ? t.working : accent;
    const warning = quotaPacing({ used: u, minutes, resetsAt });
    const resetLabel = resetsAt ? resetsIn(resetsAt) : "尚無重置時間";
    return v_flex().id(id).w_full().gap(4)
      .child(h_flex().w_full().justify_between().items_center()
        .child(div().text_size(FS.body).text_color(t.foreground).child(`${warning ? "⚡ " : ""}${displayWindowLabel(label)}`))
        .child(div().text_size(FS.body).font_semibold().text_color(barColor).child(`剩 ${100 - u}% · ${u}% 已用`)))
      .child(h_flex().w_full().h(6).rounded(3).overflow_hidden().bg(t.raised)
        .when(u > 0, (el) => el.child(div().h(6).rounded(3).bg(barColor).flex_grow(u)))
        .when(u < 100, (el) => el.child(div().h(6).flex_grow(100 - u))))
      .child(h_flex().w_full().justify_between().items_center()
        .child(div().text_size(9.5).text_color(t.dim).child(warning || ""))
        .child(div().text_size(9.5).text_color(t.muted).child(resetLabel)));
  },

  usageBoard(t) {
    const u = this.usage;
    const wrap = v_flex().id("office-usage-board").size_full().p(10).gap(10).overflow_y_scrollbar();
    if (!u) return wrap.child(div().p(16).text_size(11.5).text_color(t.dim).child("讀取用量中…"));

    const ACCENTS = { claude: "#d97757", codex: "#38bdf8", agy: "#638cff" };
    const providers = u.providers ?? [];
    for (const p of providers) {
      const accent = ACCENTS[p.id] ?? t.accent;
      const plan = p.plan ? ` · ${p.plan[0].toUpperCase()}${p.plan.slice(1)}` : "";
      const rows = (p.windows ?? []).length
        ? p.windows.map((w, i) => this.usageBarRow(`ub-${p.id}-${i}`, w.label ?? windowName(w.minutes), w.used, w.resets_at, w.minutes, accent, t))
        : [div().text_size(11).text_color(t.dim).child("目前沒有額度視窗資料")];
      wrap.child(
        h_flex().id(`ub-card-${p.id}`).w_full().flex_none().items_stretch().rounded(10).overflow_hidden().bg(t.background).border(1).border_color(t.border)
          .child(div().w(4).flex_none().bg(accent))
          .child(v_flex().flex_1().min_w(0).p(10).gap(8)
            .child(h_flex().gap(6).items_center()
              .child(p.tint ? svg(p.icon).size(14).flex_none().text_color(p.tint) : image(p.icon).w(14).h(14).flex_none())
              .child(div().text_size(12.5).font_semibold().text_color(t.foreground).truncate().child(`${p.name}${plan}`)))
            .children(rows))
      );
    }

    const toolItems = u.toolUsage?.today ?? [];
    const totalToolTok = u.toolUsage?.totalToday ?? 0;
    const toolRows = toolItems.length
      ? toolItems.map((item, idx) => {
          const share = totalToolTok > 0 ? Math.round((item.tokens / totalToolTok) * 100) : 0;
          const pct = Math.max(4, share);
          const color = ACCENTS[item.id] ?? t.accent;
          return v_flex().id(`ub-tool-${idx}`).w_full().gap(3)
            .child(h_flex().w_full().justify_between().items_center().gap(8)
              .child(h_flex().gap(6).items_center().min_w(0).flex_1()
                .child(div().w(8).h(8).rounded(4).bg(color).flex_none())
                .child(div().text_size(11).text_color(t.foreground).truncate().child(item.name))
                .child(div().text_size(10).text_color(t.dim).flex_none().child(`${share}%`)))
              .child(div().text_size(11).font_semibold().text_color(color).flex_none().child(`${tokens(item.tokens)} tok`)))
            .child(h_flex().w_full().h(5).rounded(3).overflow_hidden().bg(t.raised)
              .child(div().h(5).rounded(3).bg(color).flex_grow(pct))
              .when(pct < 100, (el) => el.child(div().h(5).flex_grow(100 - pct))));
        })
      : [div().text_size(11).text_color(t.dim).child("今天尚未偵測到工具 Token 消耗紀錄")];

    wrap.child(
      h_flex().id("ub-card-tools").w_full().flex_none().items_stretch().rounded(10).overflow_hidden().bg(t.background).border(1).border_color(t.border)
        .child(div().w(4).flex_none().bg("#a855f7"))
        .child(v_flex().flex_1().min_w(0).p(10).gap(8)
          .child(h_flex().w_full().justify_between().items_center()
            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child("今日工具用量"))
            .when(totalToolTok > 0, (el) => el.child(div().text_size(10.5).text_color(t.muted).child(`合計 ${tokens(totalToolTok)}`))))
          .children(toolRows))
    );

    const projects = u.projectUsage?.today ?? [];
    const maxTok = projects[0]?.tokens || 1;
    const totalTok = u.projectUsage?.totalToday ?? 0;
    const projRows = projects.length
      ? projects.map((proj, idx) => {
          const pct = Math.max(4, Math.round((proj.tokens / maxTok) * 100));
          return v_flex().id(`ub-proj-${idx}`).w_full().gap(3)
            .child(h_flex().w_full().justify_between().items_center().gap(8)
              .child(h_flex().gap(6).items_center().min_w(0).flex_1()
                .child(div().w(16).h(16).rounded(8).bg(t.raised).flex().items_center().justify_center().text_size(9.5).text_color(t.muted).child(String(idx + 1)))
                .child(div().text_size(11).text_color(t.foreground).truncate().child(proj.name)))
              .child(div().text_size(11).font_semibold().text_color("#4ade80").flex_none().child(`${tokens(proj.tokens)} tok`)))
            .child(h_flex().w_full().h(4).rounded(2).overflow_hidden().bg(t.raised)
              .child(div().h(4).rounded(2).bg("#22c55e").flex_grow(pct))
              .when(pct < 100, (el) => el.child(div().h(4).flex_grow(100 - pct))));
        })
      : [div().text_size(11).text_color(t.dim).child("今天尚未偵測到專案 Token 消耗紀錄")];

    wrap.child(
      h_flex().id("ub-card-projects").w_full().flex_none().items_stretch().rounded(10).overflow_hidden().bg(t.background).border(1).border_color(t.border)
        .child(div().w(4).flex_none().bg("#22c55e"))
        .child(v_flex().flex_1().min_w(0).p(10).gap(8)
          .child(h_flex().w_full().justify_between().items_center()
            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child("今日專案消耗"))
            .when(totalTok > 0, (el) => el.child(div().text_size(10.5).text_color(t.muted).child(`合計 ${tokens(totalTok)}`))))
          .children(projRows))
    );
    return wrap;
  }
};
