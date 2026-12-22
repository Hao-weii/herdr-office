// Exercise browser rendering and event handlers without a browser dependency.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import * as logic from "../mods/office/logic.js";

function browser({ EventSource, failStyle = false, failDispatch = false, width = 440, peekReply, storage } = {}) {
  const ids = new Map(), requests = [], timers = [], intervals = [], documentEvents = {}, observed = [];
  class Element {
    constructor() {
      this.style = {}; this.dataset = {}; this.children = []; this.events = {};
      const classes = new Set();
      this.classList = { toggle: (name, on) => on ? classes.add(name) : classes.delete(name), contains: (name) => classes.has(name) };
    }
    set innerHTML(html) {
      this.html = html;
      this.children = [];
      for (const [, id] of html.matchAll(/<div id="([^"]+)"/g)) ids.set(id, new Element());
      for (const [, id] of html.matchAll(/<button[^>]*id="([^"]+)"/g)) ids.set(id, new Element());
      this.controls = new Map();
      for (const key of ['data-send', 'data-file', 'data-close', 'role=status']) if (html.includes(key.replace('=', '="'))) this.controls.set(`[${key}]`, new Element());
      // Boolean data attributes and quoted role attributes.
      for (const key of ['data-send', 'data-file', 'data-close']) if (html.includes(key)) this.controls.set(`[${key}]`, new Element());
      this.inputs = [...html.matchAll(/<input type="checkbox" value="(\d+)" checked>/g)].map(([, value]) => ({ value, checked: true, disabled: false }));
      for (const [, address] of html.matchAll(/<div class="agent[^"]*" data-addr="([^"]+)"/g)) { const row = new Element(); row.dataset.addr = address; this.children.push(row); }
      for (const [, kind, address, attrs] of html.matchAll(/<div class="(foot-tag|hover-card)" data-addr="([^"]+)"([^>]*)>/g)) {
        const el = new Element(); el.className = kind; el.dataset.addr = address; el.hidden = /\shidden(?:\s|$)/.test(attrs);
        for (const [, key, value] of attrs.matchAll(/(left|top|width):([^;]+)px/g)) el.style[key] = value + 'px';
        this.children.push(el);
      }
    }
    get innerHTML() { return this.html ?? ""; }
    get firstChild() { return this.html || this.children[0]; }
    replaceChildren() { this.html = ""; this.children = []; }
    appendChild(el) { this.children.push(el); el.parent = this; }
    focus() { doc.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; this.events.close?.(); }
    contains(target) { return target === this || this.children.includes(target); }
    remove() { this.parent.children = this.parent.children.filter((el) => el !== this); }
    addEventListener(event, handler, options) { this.events[event] = handler; (this.listenerOptions ??= {})[event] = options; }
    setPointerCapture(id) { (this.captured ??= []).push(id); }
    releasePointerCapture(id) { (this.released ??= []).push(id); }
    setAttribute(name, value) { (this.attributes ??= {})[name] = value; }
    querySelector(selector) {
      if (this.controls?.has(selector)) return this.controls.get(selector);
      const id = selector.match(/data-id=["'](.*)["']/)?.[1];
      return this.children.find((el) => el.dataset.id === id) ?? null;
    }
    querySelectorAll(selector) { return selector === 'input:checked' ? this.inputs.filter((x) => x.checked) : []; }
    append(el) { this.appendChild(el); if (el.id) ids.set(el.id, el); }
  }
  for (const [, id] of readFileSync(new URL("../mods/office/web/index.html", import.meta.url), "utf8").matchAll(/id="([^"]+)"/g)) { const el = new Element(); el.id = id; ids.set(id, el); }
  const doc = { activeElement: null, getElementById: (id) => ids.get(id), createElement: () => new Element(), querySelector: () => ({ content: "fixture-token" }), addEventListener: (event, fn) => { documentEvents[event] = fn; } };
  doc.body = new Element();
  doc.querySelectorAll = (selector) => {
    const kind = selector.startsWith('.foot-tag') ? 'foot-tag' : selector.startsWith('.hover-card') ? 'hover-card' : null;
    return (kind ? ['feet', 'hovers', 'court-feet', 'court-hovers', 'dual-court-feet', 'dual-court-hovers'] : ['actors', 'court-actors', 'dual-court-actors', 'roster'])
      .flatMap((id) => ids.get(id)?.children ?? []).filter((el) => el.dataset.addr && (!kind || el.className === kind));
  };
  let now = 100000;
  class Clock extends Date { static now() { return now; } }
  const context = createContext({
    ...logic, meetingOn: (m) => logic.meetingOn(m && { ...m, updated_at: Date.now() - (now - m.updated_at) }), quotaPacing: (args) => logic.quotaPacing({ ...args, now }), recoveryText: (a, usage) => logic.recoveryText(a, usage, now), Date: Clock, console, CSS: { escape: (s) => s },
    localStorage: storage, document: doc, window: { innerWidth: width, innerHeight: 800, addEventListener: (event, handler) => { documentEvents['window-' + event] = handler; } },
    ResizeObserver: class { observe(el) { observed.push(el.id); } }, EventSource,
    setInterval(fn, ms) { intervals.push({ fn, ms }); return intervals.length; },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (url === "/api/state") throw new TypeError("poll disabled in fixture");
      if (url.startsWith('/api/peek?')) return peekReply ? peekReply(url) : { ok: true, json: async () => ({ ok: true, terminal: new URL('http://localhost' + url).searchParams.get('terminal'), lines: ['demo output', '<script>unsafe</script>'] }) };
      if (url === '/api/action/dispatch' && failDispatch) return { ok: false, text: async () => 'dispatch failed' };
      if (url === '/api/set-style') return { ok: !failStyle, text: async () => 'style update failed', json: async () => ({ ok: true, style: JSON.parse(options.body).style }) };
      if (url === '/api/set-roster-group') return { ok: true, json: async () => ({ ok: true, mode: JSON.parse(options.body).mode }) };
      return { ok: true, json: async () => url === "/api/known-agents" ? [{ key: "codex", name: "Codex", run: ["codex"] }] : url === '/api/dispatch-minutes' ? { sent: [0], failed: [] } : ({ watered: { "28,52": now } }) };
    },
  });
  const source = readFileSync(new URL("../mods/office/web/app.js", import.meta.url), "utf8").replace(/import\s*\{[\s\S]*?\}\s*from "\/logic.js";/, "");
  runInContext(source, context);
  return { ids, context, requests, timers, intervals, documentEvents, observed, run: (js) => runInContext(js, context), tick(ms) { now += ms; } };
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

test("desktop menus, dialogs, vacant seats and history use authenticated operations", async () => {
  const b = browser();
  b.run(`data = { agents: [{ address: "t1", status: "idle", seq: 1, space: "s", space_name: "Test" }], spaces: [{ id: "s", name: "Test", active: true }], names: { t1: "小明" }, talks: [], interns: { t1: [{ id: "t2", kind: "hc", status: "working", type: "Codex", text: "child" }] }, watered: {}, talkHistory: [{ from: "you", to: "t1", at: Date.now(), text: "<script>alert(1)</script>" }] }; render();`);
  assert.match(b.ids.get("roster").innerHTML, /data-rename="t1"/);
  assert.match(b.ids.get("roster").innerHTML, /幫 Agent 取名/);
  assert.match(b.ids.get("props").innerHTML, /data-addr="t1"/);
  assert.ok(b.run("seatLocations.size") > 0);
  const eventFor = (node, selector = "[data-addr]") => ({ target: { closest: (s) => s === selector ? node : null }, clientX: 30, clientY: 40, preventDefault() {} });
  await b.ids.get("scene").events.contextmenu(eventFor({ dataset: { addr: "t1" } }));
  assert.match(b.ids.get("context-menu").innerHTML, /派工/);
  const key = (key) => b.ids.get("context-menu").events.keydown({ key, preventDefault() {} });
  key("ArrowUp");
  assert.equal(b.run("currentMenu.items[currentMenu.index].id"), "kill");
  key("ArrowDown");
  assert.equal(b.run("currentMenu.index"), 0);
  key("Enter");
  assert.equal(b.ids.get("action-dialog").open, true);
  assert.match(b.ids.get("action-title").textContent, /派工/);
  const submit = () => b.ids.get("action-form").events.submit({ preventDefault() {} });
  b.ids.get("action-input").value = " ";
  await submit();
  assert.match(b.ids.get("action-error").textContent, /先寫下/);
  b.ids.get("action-input").value = "請處理登入問題";
  await submit();
  const dispatch = b.requests.find((r) => r.url === "/api/dispatch");
  assert.equal(dispatch.options.headers["x-office-token"], "fixture-token");
  assert.equal(JSON.parse(dispatch.options.body).text, "請處理登入問題");
  assert.equal(b.ids.get("action-dialog").open, false);
  b.ids.get("roster").events.click(eventFor({ dataset: { rename: "t1" } }, "[data-rename]"));
  assert.equal(b.ids.get("action-input").value, "小明");
  b.ids.get("action-input").value = "新名字";
  await submit();
  assert.equal(JSON.parse(b.requests.at(-1).options.body).name, "新名字");
  for (const action of ["interrupt", "kill"]) {
    const count = b.requests.length;
    b.run(`openActionDialog('${action}', targetAgent('t1'));`);
    assert.equal(b.requests.length, count, "confirmation precedes the request");
    await submit();
    assert.equal(b.requests.at(-1).url, `/api/${action}`);
  }
  const seat = b.run("[...seatLocations.keys()][0]");
  await b.ids.get("scene").events.contextmenu(eventFor({ dataset: { seat } }, "[data-seat]"));
  assert.match(b.ids.get("context-menu").innerHTML, /開 Codex/);
  await b.run("chooseMenu(0)");
  const start = b.requests.at(-1);
  assert.equal(start.url, "/api/start-agent");
  assert.equal(JSON.parse(start.options.body).key, "codex");
  b.run("openActionDialog('startTask', [...seatLocations.values()][0]);");
  b.ids.get("action-input").value = "第一件任務";
  await submit();
  assert.equal(JSON.parse(b.requests.at(-1).options.body).task, "第一件任務");
  const intern = b.ids.get("interns").children.find((el) => el.dataset.intern === "true");
  assert.equal(intern.dataset.addr, "t2");
  await b.ids.get("scene").events.contextmenu(eventFor(intern));
  assert.match(b.ids.get("context-menu").innerHTML, /偷看一下/);
  await b.run("chooseMenu(0)");
  assert.equal(b.requests.at(-1).url, "/api/peek");
  assert.equal(JSON.parse(b.requests.at(-1).options.body).terminal, "t2");
  await b.ids.get("roster").events.contextmenu(eventFor({ dataset: { addr: "t1" } }));
  key("Escape");
  assert.equal(b.run("currentMenu"), null);
  b.ids.get("history-button").events.click();
  assert.equal(b.ids.get("history-drawer").open, true);
  assert.match(b.ids.get("history-list").innerHTML, /你 → 小明/);
  assert.match(b.ids.get("history-list").innerHTML, /&lt;script&gt;/);
  assert.doesNotMatch(b.ids.get("history-list").innerHTML, /<script>/);
  b.ids.get("history-list").events.click(eventFor({ dataset: { history: "0" } }, "[data-history]"));
  assert.equal(b.ids.get("history-drawer").open, false);
  assert.equal(b.requests.at(-1).url, "/api/focus");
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
  assert.equal(b.requests.at(-1).options.headers["x-office-token"], "fixture-token");
  assert.match(tree.innerHTML, /water-drop/);
  assert.match(tree.innerHTML, /澆好水了/);
  assert.doesNotMatch(tree.title, /尚未澆水/);
  assert.equal(b.timers.at(-1).ms, 2200);
  b.timers.at(-1).fn();
  assert.doesNotMatch(tree.innerHTML, /water-drop/);
  b.ids.get("tabs").events.click({ target: { closest: (selector) => selector === '.tab' ? ({ dataset: { floor: "0" } }) : null } });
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

test('desktop renders parallel thinking, speech bubble, pacing and recovery and dispatches selected minutes', async () => {
  const b = browser();
  b.run(`data = { agents: [{address:'t1', app:'codex', status:'working', space:'s', space_name:'Test', seq:1}], spaces:[], names:{t1:'小明'}, talks:[], interns:{}, watered:{}, usage:{providers:[{id:'codex',name:'Codex',windows:[{minutes:300,used:50,resets_at:Date.now()/1000+255*60}]}]}, meeting:{id:'m1',topic:'題目',participants:['t1'],round:1,rounds:2,status:'running',updated_at:Date.now(),speakers:['t1'],last_speech:{speaker:'t1',text:'<unsafe>剛發言',at:Date.now()},summary:'<unsafe>結論',actions:[{address:'t1',task:'驗證功能'}]}}; render();`);
  assert.match(b.ids.get('usage').innerHTML, /⚡/);
  assert.match(b.ids.get('usage').innerHTML, /45 分鐘後達上限/);
  assert.ok(b.run(`document.getElementById('actors').children.some(x=>x.innerHTML.includes('思考中'))`));
  assert.match(b.ids.get('labels').innerHTML, /&lt;unsafe&gt;剛發言/);
  assert.equal((b.ids.get('labels').innerHTML.match(/剛發言/g) ?? []).length, 1);
  b.run(`data.meeting.status='done'; renderHeader(data.agents);`);
  b.ids.get('minutes-button').onclick();
  const dialog = b.ids.get('minutes-dialog');
  assert.equal(dialog.open, true); assert.match(dialog.innerHTML, /&lt;unsafe&gt;結論/);
  await dialog.querySelector('[data-send]').onclick({ target: dialog.querySelector('[data-send]') });
  const request = b.requests.find((r) => r.url === '/api/dispatch-minutes');
  assert.deepEqual(JSON.parse(request.options.body), { id:'m1', indices:[0] });
  assert.equal(dialog.inputs[0].checked, false); assert.equal(dialog.inputs[0].disabled, true);
  await dialog.querySelector('[data-file]').onclick();
  assert.ok(b.requests.some((r) => r.url === '/api/open-minutes'));
  b.run(`data.agents[0].status='tired'; data.meeting=null; render();`);
  assert.ok(b.run(`document.getElementById('actors').children.some(x=>x.innerHTML.includes('恢復'))`));
});

test('desktop worlds preserve dedicated art, activity colors and rack alerts; only queue heads show staggered signs', () => {
  const b = browser();
  b.run(`data = { agents: [
    {address:'work-cmd',status:'working',title:'npm test'}, {address:'work-read',status:'working',title:'read docs'},
    {address:'blocked-0',status:'blocked'}, {address:'blocked-1',status:'blocked'},
    {address:'done-0',status:'done'}, {address:'done-1',status:'done'}, {address:'tired',status:'tired'}
  ].map((a,i)=>({...a,app:'codex',space:'s',space_name:'Demo',seq:i})), spaces:[],names:{},interns:{},talks:[],watered:{},style:'modern',demoHour:23 }; render();`);
  const props = b.ids.get('props').innerHTML;
  assert.match(props, /data-activity="cmd"/); assert.match(props, /data-activity="read"/);
  assert.match(props, new RegExp(logic.inferActivity({title:'npm test'}).bg));
  assert.match(b.ids.get('labels').innerHTML, /data-alert="true"/);
  assert.match(b.ids.get('labels').innerHTML, /2 位需要處理 · 1 位額度耗盡/);
  const actors = b.ids.get('actors').children;
  const byAddress = (id) => actors.find((x) => x.dataset.addr === id);
  assert.match(byAddress('work-cmd').innerHTML, /· 執行指令/);
  for (const status of ['blocked','done']) {
    assert.match(byAddress(status+'-0').innerHTML, /class="extra sign/);
    assert.doesNotMatch(byAddress(status+'-1').innerHTML, /class="extra sign/);
    const sign = byAddress(status+'-0'), html = sign.innerHTML;
    const [, top, left, width] = html.match(/--label-top:(-?\d+)px;left:(-?\d+)px;right:auto;width:(\d+)px/);
    assert.equal(Number(top), status === 'blocked' ? -20 : -38);
    assert.ok(parseFloat(sign.style.left) + Number(left) + Number(width) <= parseFloat(b.ids.get('scene').style.width));
  }
  for (const style of logic.STYLES) {
    b.run(`data.style=${JSON.stringify(style.id)}; render();`);
    const floor = b.ids.get('floor').innerHTML;
    assert.match(floor, new RegExp(`/img/${style.id}/wall${logic.skySuffix(style.id,'night')}\\.svg`));
    if (['guild','space'].includes(style.id)) {
      assert.doesNotMatch(floor, /wall-night\.svg/);
      b.run('showCourtyard=true;render();');
      assert.match(b.ids.get('court-back').innerHTML, new RegExp(`/img/${style.id}/courtyard\\.svg`));
      b.run('showCourtyard=false;');
    }
  }
  b.run(`data.agents=data.agents.map(a=>({...a,status:'idle'}));render();`);
  assert.match(b.ids.get('labels').innerHTML, /data-alert="false"/);
  assert.match(b.ids.get('labels').innerHTML, /全員正常運作/);
});

test('world switcher posts authenticated style changes and roster hover links both surfaces', async () => {
  const b=browser();
  b.run(`data={agents:[{address:'t1',app:'claude-code',status:'working',title:'npm test',space:'s',space_name:'Demo',seq:1}],spaces:[],names:{},interns:{},talks:[],watered:{},style:'modern'};render();`);
  const tabs=b.ids.get('tabs').innerHTML;
  assert.equal((tabs.match(/data-style=/g)??[]).length,5);
  for(const label of ['現代','木質','夜間','公會','星際']) assert.ok(tabs.includes(label));
  await b.ids.get('tabs').events.click({target:{closest:(selector)=>selector==='[data-style]'?{dataset:{style:'guild'}}:null}});
  const request=b.requests.find(r=>r.url==='/api/set-style');
  assert.deepEqual(JSON.parse(request.options.body),{style:'guild'});
  assert.equal(request.options.headers['x-office-token'],'fixture-token');
  assert.equal(b.run('data.style'),'guild');
  assert.match(b.ids.get('tabs').innerHTML,/class="on" data-style="guild" aria-pressed="true"/);
  assert.match(b.ids.get('floor').innerHTML,/\/guild\/wall\.svg/);
  const roster=b.ids.get('roster');
  assert.match(roster.innerHTML,/class="tool-tag">Claude/);
  assert.match(roster.innerHTML,/class="activity">執行指令/);
  const row=roster.children.find(x=>x.dataset.addr==='t1'), actor=b.ids.get('actors').children.find(x=>x.dataset.addr==='t1');
  roster.events.pointerover({target:{closest:()=>row}});
  assert.ok(row.classList.contains('linked')); assert.ok(actor.classList.contains('linked'));
  roster.events.pointerout({relatedTarget:null});
  assert.equal(actor.classList.contains('linked'),false);
  b.ids.get('scene').events.pointerover({target:{closest:()=>actor}});
  assert.ok(row.classList.contains('linked')); assert.ok(actor.classList.contains('linked'));
  b.ids.get('scene').events.pointerout({relatedTarget:null});
  assert.equal(row.classList.contains('linked'),false);
});

test('failed style changes retain the selected world; rack has only breathing LED and warning halo', async () => {
  const b=browser({failStyle:true});
  b.run(`data={agents:[],spaces:[],names:{},interns:{},talks:[],watered:{},style:'cozy'};render();`);
  await b.run(`setStyle('space')`);
  assert.equal(b.run('data.style'),'cozy');
  assert.match(b.ids.get('tabs').innerHTML,/class="on" data-style="cozy"/);
  assert.equal(b.ids.get('error').textContent,'style update failed');
  const warning=b.run(`rackLight([{status:'blocked'},{status:'tired'}],{x:0,y:200},1)`);
  assert.match(warning,/class="rack-halo"/); assert.match(warning,/title="1 位需要處理 · 1 位額度耗盡"/);
  assert.doesNotMatch(warning,/>注意<|>正常<|<span/);
  const normal=b.run(`rackLight([{status:'working'}],{x:0,y:200},1)`);
  assert.doesNotMatch(normal,/class="rack-halo"|<span/); assert.match(normal,/#79c99a/);
});

test('wide inspector switches colleagues, peeks safely, dispatches inline and renders dual scenes', async () => {
  const b=browser({width:1280});
  b.run(`data={agents:[{address:'t1',app:'codex',status:'working',title:'tests',space:'s',space_name:'Demo',seq:1},{address:'t2',app:'claude-code',status:'idle',space:'s',space_name:'Demo',seq:2}],spaces:[],names:{t1:'小明',t2:'小華'},interns:{},talks:[],watered:{},talkHistory:[{at:Date.now(),from:'t1',to:'t2',text:'請協助驗證'}]};render();`);
  await b.run('refreshPeek(true)');
  assert.equal(b.run('inspectorAddress'),'t1');
  assert.match(b.ids.get('inspector-person').innerHTML,/小明/);
  assert.equal(b.ids.get('terminal-peek').textContent,'demo output\n<script>unsafe</script>');
  const first=b.requests.find(r=>r.url.startsWith('/api/peek?')); assert.equal(first.options.headers['x-office-token'],'fixture-token');
  b.ids.get('roster').events.click({target:{closest:(selector)=>selector==='.agent'?{dataset:{addr:'t2'}}:null}});
  await b.run('refreshPeek(true)');
  assert.equal(b.run('inspectorAddress'),'t2'); assert.match(b.ids.get('inspector-person').innerHTML,/小華/);
  assert.ok(b.requests.some(r=>r.url==='/api/peek?terminal=t2'));
  b.ids.get('inline-input').value='請執行測試';
  await b.ids.get('inline-dispatch').events.submit({preventDefault(){}});
  const sent=b.requests.find(r=>r.url==='/api/action/dispatch');
  assert.deepEqual(JSON.parse(sent.options.body),{terminal:'t2',text:'請執行測試'});
  assert.equal(b.ids.get('inline-input').value,''); assert.equal(b.ids.get('inline-status').textContent,'已送出');
  b.ids.get('inline-input').value='保留換行'; const n=b.requests.length;
  b.ids.get('inline-input').events.keydown({key:'Enter',shiftKey:true,preventDefault(){throw Error('Shift Enter should remain a newline');}});
  assert.equal(b.requests.length,n);
  b.ids.get('dual-toggle').events.click();
  assert.equal(b.run('dualOn()'),true); assert.equal(b.ids.get('courtyard-scene').hidden,false);
  assert.match(b.ids.get('floor').innerHTML,/wall/); assert.match(b.ids.get('dual-court-back').innerHTML,/courtyard.svg/);
  b.ids.get('dual-toggle').events.click(); assert.equal(b.ids.get('courtyard-scene').hidden,true);
  b.ids.get('inspector-tabs').events.click({target:{closest:()=>({dataset:{inspectorTab:'history'}})}});
  assert.equal(b.ids.get('inspector-live').hidden,true); assert.match(b.ids.get('inspector-timeline').innerHTML,/請協助驗證/);
  b.tick(3000); const before=b.requests.filter(r=>r.url.startsWith('/api/peek?')).length;
  b.intervals.find(x=>x.ms===2500).fn(); assert.equal(b.requests.filter(r=>r.url.startsWith('/api/peek?')).length,before);
  b.ids.get('inspector-timeline').events.click({target:{closest:()=>({dataset:{inspectHistory:'0'}})}});
  assert.equal(b.run('inspectorTab'),'live'); assert.equal(b.run('inspectorAddress'),'t2');
});

test('narrow windows never poll terminal output, and shrinking discards an in-flight peek', async () => {
  let finish;
  const b=browser({width:352,peekReply:async()=>new Promise(ok=>{finish=()=>ok({ok:true,json:async()=>({lines:['old output']})});})});
  b.run(`data={agents:[{address:'t1',status:'working',app:'codex',space:'s',space_name:'Demo',seq:1}],spaces:[],names:{},interns:{},talks:[],watered:{}};render();`);
  b.tick(5000); b.intervals.find(x=>x.ms===2500).fn();
  assert.equal(b.requests.filter(r=>r.url.startsWith('/api/peek?')).length,0);
  b.run('window.innerWidth=1280'); b.documentEvents['window-resize']();
  assert.equal(b.requests.filter(r=>r.url.startsWith('/api/peek?')).length,1);
  b.run('window.innerWidth=352'); b.documentEvents['window-resize']();
  finish(); await new Promise(ok=>setImmediate(ok));
  assert.notEqual(b.ids.get('terminal-peek').textContent,'old output');
  b.tick(3000); b.intervals.find(x=>x.ms===2500).fn();
  assert.equal(b.requests.filter(r=>r.url.startsWith('/api/peek?')).length,1);
});

test('inline Enter dispatch keeps a failed draft, respects blocked/demo targets and uses existing confirmation actions', async () => {
  const b=browser({width:1280,failDispatch:true});
  b.run(`data={agents:[{address:'t1',status:'working',app:'codex',space:'s',space_name:'Demo',seq:1}],spaces:[],names:{},interns:{},talks:[],watered:{}};render();`);
  await b.run('refreshPeek(true)');
  b.ids.get('inline-input').value='保留這份交代';
  let prevented=false;
  b.ids.get('inline-input').events.keydown({key:'Enter',shiftKey:false,preventDefault(){prevented=true;}});
  await new Promise(ok=>setImmediate(ok));
  assert.ok(prevented); assert.equal(b.ids.get('inline-input').value,'保留這份交代');
  assert.equal(b.ids.get('inline-status').textContent,'dispatch failed');
  const n=b.requests.filter(r=>r.url==='/api/action/dispatch').length;
  b.run(`data.agents[0].status='blocked';render();`);
  assert.equal(b.ids.get('inline-send').disabled,true);
  await b.ids.get('inline-dispatch').events.submit({preventDefault(){}});
  b.run(`data.agents[0].status='working';data.demo=true;render();`);
  await b.ids.get('inline-dispatch').events.submit({preventDefault(){}});
  assert.equal(b.requests.filter(r=>r.url==='/api/action/dispatch').length,n);
  b.ids.get('inspector-actions').events.click({target:{closest:()=>({dataset:{inspectorAction:'kill'}})}});
  assert.equal(b.ids.get('action-dialog').open,true); assert.match(b.ids.get('action-title').textContent,/收工/);
});

function stageTarget(b, { card, interactive } = {}) {
  return { closest(selector) {
    if (selector === '#scene, #courtyard-scene') return card ? b.ids.get(card) : null;
    if (interactive && selector.includes(interactive)) return { id: interactive };
    return null;
  } };
}
const pointer = (target, x, y, button = 0) => ({ target, clientX:x, clientY:y, pointerId:7, button, preventDefault(){this.prevented=true;}, stopImmediatePropagation(){this.stopped=true;} });
function stageDemo(b) {
  b.run(`data={agents:[],spaces:[],names:{},interns:{},talks:[],watered:{},demo:true};dualScene=true;render();`);
}

test('dual scene cards drag independently with delayed pointer capture and inverse zoom movement', () => {
  const b=browser({width:1280}); stageDemo(b);
  const stage=b.ids.get('stage'), office=stageTarget(b,{card:'scene'}), court=stageTarget(b,{card:'courtyard-scene'});
  const seats=b.run('JSON.stringify(ownSeats)'), size=b.run('[stageW,stageH].join()');
  stage.events.pointerdown(pointer(office,10,20));
  assert.equal(stage.captured,undefined);
  stage.events.pointermove(pointer(office,13,24)); // exactly five pixels is still a click
  assert.equal(stage.captured,undefined);
  assert.equal(b.ids.get('scene').style.transform,'translate(0px, 0px)');
  stage.events.pointermove(pointer(office,30,50));
  assert.deepEqual(stage.captured,[7]); assert.ok(stage.classList.contains('dragging'));
  assert.equal(b.ids.get('scene').style.transform,'translate(20px, 30px)');
  assert.equal(b.ids.get('courtyard-scene').style.transform,'translate(0px, 0px)');
  stage.events.pointerup(pointer(office,30,50)); assert.equal(stage.classList.contains('dragging'),false);
  b.run('zoomStage(2)');
  stage.events.pointerdown(pointer(court,100,100)); stage.events.pointermove(pointer(court,160,60)); stage.events.pointerup(pointer(court,160,60));
  assert.equal(b.ids.get('courtyard-scene').style.transform,'translate(30px, -20px)');
  assert.equal(b.ids.get('scene').style.transform,'translate(20px, 30px)');
  assert.equal(b.ids.get('courtyard-scene').style.zIndex,'2'); assert.equal(b.ids.get('scene').style.zIndex,'1');
  assert.equal(b.run('JSON.stringify(ownSeats)'),seats); assert.equal(b.run('[stageW,stageH].join()'),size);
  assert.deepEqual(b.observed,['stage']);
  b.run('render()'); assert.equal(b.ids.get('courtyard-scene').style.transform,'translate(30px, -20px)');
});

test('blank stage and middle button pan the canvas; zoom controls clamp and reset every offset', () => {
  const b=browser({width:1280}); stageDemo(b);
  const stage=b.ids.get('stage'), blank=stageTarget(b);
  stage.events.pointerdown(pointer(blank,0,0)); stage.events.pointermove(pointer(blank,40,-30)); stage.events.pointerup(pointer(blank,40,-30));
  assert.equal(b.ids.get('stage-canvas').style.transform,'translate(40px, -30px) scale(1)');
  const char=stageTarget(b,{card:'scene',interactive:'.char'});
  const down=pointer(char,100,100,1); stage.events.pointerdown(down); assert.ok(down.prevented);
  stage.events.pointermove(pointer(char,110,120,1)); stage.events.pointerup(pointer(char,110,120,1));
  assert.equal(b.ids.get('stage-canvas').style.transform,'translate(50px, -10px) scale(1)');
  const op=(stageOp)=>b.ids.get('stage-tools').events.click({target:{closest:()=>({dataset:{stageOp}})}});
  op('in'); assert.equal(b.ids.get('stage-zoom').textContent,'115%');
  op('out'); assert.equal(b.ids.get('stage-zoom').textContent,'100%');
  const wheel={deltaY:-100000,preventDefault(){this.prevented=true;}};stage.events.wheel(wheel);
  assert.ok(wheel.prevented); assert.equal(b.ids.get('stage-zoom').textContent,'220%');
  stage.events.wheel({deltaY:100000,preventDefault(){}}); assert.equal(b.ids.get('stage-zoom').textContent,'55%');
  op('one'); assert.equal(b.ids.get('stage-zoom').textContent,'100%');
  assert.equal(b.ids.get('stage-reset').hidden,false);
  op('reset'); assert.equal(b.ids.get('stage-reset').hidden,true);
  assert.equal(b.ids.get('stage-canvas').style.transform,'translate(0px, 0px) scale(1)');
  assert.equal(b.ids.get('scene').style.transform,'translate(0px, 0px)');
  assert.equal(b.ids.get('courtyard-scene').style.transform,'translate(0px, 0px)');
  assert.equal(stage.listenerOptions.wheel.passive,false); assert.equal(stage.listenerOptions.click.capture,true);
  b.run('stagePan.x=30;applyStageView()'); stage.events.dblclick(pointer(blank,0,0));
  assert.equal(b.ids.get('stage-reset').hidden,true);
});

test('interactive clicks and context menus remain untouched; only a completed drag suppresses one click', async () => {
  const b=browser({width:1280}); stageDemo(b); const stage=b.ids.get('stage');
  for (const interactive of ['.char','.intern','.plate[data-addr]','.seat-spot','.orchard','#your-desk','.zone.link','#stage-tools','button']) {
    const target=stageTarget(b,{card:'scene',interactive});
    stage.events.pointerdown(pointer(target,0,0)); stage.events.pointermove(pointer(target,40,40)); stage.events.pointerup(pointer(target,40,40));
    assert.equal(stage.captured,undefined,interactive);
    const click=pointer(target,40,40); stage.events.click(click); assert.equal(click.stopped,undefined);
  }
  const office=stageTarget(b,{card:'scene'});
  stage.events.pointerdown(pointer(office,0,0)); stage.events.pointerup(pointer(office,0,0));
  let click=pointer(office,0,0); stage.events.click(click); assert.equal(click.stopped,undefined);
  stage.events.pointerdown(pointer(office,0,0)); stage.events.pointermove(pointer(office,20,20)); stage.events.pointerup(pointer(office,20,20));
  click=pointer(office,20,20); stage.events.click(click); assert.ok(click.stopped && click.prevented);
  click=pointer(office,20,20); stage.events.click(click); assert.equal(click.stopped,undefined);
  const right=pointer(office,0,0,2); stage.events.pointerdown(right); assert.equal(b.run('stageDrag'),null);
  const nativeDrag={preventDefault(){this.prevented=true;}}; stage.events.dragstart(nativeDrag); assert.ok(nativeDrag.prevented);
  // Original orchard click still calls its existing watering endpoint.
  b.run('showCourtyard=true;dualScene=false;render()');
  const tree=b.ids.get('court-actors').children.find(el=>el.dataset.id==='tree-28,52');
  await tree.events.click(); assert.ok(b.requests.some(r=>r.url==='/api/water'));
});

test('card offsets restore safely from storage and cancellation releases drag without eating a new click', () => {
  const values=new Map(), storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const b=browser({width:1280,storage}); stageDemo(b); const stage=b.ids.get('stage'), court=stageTarget(b,{card:'courtyard-scene'});
  stage.events.pointerdown(pointer(court,0,0)); stage.events.pointermove(pointer(court,12,28)); stage.events.pointercancel(pointer(court,12,28));
  assert.equal(stage.classList.contains('dragging'),false);
  const click=pointer(court,12,28); stage.events.click(click); assert.equal(click.stopped,undefined);
  const restored=browser({storage}); assert.equal(restored.ids.get('courtyard-scene').style.transform,'translate(12px, 28px)');
  assert.equal(restored.ids.get('stage-canvas').style.transform,'translate(0px, 0px) scale(1)');
  restored.run('resetStage()'); const clean=browser({storage}); assert.equal(clean.ids.get('courtyard-scene').style.transform,'translate(0px, 0px)');
  assert.doesNotThrow(()=>browser({storage:{getItem(){throw Error('denied');},setItem(){throw Error('denied');}}}).run('resetStage()'));
  const malformed=browser({storage:{getItem:()=>'{"scene":{"x":"bad","y":0},"courtyard":{"x":null,"y":null}}',setItem(){}}});
  assert.equal(malformed.ids.get('scene').style.transform,'translate(0px, 0px)');
});

test('roster groups cwd projects, collapses groups and persists flat mode while demo switches locally', async () => {
  const b=browser();
  b.run(`data={agents:[{address:'t1',app:'claude-code',tab_name:'Claude Code',title:'Km-mcp 請求範圍交接',cwd:'C:/GitHub/enterprise-km-mcp',status:'working',space:'s',space_name:'AI-Workspace',seq:1},{address:'t2',app:'codex',cwd:'C:/GitHub/herdr-office',status:'idle',space:'s',space_name:'AI-Workspace',seq:2}],spaces:[],names:{},interns:{},talks:[],watered:{}};render();`);
  const roster=b.ids.get('roster');
  assert.match(roster.innerHTML,/2 組 · 2 位/); assert.match(roster.innerHTML,/data-roster-key="s:enterprise-km-mcp"/);
  assert.match(roster.innerHTML,/· AI-Workspace/); assert.match(roster.innerHTML,/Km-mcp 請求範圍交接/);
  const click=(key,value)=>roster.events.click({target:{closest:selector=>selector===`[data-${key}]`?{dataset:{[key==='roster-key'?'rosterKey':'rosterMode']:value}}:null}});
  click('roster-key','s:enterprise-km-mcp');
  assert.doesNotMatch(roster.innerHTML,/class="agent[^"]*" data-addr="t1"/);
  assert.match(roster.innerHTML,/aria-expanded="false"/);
  click('roster-key','s:enterprise-km-mcp'); assert.match(roster.innerHTML,/data-addr="t1"/);
  await click('roster-mode','flat');
  const request=b.requests.find(r=>r.url==='/api/set-roster-group');
  assert.deepEqual(JSON.parse(request.options.body),{mode:'flat'}); assert.equal(request.options.headers['x-office-token'],'fixture-token');
  assert.equal(b.run('data.rosterGroup'),'flat');
  assert.doesNotMatch(roster.innerHTML,/class="group-heading"/);
  b.run(`data.demo=true;render();`); const n=b.requests.length;
  await click('roster-mode','project'); assert.match(roster.innerHTML,/class="group-heading"/); assert.equal(b.requests.length,n);
});

test('six colliding hashes use distinct matching actors, roster heads and inspector; off-desk foot tags follow into courtyard', async () => {
  const addresses=[]; for(let i=0;addresses.length<6;i++)if(logic.paletteOf('same'+i)===0)addresses.push('same'+i);
  const b=browser({width:1280});
  b.context.fixtureAgents=addresses.map((address,seq)=>({address,seq,status:['working','working','idle','blocked','done','tired'][seq],app:'codex',space:'s',space_name:'AI-Workspace',cwd:'C:/GitHub/herdr-office'}));
  b.run(`data={agents:fixtureAgents,spaces:[],names:{[fixtureAgents[2].address]:'小明'},interns:{},talks:[],watered:{}};render();`);
  const palettes=logic.assignPalettes(b.context.fixtureAgents), actors=b.ids.get('actors').children;
  const used=[];
  for(const a of b.context.fixtureAgents) {
    const actor=actors.find(el=>el.dataset.addr===a.address), expected=palettes[a.address];
    const index=Number(actor.innerHTML.match(/\/img\/(?:iso\/)?[A-Za-z]+-(\d+)\.svg/)[1]); used.push(index); assert.equal(index,expected);
    assert.ok(b.ids.get('roster').innerHTML.includes(`head-${expected}.svg`));
    assert.doesNotMatch(actor.innerHTML,/class="foot-tag"/);
    const feet = b.ids.get('feet').children.find((el) => el.dataset.addr === a.address);
    if(['working','tired'].includes(a.status)) assert.equal(feet,undefined);
    else assert.ok(feet);
  }
  assert.equal(new Set(used).size,6);
  assert.match(b.ids.get('feet').innerHTML,/>小明<\/(?:span|div)>/);
  assert.ok(b.ids.get('inspector-person').innerHTML.includes(`head-${palettes[addresses[0]]}.svg`));
  b.context.visitor=addresses[2];
  b.run(`errands[visitor]={kind:'courtyard',since:Date.now(),until:Date.now()+50000,route:[{place:[28,82,'stand'],duration:50000}]};render();goTo(visitor);`);
  const visitor=b.ids.get('court-actors').children.find(el=>el.dataset.addr===addresses[2]);
  assert.ok(b.ids.get('court-feet').children.some(el=>el.dataset.addr===addresses[2])); assert.ok(visitor.innerHTML.includes(`stand-${palettes[addresses[2]]}.svg`));
});

test('foot names are independent foreground overlays, bounded at the supervisor wall, and hidden below hover cards', () => {
  const b=browser({width:1280});
  b.run(`data={agents:[{address:'q1',app:'codex',status:'done',space:'s',space_name:'Demo',seq:1},{address:'q2',app:'codex',status:'done',space:'s',space_name:'Demo',seq:2},{address:'q3',app:'codex',status:'done',space:'s',space_name:'Demo',seq:3}],spaces:[],names:{q1:'Codex工匠'},interns:{q1:[{id:'sub',kind:'hc',status:'working'}]},talks:[],watered:{}};render();`);
  const feet=b.ids.get('feet'),hovers=b.ids.get('hovers');
  assert.equal(feet.className,'foot-layer');assert.equal(hovers.className,'hover-layer');
  const name=feet.children.find(el=>el.dataset.addr==='q1');
  assert.ok(name); assert.equal(name.hidden,false);
  assert.ok(parseFloat(name.style.left)+parseFloat(name.style.width)<=parseFloat(b.ids.get('scene').style.width));
  for(const actor of b.ids.get('actors').children) assert.doesNotMatch(actor.innerHTML,/class="foot-tag"/);
  b.run(`highlightAgent('q1')`);
  assert.equal(name.hidden,true); assert.equal(hovers.children.find(el=>el.dataset.addr==='q1').hidden,false);
  assert.ok(logic.ARCHETYPES.some(label=>hovers.innerHTML.includes(label)));
  b.run('highlightAgent(null)'); assert.equal(name.hidden,false);
  const css=readFileSync(new URL('../mods/office/web/index.html',import.meta.url),'utf8');
  assert.match(css,/\.foot-layer\s*\{\s*z-index: 600/); assert.match(css,/\.hover-layer\s*\{\s*z-index: 700/);
  // A courtyard visitor gets the same foreground/hover separation in the second card.
  b.run(`dualScene=true;data.agents[0].status='idle';errands.q1={kind:'courtyard',since:Date.now(),until:Date.now()+50000,route:[{place:[194,80,'stand'],duration:50000}]};render();`);
  const outdoor=b.ids.get('dual-court-feet'); assert.equal(outdoor.className,'foot-layer');
  const visitor=outdoor.children.find(el=>el.dataset.addr==='q1'); assert.ok(visitor);
  assert.ok(parseFloat(visitor.style.left)+parseFloat(visitor.style.width)<=parseFloat(b.ids.get('courtyard-scene').style.width));
  b.run(`highlightAgent('q1')`); assert.equal(visitor.hidden,true);
});

test('foreground name layers pack crowded indoor and courtyard groups with leaders and unclipped text height',()=>{
  const b=browser({width:1280});
  b.run("data={agents:[{address:'seed',status:'idle',seq:1}],spaces:[],names:{},interns:{},talks:[],watered:{}};render();");
  const scenarios=[[[42,34,'sofa'],[70,34,'sofa'],[98,34,'sofa'],[18,58,'stand']],logic.QUEUE_Y.flatMap(y=>[157,184].map(x=>[x,y,'wave'])),[[72,92,'sofa'],[96,92,'sofa'],[120,92,'sofa']]];
  let sawLeader=false;
  for(const [index,places] of scenarios.entries()) {
    b.context.people=places.map((place,i)=>({a:{address:'p'+i,status:index===1?'blocked':'idle'},place}));
    b.run("renderNameLayers(people,{scale:1.25,maxX:250,maxY:165,lo:"+(index===2?'null':'{x:0,y:0}')+",names:Object.fromEntries(people.map(p=>[p.a.address,'Codex工匠'])),ui:STYLES[0].ui,palettes:Object.fromEntries(people.map(p=>[p.a.address,0])),feet:$('feet'),hovers:$('hovers')})");
    sawLeader ||= b.ids.get('feet').innerHTML.includes('foot-leader');
    const boxes=b.ids.get('feet').children.map(el=>({left:parseFloat(el.style.left),top:parseFloat(el.style.top),width:parseFloat(el.style.width)}));
    assert.equal(boxes.length,places.length);
    for(let i=0;i<boxes.length;i++) {const a=boxes[i];assert.ok(a.left>=3&&a.left+a.width<=247.001&&a.top>=2&&a.top+16<=163);
      for(const c of boxes.slice(i+1))assert.ok(a.left+a.width<=c.left||c.left+c.width<=a.left||a.top+16<=c.top||c.top+16<=a.top);
    }
  }
  assert.ok(sawLeader);
  const css=readFileSync(new URL('../mods/office/web/index.html',import.meta.url),'utf8');
  assert.match(css,/height: 16px; line-height: 14px/); assert.match(css,/font-size: 9.5px/); assert.match(css,/\.foot-leader\s*\{/);
});

test('UX upgrades: mode badge, roster search/filter, standalone badges and capability-aware inspector', () => {
  const b = browser({ width: 1280 });
  b.run(`data = {
    mode: 'hybrid',
    agents: [
      { address: 'h1', status: 'working', seq: 2, space: 's1', space_name: 'Core', app: 'claude', source: 'herdr', activeTool: 'Edit' },
      { address: 'ext-cl-12345678', status: 'blocked', seq: 1, space: 's2', space_name: 'App', app: 'claude', source: 'standalone', origin: 't3code', worktree: 'feat-auth', cwd: 'C:/App' },
    ],
    spaces: [{ id: 's1', name: 'Core' }, { id: 's2', name: 'App' }],
    names: {}, interns: {}, talks: [], watered: {},
  }; render();`);
  assert.match(b.ids.get('mode-badge').innerHTML, /Herdr \+ 外部/);
  assert.match(b.ids.get('roster').innerHTML, /t3code/);
  assert.match(b.ids.get('roster').innerHTML, /feat-auth/);
  // Filter to attention only (blocked/done)
  b.run(`rosterFilter = 'attention'; render();`);
  assert.match(b.ids.get('roster').innerHTML, /ext-cl-12345678/);
  assert.doesNotMatch(b.ids.get('roster').innerHTML, /data-addr="h1"/);
  // Search filter
  b.run(`rosterFilter = 'all'; rosterQuery = 'core'; render();`);
  assert.match(b.ids.get('roster').innerHTML, /data-addr="h1"/);
  assert.doesNotMatch(b.ids.get('roster').innerHTML, /ext-cl-12345678/);
  // Capability-aware inspector for standalone agent shows open-folder and disables dispatch
  b.run(`rosterQuery = ''; selectInspector('ext-cl-12345678');`);
  assert.match(b.ids.get('inspector-actions').innerHTML, /開啟資料夾/);
  assert.equal(b.ids.get('inline-send').disabled, true);
});

test('inspector summary, peek mode toggle, silent background polling, and blocked dispatch hint', async () => {
  const values = new Map();
  const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  let releaseSecond = null;
  let callCount = 0;
  const b = browser({
    width: 1280,
    storage,
    peekReply: (url) => {
      callCount++;
      const terminal = new URL('http://localhost' + url).searchParams.get('terminal');
      if (callCount === 1) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ok: true, terminal, lines: ['• Bash(npm test)', '  all 10 tests passed'] }),
        });
      }
      return new Promise((resolve) => {
        releaseSecond = () => resolve({
          ok: true,
          json: async () => ({ ok: true, terminal, lines: ['• Bash(npm test)', '  updated output'] }),
        });
      });
    },
  });

  b.run(`data = {
    mode: 'herdr',
    agents: [
      { address: 'a1', status: 'working', seq: 2, space: 's1', space_name: 'Core', app: 'claude-code', tab_name: '重構右側面板', cwd: 'C:/Users/me/GitHub/herdr-office', activeTool: 'Edit' },
      { address: 'a2', status: 'blocked', seq: 1, space: 's1', space_name: 'Core', app: 'codex', tab_name: '等待核准', cwd: 'C:/Users/me/GitHub/herdr-office' },
    ],
    spaces: [{ id: 's1', name: 'Core' }],
    names: {},
    interns: {
      a1: [
        { id: 'sub1', kind: 'claude', status: 'working', type: 'Explore', text: '搜尋測試檔' },
        { id: 'sub2', kind: 'claude', status: 'working', type: 'Plan', text: '規劃案例' },
      ],
    },
    talks: [],
    watered: {},
  }; render();`);

  // Wait for initial peek fetch to settle.
  await new Promise((r) => setTimeout(r, 0));

  // 1. #inspector-summary shows task title, short cwd, and subagent info.
  const summary = b.ids.get('inspector-summary');
  assert.equal(summary.hidden, false);
  assert.match(summary.innerHTML, /重構右側面板/);
  assert.match(summary.innerHTML, /GitHub\/herdr-office/);
  assert.match(summary.innerHTML, /子代理 2 位：搜尋測試檔、規劃案例/);

  // 2. Default peek mode is summary (#activity-feed visible, #terminal-peek hidden); toggle to raw switches visibility.
  assert.equal(b.ids.get('activity-feed').hidden, false);
  assert.equal(b.ids.get('terminal-peek').hidden, true);
  assert.match(b.ids.get('activity-feed').innerHTML, /feed-item kind-tool/);
  assert.equal(b.ids.get('peek-status').textContent, '已同步 · 自動更新');

  const clickPeekMode = (peekMode) => b.ids.get('peek-toolbar').events.click({
    target: { closest: (sel) => sel === '[data-peek-mode]' ? { dataset: { peekMode } } : null },
  });
  clickPeekMode('raw');
  assert.equal(b.ids.get('terminal-peek').hidden, false);
  assert.equal(b.ids.get('activity-feed').hidden, true);
  assert.equal(values.get('office.peek.mode.v1'), 'raw');

  clickPeekMode('summary');
  assert.equal(b.ids.get('activity-feed').hidden, false);
  assert.equal(b.ids.get('terminal-peek').hidden, true);

  // 3. Background periodic poll after content is loaded does not overwrite #peek-status with loading text.
  b.tick(3000);
  const pollPromise = b.run('refreshPeek()');
  assert.equal(callCount, 2);
  assert.equal(b.ids.get('peek-status').textContent, '已同步 · 自動更新');
  assert.doesNotMatch(b.ids.get('peek-status').textContent, /讀取中|正在更新終端機/);
  releaseSecond();
  await pollPromise;
  assert.match(b.ids.get('terminal-peek').textContent, /updated output/);

  // 4. Blocked status shows dispatch hint guiding user to click "前往".
  b.run(`selectInspector('a2');`);
  const hint = b.ids.get('dispatch-hint');
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /前往/);
  assert.equal(b.ids.get('inline-send').disabled, true);
  assert.equal(b.ids.get('inline-input').disabled, true);
});

test('usage tab toggles #usage-board, renders provider bars and today project ranking, and returns via tab or goTo', () => {
  const b = browser({ width: 1280 });
  const futureReset = Math.floor(Date.now() / 1000) + 7200;
  b.context.fixtureUsage = {
    providers: [
      {
        id: 'claude',
        name: 'Claude Code',
        icon: 'icons/claude.svg',
        tint: '#d97757',
        windows: [{ label: '5 小時', minutes: 300, used: 42, resets_at: futureReset }],
      },
      {
        id: 'codex',
        name: 'Codex',
        icon: 'icons/codex.svg',
        tint: null,
        plan: 'pro',
        windows: [{ minutes: 10080, used: 78, resets_at: futureReset + 86400 }],
      },
    ],
    projectUsage: {
      today: [
        { name: 'herdr-office', tokens: 20000, input: 6500, output: 1700, cached: 11800, replies: 4, sources: ['claude', 'codex', 'agy'] },
        { name: 'api-server', tokens: 5000, input: 2000, output: 500, cached: 2500, replies: 2, sources: ['claude'] },
      ],
      totalToday: 25000,
    },
  };
  b.run(`data = {
    agents: [{ address: 't1', status: 'working', seq: 1, space: 's1', space_name: 'Core', app: 'claude-code' }],
    spaces: [{ id: 's1', name: 'Core' }],
    names: {}, interns: {}, talks: [], watered: {},
    usage: fixtureUsage,
  }; render();`);

  // #tabs displays the "用量" tab (data-usage="true"), stage is visible and usage board is hidden by default.
  assert.match(b.ids.get('tabs').innerHTML, /data-usage="true"[^>]*><b>用量<\/b>/);
  assert.equal(b.ids.get('usage-board').hidden, true);
  assert.equal(b.ids.get('stage-canvas').hidden, false);
  assert.equal(b.ids.get('stage-tools').hidden, false);

  // Click the "用量" tab -> #usage-board shows, #stage-canvas and #stage-tools hide.
  const clickTab = (dataset) => b.ids.get('tabs').events.click({
    target: { closest: (sel) => sel === '.tab' ? { dataset } : null },
  });
  clickTab({ usage: 'true' });
  assert.equal(b.ids.get('usage-board').hidden, false);
  assert.equal(b.ids.get('stage-canvas').hidden, true);
  assert.equal(b.ids.get('stage-tools').hidden, true);
  assert.match(b.ids.get('tabs').innerHTML, /class="tab on" data-usage="true"/);

  // #usage-board renders provider cards with "已用" progress bars, reset countdowns, and "今日專案消耗" ranking.
  const boardHtml = b.ids.get('usage-board').innerHTML;
  assert.match(boardHtml, /Claude Code/);
  assert.match(boardHtml, /Codex/);
  assert.match(boardHtml, /ub-plan">Pro<\/span>/);
  assert.match(boardHtml, /42% 已用/);
  assert.match(boardHtml, /width:42%/);
  assert.match(boardHtml, /78% 已用/);
  assert.match(boardHtml, /width:78%/);
  assert.match(boardHtml, /後重置/);
  assert.match(boardHtml, /今日專案消耗/);
  assert.match(boardHtml, /合計 25,000 tok/);
  assert.match(boardHtml, /herdr-office/);
  assert.match(boardHtml, /20,000/);
  assert.match(boardHtml, /api-server/);
  assert.match(boardHtml, /5,000/);

  // Clicking back to "辦公室" tab restores stage and hides #usage-board.
  clickTab({ floor: '0' });
  assert.equal(b.ids.get('usage-board').hidden, true);
  assert.equal(b.ids.get('stage-canvas').hidden, false);
  assert.equal(b.ids.get('stage-tools').hidden, false);

  // Calling goTo() while on usage tab also returns to stage and hides #usage-board.
  clickTab({ usage: 'true' });
  assert.equal(b.ids.get('usage-board').hidden, false);
  b.run(`goTo('t1');`);
  assert.equal(b.ids.get('usage-board').hidden, true);
  assert.equal(b.ids.get('stage-canvas').hidden, false);
  assert.equal(b.ids.get('stage-tools').hidden, false);
});
