// Link the actual GPUI modules against a small host contract. This validates named
// imports and render closures without syncing files into the installed application.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceTextModule, SyntheticModule, createContext } from "node:vm";

let props = {}, checking = true, now = 10000, historySource = null, liveAgents = [], liveTerminals = [];
const notifications = [], execs = [];
const assetPaths = [];
const store = {}, writes = [], after = [], every = [], ids = new Set(), jobs = [], nodes = new Map(), actions = [], text = [];
const context = createContext({ console, setTimeout, Date: class extends Date { static now() { return now; } } });
function element() {
  let proxy;
  const node = { events: {}, attrs: {} };
  proxy = new Proxy({}, { get(_target, key) {
    if (key === "then") return undefined;
    if (key === "when") return (condition, fn) => condition ? fn(proxy) : proxy;
    if (key === "id") return (id) => { ids.add(id); nodes.set(id, node); return proxy; };
    if (key === "on_click") return (handler) => { node.events.click = handler; return proxy; };
    if (key === 'on_hover') return (handler) => { node.events.hover = handler; return proxy; };
    if (key === "child") return (value) => { if (typeof value === "string") text.push(value); return proxy; };
    return (...args) => { node.attrs[key] = args.length > 1 ? args : args[0]; return proxy; };
  } });
  return proxy;
}
const input = () => ({ value: () => "", on() {}, focus() {}, set_selected_range() {} });
const api = {
  "gpui-kit": { View: class {}, div: element, image: (path) => { assetPaths.push(path); return element(); }, svg: element },
  "gpui-base": { v_flex: element, h_flex: element, InputState: { new: input }, Input: { new: element } },
  "herdr": {
    agents: () => liveAgents, terminals: () => liveTerminals, spaces: () => [], panes: () => [], knownAgents: async () => [],
    theme: () => new Proxy({}, { get: () => "#888888" }), props: () => props,
    run: (...args) => actions.push(args), openOverlay() {}, closeOverlay: (id) => actions.push(["close", id]), notify: (value) => notifications.push(value),
    exec: async (...args) => { execs.push(args); return { stdout: "{}", code: 0 }; }, hc: async () => ({ stdout: "{}", code: 0 }),
    home: () => "C:/Users/test", appHome: () => "C:/Users/test/.config/herdr-app", checking: () => checking,
    shared: (key) => store[key], setShared: (key, value) => { store[key] = value; writes.push(key); },
    readTextFile: async (file) => file.endsWith("/talk.jsonl") ? historySource : null, layout: () => null, window: () => ({ platform: "windows" }),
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
const support = modules.get(new URL("../mods/office/view-support.js", import.meta.url).href).namespace;
await support.logTalk({ at: 1, from: "you", to: "t1", text: "你好" });
assert.deepEqual([...execs.at(-1)[1]], ["C:/Users/test/.config/herdr-app/mods/office/talk-log.mjs", "C:/Users/test/.config/herdr-app/data/office", '{"at":1,"from":"you","to":"t1","text":"你好"}']);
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
view.walkAt = now + 1400;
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
assert.equal(view.walkAt, Infinity);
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
// A status that changes right after another waits its turn, and wakes the panel when it is due.
liveAgents = [{ address: 'held', app: 'codex', status: 'idle', since: now - 1000 }];
view.people(); now += 1000;
liveAgents[0] = { ...liveAgents[0], status: 'working', since: now };
assert.deepEqual([view.people()[0].status, view.people()[0].since], ['working', now]);
now += 1000; liveAgents[0] = { ...liveAgents[0], status: 'idle', since: now };
assert.equal(view.people()[0].status, 'working');
after.length = 0; view.scheduleTick(cx);
assert.equal(after[0].delay, 3000);
now += 3000; after.shift().fn(cx);
assert.equal(view.people()[0].status, 'idle');
liveAgents[0] = { ...liveAgents[0], status: 'blocked' };
assert.equal(view.people()[0].status, 'blocked');
// The roster marks a long wait, by Herdr's own clock.
liveAgents = [{ address: 'late', app: 'codex', space: 's', status: 'blocked', since: now - 7 * 60000 }];
view.roster(view.people(), api.herdr.theme(), { offices: 1, floor: 0, officeOf: { late: 0 }, trips: {} });
assert.equal(nodes.get('mark-late').attrs.tooltip, '已等待 7 分鐘');
assert.ok(text.includes('7 分'));
liveAgents = []; view.people(); after.length = 0; view.tickAt = null;
const saved = writes.length;
view.saveSeats();
view.scheduleTick(cx);
assert.equal(writes.length, saved, "stationary seat map is not written again");
assert.equal(after.length, 0);

const logic = load('./logic.js', root.identifier).namespace;
checking = true;
for (const style of logic.STYLES) {
  store['office.style'] = style.id;
  const themed = render({}); themed.demoHour = 23;
  assetPaths.length = 0; themed.render();
  if (['guild', 'space', 'night'].includes(style.id)) {
    assert.ok(assetPaths.includes(`mods/office/img/${style.id}/wall.svg`));
    assert.ok(!assetPaths.some((path) => path.includes(`/${style.id}/wall-night.svg`)));
    themed.showCourtyard = true; assetPaths.length = 0; themed.render();
    assert.ok(assetPaths.includes(`mods/office/img/${style.id}/courtyard.svg`));
  }
}
render({ settings: true });
for (const style of logic.STYLES) assert.ok(ids.has(`office.style-${style.id}`));
props = {};
const visual = render({}), t = api.herdr.theme(), lo = { x: 0, y: 224 };
visual.rackLight([{status:'blocked'}, {status:'tired'}], lo, 1);
assert.equal(nodes.get('rack-status').attrs.tooltip, '1 位需要處理 · 1 位額度耗盡');
visual.rackLight([{status:'working'}], lo, 1);
assert.equal(nodes.get('rack-status').attrs.tooltip, '全員正常運作');
for (const [title, label] of [['npm test','執行指令'],['read docs','檢索分析'],['design','架構規劃'],['edit','撰寫程式']]) {
  visual.screen({address:'screen-test',status:'working',title}, 0, 1);
  assert.equal(nodes.get('screen-screen-test').attrs.tooltip, label);
  assert.equal(nodes.get('screen-screen-test').attrs.bg, logic.inferActivity({title}).bg);
}
for (const [status, index] of [['blocked',0], ['blocked',1], ['done',0], ['done',1]]) {
  const address = `${status}-${index}`, a = {address,status,space_name:'Demo'}, place = logic.spot(a,0,index,lo);
  const queue = logic.queueLabel(status,place,lo,1);
  visual.character(a,place,1,t,'queue','',null,queue);
  const label = nodes.get(`label-${address}`);
  if (index) assert.equal(label, undefined);
  else {
    assert.equal(label.attrs.top, status === 'blocked' ? -20 : -38);
    assert.ok(place[0] - 8 + label.attrs.left + label.attrs.w <= 200);
  }
}

// Refined shell stays within the established GPUI contract.
text.length = 0; nodes.delete('rack-halo');
visual.rackLight([{status:'blocked'}],lo,1);
assert.ok(nodes.has('rack-halo'));
assert.ok(!text.includes('注意') && !text.includes('正常'));
nodes.delete('rack-halo'); visual.rackLight([{status:'working'}],lo,1);
assert.equal(nodes.has('rack-halo'),false);
assert.equal(nodes.get('rack-status').attrs.tooltip,'全員正常運作');
const rosterPlan={offices:1,floor:0,officeOf:Object.fromEntries(logic.DEMO.map(a=>[a.address,0])),trips:{}};
visual.roster(logic.DEMO,t,rosterPlan);
assert.ok(nodes.has('tool-demo0')); assert.ok(nodes.has('activity-demo0'));
assert.equal(nodes.get('row-demo0').attrs.h,30);
assert.ok(text.includes('Codex')); assert.ok(text.includes('Claude')); assert.ok(text.includes('撰寫程式'));
nodes.get('row-demo0').events.hover(true,cx); assert.equal(visual.hovered,'demo0');
visual.character(logic.DEMO[0],logic.seatPlace(0),1,t,'hover','',null);
assert.ok(nodes.has('linked-demo0'));
nodes.get('row-demo0').events.hover(false,cx); assert.equal(visual.hovered,null);
visual.usageStrip(t); assert.equal(nodes.get('office-usage').attrs.rounded,10);
visual.officeTabs(logic.DEMO,rosterPlan,t); assert.equal(nodes.get('office-tabs').attrs.h,36);

// Actual foreground cwd wins over the inherited root; default tool tabs use the live title.
visual.demo=null;
liveAgents=[{address:'cwd-test',app:'claude-code',space:'s',space_name:'AI-Workspace',tab_name:'Claude Code',title:'',cwd:'C:/AI-Workspace',status:'working'}];
liveTerminals=[{address:'cwd-test',cwd:'C:/AI-Workspace',foreground:{cwd:'C:/GitHub/enterprise-km-mcp'},title:'Km-mcp 請求範圍交接',status:'working'}];
const real=visual.people()[0]; assert.equal(real.cwd,'C:/GitHub/enterprise-km-mcp'); assert.equal(logic.task(real),'Km-mcp 請求範圍交接');
const groupPlan={offices:1,floor:0,officeOf:{'cwd-test':0},trips:{}};
store['office.rosterGroup']='project'; visual.roster([real],t,groupPlan);
assert.ok(nodes.has('group-s:enterprise-km-mcp'));
nodes.get('roster-flat').events.click(null,cx); assert.equal(store['office.rosterGroup'],'flat');
nodes.delete('group-s:enterprise-km-mcp'); visual.roster([real],t,groupPlan); assert.equal(nodes.has('group-s:enterprise-km-mcp'),false);
visual.hovered=null;
for(const [pose,show] of [['stand',true],['sofa',true],['wave',true],['type',false],['typeFront',false],['slumpFront',false],['slumpBack',false]]) {
  nodes.delete('foot-cwd-test'); visual.footName(real,[50,80,pose],1,'小明',0,200);
  assert.equal(nodes.has('foot-cwd-test'),show,pose);
  if(show) assert.ok(nodes.get('foot-cwd-test').attrs.top>1);
}
visual.hovered=real.address; nodes.delete('foot-cwd-test'); visual.footName(real,[50,80,'stand'],1,'小明',0,200);
assert.equal(nodes.has('foot-cwd-test'),false);

// Both painters append foot labels after bodies/interns, then paint the hover card last.
const queued=[{...real,address:'qa',status:'blocked',seq:1},{...real,address:'qb',status:'done',seq:2}];
visual.demo=queued; visual.hovered='qa'; visual.showCourtyard=false;
visual.subs={qa:[{id:'kid',kind:'claude',type:'Explore',text:'child'}]};
const paintOrder=[], originals={};
for(const key of ['character','intern','footName','hoverName']) { originals[key]=visual[key];visual[key]=function(...args){paintOrder.push(key);return originals[key].apply(this,args);}; }
const assertPaintOrder=()=>{
  assert.ok(paintOrder.lastIndexOf('character')<paintOrder.indexOf('footName'));
  assert.ok(paintOrder.lastIndexOf('intern')<paintOrder.indexOf('footName'));
  assert.ok(paintOrder.lastIndexOf('footName')<paintOrder.indexOf('hoverName'));
};
visual.scene(queued,t,visual.plan(queued)); assertPaintOrder(); assert.ok(nodes.has('hover-qa')); assert.ok(nodes.has('foot-qb'));
paintOrder.length=0;
visual.courtyard(queued,t,{trips:{qa:{place:[184,80,'stand']},qb:{place:[28,100,'stand']}}}); assertPaintOrder();
for(const key of Object.keys(originals))visual[key]=originals[key];

// Shared collision boxes drive GPUI placement and foot-to-label connector geometry.
visual.hovered=null;
const footPeople=[42,70,98].map((x,i)=>({a:{...real,address:'sofa'+i,status:'idle'},place:[x,34,'sofa']}));
const footBoxes=logic.sceneFootLabels(footPeople,{scale:1,maxX:200,maxY:132,lo:{x:0,y:0},names:{}});
for(const p of footPeople){
 const box=footBoxes[p.a.address];visual.footName(p.a,p.place,1,'工程師',0,200,box);
 assert.equal(nodes.get('foot-'+p.a.address).attrs.top,box.top);
 assert.equal(nodes.get('foot-'+p.a.address).attrs.w,box.width);
 if(box.leader){assert.equal(nodes.get('leader-'+p.a.address).attrs.h,box.leader.height);assert.equal(nodes.get('leader-'+p.a.address).attrs.w,1);}
}
assert.ok(Object.values(footBoxes).some(b=>b.leader));
const mainSource=readFileSync(new URL('../mods/office/main.js',import.meta.url),'utf8');
assert.match(mainSource,/h\(16\)\.flex\(\)\.items_center\(\)/);
