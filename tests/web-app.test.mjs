// Exercise browser rendering and event handlers without a browser dependency.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import * as logic from "../mods/office/logic.js";

function browser({ EventSource } = {}) {
  const ids = new Map(), requests = [], timers = [], intervals = [];
  class Element {
    constructor() { this.style = {}; this.dataset = {}; this.children = []; this.events = {}; }
    set innerHTML(html) {
      this.html = html;
      this.children = [];
      for (const [, id] of html.matchAll(/<div id="([^"]+)"/g)) ids.set(id, new Element());
    }
    get innerHTML() { return this.html ?? ""; }
    get firstChild() { return this.html || this.children[0]; }
    replaceChildren() { this.html = ""; this.children = []; }
    appendChild(el) { this.children.push(el); el.parent = this; }
    remove() { this.parent.children = this.parent.children.filter((el) => el !== this); }
    addEventListener(event, handler) { this.events[event] = handler; }
    querySelector(selector) {
      const id = selector.match(/data-id=["'](.*)["']/)?.[1];
      return this.children.find((el) => el.dataset.id === id) ?? null;
    }
  }
  for (const id of ["scene", "stage", "roster", "tabs", "counts", "meeting", "usage", "error"]) ids.set(id, new Element());
  let now = 100000;
  class Clock extends Date { static now() { return now; } }
  const context = createContext({
    ...logic, Date: Clock, console, CSS: { escape: (s) => s },
    document: { getElementById: (id) => ids.get(id), createElement: () => new Element() },
    ResizeObserver: class { observe() {} }, EventSource,
    setInterval(fn, ms) { intervals.push({ fn, ms }); return intervals.length; },
    setTimeout(fn, ms) { timers.push({ fn, ms }); },
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (url === "/api/state") throw new TypeError("poll disabled in fixture");
      return { ok: true, json: async () => ({ watered: { "28,52": now } }) };
    },
  });
  const source = readFileSync(new URL("../mods/office/web/app.js", import.meta.url), "utf8").replace(/import\s*\{[\s\S]*?\}\s*from "\/logic.js";/, "");
  runInContext(source, context);
  return { ids, context, requests, timers, intervals, run: (js) => runInContext(js, context), tick(ms) { now += ms; } };
}

test("EventSource renders updates and falls back once on a broken stream", () => {
  const sources = [];
  class Source {
    constructor(url) { this.url = url; sources.push(this); }
    close() { this.closed = true; }
  }
  const b = browser({ EventSource: Source });
  assert.equal(sources[0].url, "/api/events");
  assert.equal(b.requests.length, 0);
  sources[0].onmessage({ data: JSON.stringify({ agents: [], names: {}, watered: {} }) });
  assert.match(b.ids.get("roster").innerHTML, /還沒有人上班/);
  sources[0].onerror();
  sources[0].onerror();
  assert.equal(sources[0].closed, true);
  assert.equal(b.requests.filter((r) => r.url === "/api/state").length, 1);
  assert.equal(b.intervals.filter((timer) => timer.ms === 1500).length, 1);
  const unsupported = browser();
  assert.equal(unsupported.requests[0].url, "/api/state");
});

test("desktop courtyard follows trips, tabs, roster, focus and watering", async () => {
  const b = browser();
  b.run(`data = { agents: [{ address: "t1", status: "idle", seq: 1, space: "s", space_name: "Test", focused: true }], names: {}, talks: [], interns: { t1: [{ id: "sub1", status: "working", type: "test", text: "following" }] }, watered: {} }; render();`);
  assert.match(b.ids.get("tabs").innerHTML, /中庭/);
  assert.match(b.ids.get("tabs").innerHTML, /辦公室/);
  b.run(`errands.t1 = { kind: "courtyard", since: Date.now(), until: Date.now() + 50000, route: [{ place: null, duration: 1000 }, { place: [28, 82, "stand"], duration: 4000 }, { place: null, duration: 1000 }] }; render();`);
  assert.match(b.ids.get("floor").innerHTML, /door-open.svg/);
  b.tick(1200);
  b.run("render(); goTo('t1');");
  assert.equal(b.run("showCourtyard"), true);
  assert.match(b.ids.get("roster").innerHTML, /中庭/);
  assert.match(b.ids.get("court-back").innerHTML, /courtyard.svg/);
  const layer = b.ids.get("court-actors");
  assert.equal(layer.children.filter((el) => el.className === "orchard").length, logic.ORCHARD.length);
  const tree = layer.children.find((el) => el.dataset.id === "tree-28,52");
  assert.match(tree.title, /尚未澆水/);
  const visitor = layer.children.find((el) => el.className === "char");
  assert.ok(Number(visitor.style.zIndex) > Number(tree.style.zIndex));
  assert.equal(b.ids.get("court-interns").children.length, 1);
  await tree.events.click();
  assert.equal(b.requests.at(-1).url, "/api/water");
  assert.match(tree.innerHTML, /water-drop/);
  assert.match(tree.innerHTML, /澆好水了/);
  assert.doesNotMatch(tree.title, /尚未澆水/);
  assert.equal(b.timers.at(-1).ms, 2200);
  b.timers.at(-1).fn();
  assert.doesNotMatch(tree.innerHTML, /water-drop/);
  b.ids.get("tabs").events.click({ target: { closest: () => ({ dataset: { floor: "0" } }) } });
  assert.equal(b.run("showCourtyard"), false);
  assert.ok(b.ids.get("scene").innerHTML.includes('id="floor"'));
  // While the agent is outside in the courtyard, its indoor desk keeps its nameplate and the door stays open.
  assert.match(b.ids.get("props").innerHTML, /class="plate"/);
  assert.match(b.ids.get("floor").innerHTML, /door-open\.svg/);
  b.run("data.agents[0].focused = false; render(); data.agents[0].focused = true; render();");
  assert.equal(b.run("showCourtyard"), true);
  b.tick(4000);
  b.run("render(); goTo('t1');");
  assert.equal(b.run("showCourtyard"), false);
  assert.match(b.ids.get("floor").innerHTML, /door-open.svg/);
});
