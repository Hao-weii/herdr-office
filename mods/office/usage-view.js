import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

import { quotaPacing, windowName, tokens, resetsIn } from "./logic.js";

// Mounted on Office.prototype; `this` remains the GPUI View instance.
export const usageView = {
  gauge(id, label, used, resetsAt, t, minutes) {
    const u = resetsAt && resetsAt * 1000 <= Date.now() ? 0 : used;
    const rest = Math.max(0, Math.min(100, 100 - Math.round(u)));
    const color = rest <= 15 ? t.blocked : rest <= 40 ? t.working : "#7cc47f";
    const warning = quotaPacing({ used: u, minutes, resetsAt });
    const tip = warning + (warning ? "，" : "") + `剩 ${rest}%（已用 ${Math.round(u)}%）${resetsAt ? `，${resetsIn(resetsAt)}` : ""}`;
    const D = 36;
    return v_flex().id(id).gap(3).items_center().flex_none().tooltip(tip)
      .child(div().relative().w(D).h(D)
        .child(div().absolute().top(0).left(0).child(svg("mods/office/img/ring-track.svg").size(D).text_color(t.raised)))
        .child(div().absolute().top(0).left(0).child(svg(`mods/office/img/ring-${rest}.svg`).size(D).text_color(color)))
        .child(div().absolute().top(0).left(0).w(D).h(D).flex().items_center().justify_center()
          .text_size(11).font_semibold().text_color(t.foreground).child(`${rest}%`)))
      .child(div().text_size(10.5).text_color(t.muted).child(`${warning ? "⚡ " : ""}${label}`));
  },

  provider(key, icon, tint, name, gauges, tip, t) {
    return v_flex().id(`quota-${key}`).gap(6).flex_none()
      .when(!!tip, (el) => el.tooltip(tip))
      .child(h_flex().gap(6).items_center()
        .child(tint ? svg(icon).size(13).flex_none().text_color(tint) : image(icon).w(13).h(13).flex_none())
        .child(div().text_size(11.5).text_color(t.foreground).truncate().child(name)))
      .child(h_flex().gap(8).children(gauges));
  },

  counter(id, value, label, tip, t) {
    const D = 36;
    return v_flex().id(id).gap(3).items_center().flex_none().when(!!tip, (el) => el.tooltip(tip))
      .child(div().relative().w(D).h(D)
        .child(div().absolute().top(0).left(0).child(svg("mods/office/img/ring-track.svg").size(D).text_color(t.raised)))
        .child(div().absolute().top(0).left(0).w(D).h(D).flex().items_center().justify_center()
          .text_size(12).font_semibold().text_color(t.muted).child(String(value))))
      .child(div().text_size(10.5).text_color(t.muted).child(label));
  },

  usageStrip(t) {
    const u = this.usage;
    const list = u?.providers ?? [];
    const groups = list.map((p) => {
      const tip = p.detail?.replace(/(\d{4,})/g, (n) => tokens(Number(n)));
      const counters = p.counts?.length ? p.counts : p.count ? [p.count] : [];
      const figures = p.windows?.length
        ? p.windows.map((w, i) => this.gauge(`${p.id}-${i}`, w.label ?? windowName(w.minutes), w.used, w.resets_at, t, w.minutes))
        : counters.length
          ? counters.map((c, i) => this.counter(`${p.id}-count-${i}`, c.value, c.label, tip, t))
          : [div().h(40).flex().items_center().text_size(11).text_color(t.dim).child("沒有額度資料")];
      const plan = p.plan ? ` · ${p.plan[0].toUpperCase()}${p.plan.slice(1)}` : "";
      return this.provider(p.id, p.icon, p.tint, `${p.name}${plan}`, figures, p.windows?.length ? tip : null, t);
    });
    const scroll = h_flex().id("office-usage-scroll").size_full().px(12).py(9).gap(10).items_start().overflow_x_scrollbar();
    const box = div().id("office-usage").flex_none().h(102).mx(10).mt(8)
      .rounded(10).bg(t.background).border(1).border_color(t.border).overflow_hidden();
    if (!u) return box.child(scroll.child(div().h(56).flex().items_center().text_size(11).text_color(t.dim).child("讀取用量中…")));
    if (!groups.length) return box.child(scroll.child(div().h(56).flex().items_center().text_size(11).text_color(t.dim).child("最近一週沒有偵測到 Claude Code、Codex 或 agy 的使用紀錄")));
    return box.child(scroll.children(groups.flatMap((g, i) => (i ? [div().w(1).h(68).bg(t.border), g] : [g]))));
  },

  usageBarRow(id, label, used, resetsAt, minutes, accent, t) {
    const u = resetsAt && resetsAt * 1000 <= Date.now() ? 0 : Math.max(0, Math.min(100, Math.round(used)));
    const barColor = u >= 85 ? t.blocked : u >= 60 ? t.working : accent;
    const warning = quotaPacing({ used: u, minutes, resetsAt });
    const resetLabel = resetsAt ? resetsIn(resetsAt) : "尚無重置時間";
    return v_flex().id(id).w_full().gap(4)
      .child(h_flex().w_full().justify_between().items_center()
        .child(div().text_size(11).text_color(t.foreground).child(`${warning ? "⚡ " : ""}${label}`))
        .child(div().text_size(11).font_semibold().text_color(barColor).child(`${u}% 已用`)))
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
