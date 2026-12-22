// The desktop-window server (mods/office/web/server.mjs): serves the page and art, and only to
// this machine's own pages. /api/state needs a running Herdr, so it is not tested here.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { readPeek, terminalLines, windowCommand, createTerminalCache, stateSignature, shouldExitIdle, discoverKnownAgents } from "../mods/office/web/server.mjs";
import { createOfficeActions, dispatchText } from "../mods/office/web/actions.mjs";

test("desktop actions validate parameters and use fixed command argument arrays", async () => {
  const commands = [], talks = [], invalidated = [];
  const shared = { keep: true, "office.reserved": [{ until: 0, seat: 0 }] };
  const state = { agents: [{ address: "t1" }], interns: { t1: [{ kind: "hc", id: "t2" }] }, spaces: [{ id: "s1", folder: "C:/Project With Spaces" }] };
  const hc = async (args) => { commands.push(args); return JSON.stringify({ status: "idle", turn: 3 }); };
  const action = createOfficeActions({ hc, herdr: async (args) => commands.push(args), readState: async () => state,
    knownAgents: async () => [{ key: "codex", run: ["C:/Tools/codex.exe"] }], updateShared: async (fn) => fn(shared),
    writeTalk: async (entry) => talks.push(entry), invalidate: (terminal) => invalidated.push(terminal), pause: async () => {} });
  await action("dispatch", { terminal: "t1", text: "請檢查 $(test); <script>" });
  assert.deepEqual(commands.slice(0, 4), [["get", "t1", "--json"], ["send", "t1", "請檢查 $(test); <script>"], ["get", "t1", "--json"], ["keys", "t1", "enter"]]);
  assert.equal(talks[0].from, "you");
  assert.equal(talks[0].to, "t1");
  await action("rename", { terminal: "t1", name: "小明" });
  assert.deepEqual(commands.at(-1), ["label", "t1", "office.name=小明"]);
  await action("pin", { terminal: "t1", pinned: false });
  assert.deepEqual(commands.at(-1), ["do", "terminal.pin", "--terminal", "t1", "--pinned", "false"]);
  for (const [name, command] of [["focus", "agent.focus"], ["peek", "terminal.peek"], ["kill", "terminal.kill"]]) {
    await action(name, { terminal: "t2" });
    assert.deepEqual(commands.at(-1), ["do", command, "--terminal", "t2"]);
  }
  await action("interrupt", { terminal: "t1" });
  assert.deepEqual(commands.at(-1), ["interrupt", "t1"]);
  await action("start-agent", { space: "s1", seat: 7, cap: 2, key: "codex", task: "第一件事" });
  assert.deepEqual(commands.at(-1), ["do", "tab.new", "--space", "s1", "--folder", "C:/Project With Spaces", "--argv", '["C:/Tools/codex.exe"]', "--focus", "true", "--task", "第一件事"]);
  assert.equal(shared.keep, true);
  assert.equal(shared["office.reserved"].length, 1);
  assert.ok(shared["office.reserved"][0].until > Date.now() + 59000);
  const count = commands.length;
  for (const [name, body] of [["dispatch", { terminal: "t1", text: " " }], ["rename", { terminal: "t1", name: "bad\nname" }], ["pin", { terminal: "t1", pinned: "true" }], ["kill", { terminal: "t1;kill" }], ["kill", { terminal: "unknown" }], ["start-agent", { space: "s1", seat: -1, cap: 2 }], ["start-agent", { space: "s1", seat: 0, cap: 2, key: "untrusted.exe" }]]) {
    await assert.rejects(action(name, body), (error) => error.status === 400 || error.status === 404);
  }
  state.demo = true;
  await assert.rejects(action("kill", { terminal: "t1" }), (error) => error.status === 409);
  assert.equal(commands.length, count);
  assert.ok(invalidated.includes("t1"));
});

test("dispatch does not add Enter after a turn starts and failed starts release their seat", async () => {
  const commands = [];
  let turn = 0;
  await dispatchText("t1", "hello", async (args) => { commands.push(args); return JSON.stringify({ status: "idle", turn: turn++ }); }, async () => {});
  assert.ok(!commands.some((args) => args[0] === "keys"));
  const shared = { keep: true };
  const action = createOfficeActions({ readState: async () => ({ agents: [], spaces: [{ id: "s" }] }), knownAgents: async () => [{ key: "codex", run: ["codex"] }],
    herdr: async () => { throw new Error("failed to launch"); }, updateShared: async (fn) => fn(shared), invalidate() {} });
  await assert.rejects(action("start-agent", { space: "s", seat: 0, cap: 2 }), /failed to launch/);
  assert.deepEqual(shared["office.reserved"], []);
  assert.equal(shared.keep, true);
});

test("known agents detection includes Windows command shims and excludes missing tools", () => {
  const programs = discoverKnownAgents({ platform: "win32", home: "C:/Users/test", env: { PATH: "C:/Tools" }, exists: (path) => path === "C:/Tools/codex.cmd" });
  assert.deepEqual(programs, [{ key: "codex", name: "Codex", run: ["C:/Tools/codex.cmd"] }]);
});

test("hc metadata cache refreshes only new, changed or expired terminals", async () => {
  const calls = [];
  const cache = createTerminalCache(async (address) => {
    calls.push(address);
    return { address, title: "Task", labels: { "office.name": "Name" }, parent: "parent" };
  });
  const live = [{ address: "t1", status: "idle" }, { address: "t2", status: "working" }];
  const ls = { spaces: [{ tabs: [{ terminals: [{ terminal: "t1", status: "idle" }, { terminal: "t2", status: "working" }] }] }] };
  await Promise.all([cache.getAll(live, ls, 0), cache.getAll(live, ls, 0)]);
  assert.deepEqual(calls, ["t1", "t2"]);
  await cache.getAll(live, ls, 14999);
  assert.equal(calls.length, 2);
  live[0].status = "working";
  await cache.getAll(live, ls, 14999);
  assert.deepEqual(calls, ["t1", "t2", "t1"]);
  ls.spaces[0].tabs[0].terminals[1].status = "done";
  await cache.getAll(live, ls, 14999);
  assert.equal(calls.at(-1), "t2");
  const result = await cache.getAll(live, ls, 29999);
  assert.equal(calls.length, 6);
  assert.equal(result.t1.labels["office.name"], "Name");
  assert.equal(cache.entries.get("t1").parent, "parent");
  await cache.getAll(live.slice(0, 1), ls, 30000);
  assert.equal(cache.entries.has("t2"), false);
  assert.equal(stateSignature({ at: 1, agents: [] }), stateSignature({ at: 2, agents: [] }));
  assert.equal(shouldExitIdle(1, 0, 999999), false);
  assert.equal(shouldExitIdle(0, 0, 999999), true);
});

test("failed hc metadata fetches retry instead of poisoning the cache", async () => {
  let calls = 0;
  const cache = createTerminalCache(async (address) => {
    if (++calls === 1) throw new Error("temporary failure");
    return { address };
  });
  assert.deepEqual(await cache.getAll([{ address: "t1" }], {}, 0), {});
  assert.ok((await cache.getAll([{ address: "t1" }], {}, 1)).t1);
});

const PORT = 7400 + Math.floor(Math.random() * 90);

test("the desktop window opens as an app window where a Chromium browser is installed", () => {
  const url = "http://127.0.0.1:7421/";
  const app = [`--app=${url}`, "--window-size=1180,820"];
  const only = (...names) => (n) => names.includes(n);
  assert.deepEqual(windowCommand("win32", url, only()), ["cmd", ["/c", "start", "", "msedge", ...app]]);
  // macOS: the first browser found, in order of preference.
  assert.deepEqual(windowCommand("darwin", url, only("Chromium", "Microsoft Edge")), ["open", ["-na", "Microsoft Edge", "--args", ...app]]);
  assert.deepEqual(windowCommand("darwin", url, only()), ["open", [url]]);
  assert.deepEqual(windowCommand("linux", url, only("chromium-browser")), ["chromium-browser", app]);
  assert.deepEqual(windowCommand("linux", url, only()), ["xdg-open", [url]]);
});
const BASE = `http://127.0.0.1:${PORT}`;

function get(path, headers = {}, method = "GET", payload) {
  return new Promise((ok, fail) => {
    const req = request(`${BASE}${path}`, { headers, method }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => ok({ status: res.statusCode, type: res.headers["content-type"], body }));
    });
    req.on("error", fail);
    req.end(payload);
  });
}

test("web server serves the office and refuses what isn't its own", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-web-"));
  mkdirSync(join(home, "icons"));
  mkdirSync(join(home, "data", "office"), { recursive: true });
  writeFileSync(join(home, "data", "office", "demo"), "agents=1");
  writeFileSync(join(home, "icons", "claude.svg"), "<svg/>");
  writeFileSync(join(home, "shared.json"), JSON.stringify({ secret: 1, 'office.orchard.watered': { '62,58': 123 } }));
  writeFileSync(join(home, "data", "office", "talk.jsonl"), Array.from({ length: 40 }, (_, at) => JSON.stringify({ at, from: "you", to: "t1", text: `message ${at}` })).join("\n") + "\n{partial");
  const server = spawn(process.execPath, [resolve("mods/office/web/server.mjs")], {
    env: { ...process.env, HOME: home, USERPROFILE: home, HERDR_APP_HOME: home, OFFICE_WEB_PORT: String(PORT), OFFICE_WEB_TOKEN: "" },
    stdio: "ignore",
  });
  t.after(() => { server.kill(); rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  for (let i = 0; i < 50; i++) {
    try { if ((await get("/api/ping")).body === "office") break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }

  const page = await get("/");
  assert.equal(page.status, 200);
  assert.match(page.body, /<title>辦公室<\/title>/);
  assert.match((await get("/app.js")).type, /javascript/);
  assert.match((await get("/logic.js")).body, /export function pickLayout/);
  assert.equal((await get("/img/typeA-0.svg")).type, "image/svg+xml");
  // A walking figure changes picture all the time: asking the server again each time would leave it blank.
  assert.match((await fetch(`http://127.0.0.1:${PORT}/img/typeA-0.svg`)).headers.get("cache-control"), /stale-while-revalidate/);
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/app.js`)).headers.get("cache-control"), "no-cache");
  assert.equal((await get("/herdr/icons/claude.svg")).body, "<svg/>");

  // Nothing outside the art and icon folders.
  assert.equal((await get("/herdr/icons/..%2Fshared.json")).status, 404);
  assert.equal((await get("/img/..%2Fweb%2Fserver.mjs")).status, 404);
  // Only pages served from this machine's own address (no DNS rebinding).
  assert.equal((await get("/api/ping", { host: "evil.example" })).status, 403);

  const token = page.body.match(/name="office-token" content="([^"]+)"/)[1];
  assert.match(token, /^[a-f0-9]{48}$/);
  assert.ok((await get("/index.html")).body.includes(token));
  const auth = { "x-office-token": token };
  const peek = (query, headers = auth) => fetch(`${BASE}/api/peek${query}`, { headers });
  assert.equal((await peek('?terminal=demo0', {})).status, 403);
  assert.equal((await peek('?terminal=demo0', { ...auth, origin: 'https://evil.example' })).status, 403);
  for (const query of ['', '?terminal=', '?terminal=../secret', '?terminal=demo0&terminal=demo1']) assert.equal((await peek(query)).status, 400);
  assert.equal((await peek('?terminal=unknown')).status, 404);
  const demoPeek = await peek('?terminal=demo0'); assert.equal(demoPeek.status, 200);
  const demoOutput = await demoPeek.json(); assert.equal(demoOutput.terminal, 'demo0'); assert.ok(demoOutput.lines.some((line) => line.includes('示範終端機')));
  assert.equal((await fetch(`${BASE}/api/action/dispatch`, { method: 'POST', headers: auth, body: JSON.stringify({ terminal: 'demo0', text: 'demo' }) })).status, 409);
  for (const path of ["ping", "state", "events", "known-agents", "focus", "water", "dispatch", "rename", "pin", "peek", "interrupt", "kill", "start-agent", "set-style", "set-roster-group"]) {
    for (const headers of [{}, { "x-office-token": "wrong" }]) assert.equal((await fetch(`${BASE}/api/${path}`, { method: "POST", body: "{}", headers })).status, 403);
  }
  const post = (body, origin) => fetch(`${BASE}/api/focus`, { method: "POST", body, headers: { ...auth, ...(origin ? { origin } : {}) } });
  assert.equal((await post(JSON.stringify({ terminal: "t1; rm -rf /" }))).status, 400);
  assert.equal((await post(JSON.stringify({ terminal: "t1" }), "http://evil.example")).status, 403);

  const water = (body, headers = {}) => fetch(`${BASE}/api/water`, { method: "POST", body: JSON.stringify(body), headers: { ...auth, ...headers } });
  writeFileSync(join(home, "shared.json"), JSON.stringify({ secret: 1, "office.orchard.watered": { "62,58": 123 } }));
  const state = JSON.parse((await get("/api/state")).body);
  assert.deepEqual(state.watered, { "62,58": 123 });
  assert.equal(state.talkHistory.length, 30);
  assert.equal(state.talkHistory[0].text, "message 39");
  const before = Date.now();
  const response = await water({ tree: "28,52" }, { origin: BASE });
  assert.equal(response.status, 200);
  const result = await response.json();
  const shared = JSON.parse(readFileSync(join(home, "shared.json"), "utf8"));
  assert.equal(shared.secret, 1);
  assert.equal(shared["office.orchard.watered"]["62,58"], 123);
  assert.ok(shared["office.orchard.watered"]["28,52"] >= before);
  assert.deepEqual(result.watered, shared["office.orchard.watered"]);
  assert.deepEqual(JSON.parse((await get("/api/state")).body).watered, result.watered);
  assert.equal(existsSync(join(home, "shared.json.tmp")), false);
  for (const tree of ["0,0", "028,52", "__proto__", null, [28, 52]]) assert.equal((await water({ tree })).status, 400);
  assert.equal((await water({ tree: "28,52" }, { origin: "http://evil.example" })).status, 403);
  assert.equal((await get("/api/water", { host: "evil.example" }, "POST", JSON.stringify({ tree: "28,52" }))).status, 403);
  assert.equal((await fetch(`${BASE}/api/water`, { method: "POST", body: "{", headers: auth })).status, 400);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "shared.json"), "utf8")), shared);

  assert.ok(Array.isArray(JSON.parse((await get("/api/known-agents")).body)));
  assert.equal((await fetch(`${BASE}/api/dispatch`, { method: "POST", headers: auth, body: JSON.stringify({ terminal: "t1", text: "test" }) })).status, 409);
  assert.equal((await get("/api/events", { origin: "https://evil.example" })).status, 403);
  const stream = await fetch(`${BASE}/api/events`);
  assert.match(stream.headers.get("content-type"), /text\/event-stream/);
  const reader = stream.body.getReader(), decoder = new TextDecoder();
  let buffer = "";
  const seen = [];
  const readUntil = async (predicate) => {
    const limit = setTimeout(() => reader.cancel(), 5000);
    try {
      while (!predicate()) {
        const { value, done } = await reader.read();
        if (done) throw new Error("SSE closed before the expected update");
        buffer += decoder.decode(value, { stream: true });
        for (;;) {
          const end = buffer.indexOf("\n\n");
          if (end < 0) break;
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (frame.startsWith(":")) seen.push({ keepalive: true });
          else if (frame.startsWith("data: ")) seen.push(JSON.parse(frame.slice(6)));
        }
      }
    } finally { clearTimeout(limit); }
  };
  try {
    await readUntil(() => seen.some((frame) => frame.agents));
    assert.ok(seen.some((frame) => frame.keepalive));
    const setStyle = (body, headers = auth) => fetch(`${BASE}/api/set-style`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await setStyle({ style: 'cozy' }, { ...auth, origin: 'https://evil.example' })).status, 403);
    assert.equal((await setStyle({ style: 'unknown' })).status, 400);
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'shared.json'), 'utf8')), shared);
    const changed = await setStyle({ style: 'cozy' });
    assert.equal(changed.status, 200); assert.deepEqual(await changed.json(), { ok: true, style: 'cozy' });
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'shared.json'), 'utf8')), { ...shared, 'office.style': 'cozy' });
    await readUntil(() => seen.some((frame) => frame.style === "cozy"));
    const grouped = await fetch(`${BASE}/api/set-roster-group`, { method: 'POST', headers: auth, body: JSON.stringify({ mode: 'flat' }) });
    assert.equal(grouped.status, 200);
    assert.equal(JSON.parse(readFileSync(join(home, 'shared.json'), 'utf8'))['office.rosterGroup'], 'flat');
    await readUntil(() => seen.some((frame) => frame.rosterGroup === 'flat'));
    const signatures = seen.filter((frame) => frame.agents).map(stateSignature);
    assert.equal(new Set(signatures).size, signatures.length);
  } finally { await reader.cancel(); }
});

test("configured session tokens are escaped in HTML and required by POST endpoints", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-token-"));
  const port = PORT + 100, base = `http://127.0.0.1:${port}`, token = 'test-token"with&characters';
  writeFileSync(join(home, "shared.json"), "{}");
  const server = spawn(process.execPath, [resolve("mods/office/web/server.mjs")], {
    env: { ...process.env, HOME: home, USERPROFILE: home, HERDR_APP_HOME: home, OFFICE_WEB_PORT: String(port), OFFICE_WEB_TOKEN: token }, stdio: "ignore",
  });
  t.after(() => { server.kill(); rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  let page;
  for (let i = 0; i < 50; i++) {
    try { page = await fetch(base); if (page.ok) break; } catch { /* starting */ }
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.match(await page.text(), /content="test-token&quot;with&amp;characters"/);
  const response = await fetch(`${base}/api/water`, { method: "POST", headers: { "x-office-token": token }, body: JSON.stringify({ tree: "28,52" }) });
  assert.equal(response.status, 200);
});

test("without Herdr, statuses follow the transcripts and hooks, and a restart keeps how long they lasted", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-alone-"));
  const port = PORT + 200, base = `http://127.0.0.1:${port}`, now = Date.now(), asked = now - 7 * 60000;
  const write = (session, rows, at) => {
    const dir = join(home, ".claude", "projects", "p");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${session}.jsonl`), rows.map(JSON.stringify).join("\n"));
    utimesSync(join(dir, `${session}.jsonl`), at / 1000, at / 1000);
  };
  const question = { type: "user", cwd: home, timestamp: new Date(asked).toISOString(), message: { role: "user", content: "修登入" } };
  const tool = { type: "assistant", timestamp: new Date(asked + 1000).toISOString(), message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: {} }] } };
  write("s1", [question, tool], asked + 1000);
  let server;
  const start = async () => {
    server = spawn(process.execPath, [resolve("mods/office/web/server.mjs")], {
      // No PATH or install folder to find Herdr in.
      env: { SystemRoot: process.env.SystemRoot, PATH: dirname(process.execPath), HOME: home, USERPROFILE: home, LOCALAPPDATA: home, HERDR_APP_HOME: home, OFFICE_WEB_PORT: String(port) }, stdio: "ignore",
      cwd: home, // tools started in this bare environment leave their caches here
    });
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch(`${base}/api/ping`)).ok) return; } catch { /* starting */ }
      await new Promise((ok) => setTimeout(ok, 100));
    }
  };
  const stop = () => new Promise((ok) => { server.once("exit", ok); server.kill(); });
  const agents = async () => (await (await fetch(`${base}/api/state`)).json()).agents;
  const hook = (event) => fetch(`${base}/api/hook`, { method: "POST", body: JSON.stringify(event) });
  t.after(async () => { await stop(); await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }); // its helpers close a little later
  await start();
  assert.deepEqual((await agents()).map((a) => [a.status, a.since]), [["idle", asked + 1000]]);
  // Waiting for permission since before the window opened: shown at once, with the real time.
  const event = { event: "PermissionRequest", tool: "claude", toolName: "Bash", sessionId: "s1", at: asked + 2000 };
  await hook(event);
  assert.deepEqual((await agents()).map((a) => [a.status, a.since]), [["blocked", asked + 2000]]);
  mkdirSync(join(home, "data", "office"), { recursive: true });
  writeFileSync(join(home, "data", "office", "hook-events.json"), JSON.stringify([event]));
  await stop();
  await start();
  assert.deepEqual((await agents()).map((a) => [a.status, a.since]), [["blocked", asked + 2000]]);
  // A conversation that just started is found without waiting for the next folder scan.
  write("s2", [{ ...question, timestamp: new Date().toISOString() }], Date.now());
  await hook({ event: "SessionStart", tool: "claude", sessionId: "s2", at: Date.now() });
  assert.equal((await agents()).length, 2);
});

test('meeting action dispatch validates membership, skips unavailable agents and logs only successes', async () => {
  const commands = [], talks = [], opened = [];
  const state = { agents: [{address:'t1',status:'idle'},{address:'t2',status:'blocked'}], meeting: { id:'m1', participants:['t1','t2'], actions:[{address:'t1',task:'做驗證'},{address:'t2',task:'等待'},{address:'outsider',task:'禁止'}] } };
  const action = createOfficeActions({ readState:async()=>state, hc:async(args)=>{commands.push(args);return JSON.stringify({state:'live',status:'idle',turn:1});}, pause:async()=>{}, writeTalk:async(x)=>talks.push(x), invalidate:()=>{}, openMinutes:async(m)=>opened.push(m.id) });
  await assert.rejects(action('dispatch-minutes',{id:'old',indices:[0]}), /會議已更新/);
  await assert.rejects(action('dispatch-minutes',{id:'m1',indices:[99]}), /bad actions/);
  const result = await action('dispatch-minutes',{id:'m1',indices:[0,0,1,2]});
  assert.deepEqual(result.sent,[0]); assert.equal(result.failed.length,2);
  assert.equal(commands.filter(a=>a[0]==='send').length,1);
  assert.equal(commands.filter(a=>a[0]==='keys').length,1);
  assert.equal(talks.length,1); assert.equal(talks[0].from,'you'); assert.equal(talks[0].to,'t1');
  await action('open-minutes',{id:'m1'}); assert.deepEqual(opened,['m1']);
  state.demo=true; await assert.rejects(action('dispatch-minutes',{id:'m1',indices:[0]}), /預覽模式/);
});

test('set-style accepts exactly five worlds, preserves settings and invalidates only after saving', async () => {
  const shared = { unrelated: { keep:true } }, events=[];
  const action = createOfficeActions({
    readState: async()=>{ throw Error('style does not need to touch live agents'); },
    updateShared:async(fn)=>{ fn(shared); events.push('saved'); }, invalidate:()=>events.push('invalidated')
  });
  for(const style of ['modern','cozy','night','guild','space']) {
    assert.deepEqual(await action('set-style',{style}),{ok:true,style});
    assert.equal(shared['office.style'],style);
    assert.deepEqual(events.slice(-2),['saved','invalidated']);
    assert.deepEqual(shared.unrelated,{keep:true});
  }
  const before = JSON.stringify(shared), n=events.length;
  for(const style of ['unknown','__proto__','../night',null,{},['guild'],42]) await assert.rejects(action('set-style',{style}), /bad style/);
  await assert.rejects(action('set-style',{}), /bad style/);
  assert.equal(JSON.stringify(shared),before); assert.equal(events.length,n);
});

test('terminal peek restricts target membership, strips ANSI and keeps only the last 28 lines', async () => {
  const state={agents:[{address:'t1'}],interns:{t1:[{id:'t2',kind:'hc'},{id:'native',kind:'claude'}]}};
  const commands=[], hc=async(args)=>{commands.push(args);return '\x1b]0;private-title\x07'+Array.from({length:35},(_,i)=>`\x1b[32mline ${i}\x1b[0m`).join('\r\n')+'\n';};
  const value=await readPeek('t1',state,hc);
  assert.equal(value.lines.length,28); assert.equal(value.lines[0],'line 7'); assert.equal(value.lines.at(-1),'line 34');
  await readPeek('t2',state,hc); assert.deepEqual(commands,[['read','t1'],['read','t2']]);
  for(const id of ['bad;command','../path','',null,'a'.repeat(33)]) await assert.rejects(readPeek(id,state,hc),e=>e.status===400);
  for(const id of ['native','gone']) await assert.rejects(readPeek(id,state,hc),e=>e.status===404);
  assert.equal(commands.length,2);
  const demo=await readPeek('t1',{...state,demo:true},()=>{throw Error('must not read real terminal');});
  assert.ok(demo.lines.some(line=>line.includes('示範'))); assert.ok(demo.lines.length<=28);
  assert.deepEqual(terminalLines('\x1b[0m'),[]);
});

test('roster grouping mode persists only validated choices and invalidates after preserving settings', async () => {
  const shared={other:123}, events=[];
  const action=createOfficeActions({updateShared:async(fn)=>{fn(shared);events.push('saved');},invalidate:()=>events.push('invalidate')});
  for(const mode of ['flat','project']) {
    assert.deepEqual(await action('set-roster-group',{mode}),{ok:true,mode});
    assert.equal(shared['office.rosterGroup'],mode); assert.equal(shared.other,123); assert.deepEqual(events.slice(-2),['saved','invalidate']);
  }
  const n=events.length;
  for(const mode of ['invalid',null,[],{},1]) await assert.rejects(action('set-roster-group',{mode}),/bad roster mode/);
  assert.equal(events.length,n);
});

test('standalone agents support local rename, open-folder, and web meeting start/stop actions', async () => {
  const shared = {}, opened = [], meetings = [], stopped = [];
  const state = {
    agents: [
      { address: 'ext-cl-11223344', source: 'standalone', cwd: 'C:/proj/a' },
      { address: 'h1', source: 'herdr', cwd: 'C:/proj/b' },
      { address: 'h2', source: 'herdr', cwd: 'C:/proj/c' },
    ],
    meeting: { id: 'm-1' },
  };
  const action = createOfficeActions({
    readState: async () => state,
    updateShared: async (fn) => fn(shared),
    openFolder: async (dir) => opened.push(dir),
    startMeeting: async (req) => meetings.push(req),
    stopMeeting: async (m) => stopped.push(m.id),
    invalidate() {},
  });
  await action('rename', { terminal: 'ext-cl-11223344', name: '外部同事' });
  assert.equal(shared['office.names']['ext-cl-11223344'], '外部同事');
  await action('rename', { terminal: 'ext-cl-11223344', name: '' });
  assert.equal('ext-cl-11223344' in shared['office.names'], false);
  await action('open-folder', { terminal: 'ext-cl-11223344' });
  assert.deepEqual(opened, ['C:/proj/a']);
  await assert.rejects(action('dispatch', { terminal: 'ext-cl-11223344', text: 'hi' }), (e) => e.status === 400);
  await action('start-meeting', { topic: '架構討論', rounds: 2, participants: ['h1', 'h2'] });
  assert.equal(meetings.length, 1);
  assert.deepEqual(meetings[0].participants, ['h1', 'h2']);
  await assert.rejects(action('start-meeting', { topic: 'bad', rounds: 2, participants: ['h1', 'ext-cl-11223344'] }), (e) => e.status === 400);
  await action('stop-meeting', {});
  assert.deepEqual(stopped, ['m-1']);
});
