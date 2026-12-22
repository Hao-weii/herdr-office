import { div, image } from "gpui-kit";

import { shared, setShared } from "herdr";
import { sceneFootLabels, assignPalettes, worldArt, seasonalWorld, POSE_H, FRUIT_NAMES, COURT_W, COURT_H, ORCHARD, STROLL, COURT_NET, courtyardStep } from "./logic.js";

import { styleOf, phaseNow } from "./view-support.js";

// Mounted on Office.prototype; `this` remains the GPUI View instance.
export const courtyardView = {
  courtyardTrips(list, meeting) {
    const now = Date.now();
    const trips = {};
    this.courtyardNext = Infinity;
    const talking = new Set((this.talks ?? []).flatMap(({ from, to }) => [from, to]));
    for (const a of list) {
      const trip = this.errands[a.address];
      if (trip?.kind !== "courtyard" || a.status !== "idle") continue;
      if (meeting?.participants.includes(a.address) || talking.has(a.address)) {
        delete this.errands[a.address];
        this.rested[a.address] = now;
        continue;
      }
      const step = courtyardStep(trip.route, now - trip.since);
      if (!step) continue;
      trips[a.address] = step;
      this.courtyardNext = Math.min(this.courtyardNext, trip.since + step.end);
    }
    return trips;
  },

  waterTree(id, cx) {
    const at = Date.now();
    const watered = shared("office.orchard.watered") ?? {};
    setShared("office.orchard.watered", { ...watered, [id]: at });
    this.watering = { id, at };
    cx.notify();
    cx.timer.after(2200, (cx) => {
      // A second click starts a fresh animation and keeps its own completion timer.
      if (this.watering?.at === at && this.watering.id === id) {
        this.watering = null;
        cx.notify();
      }
    });
  },

  orchardTree(x, y, fruit, s, art) {
    const px = (n) => Math.round(n * s);
    const id = `${x},${y}`;
    const at = shared("office.orchard.watered")?.[id];
    const wateredAt = Number.isFinite(at) && at > 0 ? new Date(at).toLocaleString("zh-TW") : "尚未澆水";
    const watering = this.watering?.id === id;
    const ui = styleOf().ui;
    return div().id(`orchard-${id}`).absolute().left(px(x - 12)).top(px(y)).w(px(24)).h(px(28))
      .tooltip(`${FRUIT_NAMES[fruit]}樹 · 點一下澆水\n上次澆水：${wateredAt}`)
      .hover((el) => el.bg("#79c8e433").rounded(px(4)))
      .on_click((_e, cx) => this.waterTree(id, cx))
      .child(image(`mods/office/img/${art}/orchard-${fruit}.svg`).w(px(24)).h(px(28)))
      .when(watering, (el) => el
        .child(div().absolute().left(px(4)).top(px(25)).w(px(16)).h(Math.max(2, px(3))).rounded(px(4)).bg("#488da999"))
        .children([4, 11, 18].map((dx, i) => div().id(`water-drop-${id}-${this.watering.at}-${i}`)
          .absolute().left(px(dx)).top(px(5 + i * 3)).w(Math.max(2, px(2))).h(Math.max(3, px(4)))
          .rounded(px(2)).bg("#91e1ff").loop("top", { from: px(5 + i * 3), to: px(23), period: 500 + i * 130 })))
        .child(div().absolute().top(px(-11)).left(px(-6)).h(17).px(5).rounded(6)
          .bg(ui.label).border(1).border_color(ui.labelBorder).text_color(ui.text).text_size(10).child("澆好水了")));
  },

  courtyard(list, t, P) {
    const s = Math.max(0, Math.min((this.stageW - 2) / COURT_W, (this.stageH - 2) / COURT_H));
    const px = (n) => Math.round(n * s);
    const phase = phaseNow(this.demoHour ?? null);
    const art = worldArt(styleOf().id, phase);
    const key = `courtyard-${Math.round(s * 100)}`;
    const names = this.names(), palettes = assignPalettes(list);
    const visitors = list.flatMap((a) => P.trips[a.address]?.place ? [{ a, place: P.trips[a.address].place }] : []);
    const interns = this.interns(visitors.map(({ a }) => a));
    this.sendWalkers(visitors, { view: key, net: COURT_NET, pace: STROLL });
    const trees = ORCHARD.map(([x, y, fruit]) => ({ depth: y + 28,
      element: this.orchardTree(x, y, fruit, s, art) }));
    const footBoxes = sceneFootLabels(visitors, {scale:s,maxX:COURT_W*s,maxY:COURT_H*s,names,walking:this.walking});
    const depth = ({ a, place }) => { const [, y, pose] = this.walking[a.address]?.place ?? place; return y + (POSE_H[pose] ?? 21); };
    const actors = visitors.map(({ a, place }) => ({ depth: depth({ a, place }),
      element: this.character(a, place, s, t, key, names[a.address], null, null, palettes[a.address]) }));
    return div().relative().w(px(COURT_W)).h(px(COURT_H)).overflow_hidden()
      .child(image(`mods/office/img/${art}/courtyard.svg`).w(px(COURT_W)).h(px(COURT_H)))
      .when(phase === "dusk" && seasonalWorld(styleOf().id), (el) => el.child(div().absolute().size_full().bg("#d96a3426")))
      .child(this.zone("點果樹澆水", 8, 8, s))
      .children([...trees, ...actors].sort((a, b) => a.depth - b.depth).map(({ element }) => element))
      .children(visitors.flatMap(({ a, place }) => (interns[a.address] ?? []).slice(0, 4).map((x, i) => this.intern(x, i, place, s, key, a))))
      .children(visitors.filter(({ a }) => !this.walking[a.address] && (interns[a.address] ?? []).length > 4).map(({ a, place }) => this.moreInterns(interns[a.address].length - 4, place, s)))
      .children(visitors.map(({ a, place }) => this.footName(a, place, s, names[a.address], 0, COURT_W * s, footBoxes[a.address])).filter(Boolean))
      .children(visitors.filter(({ a }) => this.hovered === a.address).map(({ a, place }) => this.hoverName(a, place, s, t, names[a.address], COURT_W * s, palettes[a.address])));
  }
};
