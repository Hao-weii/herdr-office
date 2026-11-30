// Link the actual GPUI modules against a small host contract. This validates named
// imports and render closures without syncing files into the installed application.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceTextModule, SyntheticModule, createContext } from "node:vm";

let props = {}, checking = true, now = 10000, historySource = null, liveAgents = [], liveTerminals = [];
const notifications = [];
const store = {}, writes = [], after = [], every = [], ids = new Set(), jobs = [], nodes = new Map(), actions = [], text = [];
const context = createContext({ console, setTimeout, Date: class extends Date { static now() { return now; } } });
function element() {
  let proxy;
  const node = { events: {} };
  proxy = new Proxy({}, { get(_target, key) {
    if (key === "then") return undefined;
    if (key === "when") return (condition, fn) => condition ? fn(proxy) : proxy;
    if (key === "id") return (id) => { ids.add(id); nodes.set(id, node); return proxy; };
    if (key === "on_click") return (handler) => { node.events.click = handler; return proxy; };
    if (key === "child") return (value) => { if (typeof value === "string") text.push(value); return proxy; };
    return () => proxy;
  } });
  return proxy;
}
const input = () => ({ value: () => "", on() {}, focus() {}, set_selected_range() {} });
const api = {
  "gpui-kit": { View: class {}, div: element, image: element, svg: element },
  "gpui-base": { v_flex: element, h_flex: element, InputState: { new: input }, Input: { new: element } },
  "herdr": {
    agents: () => liveAgents, terminals: () => liveTerminals, spaces: () => [], panes: () => [], knownAgents: async () => [],
    theme: () => new Proxy({}, { get: () => "#888888" }), props: () => props,
    run: (...args) => actions.push(args), openOverlay() {}, closeOverlay: (id) => actions.push(["close", id]), notify: (value) => notifications.push(value),
    exec: async () => ({ stdout: "{}", code: 0 }), hc: async () => ({ stdout: "{}", code: 0 }),
    home: () => "C:/Users/test", appHome: () => "C:/Users/test/.config/herdr-app", checking: () => checking,
    shared: (key) => store[key], setShared: (key, value) => { store[key] = value; writes.push(key); },
    readTextFile: async (file) => file.endsWith("/talk.jsonl") ? historySource : null, window: () => ({ platform: "windows" }),
  },
  "fs/promises": Object.fromEntries(["mkdir", "appendFile", "writeFile", "rename", "readdir", "stat"].map((name) => [name, async () => { throw new Error(`unexpected file operation: ${name}`); }])),
};
const modules = new Map();
function load(specifier, parent = import.meta.url) {
  const id = api[specifier] ? specifier : new URL(specifier, parent).href;
  if (modules.has(id)) return modules.get(id);
  let module;
  if (api[id]) {
    const values = api[id];
    module = new SyntheticModule(Object.keys(values), function () { for (const [name, value] of Object.entries(values)) this.setExport(name, value); }, { context, identifier: id });
  } else module = new SourceTextModule(readFileSync(new URL(id), "utf8"), { context, identifier: id });
  modules.set(id, module);
  return module;
}
const root = load("../mods/office/main.js");
await root.link((specifier, parent) => load(specifier, parent.identifier));
await root.evaluate();
const Office = root.namespace.default;
const cx = { notify() {}, spawn: (fn) => jobs.push(fn), focus_handle: () => ({ focus() {} }),
  timer: { after: (delay, fn) => after.push({ delay, fn }), every: (delay, fn) => every.push({ delay, fn }) } };
function render(role) {
  props = role;
  const view = new Office();
  view.init(role, cx);
  view.render();
  return view;
}
for (const role of [{}, { talkHistory: true }, { scene: "courtyard" }, { rename: "t1" }, { settings: true }, { meetingSetup: true },
  { meetingMinutes: { id: 'meeting', topic: '測試', participants: ['t1'], summary: '結論', actions: [{ address: 't1', task: '待辦' }] } },
  { menu: "t1", status: "working" }, { seatMenu: true, seat: { name: "test", space: "s" } },
  { dispatch: "t1", status: "idle", who: "test" }, { startTask: true, seat: { name: "test" } }, { confirm: "kill", who: "test" }]) render(role);
for (const id of ["office-usage", "office-history", "office-talk-history", "office-settings", "office-rename", "office-menu", "office-meeting-setup", "office-send", "office-confirm", "meeting-minutes", "minutes-dispatch", "minutes-file", "minutes-action-0"]) assert.ok(ids.has(id), id);

jobs.length = 0;
historySource = Array.from({ length: 40 }, (_, at) => JSON.stringify({ at, from: "you", to: "t1", text: `message ${at}` })).join("\n") + "\n{partial";
const historyView = render({ talkHistory: true, overlay: "history" });
await jobs.shift()(cx);
assert.equal(historyView.history.length, 30);
assert.equal(historyView.history[0].text, "message 39");
historyView.render();
assert.ok(text.includes("message 39"));
assert.ok(text.some((line) => line.includes("你 → t1")));
liveAgents = [{ address: "t1" }];
nodes.get("talk-entry-0").events.click();
assert.equal(actions.at(-2)[0], "agent.focus");
assert.equal(actions.at(-2)[1].terminal, "t1");
assert.equal(actions.at(-1)[0], "close");
liveAgents = [];

// Regular panel init still has lower-frequency data/clock jobs, but no 300 ms loop.
checking = false;
props = {};
const view = new Office();
view.init({}, cx);
assert.ok(!every.some((timer) => timer.delay === 300));
after.length = 0;
view.courtyardNext = Infinity;
view.scheduleTick(cx);
assert.equal(after.length, 0, "stationary scene needs no animation timer");
view.walking.a = now + 1400;
view.entering.b = now;
store["office.reserved"] = [{ until: now + 2000 }];
view.pendingSeats = { key: "2", seats: { a: 0 } };
view.scheduleTick(cx);
assert.equal(after[0].delay, 1, "new seat map is saved immediately after render");
now++;
after.shift().fn(cx);
assert.equal(store["office.seats"]["2"].a, 0);
assert.equal(after[0].delay, 299, "arrival finishes before the walk");
now += 299;
after.shift().fn(cx);
assert.equal(view.entering.b, undefined);
assert.equal(after[0].delay, 1100);
now += 1100;
after.shift().fn(cx);
assert.equal(view.walking.a, undefined);
assert.equal(after[0].delay, 600);
now += 600;
after.shift().fn(cx);
assert.equal(store["office.reserved"].length, 0);
assert.equal(after.length, 0);

// Recovering quota-limited agents notify once; startup and removal do not notify.
jobs.length = 0;
liveAgents = [{ address: 't1', app: 'codex', status: 'blocked' }];
liveTerminals = [{ address: 't1', status: 'error', report: { msg: 'quota limit resets 11:30' } }];
view.poll(cx); await jobs.shift()(cx);
assert.equal(notifications.length, 0);
liveTerminals = []; liveAgents[0].status = 'working';
view.poll(cx); await jobs.shift()(cx);
assert.equal(notifications.length, 1); assert.equal(notifications[0].title, 'Agent 恢復精神');
view.poll(cx); await jobs.shift()(cx);
assert.equal(notifications.length, 1);
const saved = writes.length;
view.saveSeats();
view.scheduleTick(cx);
assert.equal(writes.length, saved, "stationary seat map is not written again");
assert.equal(after.length, 0);
