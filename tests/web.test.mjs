// The desktop-window server (mods/office/web/server.mjs): serves the page and art, and only to
// this machine's own pages. /api/state needs a running Herdr, so it is not tested here.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { windowCommand, createTerminalCache, stateSignature, shouldExitIdle } from "../mods/office/web/server.mjs";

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
  const app = [`--app=${url}`, "--window-size=720,900"];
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
  writeFileSync(join(home, "shared.json"), "{\"secret\":1}");
  const server = spawn(process.execPath, [resolve("mods/office/web/server.mjs")], {
    env: { ...process.env, HOME: home, USERPROFILE: home, HERDR_APP_HOME: home, OFFICE_WEB_PORT: String(PORT) },
    stdio: "ignore",
  });
  t.after(() => { server.kill(); rmSync(home, { recursive: true, force: true }); });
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
  assert.equal((await get("/herdr/icons/claude.svg")).body, "<svg/>");

  // Nothing outside the art and icon folders.
  assert.equal((await get("/herdr/icons/..%2Fshared.json")).status, 404);
  assert.equal((await get("/img/..%2Fweb%2Fserver.mjs")).status, 404);
  // Only pages served from this machine's own address (no DNS rebinding).
  assert.equal((await get("/api/ping", { host: "evil.example" })).status, 403);

  const post = (body, origin) => fetch(`${BASE}/api/focus`, { method: "POST", body, headers: origin ? { origin } : {} });
  assert.equal((await post(JSON.stringify({ terminal: "t1; rm -rf /" }))).status, 400);
  assert.equal((await post(JSON.stringify({ terminal: "t1" }), "http://evil.example")).status, 403);

  const water = (body, headers = {}) => fetch(`${BASE}/api/water`, { method: "POST", body: JSON.stringify(body), headers });
  writeFileSync(join(home, "shared.json"), JSON.stringify({ secret: 1, "office.orchard.watered": { "62,58": 123 } }));
  assert.deepEqual(JSON.parse((await get("/api/state")).body).watered, { "62,58": 123 });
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
  assert.equal((await fetch(`${BASE}/api/water`, { method: "POST", body: "{" })).status, 400);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "shared.json"), "utf8")), shared);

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
    writeFileSync(join(home, "shared.json"), JSON.stringify({ ...shared, "office.style": "cozy" }));
    await readUntil(() => seen.some((frame) => frame.style === "cozy"));
    const signatures = seen.filter((frame) => frame.agents).map(stateSignature);
    assert.equal(new Set(signatures).size, signatures.length);
  } finally { await reader.cancel(); }
});
