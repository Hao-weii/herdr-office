// Link the actual GPUI modules against a small host contract. This validates named
// imports and render closures without syncing files into the installed application.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceTextModule, SyntheticModule, createContext } from "node:vm";

let props = {}, checking = true, now = 10000;
const store = {}, writes = [], after = [], every = [], ids = new Set();
const context = createContext({ console, setTimeout, Date: class extends Date { static now() { return now; } } });
function element() {
  let proxy;
  proxy = new Proxy({}, { get(_target, key) {
    if (key === "then") return undefined;
    if (key === "when") return (condition, fn) => condition ? fn(proxy) : proxy;
    if (key === "id") return (id) => { ids.add(id); return proxy; };
    return () => proxy;
  } });
  return proxy;
}
const input = () => ({ value: () => "", on() {}, focus() {}, set_selected_range() {} });
const api = {
  "gpui-kit": { View: class {}, div: element, image: element, svg: element },
  "gpui-base": { v_flex: element, h_flex: element, InputState: { new: input }, Input: { new: element } },
  "herdr": {
    agents: () => [], terminals: () => [], spaces: () => [], panes: () => [], knownAgents: async () => [],
    theme: () => new Proxy({}, { get: () => "#888888" }), props: () => props,
    run() {}, openOverlay() {}, closeOverlay() {}, notify() {},
    exec: async () => ({ stdout: "{}", code: 0 }), hc: async () => ({ stdout: "{}", code: 0 }),
    home: () => "C:/Users/test", appHome: () => "C:/Users/test/.config/herdr-app", checking: () => checking,
    shared: (key) => store[key], setShared: (key, value) => { store[key] = value; writes.push(key); },
    readTextFile: async () => null, window: () => ({ platform: "windows" }),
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
const cx = { notify() {}, spawn() {}, focus_handle: () => ({ focus() {} }),
  timer: { after: (delay, fn) => after.push({ delay, fn }), every: (delay, fn) => every.push({ delay, fn }) } };
function render(role) {
  props = role;
  const view = new Office();
  view.init(role, cx);
  view.render();
  return view;
}
for (const role of [{}, { scene: "courtyard" }, { rename: "t1" }, { settings: true }, { meetingSetup: true },
  { menu: "t1", status: "working" }, { seatMenu: true, seat: { name: "test", space: "s" } },
  { dispatch: "t1", status: "idle", who: "test" }, { startTask: true, seat: { name: "test" } }, { confirm: "kill", who: "test" }]) render(role);
for (const id of ["office-usage", "office-settings", "office-rename", "office-menu", "office-meeting-setup", "office-send", "office-confirm"]) assert.ok(ids.has(id), id);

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
const saved = writes.length;
view.saveSeats();
view.scheduleTick(cx);
assert.equal(writes.length, saved, "stationary seat map is not written again");
assert.equal(after.length, 0);
