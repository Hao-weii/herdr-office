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
    const strip = h_flex().id("office-usage").flex_none().h(102).mx(10).mt(8).px(12).py(9).gap(10).items_start().overflow_x_scrollbar()
      .rounded(10).bg(t.background).border(1).border_color(t.border);
    if (!u) return strip.child(div().h(56).flex().items_center().text_size(11).text_color(t.dim).child("讀取用量中…"));
    if (!groups.length) return strip.child(div().h(56).flex().items_center().text_size(11).text_color(t.dim).child("最近一週沒有偵測到 Claude Code、Codex 或 agy 的使用紀錄"));
    return strip.children(groups.flatMap((g, i) => (i ? [div().w(1).h(68).bg(t.border), g] : [g])));
  }
};
